/**
 * All dates are handled as local YYYY-MM-DD strings. Never use
 * new Date("YYYY-MM-DD"): JS reads it as UTC, one day off west of Greenwich.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/** Frontmatter value → YYYY-MM-DD, or null if it isn't a real date. */
export function normalizeDate(raw: unknown): string | null {
  if (raw instanceof Date) return formatDate(raw);
  if (typeof raw !== "string") return null;
  const s = raw.trim();

  const iso = ISO_DATE.exec(s);
  if (iso) return ymd(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  // M/D/YYYY first, then D/M/YYYY
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (slash) {
    const [a, b, y] = [Number(slash[1]), Number(slash[2]), Number(slash[3])];
    return ymd(y, a, b) ?? ymd(y, b, a);
  }

  // Written-out dates ("June 5, 2026") are parsed as local time
  const parsed = new Date(s);
  return isNaN(parsed.getTime()) ? null : formatDate(parsed);
}

export function formatDate(d: Date): string {
  const y = String(d.getFullYear()).padStart(4, "0");
  return `${y}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseYmd(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Puts a new date in place of an old value, keeping a time suffix if there was one. */
export function replaceDate(oldValue: unknown, date: string): string {
  return typeof oldValue === "string" && ISO_DATE.test(oldValue)
    ? date + oldValue.slice(10)
    : date;
}

/**
 * The chart draws every column between its first task and today, so a single
 * mistyped year (0202 for 2026) would freeze Obsidian. Frappe has the same
 * 10-year limit on a task's length.
 */
const MAX_YEARS_FROM_TODAY = 10;

export function isInChartRange(date: string): boolean {
  const years = Number(date.slice(0, 4)) - new Date().getFullYear();
  return Math.abs(years) <= MAX_YEARS_FROM_TODAY;
}

function ymd(y: number, m: number, d: number): string | null {
  const daysInMonth = new Date(y, m, 0).getDate();
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth) return null;
  return `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}
