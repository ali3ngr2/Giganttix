# Giganttix

A Gantt chart for your Obsidian notes.

Any note with a start and end date in its properties becomes a bar on a timeline. Drag a bar to change its dates and the note is updated. Click a bar to open the note.

Giganttix reads the properties you already use, so it fits next to a Bases kanban board, and most task plugins.

![Giganttix next to a kanban board](assets/Giganttix-kanban.png)

## Getting started

Add two dates to a note's properties:

```yaml
---
startDate: 2026-06-05
endDate: 2026-06-30
status: In progress
project: Springfield Nuclear
client: "[[Moe's Tavern]]"
progress: 40
---
```

Then open Giganttix from the ribbon or the command palette.

| Property | Required | What it does |
| --- | --- | --- |
| `startDate` | yes* | Start of the bar (`YYYY-MM-DD`) |
| `endDate` | yes* | End of the bar |
| `status` | no | Status filter, right-click menu, bar colors |
| `project` | no | Project filter (choose the property in settings) |
| `client` | no | Shown after the task name |
| `progress` | no | 0–100, shown as a darker part of the bar |

\* One of the two is enough: the bar is then one day long.

## What you can do

- **Reschedule** by dragging or resizing a bar
- **Set progress** by dragging the small handle on a bar
- **Open the note** with a click
- **Change the status** with a right-click
- **Filter** by status and by project
- **Switch views**: Day, Week, Month, plus a Today button
- **Hover** a bar to see its full name, client, dates, status and progress
- **Color bars by status**, or keep your theme's accent color
- **Limit the chart** to a folder, or to notes that have a given property

![Giganttix](assets/Giganttix.png)

## Settings

| Setting | What it does |
| --- | --- |
| Default view | Day, Week or Month when the chart opens |
| Default status filter | Status selected when the chart opens; empty = first one |
| Remember last used view and filters | Reopen where you left off, or always start from the defaults |
| Folder | Only show notes in this folder (and its subfolders) |
| Required property | Only show notes with this property, e.g. `projects` or `type: project` |
| Start / End date property | Which properties hold the dates (default `startDate` / `endDate`) |
| Project property | Which property to filter projects by; empty = no project filter |
| Statuses | Statuses always offered in the right-click menu, in your order |
| Color bars by status | Off: theme accent color. On: pick a color per status |

## Installation

Settings → Community plugins → Browse → search for "Giganttix".

## Limitations

- Desktop only for now.
- Tasks dated more than 10 years from today are not shown.

## Development

```bash
npm install
npm test
npm run build
```

Pushing a tag that matches the version in `manifest.json` builds and publishes the release.

## Credits

Built with TypeScript and esbuild on [Frappe Gantt](https://github.com/frappe/gantt) (MIT). Developed with Claude (Anthropic).

## License

[MIT](LICENSE)
