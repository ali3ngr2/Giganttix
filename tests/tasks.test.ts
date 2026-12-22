import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDate, normalizeDate, parseYmd, replaceDate } from "../src/dates";
import { saveEdit, saveStatus } from "../src/frontmatterWriter";
import { defaultSettings } from "../src/settings";
import { loadStatuses, loadTasks } from "../src/taskParser";
import { fakeApp } from "./obsidian-stub";

const year = new Date().getFullYear();
const load = (notes: Record<string, Record<string, unknown>>, settings = {}) =>
  loadTasks(fakeApp(notes), { ...defaultSettings(), ...settings });

test("reads the date formats people use", () => {
  assert.equal(normalizeDate("2026-06-05"), "2026-06-05");
  assert.equal(normalizeDate("2026-06-05T09:30"), "2026-06-05");
  assert.equal(normalizeDate("6/5/2026"), "2026-06-05");
  assert.equal(normalizeDate("25/12/2026"), "2026-12-25");
  assert.equal(normalizeDate("June 5, 2026"), "2026-06-05");
});

test("rejects dates that don't exist", () => {
  for (const bad of ["2026-13-01", "2026-02-30", "soon", "", null, 5]) {
    assert.equal(normalizeDate(bad), null, String(bad));
  }
});

test("dates never shift by a day, whatever the time zone", () => {
  for (const zone of ["America/Toronto", "UTC", "Asia/Tokyo", "Pacific/Auckland"]) {
    process.env.TZ = zone;
    for (const day of ["2026-01-01", "2026-03-08", "2026-11-01", "2028-02-29"]) {
      assert.equal(formatDate(parseYmd(day)), day, zone);
    }
  }
});

test("a new date keeps the old time", () => {
  assert.equal(replaceDate("2026-06-05T09:30", "2026-07-01"), "2026-07-01T09:30");
  assert.equal(replaceDate(undefined, "2026-07-01"), "2026-07-01");
});

test("builds tasks from notes", () => {
  const tasks = load(
    {
      "late.md": { StartDate: `${year}-05-01`, enddate: `${year}-06-01`, status: ["Doing"] },
      "one date.md": { endDate: `${year}-02-01`, progress: 150 },
      "reversed.md": { startDate: `${year}-03-09`, endDate: `${year}-03-02` },
      "links.md": {
        startDate: `${year}-04-01`,
        client: "[[People/Bob|Bob]]",
        project: "[[Website]]",
      },
      "typo.md": { startDate: "0202-12-08" },
      "no date.md": { status: "Doing" },
    },
    { projectProperty: "project" }
  );
  assert.deepEqual(tasks.map((t) => t.name), ["one date", "reversed", "links", "late"]);
  assert.equal(tasks[0].start, `${year}-02-01`);
  assert.equal(tasks[0].progress, 100);
  assert.equal(tasks[1].start, `${year}-03-02`);
  assert.deepEqual([tasks[2].client, tasks[2].project], ["Bob", "Website"]);
  assert.equal(tasks[3].status, "Doing");
});

test("limits the chart to a folder and a property", () => {
  const date = { startDate: `${year}-01-01` };
  const notes = {
    "Work/a.md": { ...date, type: ["Project", "x"] },
    "Work/b.md": { ...date, type: null },
    "Workshop/c.md": { ...date, type: "project" },
  };
  const names = (settings: object) => load(notes, settings).map((t) => t.name);
  assert.deepEqual(names({ sourceFolder: "Work/" }), ["a", "b"]);
  assert.deepEqual(names({ requiredProperty: "Type" }), ["a", "b", "c"]);
  assert.deepEqual(names({ requiredProperty: "type: project" }), ["a", "c"]);
});

test("lists statuses once, including notes without dates", () => {
  const app = fakeApp({ "a.md": { status: "Done" }, "b.md": { status: "done" }, "c.md": { status: "Active" } });
  assert.deepEqual(loadStatuses(app, defaultSettings()), ["Active", "Done"]);
});

test("a drag only changes what was dragged, and keeps names and shapes", async () => {
  const note = { StartDate: "2026-06-05T09:30", endDate: "2026-06-10", Status: ["Doing"], other: 1 };
  const app = fakeApp({ "a.md": note });
  await saveEdit(app, defaultSettings(), "a.md", { start: "2026-06-06" });
  await saveStatus(app, "a.md", "Done");
  assert.deepEqual(note, {
    StartDate: "2026-06-06T09:30", endDate: "2026-06-10", Status: ["Done"], other: 1,
  });
});

test("a drag on a missing note fails instead of passing silently", async () => {
  await assert.rejects(saveEdit(fakeApp({}), defaultSettings(), "gone.md", { progress: 5 }));
});
