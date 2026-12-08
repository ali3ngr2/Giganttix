import { ItemView, WorkspaceLeaf, TFile, Menu } from "obsidian";
import Gantt, { FrappeViewMode } from "frappe-gantt";
import { loadTaskNotes, collectStatuses, collectProjects, collectVaultStatuses, formatDate } from "./taskParser";
import { updateTaskDates, updateTaskProgress, updateTaskStatus } from "./frontmatterWriter";
import { TaskNote, FrappeTask } from "./types";
import type TaskGanttPlugin from "./main";
import { datePropertyNames, taskSourceOptions } from "./main";

export const GANTT_VIEW_TYPE = "task-gantt-view";
type ViewMode = "Day" | "Week" | "Month";

export class GanttView extends ItemView {
  private tasks: TaskNote[] = [];
  private gantt: Gantt | null = null;
  private statusFilter = "";
  private projectFilter = "";
  private viewMode: ViewMode = "Week";
  private pendingWrites: Set<string> = new Set();
  private lastDragEnd = 0;
  private scrollInitialized = false;
  /** Frappe-safe bar id → note path. Frappe 1.x rewrites ids (spaces → "_")
   *  and uses them unescaped in CSS selectors, so file paths can't be ids. */
  private frappeIds: Map<string, string> = new Map();
  /** Container height the chart was last drawn for (see onResize) */
  private drawnHeight = 0;
  private drawnWidth = 0;
  private resizeTimer = 0;

  private container!: HTMLElement;
  private filterSelect!: HTMLSelectElement;
  private projectFilterLabel!: HTMLElement;
  private projectFilterSelect!: HTMLSelectElement;
  private modeButtons: Map<ViewMode, HTMLButtonElement> = new Map();

  constructor(leaf: WorkspaceLeaf, private plugin: TaskGanttPlugin) {
    super(leaf);
    const s = plugin.settings;
    // rememberLast on: restore last-used view/filter; off: open with defaults
    this.viewMode = s.rememberLast ? s.viewMode : s.defaultViewMode;
    this.statusFilter = s.rememberLast ? s.statusFilter : "";
  }

  getViewType()    { return GANTT_VIEW_TYPE; }
  getDisplayText() { return "Giganttix"; }
  getIcon()        { return "gantt-chart"; }

  async onOpen(): Promise<void> {
    this.buildShell();
    // Right-click on a bar: status menu (delegated — bars are recreated
    // on every redraw, the container is not)
    this.registerDomEvent(this.container, "contextmenu", (evt) => {
      const target = evt.target instanceof Element ? evt.target : null;
      const task = this.taskForEl(target?.closest(".bar-wrapper") ?? null);
      if (!task) return;
      evt.preventDefault();
      this.showBarMenu(evt, task);
    });
    // Left-click on a bar: open the note. Frappe 0.6.x only fires its
    // on_click on double-click and suppresses it for 1s after any drag,
    // so we handle clicks ourselves (delegated, like contextmenu above).
    this.registerDomEvent(this.container, "click", (evt) => {
      const target = evt.target instanceof Element ? evt.target : null;
      if (!target || target.closest(".handle")) return; // resize/progress handles
      const task = this.taskForEl(target.closest(".bar-wrapper"));
      if (!task) return;
      // Ignore the click that ends a drag (frappe fires the date/progress
      // callback on mouseup, just before this click event)
      if (Date.now() - this.lastDragEnd < 400) return;
      this.openTaskNote(task.id);
    });
    await this.reload();
    this.registerEvent(
      this.app.metadataCache.on("changed", async (file) => {
        // Skip reloads caused by our own drag-writes — Frappe already
        // shows the bar in the right place and tasks[] was updated in memory.
        if (this.pendingWrites.delete(file.path)) return;
        await this.reload(true);
      })
    );
    // metadataCache "changed" does not fire for renames or deletions —
    // without these, a renamed task keeps its old name (and a deleted
    // task keeps its bar) until some other edit triggers a reload.
    this.registerEvent(
      this.app.vault.on("rename", () => { void this.reload(true); })
    );
    this.registerEvent(
      this.app.vault.on("delete", () => { void this.reload(true); })
    );
  }

  async onClose(): Promise<void> { this.gantt = null; }

  /** Redraw when the pane gets wider or its height changes a lot, so the grid keeps filling it. */
  onResize(): void {
    const h = this.container?.clientHeight ?? 0;
    const w = this.container?.clientWidth ?? 0;
    if (!this.gantt) return;
    if (Math.abs(h - this.drawnHeight) < 40 && w <= this.drawnWidth) return;
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => this.redraw(true), 200);
  }

  // ── Shell ──────────────────────────────────────────────────────────────────

  private buildShell(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("task-gantt-root");

    const toolbar = root.createDiv({ cls: "task-gantt-toolbar" });

    // Status filter
    const label = toolbar.createEl("label", { cls: "task-gantt-label" });
    label.createSpan({ text: "Status:" });
    this.filterSelect = label.createEl("select", {
      cls: ["dropdown", "task-gantt-select"],
    });
    this.filterSelect.addEventListener("change", () => {
      this.statusFilter = this.filterSelect.value;
      this.plugin.settings.statusFilter = this.statusFilter;
      void this.plugin.saveSettings();
      this.redraw();
    });

    // Project filter (hidden until a project property is configured in settings)
    const projectLabel = toolbar.createEl("label", { cls: "task-gantt-label" });
    projectLabel.createSpan({ text: "Project:" });
    this.projectFilterSelect = projectLabel.createEl("select", {
      cls: ["dropdown", "task-gantt-select"],
    });
    this.projectFilterSelect.addEventListener("change", () => {
      this.projectFilter = this.projectFilterSelect.value;
      this.redraw();
    });
    this.projectFilterLabel = projectLabel;
    projectLabel.hidden = true;

    // View mode buttons
    const modeGroup = toolbar.createDiv({ cls: "task-gantt-mode-group" });
    for (const mode of ["Day", "Week", "Month"] as ViewMode[]) {
      const btn = modeGroup.createEl("button", {
        text: mode,
        cls: "task-gantt-mode-btn" + (mode === this.viewMode ? " active" : ""),
      });
      this.modeButtons.set(mode, btn);
      btn.addEventListener("click", () => this.setViewMode(mode));
    }

    // Today button — scroll the chart back to the current date
    toolbar.createEl("button", {
      text: "Today",
      cls: "task-gantt-today-btn",
      attr: { title: "Scroll to today" },
    }).addEventListener("click", () => {
      this.jumpToToday(this.todayX());
    });

    // Refresh button (pushed to the far right via CSS)
    toolbar.createEl("button", {
      text: "↻",
      cls: "task-gantt-refresh-btn",
      attr: { title: "Refresh" },
    }).addEventListener("click", () => { void this.reload(); });

    this.container = root.createDiv({ cls: "task-gantt-container" });
  }

  /**
   * Per-status bar colors (settings-driven, applies without redraw).
   * Sets a CSS variable + marker class on each bar wrapper; the actual
   * fill rule lives in styles.css (no style element — guideline).
   */
  private applyStatusColors(): void {
    const s = this.plugin.settings;
    this.contentEl.querySelectorAll<SVGGElement>(".bar-wrapper").forEach((w) => {
      const t = this.taskForEl(w);
      const hex = t ? s.statusColors[t.status.toLowerCase()] ?? "" : "";
      if (s.colorByStatus && /^#[0-9a-fA-F]{6}$/.test(hex)) {
        w.classList.add("task-gantt-status-colored");
        w.style.setProperty("--task-gantt-status-color", hex);
      } else {
        w.classList.remove("task-gantt-status-colored");
        w.style.removeProperty("--task-gantt-status-color");
      }
    });
  }

  /** Called by the plugin when settings change while the view is open. */
  async refreshFromSettings(): Promise<void> {
    this.applyStatusColors();
    await this.reload(true);
    // reload() exits early when task data is unchanged, but the custom
    // status order still affects the dropdown — always rebuild it
    this.rebuildFilterOptions();
  }

  /**
   * Marks a path as our own write so the "changed" handler skips it.
   * Expires after 2s — if our write's changed-event never arrives, a stale
   * entry must not swallow a future external edit to the same file.
   */
  private markPendingWrite(path: string): void {
    this.pendingWrites.add(path);
    window.setTimeout(() => this.pendingWrites.delete(path), 2000);
  }

  // ── Data ───────────────────────────────────────────────────────────────────

  async reload(preserveScroll = false): Promise<void> {
    const fresh = await loadTaskNotes(
      this.app,
      taskSourceOptions(this.plugin.settings)
    );
    // Auto-triggered reloads (preserveScroll): skip the redraw entirely when
    // no task data actually changed — e.g. typing in a note body or editing
    // unrelated notes. Kills the flicker; manual ↻ always redraws.
    if (preserveScroll && JSON.stringify(fresh) === JSON.stringify(this.tasks)) return;
    this.tasks = fresh;
    this.rebuildFilterOptions();
    this.rebuildProjectFilterOptions();
    this.redraw(preserveScroll);
  }

  private redraw(preserveScroll = false): void {
    const filtered = this.getFiltered();
    if (filtered.length === 0) {
      this.showEmpty();
    } else {
      this.drawGantt(filtered, preserveScroll);
    }
  }

  private getFiltered(): TaskNote[] {
    let result = this.tasks;
    if (this.statusFilter && this.statusFilter !== "__all__") {
      result = result.filter(
        (t) => t.status.toLowerCase() === this.statusFilter.toLowerCase()
      );
    }
    if (this.projectFilter) {
      result = result.filter(
        (t) => t.project.toLowerCase() === this.projectFilter.toLowerCase()
      );
    }
    return result;
  }

  private rebuildFilterOptions(): void {
    // Build ordered status list: custom statuses from settings first (user's
    // order), then any remaining statuses found in tasks (alphabetical).
    // Matches the ordering logic used in the bar right-click menu.
    const taskStatuses = collectStatuses(this.tasks);
    const seen = new Map<string, string>();
    for (const st of this.plugin.settings.customStatuses) {
      if (!st) continue;
      const lower = st.toLowerCase();
      const canonical = taskStatuses.find((ts) => ts.toLowerCase() === lower);
      if (canonical && !seen.has(lower)) seen.set(lower, canonical);
    }
    for (const st of taskStatuses) {
      if (!seen.has(st.toLowerCase())) seen.set(st.toLowerCase(), st);
    }
    const statuses = Array.from(seen.values());
    const prev = this.statusFilter;

    this.filterSelect.empty();
    // "All" option — shows every task regardless of status
    this.filterSelect.createEl("option", {
      value: "__all__",
      text: `All (${this.tasks.length})`,
    });
    for (const s of statuses) {
      const count = this.tasks.filter(
        (t) => t.status.toLowerCase() === s.toLowerCase()
      ).length;
      this.filterSelect.createEl("option", { value: s, text: `${s} (${count})` });
    }

    // Restore "All" if it was previously selected
    if (prev === "__all__") {
      this.statusFilter = "__all__";
      this.filterSelect.value = "__all__";
      return;
    }

    const canonical = statuses.find((s) => s.toLowerCase() === prev.toLowerCase());
    if (canonical) {
      this.statusFilter = canonical;
      this.filterSelect.value = canonical;
    } else {
      const def = this.plugin.settings.defaultStatus.trim().toLowerCase();
      const preferred = def
        ? statuses.find((s) => s.toLowerCase() === def)
        : undefined;
      this.statusFilter = preferred ?? statuses[0] ?? "";
      this.filterSelect.value = this.statusFilter;
    }
  }

  private rebuildProjectFilterOptions(): void {
    const prop = this.plugin.settings.projectProperty.trim();
    if (!prop) {
      this.projectFilterLabel.hidden = true;
      this.projectFilter = "";
      return;
    }
    const projects = collectProjects(this.tasks);
    if (projects.length === 0) {
      this.projectFilterLabel.hidden = true;
      this.projectFilter = "";
      return;
    }
    this.projectFilterLabel.hidden = false;
    const prev = this.projectFilter;
    this.projectFilterSelect.empty();
    this.projectFilterSelect.createEl("option", { value: "", text: "All projects" });
    for (const p of projects) {
      const count = this.tasks.filter(
        (t) => t.project.toLowerCase() === p.toLowerCase()
      ).length;
      this.projectFilterSelect.createEl("option", { value: p, text: `${p} (${count})` });
    }
    const canonical = projects.find((p) => p.toLowerCase() === prev.toLowerCase());
    this.projectFilter = canonical ?? "";
    this.projectFilterSelect.value = this.projectFilter;
  }

  // ── View mode ──────────────────────────────────────────────────────────────

  private setViewMode(mode: ViewMode): void {
    this.viewMode = mode;
    this.plugin.settings.viewMode = mode;
    void this.plugin.saveSettings();
    this.modeButtons.forEach((btn, m) => btn.toggleClass("active", m === mode));
    this.redraw();
  }

  // ── Gantt ──────────────────────────────────────────────────────────────────

  private drawGantt(tasks: TaskNote[], preserveScroll = false): void {
    // Capture scroll position of the old chart before it is destroyed
    const prevGc = this.container.querySelector(".gantt-container");
    // Only restore scroll if jumpToToday has already run at least once —
    // otherwise we'd capture scrollLeft=0 from before the initial jump and
    // immediately undo it when the saved position is restored.
    const saved = preserveScroll && prevGc && this.scrollInitialized
      ? { left: prevGc.scrollLeft, top: prevGc.scrollTop }
      : null;

    this.container.empty();
    const svgWrapper = this.container.createDiv({ cls: "task-gantt-svg-wrapper" });
    // Grid fills the pane even with few bars (minus room for the scrollbar);
    // 0 = not laid out yet → Frappe's "auto", onResize redraws later
    this.drawnHeight = this.container.clientHeight;
    this.drawnWidth = this.container.clientWidth;
    const fillHeight = svgWrapper.clientHeight - 16;

    this.frappeIds.clear();
    const frappeTasks: FrappeTask[] = tasks.map((t, i) => ({
      id:           this.frappeId(i, t.id),
      name:         t.client ? `${t.name}  · ${t.client}` : t.name,
      start:        t.start,
      end:          t.end,
      progress:     t.progress,
      custom_class: `status-${slugify(t.status)}`,
    }));

    this.gantt = new Gantt(svgWrapper, frappeTasks, {
      // Range always reaches today (Frappe 1.x only pads around the tasks)
      view_modes:  [this.viewModeWithToday(tasks, svgWrapper.clientWidth)],
      view_mode:   this.viewMode,
      date_format: "YYYY-MM-DD",
      popup:       false,
      bar_height:  28,
      padding:     24,
      // Frappe 1.x built-ins we take over or switch off: our toolbar has the
      // view/Today buttons, jumpToToday centers today itself, and infinite
      // padding re-renders bars while scrolling (losing tooltips/colors).
      today_button:      false,
      view_mode_select:  false,
      infinite_padding:  false,
      scroll_to:         "start",
      // Slide labels along long bars while scrolling so names stay visible
      auto_move_label:   true,
      container_height:  fillHeight > 0 ? fillHeight : "auto",
      // Weekend shading only where a day is wide enough to read it;
      // in Month view it turns into thin stripes
      ...(this.viewMode === "Month" ? { holidays: {} } : {}),

      on_date_change: async (task: FrappeTask, start: Date, end: Date) => {
        this.lastDragEnd = Date.now();
        const newStart = formatDate(start);
        const newEnd   = formatDate(end);
        // Keep in-memory state correct and mark the write as ours so the
        // metadataCache "changed" event doesn't trigger a full redraw.
        const path = this.frappeIds.get(task.id);
        if (!path) return;
        const t = this.tasks.find((x) => x.id === path);
        if (t) { t.start = newStart; t.end = newEnd; }
        this.addTooltips();
        this.markPendingWrite(path);
        const props = datePropertyNames(this.plugin.settings);
        await updateTaskDates(this.app, path, newStart, newEnd, props.start, props.end);
      },

      on_progress_change: async (task: FrappeTask, progress: number) => {
        this.lastDragEnd = Date.now();
        const path = this.frappeIds.get(task.id);
        if (!path) return;
        const t = this.tasks.find((x) => x.id === path);
        if (t) t.progress = progress;
        this.addTooltips();
        this.markPendingWrite(path);
        await updateTaskProgress(this.app, path, progress);
      },
    });

    this.addTooltips();
    this.applyStatusColors();

    // Frappe 1.x draws the today line and weekend shading itself
    const todayX = this.todayX();
    window.setTimeout(() => {
      if (saved) {
        const gc = this.contentEl.querySelector(".gantt-container");
        if (gc) { gc.scrollLeft = saved.left; gc.scrollTop = saved.top; }
      } else {
        this.jumpToToday(todayX);
      }
    }, 50);
  }

  // ── Bar context menu ───────────────────────────────────────────────────────

  /** Status picker (custom statuses from settings + in-scope note statuses) + open note. */
  private showBarMenu(evt: MouseEvent, task: TaskNote): void {
    const menu = new Menu();
    const s = this.plugin.settings;
    // Custom statuses (settings) first, in the user's order, then any
    // other status found on in-scope notes (already sorted). Deduped
    // case-insensitively — the settings casing wins.
    const seen = new Map<string, string>();
    for (const st of s.customStatuses) {
      if (st && !seen.has(st.toLowerCase())) seen.set(st.toLowerCase(), st);
    }
    for (const st of collectVaultStatuses(this.app, taskSourceOptions(s))) {
      if (!seen.has(st.toLowerCase())) seen.set(st.toLowerCase(), st);
    }
    for (const status of seen.values()) {
      menu.addItem((item) =>
        item
          .setTitle(status)
          .setChecked(status.toLowerCase() === task.status.toLowerCase())
          .onClick(() => {
            // No markPendingWrite: the metadataCache reload must run so
            // bar colors and filter counts pick up the new status.
            void updateTaskStatus(this.app, task.id, status);
          })
      );
    }
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("Open note")
        .setIcon("file-text")
        .onClick(() => this.openTaskNote(task.id))
    );
    menu.showAtMouseEvent(evt);
  }

  private openTaskNote(path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    // Already open in a tab? Focus it instead of opening a duplicate
    // (also absorbs the second click of a double-click).
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.getViewState().state?.file === path) {
        void this.app.workspace.revealLeaf(leaf);
        return;
      }
    }
    void this.app.workspace.getLeaf("tab").openFile(file);
  }

  // ── Tooltips ───────────────────────────────────────────────────────────────

  /**
   * Native SVG <title> tooltip per bar: hover shows full name, client,
   * dates, status, progress — covers clipped/off-screen labels without
   * fighting Frappe's popup machinery. Re-run after drags to stay fresh.
   */
  private addTooltips(): void {
    this.contentEl.querySelectorAll<SVGGElement>(".bar-wrapper").forEach((w) => {
      const t = this.taskForEl(w);
      if (!t) return;
      let title = w.querySelector<SVGTitleElement>(":scope > title");
      if (!title) {
        title = createSvg("title");
        w.insertBefore(title, w.firstChild);
      }
      const lines = [t.name];
      if (t.client) lines.push(t.client);
      lines.push(`${t.start} → ${t.end}`);
      if (t.status) lines.push(t.status);
      if (t.progress) lines.push(`${t.progress}%`);
      title.textContent = lines.join("\n");
    });
  }

  // ── Bar ids ────────────────────────────────────────────────────────────────

  private frappeId(index: number, path: string): string {
    const id = `t${index}`;
    this.frappeIds.set(id, path);
    return id;
  }

  /** The task behind a .bar-wrapper element (via Frappe's data-id). */
  private taskForEl(el: Element | null): TaskNote | undefined {
    const path = this.frappeIds.get(el?.getAttribute("data-id") ?? "");
    return path ? this.tasks.find((t) => t.id === path) : undefined;
  }

  /**
   * Frappe's view mode with its padding widened so the chart always
   * contains today, even when every (filtered) task is in the past/future.
   */
  private viewModeWithToday(tasks: TaskNote[], paneWidth: number): FrappeViewMode {
    const base = Gantt.VIEW_MODE[this.viewMode.toUpperCase()];
    const pad = { Day: 7, Week: 30, Month: 60 }[this.viewMode];
    const DAY = 86_400_000;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const first = Math.min(...tasks.map((t) => dateFromYmd(t.start).getTime()));
    const last  = Math.max(...tasks.map((t) => dateFromYmd(t.end).getTime()));
    let before = pad + Math.max(0, Math.ceil((first - today) / DAY));
    let after  = pad + Math.max(0, Math.ceil((today - last) / DAY));
    // Also wide enough to fill the pane (Month view is short otherwise)
    const colWidth = (base.column_width as number | undefined) ?? 45;
    const daysPerCol = { Day: 1, Week: 7, Month: 30 }[this.viewMode];
    const spanDays = (Math.max(last, today) - Math.min(first, today)) / DAY + before + after;
    const missing = Math.ceil(paneWidth / (colWidth / daysPerCol) - spanDays);
    if (missing > 0) { before += Math.ceil(missing / 2); after += Math.ceil(missing / 2); }
    // Copy — Frappe mutates the padding of the view mode object it gets
    return { ...base, padding: [`${before}d`, `${after}d`] };
  }

  // ── Today X ────────────────────────────────────────────────────────────────

  /** X of Frappe's own today line (0 if today is outside the chart). */
  private todayX(): number {
    const line = this.contentEl.querySelector<HTMLElement>(".current-highlight");
    return line ? parseFloat(line.style.left) || 0 : 0;
  }

  private jumpToToday(
    x: number,
    attempts = 10,
    deadline = Date.now() + 15_000
  ): void {
    const gc = this.contentEl.querySelector(".gantt-container");
    if (!gc) return;

    // Not laid out yet. On startup Obsidian restores this leaf lazily and
    // the container can sit at zero width for seconds while the vault
    // indexes — waiting for width must NOT consume the retry budget, or we
    // give up before the chart exists and stay parked at scrollLeft 0
    // (which renders as the chart's left edge, i.e. "it opened in April").
    if (gc.clientWidth === 0) {
      if (Date.now() < deadline) {
        window.setTimeout(() => this.jumpToToday(x, attempts, deadline), 50);
      }
      return;
    }

    const target = Math.max(0, x - gc.clientWidth / 2);
    gc.scrollLeft = target;
    if (Math.abs(gc.scrollLeft - target) < 2) {
      this.scrollInitialized = true;
      return;
    }
    // Assignment didn't stick: either layout is still settling, or the
    // chart is narrower than the target and the browser clamped us to max
    // scroll. Retry a few times, then accept the clamped position — it is
    // already as close to today as this chart can get.
    if (attempts > 0) {
      window.setTimeout(() => this.jumpToToday(x, attempts - 1, deadline), 50);
    } else {
      this.scrollInitialized = true;
    }
  }

  // ── Empty ──────────────────────────────────────────────────────────────────

  private showEmpty(): void {
    this.container.empty();
    const msg = this.container.createDiv({ cls: "task-gantt-empty" });
    msg.createEl("p", { text: "No tasks found matching the current filter." });
    const props = datePropertyNames(this.plugin.settings);
    msg.createEl("p", {
      text: `Add ${props.start} and ${props.end} (YYYY-MM-DD) to your task note frontmatter.`,
      cls: "task-gantt-empty-hint",
    });
    const s = this.plugin.settings;
    if (s.sourceFolder || s.requiredProperty) {
      msg.createEl("p", {
        text: "Note: folder/property filters are active in the plugin settings.",
        cls: "task-gantt-empty-hint",
      });
    }
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "-");
}

/** Timezone-safe YYYY-MM-DD → local Date (never new Date(string)) */
function dateFromYmd(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
