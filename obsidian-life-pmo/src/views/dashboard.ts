// Portfolio dashboard: projects by life area, the Eisenhower matrix, and a two-week agenda.

import { ItemView, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { addDays, dayLabel, formatDuration, localMidnight, today } from "../dates";
import { Quadrant, QUADRANT_LABEL, quadrant, totalMinutes } from "../scheduler";
import type LifePmoPlugin from "../main";
import type { Project } from "../store";
import { renderTaskRow } from "./common";
import { NewProjectModal, QuickAddModal } from "../modals";

export const DASHBOARD_VIEW = "life-pmo-dashboard";

type Tab = "portfolio" | "matrix" | "agenda";

export class DashboardView extends ItemView {
  private tab: Tab = "portfolio";
  private area = "All";

  constructor(leaf: WorkspaceLeaf, private plugin: LifePmoPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return DASHBOARD_VIEW;
  }
  getDisplayText(): string {
    return "Life PMO";
  }
  getIcon(): string {
    return "layout-dashboard";
  }

  async onOpen(): Promise<void> {
    this.registerEvent(this.plugin.store.on("updated", () => this.render()));
    this.registerEvent(this.plugin.calendar.on("updated", () => this.tab === "agenda" && this.render()));
    this.render();
  }

  render(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("life-pmo-dashboard");

    const head = root.createDiv({ cls: "life-pmo-header" });
    const tabs = head.createDiv({ cls: "life-pmo-tabs" });
    for (const [id, label] of [
      ["portfolio", "Portfolio"],
      ["matrix", "Priorities"],
      ["agenda", "Agenda"],
    ] as [Tab, string][]) {
      const b = tabs.createEl("button", { cls: `life-pmo-tab ${this.tab === id ? "is-active" : ""}`, text: label });
      b.addEventListener("click", () => {
        this.tab = id;
        this.render();
      });
    }
    const actions = head.createDiv({ cls: "life-pmo-actions" });
    const add = actions.createEl("button", { cls: "life-pmo-btn", attr: { "aria-label": "Add task" } });
    setIcon(add, "plus");
    add.addEventListener("click", () => new QuickAddModal(this.plugin).open());
    const proj = actions.createEl("button", { cls: "life-pmo-btn", text: "New project" });
    proj.addEventListener("click", () => new NewProjectModal(this.plugin).open());

    const body = root.createDiv({ cls: "life-pmo-body" });
    if (this.tab === "portfolio") this.renderPortfolio(body);
    else if (this.tab === "matrix") this.renderMatrix(body);
    else this.renderAgenda(body);
  }

  // ---- Portfolio ----

  private renderPortfolio(root: HTMLElement): void {
    const { store, settings } = this.plugin;
    const projects = Array.from(store.projects.values());
    const active = projects.filter((p) => p.status === "active");
    const areas = Array.from(new Set([...settings.areas, ...active.map((p) => p.area)]));

    const metrics = new Map(active.map((p) => [p.path, store.metrics(p, settings.stalledAfterDays)]));
    const count = (h: string) => Array.from(metrics.values()).filter((m) => m.health === h).length;
    const summary = root.createDiv({ cls: "life-pmo-stats" });
    const stat = (label: string, v: number, cls: string) => {
      const s = summary.createDiv({ cls: `life-pmo-stat ${cls}` });
      s.createDiv({ cls: "life-pmo-stat-value", text: String(v) });
      s.createDiv({ cls: "life-pmo-stat-label", text: label });
    };
    stat("on track", count("green"), "is-green");
    stat("at risk", count("amber"), "is-amber");
    stat("off track", count("red"), "is-red");
    stat("open tasks", store.open().length, "");

    const chips = root.createDiv({ cls: "life-pmo-filter" });
    for (const a of ["All", ...areas]) {
      const n = a === "All" ? active.length : active.filter((p) => p.area === a).length;
      const c = chips.createEl("button", { cls: `life-pmo-chip-btn ${this.area === a ? "is-active" : ""}`, text: `${a} ${n}` });
      c.addEventListener("click", () => {
        this.area = a;
        this.render();
      });
    }

    if (!active.length) {
      const empty = root.createDiv({ cls: "life-pmo-empty" });
      empty.createEl("p", { text: "No active projects yet." });
      empty.createEl("p", {
        text: "A project is any note with `type: project` in its frontmatter, or any note in your projects folder. Tasks inside it, or linking to it, roll up here.",
      });
      return;
    }

    for (const area of this.area === "All" ? areas : [this.area]) {
      const inArea = active.filter((p) => p.area === area);
      if (!inArea.length) continue;
      const section = root.createDiv({ cls: "life-pmo-area" });
      section.createEl("h3", { text: area });
      const grid = section.createDiv({ cls: "life-pmo-cards" });
      const order = { red: 0, amber: 1, green: 2, grey: 3 };
      inArea
        .sort((a, b) => order[metrics.get(a.path)!.health] - order[metrics.get(b.path)!.health] || a.name.localeCompare(b.name))
        .forEach((p) => this.renderProjectCard(grid, p));
    }

    const parked = projects.filter((p) => p.status === "on-hold" || p.status === "someday");
    if (parked.length) {
      const d = root.createEl("details", { cls: "life-pmo-parked" });
      d.createEl("summary", { text: `Parked · ${parked.length}` });
      for (const p of parked) {
        const row = d.createDiv({ cls: "life-pmo-parked-row" });
        row.createSpan({ text: p.name, cls: "life-pmo-link" }).addEventListener("click", () => this.openProject(p));
        row.createSpan({ cls: "life-pmo-chip", text: `${p.area} · ${p.status}` });
      }
    }
  }

  private renderProjectCard(parent: HTMLElement, p: Project): void {
    const m = this.plugin.store.metrics(p, this.plugin.settings.stalledAfterDays);
    const card = parent.createDiv({ cls: `life-pmo-card health-${m.health}` });
    const top = card.createDiv({ cls: "life-pmo-card-top" });
    top.createSpan({ cls: "life-pmo-dot" });
    top.createSpan({ cls: "life-pmo-card-title life-pmo-link", text: p.name }).addEventListener("click", () => this.openProject(p));
    if (p.due) top.createSpan({ cls: `life-pmo-chip ${p.due < today() ? "is-overdue" : ""}`, text: `target ${p.due}` });

    if (p.outcome) card.createDiv({ cls: "life-pmo-card-outcome", text: p.outcome });

    const prog = card.createDiv({ cls: "life-pmo-progress" });
    prog.createDiv({ cls: "life-pmo-progress-fill" }).style.width = `${Math.round(m.progress * 100)}%`;
    card.createDiv({
      cls: "life-pmo-card-meta",
      text: `${m.done}/${m.total} done${m.overdue ? ` · ${m.overdue} overdue` : ""}${m.lastCompleted ? ` · last win ${m.lastCompleted}` : ""}`,
    });
    if (m.reasons.length) card.createDiv({ cls: "life-pmo-card-reasons", text: m.reasons.join(" · ") });

    if (m.nextAction) {
      card.createDiv({ cls: "life-pmo-card-label", text: "Next action" });
      renderTaskRow(card, this.plugin, m.nextAction, { showProject: false });
    } else {
      const b = card.createEl("button", { cls: "life-pmo-btn", text: "Add next action" });
      b.addEventListener("click", () => new QuickAddModal(this.plugin, { projectPath: p.path }).open());
    }
  }

  private openProject(p: Project): void {
    const f = this.app.vault.getAbstractFileByPath(p.path);
    if (f instanceof TFile) void this.app.workspace.getLeaf(false).openFile(f);
  }

  // ---- Eisenhower matrix ----

  private renderMatrix(root: HTMLElement): void {
    const { store, settings } = this.plugin;
    const now = today();
    const buckets: Record<Quadrant, ReturnType<typeof store.open>> = { do: [], schedule: [], delegate: [], drop: [] };
    for (const t of store.ranked(store.open())) buckets[quadrant(t, now, settings.urgentWithinDays)].push(t);

    root.createDiv({
      cls: "life-pmo-hint",
      text: `Important = High priority or above. Urgent = due within ${settings.urgentWithinDays} days. Right-click a task to change its priority.`,
    });
    const grid = root.createDiv({ cls: "life-pmo-matrix" });
    for (const q of ["do", "schedule", "delegate", "drop"] as Quadrant[]) {
      const cell = grid.createDiv({ cls: `life-pmo-quadrant q-${q}` });
      cell.createEl("h4", { text: `${QUADRANT_LABEL[q]} · ${buckets[q].length}` });
      const list = cell.createDiv({ cls: "life-pmo-quadrant-list" });
      for (const t of buckets[q].slice(0, 15)) renderTaskRow(list, this.plugin, t);
      if (buckets[q].length > 15) list.createDiv({ cls: "life-pmo-hint", text: `+ ${buckets[q].length - 15} more` });
    }
  }

  // ---- Agenda ----

  private renderAgenda(root: HTMLElement): void {
    const { store, calendar, settings } = this.plugin;
    const start = settings.dayStartHour * 60;
    const end = settings.dayEndHour * 60;
    const open = store.open();
    const now = today();

    for (let i = 0; i < 14; i++) {
      const d = addDays(now, i);
      const events = calendar.eventsOn(d);
      const busy = calendar.busyOn(d).map((b) => ({ start: Math.max(b.start, start), end: Math.min(b.end, end) }));
      const meetings = totalMinutes(busy);
      const due = open.filter((t) => t.due === d);
      const planned = open.filter((t) => t.scheduled === d && t.due !== d);
      if (!events.length && !due.length && !planned.length && i > 1) continue;

      const day = root.createDiv({ cls: "life-pmo-agenda-day" });
      const h = day.createDiv({ cls: "life-pmo-agenda-head" });
      h.createSpan({ cls: "life-pmo-link life-pmo-agenda-date", text: i === 0 ? "Today" : i === 1 ? "Tomorrow" : dayLabel(d) }).addEventListener(
        "click",
        () => void this.plugin.openPlanner(d)
      );
      const load = h.createDiv({ cls: "life-pmo-load", attr: { "aria-label": `${formatDuration(meetings)} of meetings` } });
      load.createDiv({ cls: "life-pmo-load-fill" }).style.width = `${Math.min(100, (meetings / Math.max(1, end - start)) * 100)}%`;
      h.createSpan({ cls: "life-pmo-chip", text: `${formatDuration(meetings)} meetings` });

      if (events.length) {
        const ev = day.createDiv({ cls: "life-pmo-agenda-events" });
        const base = localMidnight(d);
        for (const e of events) {
          const row = ev.createDiv({ cls: `life-pmo-agenda-event busy-${e.busy}` });
          if (e.color) row.style.setProperty("--event-color", e.color);
          const t = e.allDay
            ? "all day"
            : new Date(e.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
              (e.start < base ? " (cont.)" : "");
          row.createSpan({ cls: "life-pmo-agenda-time", text: t });
          row.createSpan({ text: e.title });
        }
      }
      for (const t of store.ranked([...due, ...planned])) renderTaskRow(day, this.plugin, t);
    }
  }
}
