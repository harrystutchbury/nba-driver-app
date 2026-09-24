// Generates a weekly review note: what shipped, what slipped, portfolio health and next week's load.

import { TFile } from "obsidian";
import { DateStr, addDays, dayLabel, diffDays, formatDuration, isoWeek, startOfWeek, today } from "./dates";
import { freeSlots, isOverdue, totalMinutes } from "./scheduler";
import { ensureFile } from "./modals";
import type LifePmoPlugin from "./main";
import type { Task } from "./store";

const HEALTH_ICON = { green: "🟢", amber: "🟠", red: "🔴", grey: "⚪" } as const;

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const link = (t: Task) => `[[${t.path.replace(/\.md$/, "")}|${cell(t.project?.name ?? t.path.split("/").pop()!.replace(/\.md$/, ""))}]]`;
const bullet = (t: Task, extra = "") => `- ${cell(t.text)} — ${link(t)}${extra}`;

export async function writeWeeklyReview(plugin: LifePmoPlugin, anchor: DateStr = today()): Promise<TFile> {
  const { store, calendar, settings } = plugin;
  const now = today();
  const weekStart = startOfWeek(anchor);
  const weekEnd = addDays(weekStart, 6);
  const nextStart = addDays(weekStart, 7);
  const { year, week } = isoWeek(weekStart);
  const title = `${year}-W${String(week).padStart(2, "0")}`;

  const all = store.all();
  const completed = all.filter((t) => t.status === "done" && t.done && t.done >= weekStart && t.done <= weekEnd);
  const open = store.open();
  const overdue = store.ranked(open.filter((t) => isOverdue(t, now)));
  const nextWeek = store.ranked(
    open.filter((t) => {
      const d = t.due ?? t.scheduled;
      return !!d && d >= nextStart && d <= addDays(nextStart, 6);
    })
  );

  const dayStart = settings.dayStartHour * 60;
  const dayEnd = settings.dayEndHour * 60;
  const load = (d: DateStr) => {
    const busy = calendar.busyOn(d);
    const planned = store.blockedOn(d).filter((t) => t.status === "open").map((t) => t.block!);
    const meetings = totalMinutes(busy.map((b) => ({ start: Math.max(b.start, dayStart), end: Math.min(b.end, dayEnd) })));
    const free = totalMinutes(freeSlots([...busy, ...planned], dayStart, dayEnd, settings.minFocusBlock));
    return { meetings, planned: totalMinutes(planned), free };
  };
  const thisWeekMeetings = Array.from({ length: 7 }, (_, i) => load(addDays(weekStart, i)).meetings).reduce((a, b) => a + b, 0);

  const projects = Array.from(store.projects.values()).filter((p) => p.status === "active");
  const withMetrics = projects
    .map((p) => ({ p, m: store.metrics(p, settings.stalledAfterDays, now) }))
    .sort((a, b) => a.p.area.localeCompare(b.p.area) || a.p.name.localeCompare(b.p.name));
  const attention = withMetrics.filter((x) => x.m.health === "red" || x.m.health === "amber");

  const out: string[] = [];
  out.push("---", "type: weekly-review", `week: ${title}`, `start: ${weekStart}`, `end: ${weekEnd}`, `generated: ${now}`, "---", "");
  out.push(`# Weekly review ${title}`, "", `_${dayLabel(weekStart)} – ${dayLabel(weekEnd)}_`, "");

  out.push("## Scorecard", "");
  out.push("| Measure | Value |", "|---|---|");
  out.push(`| Tasks completed | ${completed.length} |`);
  out.push(`| Overdue now | ${overdue.length} |`);
  out.push(`| Active projects | ${projects.length} (${attention.length} need attention) |`);
  out.push(`| Time in meetings this week | ${formatDuration(thisWeekMeetings)} |`);
  out.push("");

  out.push("## Shipped", "");
  if (!completed.length) out.push("_Nothing marked done this week._");
  const byProject = new Map<string, Task[]>();
  for (const t of completed) {
    const k = t.project?.name ?? "No project";
    byProject.set(k, [...(byProject.get(k) ?? []), t]);
  }
  for (const [name, list] of byProject) {
    out.push(`**${name}**`);
    for (const t of list) out.push(`- ${cell(t.text)}`);
  }
  out.push("");

  out.push("## Slipped", "");
  if (!overdue.length) out.push("_Nothing overdue._");
  for (const t of overdue) out.push(bullet(t, ` · due ${t.due} (${diffDays(now, t.due!)}d late)`));
  out.push("", "> Reschedule, delegate or delete each of these. A task overdue twice is a wish, not a plan.", "");

  out.push("## Portfolio health", "");
  if (!withMetrics.length) out.push("_No active projects. Create one with “Life PMO: New project”._");
  else {
    out.push("| | Project | Area | Progress | Open | Last progress | Next action |", "|---|---|---|---|---|---|---|");
    for (const { p, m } of withMetrics) {
      out.push(
        `| ${HEALTH_ICON[m.health]} | [[${p.path.replace(/\.md$/, "")}\\|${cell(p.name)}]] | ${cell(p.area)} | ${Math.round(
          m.progress * 100
        )}% (${m.done}/${m.total}) | ${m.open} | ${m.lastCompleted ?? "—"} | ${m.nextAction ? cell(m.nextAction.text) : "**none**"} |`
      );
    }
  }
  out.push("");
  if (attention.length) {
    out.push("### Needs attention", "");
    for (const { p, m } of attention) out.push(`- ${HEALTH_ICON[m.health]} **${p.name}** — ${m.reasons.join("; ")}`);
    out.push("");
  }

  out.push("## Next week", "");
  out.push("| Day | Meetings | Planned | Free focus | Due |", "|---|---|---|---|---|");
  for (let i = 0; i < 7; i++) {
    const d = addDays(nextStart, i);
    const l = load(d);
    const due = open.filter((t) => t.due === d).length;
    out.push(`| ${dayLabel(d)} | ${formatDuration(l.meetings)} | ${formatDuration(l.planned)} | ${formatDuration(l.free)} | ${due || ""} |`);
  }
  out.push("");
  out.push("### Top priorities", "");
  const top = (nextWeek.length ? nextWeek : store.ranked(open)).slice(0, 7);
  if (!top.length) out.push("_Nothing queued._");
  for (const t of top) out.push(bullet(t, t.due ? ` · due ${t.due}` : ""));
  out.push("");

  out.push("## Reflection", "", "**What went well?**", "- ", "", "**What got in the way?**", "- ", "", "**Three commitments for next week**", "1. ", "2. ", "3. ", "");

  const path = `${settings.reviewsFolder}/${title}.md`;
  const file = await ensureFile(plugin.app, path, "");
  const existing = await plugin.app.vault.read(file);
  // Keep any reflection already written if the review is regenerated.
  const keep = existing.indexOf("## Reflection");
  const content = out.join("\n");
  await plugin.app.vault.modify(file, keep >= 0 ? content.slice(0, content.indexOf("## Reflection")) + existing.slice(keep) : content);
  return file;
}
