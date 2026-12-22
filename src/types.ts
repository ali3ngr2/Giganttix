export const VIEW_MODES = ["Day", "Week", "Month"] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

export interface TaskNote {
  path: string;     // file path (unique)
  name: string;     // file name without extension
  start: string;    // YYYY-MM-DD
  end: string;      // YYYY-MM-DD
  status: string;
  progress: number; // 0–100
  client: string;
  project: string;  // value of the property chosen in settings
}

/** What a drag on the chart changed. */
export type TaskEdit = Partial<Pick<TaskNote, "start" | "end" | "progress">>;
