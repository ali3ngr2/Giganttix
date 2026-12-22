import type { App, TFile } from "obsidian";
import { isInChartRange, normalizeDate } from "./dates";
import { dateProperties, type GiganttixSettings } from "./settings";
import type { TaskNote } from "./types";

type Frontmatter = Record<string, unknown>;

/** Every note that belongs on the chart, soonest end date first. */
export function loadTasks(app: App, settings: GiganttixSettings): TaskNote[] {
  const dates = dateProperties(settings);
  const projectProperty = settings.projectProperty.trim();
  const tasks: TaskNote[] = [];

  for (const [file, fm] of notesInScope(app, settings)) {
    const start = normalizeDate(getProperty(fm, dates.start));
    const end = normalizeDate(getProperty(fm, dates.end));
    // One date is enough: the bar is then one day long
    const from = start ?? end;
    const to = end ?? start;
    if (!from || !to || !isInChartRange(from) || !isInChartRange(to)) continue;

    const progress = Number(getProperty(fm, "progress") ?? 0);
    tasks.push({
      path: file.path,
      name: file.basename,
      // Frappe can't draw a bar that ends before it starts
      start: from <= to ? from : to,
      end: from <= to ? to : from,
      status: firstText(getProperty(fm, "status")),
      progress: Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : 0,
      client: stripLinks(toText(getProperty(fm, "client"))),
      project: projectProperty
        ? stripLinks(firstText(getProperty(fm, projectProperty)))
        : "",
    });
  }
  return tasks.sort((a, b) => a.end.localeCompare(b.end));
}

/** Statuses of all notes in scope, including notes without dates. */
export function loadStatuses(app: App, settings: GiganttixSettings): string[] {
  const statuses = Array.from(notesInScope(app, settings), ([, fm]) =>
    firstText(getProperty(fm, "status"))
  );
  return distinct(statuses);
}

/** Unique non-empty values, ignoring case, in alphabetical order. */
export function distinct(values: string[]): string[] {
  return mergeUnique(values).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" })
  );
}

/** Unique non-empty values, ignoring case; the first spelling and position win. */
export function mergeUnique(...lists: string[][]): string[] {
  const seen = new Map<string, string>();
  for (const value of lists.flat()) {
    const key = value.toLowerCase();
    if (value && !seen.has(key)) seen.set(key, value);
  }
  return [...seen.values()];
}

/** Property names are matched whatever their case. */
export function findKey(fm: Frontmatter, name: string): string | undefined {
  const lower = name.toLowerCase();
  return Object.keys(fm).find((key) => key.toLowerCase() === lower);
}

function getProperty(fm: Frontmatter, name: string): unknown {
  const key = findKey(fm, name);
  return key === undefined ? undefined : fm[key];
}

function* notesInScope(
  app: App,
  settings: GiganttixSettings
): Generator<[TFile, Frontmatter]> {
  const folder = settings.sourceFolder.replace(/^\/+|\/+$/g, "");
  const [, name, value] = /^([^:]*):?(.*)$/.exec(settings.requiredProperty) ?? [];
  const requiredName = (name ?? "").trim();
  const requiredValue = (value ?? "").trim().toLowerCase();

  for (const file of app.vault.getMarkdownFiles()) {
    if (folder && !file.path.startsWith(folder + "/")) continue;
    const fm: Frontmatter | undefined = app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm) continue;
    if (requiredName) {
      const found = getProperty(fm, requiredName);
      // An empty property is null and counts as present
      if (found === undefined) continue;
      const values: unknown[] = Array.isArray(found) ? found : [found];
      if (requiredValue && !values.some((v) => toText(v).toLowerCase() === requiredValue)) {
        continue;
      }
    }
    yield [file, fm];
  }
}

/** Unquoted [[links]] reach us as nested lists, hence the recursion. */
function toText(raw: unknown): string {
  if (Array.isArray(raw)) return raw.map(toText).filter(Boolean).join(", ");
  if (typeof raw === "string") return raw.trim();
  if (typeof raw === "number" || typeof raw === "boolean") return String(raw);
  return "";
}

function firstText(raw: unknown): string {
  return toText(Array.isArray(raw) ? raw[0] : raw);
}

/** [[Name]] → Name, [[path|Name]] → Name */
function stripLinks(text: string): string {
  return text.replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1").trim();
}
