import { getLanguage } from "obsidian";
import Gantt, { type FrappeTask, type FrappeViewMode } from "frappe-gantt";
import { formatDate, parseYmd } from "./dates";
import type { TaskEdit, TaskNote, ViewMode } from "./types";

const DAY_MS = 86_400_000;
const SCROLLBAR_HEIGHT = 16;

/** Space around the tasks, and the size of a column, in days. */
const PADDING_DAYS: Record<ViewMode, number> = { Day: 7, Week: 30, Month: 60 };
const COLUMN_DAYS: Record<ViewMode, number> = { Day: 1, Week: 7, Month: 30 };

export interface ChartOptions {
  mode: ViewMode;
  /** Bar color as #rrggbb; anything else means the theme accent. */
  colorOf: (task: TaskNote) => string | undefined;
  /** Keep the current scroll position instead of centering on today. */
  keepScroll: boolean;
}

/** Everything that touches Frappe Gantt lives here. */
export class GanttChart {
  /**
   * Frappe bar id → task. Frappe rewrites ids (spaces become "_") and uses
   * them unescaped in CSS selectors, so file paths can't be used as ids.
   */
  private bars = new Map<string, TaskNote>();
  /** Drag in progress; saved once, when the mouse is released. */
  private pending: { task: TaskNote; edit: TaskEdit } | null = null;
  private centered = false;
  private drawnWidth = 0;
  private drawnHeight = 0;

  constructor(
    private host: HTMLElement,
    private onEdit: (task: TaskNote, edit: TaskEdit) => void
  ) {}

  get isDragging(): boolean {
    return this.pending !== null;
  }

  clear(): void {
    this.host.empty();
    this.bars.clear();
    this.pending = null;
  }

  draw(tasks: TaskNote[], options: ChartOptions): void {
    // Before the first centering there is no position worth keeping
    const old = options.keepScroll && this.centered ? this.scroller : null;
    const scroll = old && { left: old.scrollLeft, top: old.scrollTop };

    this.clear();
    const wrapper = this.host.createDiv({ cls: "task-gantt-svg-wrapper" });
    this.drawnWidth = this.host.clientWidth;
    this.drawnHeight = this.host.clientHeight;
    const height = wrapper.clientHeight - SCROLLBAR_HEIGHT;

    const frappeTasks = tasks.map((task, i): FrappeTask => {
      const id = `t${i}`;
      this.bars.set(id, task);
      return {
        id,
        name: task.client ? `${task.name}  · ${task.client}` : task.name,
        start: task.start,
        end: task.end,
        progress: task.progress,
        // Not used by the plugin; lets CSS snippets target a status
        custom_class: `status-${task.status.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
      };
    });

    new Gantt(wrapper, frappeTasks, {
      view_modes: [viewMode(options.mode, tasks, wrapper.clientWidth)],
      view_mode: options.mode,
      date_format: "YYYY-MM-DD",
      language: getLanguage(),
      bar_height: 28,
      padding: 24,
      // Fill the pane even with few bars. Not laid out yet → resize() redraws
      container_height: height > 0 ? height : "auto",
      auto_move_label: true,
      // A day is too narrow in Month view: weekends would become stripes
      ...(options.mode === "Month" && { holidays: {} }),
      // Replaced by our own toolbar and tooltips. Infinite padding redraws
      // the bars while scrolling, which would drop their colors
      popup: false,
      today_button: false,
      view_mode_select: false,
      infinite_padding: false,
      scroll_to: "start",
      on_date_change: (task, start, end) =>
        this.edit(task.id, { start: formatDate(start), end: formatDate(end) }),
      on_progress_change: (task, progress) => this.edit(task.id, { progress }),
    });

    this.eachBar(setTooltip);
    this.applyColors(options.colorOf);

    window.setTimeout(() => {
      const scroller = this.scroller;
      if (scroll && scroller) {
        scroller.scrollLeft = scroll.left;
        scroller.scrollTop = scroll.top;
      } else {
        this.scrollToToday();
      }
    }, 50);
  }

  applyColors(colorOf: ChartOptions["colorOf"]): void {
    this.eachBar((bar, task) => {
      const color = colorOf(task) ?? "";
      const valid = /^#[0-9a-f]{6}$/i.test(color);
      bar.classList.toggle("task-gantt-light-bar", valid && isLight(color));
      if (valid) bar.style.setProperty("--task-gantt-status-color", color);
      else bar.style.removeProperty("--task-gantt-status-color");
    });
  }

  /** The task whose bar contains this node. */
  taskAt(node: Node | null): TaskNote | undefined {
    // Not instanceof: it fails in pop-out windows before Obsidian 1.16
    const el = node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : null;
    const bar = el?.closest(".bar-wrapper");
    return this.bars.get(bar?.getAttribute("data-id") ?? "");
  }

  /** True when the pane has outgrown the drawn grid. */
  needsRedraw(): boolean {
    const { clientWidth, clientHeight } = this.host;
    return (
      clientWidth > this.drawnWidth || Math.abs(clientHeight - this.drawnHeight) >= 40
    );
  }

  /**
   * At startup Obsidian can leave the pane at zero width for seconds, so
   * waiting for a width doesn't count as an attempt. After that, a position
   * that won't stick means the layout is settling or the chart ends there.
   */
  scrollToToday(attempts = 10, deadline = Date.now() + 15_000): void {
    const scroller = this.scroller;
    if (!scroller) return;
    if (scroller.clientWidth === 0) {
      if (Date.now() < deadline) {
        window.setTimeout(() => this.scrollToToday(attempts, deadline), 50);
      }
      return;
    }
    const line = this.host.querySelector<HTMLElement>(".current-highlight");
    const today = parseFloat(line?.style.left ?? "") || 0;
    const target = Math.max(0, today - scroller.clientWidth / 2);
    scroller.scrollLeft = target;
    if (Math.abs(scroller.scrollLeft - target) < 2 || attempts === 0) {
      this.centered = true;
    } else {
      window.setTimeout(() => this.scrollToToday(attempts - 1, deadline), 50);
    }
  }

  private get scroller(): Element | null {
    return this.host.querySelector(".gantt-container");
  }

  private eachBar(fn: (bar: SVGGElement, task: TaskNote) => void): void {
    this.host.querySelectorAll<SVGGElement>(".bar-wrapper").forEach((bar) => {
      const task = this.bars.get(bar.getAttribute("data-id") ?? "");
      if (task) fn(bar, task);
    });
  }

  /** Frappe reports every step of a drag; only the last one is saved. */
  private edit(id: string, edit: TaskEdit): void {
    const task = this.bars.get(id);
    if (!task) return;
    if (!this.pending) {
      this.host.ownerDocument.addEventListener(
        "mouseup",
        () => this.finishDrag(),
        { once: true }
      );
    }
    this.pending = { task, edit };
  }

  private finishDrag(): void {
    if (!this.pending) return;
    const { task, edit } = this.pending;
    this.pending = null;
    Object.assign(task, edit);
    this.eachBar((bar, t) => {
      setTooltip(bar, t);
      placeProgressHandle(bar);
    });
    this.onEdit(task, edit);
  }
}

/** Frappe's view mode, widened so the chart reaches today and fills the pane. */
function viewMode(mode: ViewMode, tasks: TaskNote[], paneWidth: number): FrappeViewMode {
  const base = Gantt.VIEW_MODE[mode.toUpperCase()];
  const today = parseYmd(formatDate(new Date())).getTime();
  const first = Math.min(...tasks.map((t) => parseYmd(t.start).getTime()));
  const last = Math.max(...tasks.map((t) => parseYmd(t.end).getTime()));

  let before = PADDING_DAYS[mode] + Math.max(0, Math.ceil((first - today) / DAY_MS));
  let after = PADDING_DAYS[mode] + Math.max(0, Math.ceil((today - last) / DAY_MS));
  const drawnDays = (last - first) / DAY_MS + before + after;
  const paneDays = (paneWidth / (base.column_width ?? 45)) * COLUMN_DAYS[mode];
  const extra = Math.max(0, Math.ceil((paneDays - drawnDays) / 2));
  before += extra;
  after += extra;
  // Month columns are whole months: padded in days, the chart would start in
  // the middle of one and every bar would be drawn too early
  const pad = (days: number) =>
    mode === "Month" ? `${Math.ceil(days / 30)}m` : `${days}d`;
  // A copy: Frappe changes the object it receives
  return { ...base, padding: [pad(before), pad(after)] };
}

/** Frappe leaves this handle one step behind the bar when a drag is quick. */
function placeProgressHandle(bar: SVGGElement): void {
  const progress = bar.querySelector<SVGRectElement>(".bar-progress");
  if (!progress) return;
  const end = progress.x.baseVal.value + progress.width.baseVal.value;
  bar.querySelector(".handle.progress")?.setAttribute("cx", String(end));
}

/** Native tooltip: shows the full name when the label is cut or off-screen. */
function setTooltip(bar: SVGGElement, task: TaskNote): void {
  let title = bar.querySelector(":scope > title");
  if (!title) {
    title = createSvg("title");
    bar.prepend(title);
  }
  title.textContent = [
    task.name,
    task.client,
    `${task.start} → ${task.end}`,
    task.status,
    task.progress ? `${task.progress}%` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** True when white text would have less than 3:1 contrast on this color. */
function isLight(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3;
}
