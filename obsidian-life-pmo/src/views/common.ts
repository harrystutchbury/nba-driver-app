import { App, Menu, TFile } from "obsidian";
import { diffDays, formatDuration, today } from "../dates";
import { Priority, PRIORITY_LABEL, setPriority, setStatus } from "../task";
import type LifePmoPlugin from "../main";
import type { Task } from "../store";

export async function openTask(app: App, t: { path: string; line: number }): Promise<void> {
  const file = app.vault.getAbstractFileByPath(t.path);
  if (file instanceof TFile) await app.workspace.getLeaf(false).openFile(file, { eState: { line: t.line } });
}

export function displayText(t: Task): string {
  return t.text.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, "$1");
}

export function dueChip(el: HTMLElement, t: Task): void {
  if (!t.due) return;
  const d = diffDays(t.due, today());
  const label = d < 0 ? `${-d}d overdue` : d === 0 ? "due today" : d === 1 ? "due tomorrow" : d < 7 ? `due in ${d}d` : `due ${t.due}`;
  el.createSpan({ cls: `life-pmo-chip ${d < 0 ? "is-overdue" : d <= 1 ? "is-soon" : ""}`, text: label });
}

export function taskMenu(plugin: LifePmoPlugin, t: Task, e: MouseEvent, extra?: (m: Menu) => void): void {
  const menu = new Menu();
  menu.addItem((i) => i.setTitle("Open in note").setIcon("file-text").onClick(() => openTask(plugin.app, t)));
  menu.addSeparator();
  for (const p of [Priority.Highest, Priority.High, Priority.Medium, Priority.Normal, Priority.Low]) {
    menu.addItem((i) =>
      i
        .setTitle(`Priority: ${PRIORITY_LABEL[p]}`)
        .setChecked(t.priority === p)
        .onClick(() => plugin.store.update(t, (l) => setPriority(l, p)))
    );
  }
  menu.addSeparator();
  menu.addItem((i) => i.setTitle("Cancel task").setIcon("x").onClick(() => plugin.store.update(t, (l) => setStatus(l, "cancelled"))));
  extra?.(menu);
  menu.showAtMouseEvent(e);
}

export function renderTaskRow(
  parent: HTMLElement,
  plugin: LifePmoPlugin,
  t: Task,
  opts: { showProject?: boolean; draggable?: boolean } = {}
): HTMLElement {
  const row = parent.createDiv({ cls: `life-pmo-task prio-${t.priority}` });
  if (t.status !== "open") row.addClass("is-done");

  const cb = row.createEl("input", { type: "checkbox", cls: "task-list-item-checkbox" });
  cb.checked = t.status === "done";
  cb.addEventListener("click", (e) => {
    e.stopPropagation();
    void plugin.store.update(t, (l) => setStatus(l, t.status === "open" ? "done" : "open"));
  });

  const body = row.createDiv({ cls: "life-pmo-task-body" });
  body.createDiv({ cls: "life-pmo-task-text", text: displayText(t) });
  const meta = body.createDiv({ cls: "life-pmo-task-meta" });
  if (opts.showProject !== false && t.project) meta.createSpan({ cls: "life-pmo-chip is-project", text: t.project.name });
  dueChip(meta, t);
  if (t.effort) meta.createSpan({ cls: "life-pmo-chip", text: formatDuration(t.effort) });

  body.addEventListener("click", () => openTask(plugin.app, t));
  row.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    taskMenu(plugin, t, e);
  });

  if (opts.draggable) {
    row.draggable = true;
    row.addEventListener("dragstart", (e) => {
      e.dataTransfer?.setData("text/life-pmo-task", t.id);
      e.dataTransfer!.effectAllowed = "move";
      row.addClass("is-dragging");
    });
    row.addEventListener("dragend", () => row.removeClass("is-dragging"));
  }
  return row;
}
