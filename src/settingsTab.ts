import {
  AbstractInputSuggest,
  PluginSettingTab,
  debounce,
  type App,
  type Setting,
  type SettingDefinitionItem,
} from "obsidian";
import type GiganttixPlugin from "./main";
import { ALL } from "./settings";
import { distinct, loadStatuses, loadTasks } from "./taskParser";

export class GiganttixSettingTab extends PluginSettingTab {
  /** Statuses that have a color picker. */
  private statuses: string[] = [];

  constructor(app: App, private plugin: GiganttixPlugin) {
    super(app, plugin);
    // Despite its docs, Obsidian asks for the definitions only once, at startup
    const check = debounce(() => {
      if (this.chartedStatuses().join("\n") !== this.statuses.join("\n")) this.update();
    }, 500, true);
    plugin.registerEvent(app.metadataCache.on("resolved", check));
    plugin.registerEvent(app.vault.on("delete", check));
  }

  private chartedStatuses(): string[] {
    return distinct(loadTasks(this.app, this.plugin.settings).map((task) => task.status));
  }

  /** Same as Obsidian's version, but open charts are refreshed too. */
  async setControlValue(key: string, value: unknown): Promise<void> {
    Object.assign(this.plugin.settings, { [key]: value });
    // The remembered project came from the previous property
    if (key === "projectProperty") this.plugin.settings.projectFilter = ALL;
    await this.save();
    if (key === "colorByStatus") this.update(); // shows or hides the pickers
  }

  private async save(): Promise<void> {
    await this.plugin.saveSettings();
    this.plugin.refreshViews();
  }

  /** Saves, then rebuilds the tab because its rows changed. */
  private saveRows(): void {
    void this.save();
    this.update();
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const s = this.plugin.settings;
    this.statuses = this.chartedStatuses();

    return [
      // ── Opening behavior (general — no heading, per the style guide) ──
      {
        name: "Default view",
        desc: "View mode the Gantt opens with.",
        control: {
          type: "dropdown",
          key: "defaultViewMode",
          options: { Day: "Day", Week: "Week", Month: "Month" },
        },
      },
      {
        name: "Default status filter",
        desc: "Status selected when the Gantt opens, matched case-insensitively. Leave empty to select the first available status.",
        control: {
          type: "text",
          key: "defaultStatus",
          placeholder: "e.g. In progress",
        },
      },
      {
        name: "Remember last used view and filters",
        desc: "On: reopening restores your last view mode and filters. Off: always open with the defaults above.",
        control: { type: "toggle", key: "rememberLast" },
      },

      // ── Task source ──
      {
        type: "group",
        heading: "Task source",
        items: [
          {
            name: "Folder",
            desc: "Only show notes from this folder (subfolders included). Leave empty to scan the whole vault.",
            control: {
              type: "folder",
              key: "sourceFolder",
              placeholder: "Whole vault",
            },
          },
          {
            name: "Required property",
            desc: 'Only show notes that have this property. Use "name: value" to also require a specific value.',
            control: {
              type: "text",
              key: "requiredProperty",
              placeholder: "e.g. Kind: Project",
            },
          },
          {
            name: "Start date property",
            desc: 'Property holding the task start date. Leave empty to use "startDate". Drags write dates back to this property.',
            control: {
              type: "text",
              key: "startProperty",
              placeholder: "startDate",
            },
          },
          {
            name: "End date property",
            desc: 'Property holding the task end date. Leave empty to use "endDate".',
            control: {
              type: "text",
              key: "endProperty",
              placeholder: "endDate",
            },
          },
          {
            name: "Project property",
            desc: "Property to filter projects by. When set, a project filter appears in the chart toolbar.",
            control: {
              type: "text",
              key: "projectProperty",
              placeholder: "e.g. project",
            },
          },
        ],
      },

      // ── Statuses ──
      {
        type: "list",
        heading: "Statuses",
        emptyState:
          "No statuses defined. Added statuses are always offered in the bar right-click menu, in this order.",
        addItem: {
          name: "Add status",
          action: () => {
            s.customStatuses.push("");
            this.saveRows();
          },
        },
        onReorder: (oldIndex: number, newIndex: number) => {
          const [moved] = s.customStatuses.splice(oldIndex, 1);
          s.customStatuses.splice(newIndex, 0, moved);
          this.saveRows();
        },
        onDelete: (index: number) => {
          s.customStatuses.splice(index, 1);
          this.saveRows();
        },
        items: s.customStatuses.map((value, i) => ({
          name: "",
          searchable: false,
          // No declarative control offers suggestions
          render: (setting: Setting) => {
            setting.addText((t) => {
              t.setPlaceholder("e.g. In progress").setValue(value);
              const suggest = new StatusSuggest(this.app, t.inputEl, () =>
                loadStatuses(this.app, s)
              );
              suggest.onSelect((v) => {
                t.setValue(v);
                suggest.close();
                s.customStatuses[i] = v;
                void this.save();
              });
              t.onChange((v) => {
                s.customStatuses[i] = v;
                void this.save();
              });
            });
          },
        })),
      },

      // ── Appearance ──
      {
        type: "group",
        heading: "Appearance",
        items: [
          {
            name: "Color bars by status",
            desc: "Off: all bars use your theme's accent color. On: pick a color per status below.",
            control: { type: "toggle", key: "colorByStatus" },
          },
          ...this.statuses.map((status) => ({
            name: status,
            visible: () => s.colorByStatus,
            render: (setting: Setting) => {
              const key = status.toLowerCase();
              setting
                .addColorPicker((cp) =>
                  cp
                    .setValue(s.statusColors[key] ?? "#999999")
                    .onChange((v) => {
                      s.statusColors[key] = v;
                      void this.save();
                    })
                )
                .addExtraButton((b) =>
                  b
                    .setIcon("rotate-ccw")
                    .setTooltip("Reset to theme accent color")
                    .onClick(() => {
                      delete s.statusColors[key];
                      this.saveRows();
                    })
                );
            },
          })),
        ],
      },
    ];
  }
}

/** Suggests the statuses already used in the vault. */
class StatusSuggest extends AbstractInputSuggest<string> {
  constructor(
    app: App,
    inputEl: HTMLInputElement,
    private readonly source: () => string[]
  ) {
    super(app, inputEl);
  }

  protected getSuggestions(query: string): string[] {
    const q = query.toLowerCase();
    return this.source().filter((s) => s.toLowerCase().includes(q));
  }

  renderSuggestion(value: string, el: HTMLElement): void {
    el.setText(value);
  }
}
