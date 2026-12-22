import {
  ItemView,
  Menu,
  Notice,
  TFile,
  debounce,
  setIcon,
  setTooltip,
  type WorkspaceLeaf,
} from "obsidian";
import { GanttChart } from "./chart";
import { formatDate } from "./dates";
import { saveEdit, saveStatus } from "./frontmatterWriter";
import type GiganttixPlugin from "./main";
import { ALL, dateProperties } from "./settings";
import { distinct, loadStatuses, loadTasks, mergeUnique } from "./taskParser";
import { VIEW_MODES, type TaskNote, type ViewMode } from "./types";

// Must stay unique across plugins: Obsidian refuses to register a view type
// twice, and our old "task-gantt-view" belongs to Task Gantt Board.
export const GANTT_VIEW_TYPE = "giganttix-view";

/** A press that moves further than this is a drag, not a click. */
const CLICK_TOLERANCE = 4;

export class GanttView extends ItemView {
  private tasks: TaskNote[] = [];
  private viewMode: ViewMode;
  private statusFilter: string; // "" until a first status can be chosen
  private projectFilter: string;
  private drawnOn = "";
  private pressedAt = { x: 0, y: 0 };

  private chart!: GanttChart;
  private container!: HTMLElement;
  private statusSelect!: HTMLSelectElement;
  private projectSelect!: HTMLSelectElement;
  private projectLabel!: HTMLElement;
  private modeButtons = new Map<ViewMode, HTMLButtonElement>();

  /** Reloads after a change in the vault, at most every 150ms. */
  private queueReload = debounce(() => {
    if (this.chart.isDragging) this.queueReload();
    else this.reload();
  }, 150);

  private redrawAfterResize = debounce(() => this.redraw(true), 200, true);

  constructor(leaf: WorkspaceLeaf, private plugin: GiganttixPlugin) {
    super(leaf);
    const s = plugin.settings;
    this.viewMode = s.rememberLast ? s.viewMode : s.defaultViewMode;
    this.statusFilter = s.rememberLast ? s.statusFilter : "";
    this.projectFilter = s.rememberLast ? s.projectFilter : ALL;
  }

  getViewType(): string { return GANTT_VIEW_TYPE; }
  getDisplayText(): string { return "Giganttix"; }
  getIcon(): string { return "gantt-chart"; }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("task-gantt-root");
    this.buildToolbar(this.contentEl.createDiv({ cls: "task-gantt-toolbar" }));
    this.container = this.contentEl.createDiv({ cls: "task-gantt-container" });
    this.chart = new GanttChart(this.container, (task, edit) => {
      void this.save(saveEdit(this.app, this.plugin.settings, task.path, edit));
    });
    this.registerMouse();

    this.registerEvent(this.app.metadataCache.on("changed", this.queueReload));
    // "changed" doesn't fire for these three
    this.registerEvent(this.app.metadataCache.on("resolved", this.queueReload));
    this.registerEvent(this.app.vault.on("rename", this.queueReload));
    this.registerEvent(this.app.vault.on("delete", this.queueReload));
    this.reload(true);
  }

  async onClose(): Promise<void> {
    this.queueReload.cancel();
    this.redrawAfterResize.cancel();
    this.chart.clear();
  }

  onResize(): void {
    if (this.chart?.needsRedraw()) this.redrawAfterResize();
  }

  /** Called by the plugin when a setting changes. */
  refreshFromSettings(): void {
    // Cleared when the project property changes
    if (this.plugin.settings.projectFilter === ALL) this.projectFilter = ALL;
    this.reload();
    // Colors and status order don't change the tasks, so reload() may stop early
    this.fillFilters();
    this.chart.applyColors((task) => this.colorOf(task));
  }

  // ── Toolbar ────────────────────────────────────────────────────────────────

  private buildToolbar(toolbar: HTMLElement): void {
    const addSelect = (text: string, onChange: (value: string) => void) => {
      const label = toolbar.createEl("label", { cls: "task-gantt-label" });
      label.createSpan({ text });
      const select = label.createEl("select", { cls: "dropdown" });
      select.addEventListener("change", () => {
        onChange(select.value);
        void this.plugin.saveSettings();
        this.redraw();
      });
      return { label, select };
    };
    const settings = this.plugin.settings;
    this.statusSelect = addSelect("Status:", (value) => {
      this.statusFilter = settings.statusFilter = value;
    }).select;
    const project = addSelect("Project:", (value) => {
      this.projectFilter = settings.projectFilter = value;
    });
    this.projectLabel = project.label;
    this.projectSelect = project.select;

    const modes = toolbar.createDiv({ cls: "task-gantt-mode-group" });
    for (const mode of VIEW_MODES) {
      const button = modes.createEl("button", { text: mode, cls: "task-gantt-mode-btn" });
      button.toggleClass("active", mode === this.viewMode);
      button.addEventListener("click", () => this.setViewMode(mode));
      this.modeButtons.set(mode, button);
    }

    const today = toolbar.createEl("button", { text: "Today", cls: "task-gantt-today-btn" });
    setTooltip(today, "Scroll to today");
    today.addEventListener("click", () => this.chart.scrollToToday());

    const refresh = toolbar.createEl("button", { cls: "task-gantt-refresh-btn" });
    setIcon(refresh, "refresh-cw");
    setTooltip(refresh, "Refresh");
    refresh.addEventListener("click", () => this.reload(true));
  }

  private setViewMode(mode: ViewMode): void {
    this.viewMode = this.plugin.settings.viewMode = mode;
    void this.plugin.saveSettings();
    this.modeButtons.forEach((button, m) => button.toggleClass("active", m === mode));
    this.redraw();
  }

  // ── Data ───────────────────────────────────────────────────────────────────

  /** Rereads the vault. Unless forced, redraws only if a task or the day changed. */
  private reload(force = false): void {
    const tasks = loadTasks(this.app, this.plugin.settings);
    const unchanged =
      sameTasks(tasks, this.tasks) && this.drawnOn === formatDate(new Date());
    if (unchanged && !force) return;
    this.tasks = tasks;
    this.fillFilters();
    this.redraw(!force);
  }

  private redraw(keepScroll = false): void {
    this.drawnOn = formatDate(new Date());
    const visible = this.tasks.filter(
      (task) =>
        matches(this.statusFilter, task.status) &&
        (this.projectLabel.hidden || matches(this.projectFilter, task.project))
    );
    if (visible.length === 0) {
      this.showEmpty();
      return;
    }
    this.chart.draw(visible, {
      mode: this.viewMode,
      colorOf: (task) => this.colorOf(task),
      keepScroll,
    });
  }

  private colorOf(task: TaskNote): string | undefined {
    const { colorByStatus, statusColors } = this.plugin.settings;
    return colorByStatus ? statusColors[task.status.toLowerCase()] : undefined;
  }

  private fillFilters(): void {
    const { customStatuses, defaultStatus } = this.plugin.settings;
    const statuses = this.tasks.map((task) => task.status);
    // Custom statuses only set the order here, so keep those in use
    const used = distinct(statuses);
    const ordered = mergeUnique(
      customStatuses.filter((s) => used.some((u) => same(u, s))),
      used
    );
    // Wait for the vault to load before choosing, or a saved choice is lost
    if (!this.statusFilter && this.tasks.length > 0) {
      const preferred = ordered.find((s) => same(s, defaultStatus.trim()));
      this.statusFilter = preferred ?? ordered[0] ?? ALL;
    }
    fillSelect(this.statusSelect, `All (${this.tasks.length})`, ordered, statuses, this.statusFilter);

    const projects = this.tasks.map((task) => task.project);
    this.projectLabel.hidden = !projects.some(Boolean);
    fillSelect(
      this.projectSelect,
      "All projects",
      distinct(projects),
      projects,
      this.projectFilter
    );
  }

  /** Reports a failed save and puts the chart back to what the note says. */
  private async save(saving: Promise<void>): Promise<void> {
    try {
      await saving;
    } catch (error) {
      console.error("Giganttix:", error);
      new Notice("Giganttix couldn't save the change. Check the note's properties.");
      this.reload();
    }
  }

  // ── Bars ───────────────────────────────────────────────────────────────────

  private registerMouse(): void {
    this.registerDomEvent(this.container, "mousedown", (evt) => {
      this.pressedAt = { x: evt.clientX, y: evt.clientY };
    });
    this.registerDomEvent(this.container, "click", (evt) => {
      const moved = Math.hypot(
        evt.clientX - this.pressedAt.x,
        evt.clientY - this.pressedAt.y
      );
      const task = this.chart.taskAt(evt.targetNode);
      if (task && moved <= CLICK_TOLERANCE) this.openNote(task.path);
    });
    this.registerDomEvent(this.container, "contextmenu", (evt) => {
      const task = this.chart.taskAt(evt.targetNode);
      if (!task) return;
      evt.preventDefault();
      this.showMenu(evt, task);
    });
  }

  private showMenu(evt: MouseEvent, task: TaskNote): void {
    const menu = new Menu();
    const settings = this.plugin.settings;
    const statuses = mergeUnique(
      settings.customStatuses,
      loadStatuses(this.app, settings)
    );
    for (const status of statuses) {
      menu.addItem((item) =>
        item
          .setTitle(status)
          .setChecked(same(status, task.status))
          .onClick(() => void this.save(saveStatus(this.app, task.path, status)))
      );
    }
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("Open note")
        .setIcon("file-text")
        .onClick(() => this.openNote(task.path))
    );
    menu.showAtMouseEvent(evt);
  }

  /** Focuses the note's tab if it has one, which also absorbs double-clicks. */
  private openNote(path: string): void {
    const { workspace, vault } = this.app;
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const open = workspace
      .getLeavesOfType("markdown")
      .find((leaf) => leaf.getViewState().state?.file === path);
    if (open) void workspace.revealLeaf(open);
    else void workspace.getLeaf("tab").openFile(file);
  }

  private showEmpty(): void {
    this.chart.clear();
    const { sourceFolder, requiredProperty } = this.plugin.settings;
    const dates = dateProperties(this.plugin.settings);
    const box = this.container.createDiv({ cls: "task-gantt-empty" });
    const hint = (text: string) => box.createEl("p", { text, cls: "task-gantt-empty-hint" });

    box.createEl("p", { text: "No tasks found matching the current filter." });
    hint(`Add ${dates.start} and ${dates.end} (YYYY-MM-DD) to a note's properties to see it here.`);
    if (sourceFolder || requiredProperty) {
      hint("Only notes matching the folder and property set in the plugin settings are shown.");
    }
  }
}

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function matches(filter: string, value: string): boolean {
  return !filter || filter === ALL || same(filter, value);
}

/** Ignores the order: a dragged bar keeps its row until something else changes. */
function sameTasks(a: TaskNote[], b: TaskNote[]): boolean {
  const key = (tasks: TaskNote[]) => tasks.map((t) => JSON.stringify(t)).sort().join();
  return a.length === b.length && key(a) === key(b);
}

/** The selected value stays listed even when no task has it anymore. */
function fillSelect(
  select: HTMLSelectElement,
  allText: string,
  options: string[],
  values: string[],
  selected: string
): void {
  select.empty();
  select.createEl("option", { value: ALL, text: allText });
  const kept = selected === ALL ? "" : selected;
  for (const option of mergeUnique(options, [kept])) {
    const count = values.filter((value) => same(value, option)).length;
    const el = select.createEl("option", { value: option, text: `${option} (${count})` });
    el.selected = same(option, kept);
  }
}
