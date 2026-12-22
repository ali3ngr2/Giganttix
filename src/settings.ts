import type { ViewMode } from "./types";

/** Filter value meaning "no filter" (saved in data.json). */
export const ALL = "__all__";

export interface GiganttixSettings {
  // Last used, restored when rememberLast is on
  viewMode: ViewMode;
  statusFilter: string;     // "" → not chosen yet
  projectFilter: string;

  rememberLast: boolean;
  defaultViewMode: ViewMode;
  defaultStatus: string;    // "" → first available status

  sourceFolder: string;     // "" → whole vault
  requiredProperty: string; // "name" or "name: value"; "" → none
  startProperty: string;    // "" → startDate
  endProperty: string;      // "" → endDate
  projectProperty: string;  // "" → no project filter

  customStatuses: string[]; // offered first, in this order
  colorByStatus: boolean;
  statusColors: Record<string, string>; // lowercase status → #rrggbb
}

export function defaultSettings(): GiganttixSettings {
  return {
    viewMode: "Week",
    statusFilter: "",
    projectFilter: ALL,
    rememberLast: true,
    defaultViewMode: "Week",
    defaultStatus: "",
    sourceFolder: "",
    requiredProperty: "",
    startProperty: "",
    endProperty: "",
    projectProperty: "",
    customStatuses: [],
    colorByStatus: false,
    statusColors: {},
  };
}

/** Names of the date properties, with the defaults filled in. */
export function dateProperties(s: GiganttixSettings): { start: string; end: string } {
  return {
    start: s.startProperty.trim() || "startDate",
    end: s.endProperty.trim() || "endDate",
  };
}
