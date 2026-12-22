import { TFile, type App } from "obsidian";
import { replaceDate } from "./dates";
import { dateProperties, type GiganttixSettings } from "./settings";
import { findKey } from "./taskParser";
import type { TaskEdit } from "./types";

/*
 * Other plugins and Obsidian's property editor also use these properties, so
 * nothing is ever renamed or deleted: values go to the existing key whatever
 * its case, times stay on dates, and lists stay lists.
 */

/** Saves a drag. Throws if the note can't be written. */
export async function saveEdit(
  app: App,
  settings: GiganttixSettings,
  path: string,
  edit: TaskEdit
): Promise<void> {
  const dates = dateProperties(settings);
  await updateProperties(app, path, (set) => {
    const { start, end, progress } = edit;
    if (start) set(dates.start, (old) => replaceDate(old, start));
    if (end) set(dates.end, (old) => replaceDate(old, end));
    if (progress !== undefined) set("progress", () => Math.round(progress));
  });
}

export async function saveStatus(app: App, path: string, status: string): Promise<void> {
  await updateProperties(app, path, (set) => {
    set("status", (old) => (Array.isArray(old) ? [status] : status));
  });
}

type Setter = (name: string, value: (old: unknown) => unknown) => void;

async function updateProperties(
  app: App,
  path: string,
  update: (set: Setter) => void
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error(`Note not found: ${path}`);
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    update((name, value) => {
      const key = findKey(fm, name) ?? name;
      fm[key] = value(fm[key]);
    });
  });
}
