/** The part of frappe-gantt 1.4 this plugin uses. The package ships no types. */
declare module "frappe-gantt" {
  export interface FrappeTask {
    id: string;
    name: string;
    start: string;
    end: string;
    progress: number;
    custom_class?: string;
  }

  export interface FrappeViewMode {
    name: string;
    column_width?: number;
    /** [before, after], e.g. ["7d", "30d"] */
    padding?: string | [string, string];
  }

  export interface FrappeOptions {
    view_modes?: FrappeViewMode[];
    view_mode?: string;
    date_format?: string;
    /** Locale for month names */
    language?: string;
    bar_height?: number;
    padding?: number;
    /** px, or "auto" to fit the rows */
    container_height?: number | "auto";
    auto_move_label?: boolean;
    /** Highlighted days by color; {} for none, weekends by default */
    holidays?: Record<string, unknown>;
    popup?: false;
    today_button?: boolean;
    view_mode_select?: boolean;
    infinite_padding?: boolean;
    scroll_to?: string;
    /** Called at every step of a drag */
    on_date_change?: (task: FrappeTask, start: Date, end: Date) => void;
    /** Called when the progress handle is released */
    on_progress_change?: (task: FrappeTask, progress: number) => void;
  }

  export default class Gantt {
    static VIEW_MODE: Record<string, FrappeViewMode>;
    constructor(wrapper: HTMLElement, tasks: FrappeTask[], options?: FrappeOptions);
  }
}
