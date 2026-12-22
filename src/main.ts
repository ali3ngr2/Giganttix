import { Plugin } from "obsidian";
import { GANTT_VIEW_TYPE, GanttView } from "./GanttView";
import { defaultSettings, type GiganttixSettings } from "./settings";
import { GiganttixSettingTab } from "./settingsTab";

export default class GiganttixPlugin extends Plugin {
  settings: GiganttixSettings = defaultSettings();

  async onload(): Promise<void> {
    Object.assign(this.settings, await this.loadData());

    this.registerView(GANTT_VIEW_TYPE, (leaf) => new GanttView(leaf, this));
    this.addSettingTab(new GiganttixSettingTab(this.app, this));
    this.addRibbonIcon("gantt-chart", "Open Giganttix", () => void this.openChart());
    this.addCommand({
      id: "open",
      name: "Open Gantt view",
      callback: () => void this.openChart(),
    });
    this.app.workspace.onLayoutReady(() => this.convertOldTabs());
  }

  /**
   * Tabs opened before 1.2.0 have a view type that no longer loads. A tab of
   * Task Gantt Board, which uses the same type, has another title.
   */
  private convertOldTabs(): void {
    const oldType = "task-gantt-view";
    for (const leaf of this.app.workspace.getLeavesOfType(oldType)) {
      if ([oldType, "Giganttix"].includes(leaf.getDisplayText())) {
        void leaf.setViewState({ type: GANTT_VIEW_TYPE });
      }
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(GANTT_VIEW_TYPE)) {
      if (leaf.view instanceof GanttView) leaf.view.refreshFromSettings();
    }
  }

  private async openChart(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(GANTT_VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: GANTT_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
  }
}
