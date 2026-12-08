/**
 * Minimal type declarations for frappe-gantt 1.x, which ships no types.
 * Only the surface this plugin actually uses is declared.
 */
declare module "frappe-gantt" {
  export interface FrappeGanttTask {
    id: string;
    name: string;
    start: string;
    end: string;
    progress: number;
    custom_class?: string;
  }

  /** A view mode object (Gantt.VIEW_MODE entries); only padding is touched here */
  export interface FrappeViewMode {
    name: string;
    /** "7d", "1m"… or [before, after] */
    padding?: string | [string, string];
    [key: string]: unknown;
  }

  export interface FrappeGanttOptions {
    view_modes?: FrappeViewMode[];
    view_mode?: "Hour" | "Quarter Day" | "Half Day" | "Day" | "Week" | "Month" | "Year";
    date_format?: string;
    /** false = never show the popup (works in 1.x, was a no-op in 0.6.x) */
    popup?: false | ((ctx: unknown) => string | false | void);
    bar_height?: number;
    padding?: number;
    today_button?: boolean;
    view_mode_select?: boolean;
    infinite_padding?: boolean;
    /** "today" | "start" | "end" | a YYYY-MM-DD date */
    scroll_to?: string;
    auto_move_label?: boolean;
    /** px, or "auto" = fit the rows */
    container_height?: number | "auto";
    /** { color: dates | "weekend" } — {} = no highlighted days */
    holidays?: Record<string, unknown>;
    on_date_change?: (
      task: FrappeGanttTask,
      start: Date,
      end: Date
    ) => void | Promise<void>;
    on_progress_change?: (
      task: FrappeGanttTask,
      progress: number
    ) => void | Promise<void>;
    on_click?: (task: FrappeGanttTask) => void;
  }

  export default class Gantt {
    static VIEW_MODE: Record<string, FrappeViewMode>;
    constructor(
      wrapper: string | HTMLElement | SVGElement,
      tasks: FrappeGanttTask[],
      options?: FrappeGanttOptions
    );
    change_view_mode(mode?: string, maintain_pos?: boolean): void;
    refresh(tasks: FrappeGanttTask[]): void;
    scroll_current(): void;
  }
}
