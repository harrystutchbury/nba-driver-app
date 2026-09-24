import { Notice, Plugin, TFile, WorkspaceLeaf } from "obsidian";
import { CalendarService } from "./calendar";
import { DateStr, today } from "./dates";
import { NewProjectModal, QuickAddModal } from "./modals";
import { writeWeeklyReview } from "./review";
import { DEFAULT_SETTINGS, LifePmoSettingTab, LifePmoSettings } from "./settings";
import { TaskStore } from "./store";
import { DASHBOARD_VIEW, DashboardView } from "./views/dashboard";
import { PLANNER_VIEW, PlannerView } from "./views/planner";

export default class LifePmoPlugin extends Plugin {
  settings!: LifePmoSettings;
  store!: TaskStore;
  calendar!: CalendarService;
  private refreshTimer?: number;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.store = new TaskStore(this.app, () => this.settings);
    this.calendar = new CalendarService(this, () => this.settings);

    this.registerView(PLANNER_VIEW, (leaf) => new PlannerView(leaf, this));
    this.registerView(DASHBOARD_VIEW, (leaf) => new DashboardView(leaf, this));
    this.addSettingTab(new LifePmoSettingTab(this.app, this));

    this.addRibbonIcon("calendar-clock", "Life PMO: day planner", () => void this.openPlanner());
    this.addRibbonIcon("layout-dashboard", "Life PMO: portfolio", () => void this.openView(DASHBOARD_VIEW));

    this.addCommand({ id: "open-planner", name: "Open day planner", callback: () => void this.openPlanner() });
    this.addCommand({ id: "open-dashboard", name: "Open portfolio dashboard", callback: () => void this.openView(DASHBOARD_VIEW) });
    this.addCommand({ id: "add-task", name: "Add task", callback: () => new QuickAddModal(this).open() });
    this.addCommand({ id: "new-project", name: "New project", callback: () => new NewProjectModal(this).open() });
    this.addCommand({
      id: "auto-plan-today",
      name: "Auto-plan today",
      callback: async () => {
        const view = await this.openPlanner(today());
        await view?.autoPlan();
      },
    });
    this.addCommand({
      id: "weekly-review",
      name: "Generate weekly review",
      callback: async () => {
        const file = await writeWeeklyReview(this);
        await this.app.workspace.getLeaf(false).openFile(file);
      },
    });
    this.addCommand({
      id: "refresh-calendars",
      name: "Refresh Outlook calendars",
      callback: async () => new Notice(await this.calendar.refresh(true)),
    });

    this.registerEvent(this.app.metadataCache.on("changed", (file, data) => this.store.onChanged(file, data)));
    this.registerEvent(this.app.vault.on("delete", (file) => this.store.onDeleted(file.path)));
    this.registerEvent(
      this.app.vault.on("rename", async (file, oldPath) => {
        this.store.onDeleted(oldPath);
        if (file instanceof TFile && file.extension === "md") this.store.onChanged(file, await this.app.vault.cachedRead(file));
      })
    );

    this.app.workspace.onLayoutReady(async () => {
      await this.store.rebuild();
      // The metadata cache may still be warming up on a cold start; index again once it settles.
      const ref = this.app.metadataCache.on("resolved", () => {
        this.app.metadataCache.offref(ref);
        void this.store.rebuild();
      });
      this.registerEvent(ref);
      await this.calendar.loadCache();
      const msg = await this.calendar.refresh();
      if (msg) new Notice(`Life PMO: ${msg}`);
      this.scheduleRefresh();
    });
  }

  onunload(): void {
    if (this.refreshTimer) window.clearInterval(this.refreshTimer);
  }

  scheduleRefresh(): void {
    if (this.refreshTimer) window.clearInterval(this.refreshTimer);
    this.refreshTimer = window.setInterval(() => void this.calendar.refresh(), this.settings.refreshMinutes * 60 * 1000);
    this.registerInterval(this.refreshTimer);
  }

  async openView(type: string): Promise<WorkspaceLeaf> {
    const existing = this.app.workspace.getLeavesOfType(type)[0];
    const leaf = existing ?? this.app.workspace.getLeaf("tab");
    if (!existing) await leaf.setViewState({ type, active: true });
    this.app.workspace.revealLeaf(leaf);
    return leaf;
  }

  async openPlanner(day?: DateStr): Promise<PlannerView | undefined> {
    const leaf = await this.openView(PLANNER_VIEW);
    const view = leaf.view instanceof PlannerView ? leaf.view : undefined;
    if (view && day) view.setDay(day);
    return view;
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign(structuredClone(DEFAULT_SETTINGS), await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
