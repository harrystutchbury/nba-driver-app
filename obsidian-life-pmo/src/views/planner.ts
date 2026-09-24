// Day planner: Outlook meetings and time-blocked tasks on one timeline, with a queue of
// tasks to drag in and an auto-planner that fills free time by priority.

import { ItemView, Notice, WorkspaceLeaf, setIcon } from "obsidian";
import { DateStr, addDays, dayLabel, formatDuration, localMidnight, minutesToHHMM, today } from "../dates";
import { autoPlan, freeSlots, Interval, totalMinutes } from "../scheduler";
import { setBlock, setStatus, TimeBlock } from "../task";
import type { CalEvent } from "../ics";
import type LifePmoPlugin from "../main";
import type { Task } from "../store";
import { displayText, openTask, renderTaskRow, taskMenu } from "./common";
import { QuickAddModal } from "../modals";

export const PLANNER_VIEW = "life-pmo-planner";
const PX_PER_MIN = 1;
const SNAP = 15;

type Item =
  | { kind: "event"; start: number; end: number; event: CalEvent }
  | { kind: "task"; start: number; end: number; task: Task };

export class PlannerView extends ItemView {
  day: DateStr = today();
  private showBacklog = false;
  private nowTimer?: number;

  constructor(leaf: WorkspaceLeaf, private plugin: LifePmoPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return PLANNER_VIEW;
  }
  getDisplayText(): string {
    return "Day planner";
  }
  getIcon(): string {
    return "calendar-clock";
  }

  async onOpen(): Promise<void> {
    this.registerEvent(this.plugin.store.on("updated", () => this.render()));
    this.registerEvent(this.plugin.calendar.on("updated", () => this.render()));
    this.nowTimer = window.setInterval(() => this.render(), 5 * 60 * 1000);
    this.render();
  }

  async onClose(): Promise<void> {
    if (this.nowTimer) window.clearInterval(this.nowTimer);
  }

  setDay(day: DateStr): void {
    this.day = day;
    this.render();
  }

  private get bounds() {
    const s = this.plugin.settings;
    return { start: s.dayStartHour * 60, end: Math.max(s.dayEndHour, s.dayStartHour + 1) * 60 };
  }

  private busy(): Interval[] {
    return this.plugin.calendar.busyOn(this.day);
  }

  private blocks(): Task[] {
    return this.plugin.store.blockedOn(this.day);
  }

  // ---- Rendering ----

  render(): void {
    const root = this.contentEl;
    const scroll = root.querySelector(".life-pmo-timeline-scroll")?.scrollTop;
    root.empty();
    root.addClass("life-pmo-planner");

    this.renderHeader(root);
    const main = root.createDiv({ cls: "life-pmo-planner-main" });
    const left = main.createDiv({ cls: "life-pmo-planner-day" });
    this.renderAllDay(left);
    this.renderTimeline(left);
    this.renderQueue(main.createDiv({ cls: "life-pmo-planner-queue" }));

    const sc = root.querySelector(".life-pmo-timeline-scroll");
    if (sc) {
      if (scroll != null) sc.scrollTop = scroll;
      else if (this.day === today()) {
        const now = new Date();
        sc.scrollTop = Math.max(0, (now.getHours() * 60 + now.getMinutes() - this.bounds.start - 90) * PX_PER_MIN);
      }
    }
  }

  private renderHeader(root: HTMLElement): void {
    const head = root.createDiv({ cls: "life-pmo-header" });
    const nav = head.createDiv({ cls: "life-pmo-nav" });
    const btn = (parent: HTMLElement, icon: string, label: string, fn: () => void, cls = "") => {
      const b = parent.createEl("button", { cls: `life-pmo-btn ${cls}`, attr: { "aria-label": label } });
      setIcon(b, icon);
      b.addEventListener("click", fn);
      return b;
    };
    btn(nav, "chevron-left", "Previous day", () => this.setDay(addDays(this.day, -1)));
    nav.createEl("button", { cls: "life-pmo-btn", text: "Today" }).addEventListener("click", () => this.setDay(today()));
    btn(nav, "chevron-right", "Next day", () => this.setDay(addDays(this.day, 1)));
    nav.createEl("h3", { text: dayLabel(this.day), cls: "life-pmo-title" });

    const actions = head.createDiv({ cls: "life-pmo-actions" });
    const auto = actions.createEl("button", { cls: "life-pmo-btn mod-cta", text: "Auto-plan" });
    auto.setAttr("aria-label", "Fill free time with the highest-priority unplanned tasks");
    auto.addEventListener("click", () => void this.autoPlan());
    btn(actions, "plus", "Add task", () => new QuickAddModal(this.plugin, { scheduled: this.day }).open());
    btn(actions, "refresh-cw", "Refresh calendars", async () => {
      const msg = await this.plugin.calendar.refresh(true);
      if (msg) new Notice(msg);
    });

    // Capacity bar: the honest answer to "can I fit this in?"
    const { start, end } = this.bounds;
    const busy = this.busy();
    const planned = this.blocks().filter((t) => t.status === "open").map((t) => t.block!);
    const clip = (i: Interval) => ({ start: Math.max(i.start, start), end: Math.min(i.end, end) });
    const meetings = totalMinutes(busy.map(clip));
    const plannedMin = totalMinutes(planned.map(clip));
    const free = totalMinutes(freeSlots([...busy, ...planned], start, end, this.plugin.settings.minFocusBlock));
    const queueMin = this.plugin.store
      .candidatesFor(this.day)
      .reduce((n, t) => n + (t.effort ?? this.plugin.settings.defaultEffort), 0);

    const stats = root.createDiv({ cls: "life-pmo-stats" });
    const stat = (label: string, v: string, cls = "") => {
      const s = stats.createDiv({ cls: `life-pmo-stat ${cls}` });
      s.createDiv({ cls: "life-pmo-stat-value", text: v });
      s.createDiv({ cls: "life-pmo-stat-label", text: label });
    };
    stat("meetings", formatDuration(meetings), "is-meetings");
    stat("planned", formatDuration(plannedMin), "is-planned");
    stat("free focus", formatDuration(free), "is-free");
    stat("still to place", formatDuration(queueMin), queueMin > free ? "is-over" : "");

    const total = end - start;
    const bar = root.createDiv({ cls: "life-pmo-capacity" });
    bar.createDiv({ cls: "seg is-meetings" }).style.width = `${(meetings / total) * 100}%`;
    bar.createDiv({ cls: "seg is-planned" }).style.width = `${(plannedMin / total) * 100}%`;
    if (queueMin > free) {
      root.createDiv({
        cls: "life-pmo-warning",
        text: `Over capacity by ${formatDuration(queueMin - free)}. Something on this list will not happen today — choose what.`,
      });
    }

    const cal = this.plugin.calendar;
    if (cal.lastError) root.createDiv({ cls: "life-pmo-warning", text: cal.lastError });
    else if (!this.plugin.settings.calendars.some((c) => c.enabled && c.url)) {
      root.createDiv({ cls: "life-pmo-hint", text: "Add your Outlook ICS link in settings to see meetings here." });
    }
  }

  private renderAllDay(parent: HTMLElement): void {
    const events = this.plugin.calendar.eventsOn(this.day).filter((e) => e.allDay);
    if (!events.length) return;
    const strip = parent.createDiv({ cls: "life-pmo-allday" });
    for (const e of events) {
      const chip = strip.createDiv({ cls: `life-pmo-allday-event busy-${e.busy}`, text: e.title });
      if (e.color) chip.style.setProperty("--event-color", e.color);
    }
  }

  private renderTimeline(parent: HTMLElement): void {
    const { start, end } = this.bounds;
    const scroll = parent.createDiv({ cls: "life-pmo-timeline-scroll" });
    const tl = scroll.createDiv({ cls: "life-pmo-timeline" });
    tl.style.height = `${(end - start) * PX_PER_MIN}px`;

    for (let m = start; m < end; m += 60) {
      const row = tl.createDiv({ cls: "life-pmo-hour" });
      row.style.top = `${(m - start) * PX_PER_MIN}px`;
      row.style.height = `${60 * PX_PER_MIN}px`;
      row.createSpan({ cls: "life-pmo-hour-label", text: minutesToHHMM(m) });
    }

    // Free slots are shaded so gaps are obvious at a glance.
    for (const f of freeSlots([...this.busy(), ...this.blocks().map((t) => t.block!)], start, end, this.plugin.settings.minFocusBlock)) {
      const el = tl.createDiv({ cls: "life-pmo-free" });
      el.style.top = `${(f.start - start) * PX_PER_MIN}px`;
      el.style.height = `${(f.end - f.start) * PX_PER_MIN}px`;
    }

    const base = localMidnight(this.day);
    const items: Item[] = [
      ...this.plugin.calendar
        .eventsOn(this.day)
        .filter((e) => !e.allDay)
        .map((e): Item => ({
          kind: "event",
          event: e,
          start: Math.max(0, Math.round((e.start - base) / 60000)),
          end: Math.min(1440, Math.max(Math.round((e.end - base) / 60000), Math.round((e.start - base) / 60000) + 15)),
        })),
      ...this.blocks().map((t): Item => ({ kind: "task", task: t, start: t.block!.start, end: t.block!.end })),
    ].filter((i) => i.end > start && i.start < end);

    for (const { item, col, cols } of layoutColumns(items)) {
      const el = tl.createDiv({ cls: "life-pmo-item" });
      const top = Math.max(item.start, start);
      el.style.top = `${(top - start) * PX_PER_MIN}px`;
      el.style.height = `${Math.max(18, (Math.min(item.end, end) - top) * PX_PER_MIN - 2)}px`;
      el.style.left = `calc(3.5em + (100% - 3.5em) * ${col / cols})`;
      el.style.width = `calc((100% - 3.5em) / ${cols} - 3px)`;
      if (item.kind === "event") this.renderEvent(el, item.event, item);
      else this.renderBlock(el, item.task);
    }

    if (this.day === today()) {
      const now = new Date();
      const m = now.getHours() * 60 + now.getMinutes();
      if (m >= start && m <= end) {
        const line = tl.createDiv({ cls: "life-pmo-now" });
        line.style.top = `${(m - start) * PX_PER_MIN}px`;
      }
    }

    tl.addEventListener("dragover", (e) => {
      e.preventDefault();
      tl.addClass("is-drop-target");
    });
    tl.addEventListener("dragleave", () => tl.removeClass("is-drop-target"));
    tl.addEventListener("drop", (e) => {
      e.preventDefault();
      tl.removeClass("is-drop-target");
      const id = e.dataTransfer?.getData("text/life-pmo-task");
      const offset = Number(e.dataTransfer?.getData("text/life-pmo-offset") || 0);
      const task = id ? this.plugin.store.all().find((t) => t.id === id) : undefined;
      if (!task) return;
      const y = e.clientY - tl.getBoundingClientRect().top;
      const minute = Math.round((start + y / PX_PER_MIN - offset) / SNAP) * SNAP;
      const len = task.block && task.scheduled === this.day ? task.block.end - task.block.start : task.effort ?? this.plugin.settings.defaultEffort;
      const s = Math.max(start, Math.min(minute, end - len));
      void this.place(task, { start: s, end: s + len });
    });
  }

  private renderEvent(el: HTMLElement, e: CalEvent, i: Item): void {
    el.addClass("is-event", `busy-${e.busy}`);
    if (e.color) el.style.setProperty("--event-color", e.color);
    el.createDiv({ cls: "life-pmo-item-title", text: e.title });
    const meta = `${minutesToHHMM(i.start)}–${minutesToHHMM(i.end)}${e.location ? ` · ${e.location}` : ""}`;
    el.createDiv({ cls: "life-pmo-item-meta", text: meta });
    el.setAttr("aria-label", `${e.title}\n${meta}\n${e.calendar}${e.busy !== "busy" ? ` · ${e.busy}` : ""}`);
  }

  private renderBlock(el: HTMLElement, t: Task): void {
    el.addClass("is-task", `prio-${t.priority}`);
    if (t.status !== "open") el.addClass("is-done");
    const head = el.createDiv({ cls: "life-pmo-item-title" });
    const cb = head.createEl("input", { type: "checkbox", cls: "task-list-item-checkbox" });
    cb.checked = t.status === "done";
    cb.addEventListener("click", (e) => {
      e.stopPropagation();
      void this.plugin.store.update(t, (l) => setStatus(l, t.status === "open" ? "done" : "open"));
    });
    head.createSpan({ text: displayText(t) });
    el.createDiv({
      cls: "life-pmo-item-meta",
      text: `${minutesToHHMM(t.block!.start)}–${minutesToHHMM(t.block!.end)}${t.project ? ` · ${t.project.name}` : ""}`,
    });

    el.draggable = true;
    el.addEventListener("dragstart", (e) => {
      const grab = (e.offsetY || 0) / PX_PER_MIN;
      e.dataTransfer?.setData("text/life-pmo-task", t.id);
      e.dataTransfer?.setData("text/life-pmo-offset", String(Math.round(grab)));
    });
    el.addEventListener("click", () => openTask(this.app, t));
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      taskMenu(this.plugin, t, e, (m) => {
        m.addSeparator();
        const resize = (d: number) => {
          const b = t.block!;
          if (b.end + d - b.start >= SNAP) void this.place(t, { start: b.start, end: b.end + d });
        };
        m.addItem((i) => i.setTitle("Extend 15 min").setIcon("chevrons-down").onClick(() => resize(15)));
        m.addItem((i) => i.setTitle("Shorten 15 min").setIcon("chevrons-up").onClick(() => resize(-15)));
        m.addItem((i) => i.setTitle("Push to tomorrow").setIcon("arrow-right").onClick(() => void this.plugin.store.update(t, (l) => setBlock(l, addDays(this.day, 1), null))));
        m.addItem((i) => i.setTitle("Unschedule").setIcon("calendar-x").onClick(() => void this.plugin.store.update(t, (l) => setBlock(l, null, null))));
      });
    });
  }

  private renderQueue(parent: HTMLElement): void {
    const store = this.plugin.store;
    const queue = store.candidatesFor(this.day);
    parent.createEl("h4", { text: `To plan · ${queue.length}` });
    parent.createDiv({ cls: "life-pmo-hint", text: "Drag onto the timeline. Right-click for options." });
    const list = parent.createDiv({ cls: "life-pmo-queue-list" });
    if (!queue.length) list.createDiv({ cls: "life-pmo-empty", text: "Nothing due or scheduled. Pull from the backlog?" });
    for (const t of queue) renderTaskRow(list, this.plugin, t, { draggable: true });

    // Dropping a block back here unschedules it but keeps the day.
    parent.addEventListener("dragover", (e) => e.preventDefault());
    parent.addEventListener("drop", (e) => {
      e.preventDefault();
      const id = e.dataTransfer?.getData("text/life-pmo-task");
      const t = id ? store.all().find((x) => x.id === id) : undefined;
      if (t?.block) void store.update(t, (l) => setBlock(l, this.day, null));
    });

    const toggle = parent.createEl("button", {
      cls: "life-pmo-btn life-pmo-backlog-toggle",
      text: this.showBacklog ? "Hide backlog" : "Show backlog",
    });
    toggle.addEventListener("click", () => {
      this.showBacklog = !this.showBacklog;
      this.render();
    });
    if (this.showBacklog) {
      const ids = new Set(queue.map((t) => t.id));
      const backlog = store.ranked(store.open().filter((t) => !ids.has(t.id) && !t.block)).slice(0, 40);
      const bl = parent.createDiv({ cls: "life-pmo-queue-list is-backlog" });
      for (const t of backlog) renderTaskRow(bl, this.plugin, t, { draggable: true });
    }
  }

  // ---- Actions ----

  private async place(t: Task, block: TimeBlock): Promise<void> {
    await this.plugin.store.update(t, (l) => setBlock(l, this.day, block));
  }

  async autoPlan(): Promise<void> {
    const s = this.plugin.settings;
    const { start, end } = this.bounds;
    const queue = this.plugin.store.candidatesFor(this.day);
    if (!queue.length) {
      new Notice("Nothing to plan for this day.");
      return;
    }
    const busy = [...this.busy(), ...this.blocks().filter((t) => t.status === "open").map((t) => t.block!)];
    const now = new Date();
    const notBefore = this.day === today() ? now.getHours() * 60 + now.getMinutes() : 0;
    const { placed, unplaced } = autoPlan(
      queue.map((t) => ({ item: t, minutes: t.effort ?? s.defaultEffort })),
      freeSlots(busy, start, end, s.minFocusBlock),
      { snap: SNAP, buffer: s.planBuffer, notBefore }
    );
    for (const p of placed) await this.place(p.item, p.block);
    const msg = [`Planned ${placed.length} task${placed.length === 1 ? "" : "s"}.`];
    if (unplaced.length) msg.push(`${unplaced.length} didn't fit: ${unplaced.slice(0, 3).map((t) => t.text).join(", ")}${unplaced.length > 3 ? "…" : ""}`);
    new Notice(msg.join(" "), 6000);
  }
}

/** Side-by-side columns for overlapping items, like any calendar app. */
function layoutColumns(items: Item[]): { item: Item; col: number; cols: number }[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: { item: Item; col: number; cols: number }[] = [];
  let cluster: { item: Item; col: number; cols: number }[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    for (const c of cluster) c.cols = colEnds.length;
    out.push(...cluster);
    cluster = [];
    colEnds = [];
  };
  for (const item of sorted) {
    if (item.start >= clusterEnd) flush();
    let col = colEnds.findIndex((e) => e <= item.start);
    if (col < 0) {
      col = colEnds.length;
      colEnds.push(item.end);
    } else colEnds[col] = item.end;
    cluster.push({ item, col, cols: 1 });
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  flush();
  return out;
}
