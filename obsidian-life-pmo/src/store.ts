// In-memory index of every task and project in the vault, kept current from metadata events.

import { App, Events, TFile, debounce, normalizePath } from "obsidian";
import { DateStr, diffDays, today as todayStr } from "./dates";
import { ParsedTask, parseTask } from "./task";
import { isOverdue, score } from "./scheduler";
import type { LifePmoSettings } from "./settings";

export interface Task extends ParsedTask {
  id: string; // path:line
  path: string;
  line: number;
  project?: Project;
}

export type ProjectStatus = "active" | "on-hold" | "someday" | "done" | "cancelled";

export interface Project {
  path: string;
  name: string;
  area: string;
  status: ProjectStatus;
  due?: DateStr;
  outcome?: string;
  priority: number;
  tasks: Task[];
}

export type Health = "green" | "amber" | "red" | "grey";

export interface ProjectMetrics {
  total: number;
  done: number;
  open: number;
  overdue: number;
  progress: number; // 0..1
  lastCompleted?: DateStr;
  nextAction?: Task;
  stalled: boolean;
  health: Health;
  reasons: string[];
}

const STATUSES: ProjectStatus[] = ["active", "on-hold", "someday", "done", "cancelled"];

const stripLink = (v: unknown) =>
  typeof v === "string" ? v.replace(/^\[\[|\]\]$/g, "").split("|")[0].trim() : undefined;

export class TaskStore extends Events {
  private byFile = new Map<string, Task[]>();
  projects = new Map<string, Project>();
  private notify = debounce(() => this.trigger("updated"), 250, true);

  constructor(private app: App, private settings: () => LifePmoSettings) {
    super();
  }

  // ---- Indexing ----

  private excluded(path: string): boolean {
    return this.settings().excludeFolders.some((f) => path === f || path.startsWith(normalizePath(f) + "/"));
  }

  async rebuild(): Promise<void> {
    this.byFile.clear();
    this.projects.clear();
    const files = this.app.vault.getMarkdownFiles().filter((f) => !this.excluded(f.path));
    for (const f of files) this.readProject(f);
    await Promise.all(files.map(async (f) => this.indexContent(f, await this.app.vault.cachedRead(f))));
    this.link();
    this.notify();
  }

  onChanged(file: TFile, data: string): void {
    if (this.excluded(file.path)) return;
    this.readProject(file);
    this.indexContent(file, data);
    this.link();
    this.notify();
  }

  onDeleted(path: string): void {
    this.byFile.delete(path);
    this.projects.delete(path);
    this.link();
    this.notify();
  }

  private readProject(file: TFile): void {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const s = this.settings();
    const inFolder = s.projectsFolder && file.path.startsWith(normalizePath(s.projectsFolder) + "/");
    const typed = typeof fm?.type === "string" && fm.type.toLowerCase() === "project";
    if (!typed && !(inFolder && fm)) {
      this.projects.delete(file.path);
      return;
    }
    const status = String(fm?.status ?? "active").toLowerCase() as ProjectStatus;
    this.projects.set(file.path, {
      path: file.path,
      name: file.basename,
      area: stripLink(fm?.area) || "Unassigned",
      status: STATUSES.includes(status) ? status : "active",
      due: typeof fm?.due === "string" ? fm.due.slice(0, 10) : undefined,
      outcome: typeof fm?.outcome === "string" ? fm.outcome : undefined,
      priority: Number(fm?.priority ?? 0) || 0,
      tasks: [],
    });
  }

  private indexContent(file: TFile, data: string): void {
    const lines = data.split("\n");
    const cache = this.app.metadataCache.getFileCache(file);
    const lineNumbers = cache?.listItems
      ? cache.listItems.filter((li) => li.task !== undefined).map((li) => li.position.start.line)
      : lines.map((_, i) => i);
    const tasks: Task[] = [];
    for (const n of lineNumbers) {
      const parsed = lines[n] !== undefined ? parseTask(lines[n]) : null;
      if (parsed) tasks.push({ ...parsed, id: `${file.path}:${n}`, path: file.path, line: n });
    }
    if (tasks.length) this.byFile.set(file.path, tasks);
    else this.byFile.delete(file.path);
  }

  /** Attach tasks to projects: by living in the project note, or by linking to it. */
  private link(): void {
    for (const p of this.projects.values()) p.tasks = [];
    for (const [path, tasks] of this.byFile) {
      const home = this.projects.get(path);
      for (const t of tasks) {
        let project = home;
        if (!project) {
          for (const l of t.links) {
            const dest = this.app.metadataCache.getFirstLinkpathDest(l, path);
            if (dest && this.projects.has(dest.path)) {
              project = this.projects.get(dest.path);
              break;
            }
          }
        }
        t.project = project;
        project?.tasks.push(t);
      }
    }
  }

  // ---- Queries ----

  all(): Task[] {
    return Array.from(this.byFile.values()).flat();
  }

  open(): Task[] {
    return this.all().filter((t) => t.status === "open" && !this.parked(t));
  }

  /** Tasks inside on-hold / someday / closed projects are parked and stay out of plans. */
  parked(t: Task): boolean {
    return !!t.project && t.project.status !== "active";
  }

  ranked(tasks: Task[], today = todayStr()): Task[] {
    return tasks
      .map((t) => ({ t, s: score(t, today) + (t.project?.priority ?? 0) }))
      .sort((a, b) => b.s - a.s || (a.t.due ?? "9").localeCompare(b.t.due ?? "9"))
      .map((x) => x.t);
  }

  /** Open tasks that belong on a given day's plan but aren't yet blocked into it. */
  candidatesFor(day: DateStr): Task[] {
    const now = todayStr();
    return this.ranked(
      this.open().filter((t) => {
        if (t.block && t.scheduled === day) return false;
        if (t.start && t.start > day) return false;
        if (t.scheduled && t.scheduled <= day) return true;
        if (t.due && t.due <= day) return true;
        return day === now && isOverdue(t, now);
      })
    );
  }

  blockedOn(day: DateStr): Task[] {
    return this.all().filter((t) => t.block && t.scheduled === day && t.status !== "cancelled");
  }

  metrics(p: Project, stalledAfter: number, today = todayStr()): ProjectMetrics {
    const done = p.tasks.filter((t) => t.status === "done");
    const open = p.tasks.filter((t) => t.status === "open");
    const overdue = open.filter((t) => isOverdue(t, today)).length;
    const lastCompleted = done.map((t) => t.done).filter((d): d is string => !!d).sort().pop();
    const nextAction = this.ranked(open, today)[0];
    const counted = done.length + open.length;
    const stalled =
      p.status === "active" &&
      open.length > 0 &&
      (!lastCompleted || diffDays(today, lastCompleted) > stalledAfter);

    const reasons: string[] = [];
    let health: Health = "green";
    if (p.status !== "active") health = "grey";
    else {
      if (overdue) reasons.push(`${overdue} overdue`);
      if (p.due && p.due < today && open.length) reasons.push("past target date");
      if (reasons.length) health = "red";
      if (stalled) reasons.push(lastCompleted ? `no progress since ${lastCompleted}` : "no progress recorded");
      if (!nextAction) reasons.push("no next action");
      if (health === "green" && reasons.length) health = "amber";
    }
    return {
      total: counted,
      done: done.length,
      open: open.length,
      overdue,
      progress: counted ? done.length / counted : 0,
      lastCompleted,
      nextAction,
      stalled,
      health,
      reasons,
    };
  }

  // ---- Mutation ----

  /**
   * Rewrites one task line. The line is located by position and verified against the
   * indexed text, falling back to a search, so edits made since indexing are never clobbered.
   */
  async update(task: Task, fn: (line: string) => string): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(task.path);
    if (!(file instanceof TFile)) return false;
    let ok = false;
    await this.app.vault.process(file, (data) => {
      const lines = data.split("\n");
      let i = lines[task.line] === task.raw ? task.line : lines.indexOf(task.raw);
      if (i < 0) return data;
      lines[i] = fn(lines[i]);
      ok = true;
      return lines.join("\n");
    });
    return ok;
  }
}
