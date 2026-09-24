// Pure planning maths: priority scoring, Eisenhower quadrants, free-time and auto-planning.

import { DateStr, diffDays } from "./dates";
import { ParsedTask, Priority, TimeBlock } from "./task";

export interface Interval {
  start: number; // minutes from midnight
  end: number;
}

export type Quadrant = "do" | "schedule" | "delegate" | "drop";

export const QUADRANT_LABEL: Record<Quadrant, string> = {
  do: "Do now — urgent & important",
  schedule: "Schedule — important, not urgent",
  delegate: "Delegate or batch — urgent, not important",
  drop: "Drop or defer — neither",
};

/** Days until the task bites: due date, else scheduled date. Negative = overdue. */
export function daysUntil(task: ParsedTask, today: DateStr): number | null {
  const d = task.due ?? task.scheduled;
  return d ? diffDays(d, today) : null;
}

export function isOverdue(task: ParsedTask, today: DateStr): boolean {
  return task.status === "open" && !!task.due && task.due < today;
}

/**
 * Higher is more pressing. Priority dominates; urgency breaks ties and can lift a
 * normal task over a neglected high one once it is overdue.
 */
export function score(task: ParsedTask, today: DateStr): number {
  let s = task.priority * 10;
  const due = task.due ? diffDays(task.due, today) : null;
  if (due != null) {
    if (due < 0) s += 30 + Math.min(-due, 10);
    else if (due === 0) s += 25;
    else if (due === 1) s += 15;
    else if (due <= 7) s += 8 - due / 2;
  }
  if (task.scheduled && task.scheduled <= today) s += 5;
  return s;
}

export function quadrant(task: ParsedTask, today: DateStr, urgentWithinDays: number): Quadrant {
  const important = task.priority >= Priority.High;
  const d = task.due ? diffDays(task.due, today) : null;
  const urgent = d != null && d <= urgentWithinDays;
  if (important && urgent) return "do";
  if (important) return "schedule";
  if (urgent) return "delegate";
  return "drop";
}

export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = list.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

export function freeSlots(busy: Interval[], dayStart: number, dayEnd: number, minLength = 1): Interval[] {
  const out: Interval[] = [];
  let cursor = dayStart;
  for (const b of mergeIntervals(busy)) {
    if (b.end <= dayStart) continue;
    if (b.start >= dayEnd) break;
    if (b.start - cursor >= minLength) out.push({ start: cursor, end: Math.min(b.start, dayEnd) });
    cursor = Math.max(cursor, b.end);
  }
  if (dayEnd - cursor >= minLength) out.push({ start: cursor, end: dayEnd });
  return out;
}

export const totalMinutes = (list: Interval[]) => mergeIntervals(list).reduce((n, i) => n + i.end - i.start, 0);

export interface PlanRequest<T> {
  item: T;
  minutes: number;
}

/**
 * Greedy first-fit: take requests in the given (priority) order and put each in the
 * earliest free slot that holds it, leaving `buffer` minutes after each block.
 * Start times snap up to `snap` minutes. Requests that fit nowhere are returned unplaced.
 */
export function autoPlan<T>(
  requests: PlanRequest<T>[],
  slots: Interval[],
  opts: { snap?: number; buffer?: number; notBefore?: number } = {}
): { placed: { item: T; block: TimeBlock }[]; unplaced: T[] } {
  const snap = opts.snap ?? 15;
  const buffer = opts.buffer ?? 0;
  const free = slots.map((s) => ({ ...s, start: Math.max(s.start, opts.notBefore ?? 0) })).filter((s) => s.end > s.start);
  const placed: { item: T; block: TimeBlock }[] = [];
  const unplaced: T[] = [];
  for (const r of requests) {
    let done = false;
    for (let i = 0; i < free.length && !done; i++) {
      const s = free[i];
      const start = Math.ceil(s.start / snap) * snap;
      if (start + r.minutes > s.end) continue;
      placed.push({ item: r.item, block: { start, end: start + r.minutes } });
      const after = start + r.minutes + buffer;
      const pieces: Interval[] = [];
      if (start - s.start >= snap) pieces.push({ start: s.start, end: start });
      if (s.end - after >= snap) pieces.push({ start: after, end: s.end });
      free.splice(i, 1, ...pieces);
      done = true;
    }
    if (!done) unplaced.push(r.item);
  }
  return { placed, unplaced };
}
