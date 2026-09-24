// Task line grammar. Compatible with the Obsidian Tasks plugin's emoji fields, plus two
// Dataview-style inline fields for effort and time blocks:
//
//   - [ ] Draft budget [[Home Renovation]] 🔼 ⏳ 2026-09-25 📅 2026-09-30 [effort:: 45m] [block:: 09:00-09:45]
//
// A block's date is the task's scheduled (⏳) date.

import { DateStr, hhmmToMinutes, minutesToHHMM, today as todayStr } from "./dates";

export enum Priority {
  Lowest = 0,
  Low = 1,
  Normal = 2,
  Medium = 3,
  High = 4,
  Highest = 5,
}

export const PRIORITY_EMOJI: Record<Priority, string> = {
  [Priority.Lowest]: "⏬",
  [Priority.Low]: "🔽",
  [Priority.Normal]: "",
  [Priority.Medium]: "🔼",
  [Priority.High]: "⏫",
  [Priority.Highest]: "🔺",
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  [Priority.Lowest]: "Lowest",
  [Priority.Low]: "Low",
  [Priority.Normal]: "Normal",
  [Priority.Medium]: "Medium",
  [Priority.High]: "High",
  [Priority.Highest]: "Highest",
};

export type TaskStatus = "open" | "done" | "cancelled";

export interface TimeBlock {
  start: number; // minutes from midnight
  end: number;
}

export interface ParsedTask {
  raw: string;
  text: string; // description with metadata stripped
  status: TaskStatus;
  priority: Priority;
  due?: DateStr;
  scheduled?: DateStr;
  start?: DateStr;
  done?: DateStr;
  effort?: number; // minutes
  block?: TimeBlock;
  tags: string[];
  links: string[];
}

const TASK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)(.)(\]\s?)(.*)$/;
const DATE = "(\\d{4}-\\d{2}-\\d{2})";
const FIELD_RE = {
  due: new RegExp(`📅\\s*${DATE}`),
  scheduled: new RegExp(`⏳\\s*${DATE}`),
  start: new RegExp(`🛫\\s*${DATE}`),
  done: new RegExp(`✅\\s*${DATE}`),
};
const INLINE_RE = (key: string) => new RegExp(`\\[${key}::\\s*([^\\]]*)\\]`, "i");

export function isTaskLine(line: string): boolean {
  return TASK_RE.test(line);
}

export function parseEffort(s: string): number | undefined {
  const re = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)/gi;
  let total = 0;
  let matched = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    matched = true;
    total += m[2].toLowerCase().startsWith("h") ? Number(m[1]) * 60 : Number(m[1]);
  }
  if (!matched && /^\d+$/.test(s.trim())) return Number(s.trim());
  return matched ? Math.round(total) : undefined;
}

export function formatEffort(min: number): string {
  if (min % 60 === 0) return `${min / 60}h`;
  if (min > 60) return `${Math.floor(min / 60)}h${min % 60}m`;
  return `${min}m`;
}

export function parseBlock(s: string): TimeBlock | undefined {
  const [a, b] = s.split("-").map((x) => hhmmToMinutes(x ?? ""));
  if (a == null || b == null || b <= a) return undefined;
  return { start: a, end: b };
}

export function parseTask(line: string): ParsedTask | null {
  const m = TASK_RE.exec(line);
  if (!m) return null;
  const mark = m[2];
  const body = m[4];
  const status: TaskStatus = mark === " " ? "open" : mark === "-" ? "cancelled" : "done";

  let priority = Priority.Normal;
  for (const [p, emoji] of Object.entries(PRIORITY_EMOJI)) {
    if (emoji && body.includes(emoji)) {
      priority = Number(p) as Priority;
      break;
    }
  }

  const get = (re: RegExp) => re.exec(body)?.[1];
  const effortRaw = get(INLINE_RE("effort"));
  const blockRaw = get(INLINE_RE("block"));

  const tags = Array.from(body.matchAll(/(?:^|\s)#([\w/-]+)/g), (x) => x[1]);
  const links = Array.from(body.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g), (x) => x[1].trim());

  const text = body
    .replace(/[📅⏳🛫✅➕]\s*\d{4}-\d{2}-\d{2}/gu, "")
    .replace(/[⏬🔽🔼⏫🔺]/gu, "")
    .replace(/🔁[^📅⏳🛫✅➕⏬🔽🔼⏫🔺\[]*/gu, "")
    .replace(/\[\w+::[^\]]*\]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    raw: line,
    text,
    status,
    priority,
    due: get(FIELD_RE.due),
    scheduled: get(FIELD_RE.scheduled),
    start: get(FIELD_RE.start),
    done: get(FIELD_RE.done),
    effort: effortRaw ? parseEffort(effortRaw) : undefined,
    block: blockRaw ? parseBlock(blockRaw) : undefined,
    tags,
    links,
  };
}

// ---- Line mutation -------------------------------------------------------------------

function setOrStrip(line: string, re: RegExp, token: string | null): string {
  if (re.test(line)) {
    line = line.replace(re, token ?? "");
  } else if (token) {
    line = `${line.trimEnd()} ${token}`;
  }
  return line.replace(/\s{2,}/g, " ").trimEnd();
}

export function setDue(line: string, date: DateStr | null): string {
  return setOrStrip(line, FIELD_RE.due, date ? `📅 ${date}` : null);
}

export function setScheduled(line: string, date: DateStr | null): string {
  return setOrStrip(line, FIELD_RE.scheduled, date ? `⏳ ${date}` : null);
}

export function setEffort(line: string, min: number | null): string {
  return setOrStrip(line, INLINE_RE("effort"), min ? `[effort:: ${formatEffort(min)}]` : null);
}

export function setBlock(line: string, date: DateStr | null, block: TimeBlock | null): string {
  line = setOrStrip(
    line,
    INLINE_RE("block"),
    block ? `[block:: ${minutesToHHMM(block.start)}-${minutesToHHMM(block.end)}]` : null
  );
  return date ? setScheduled(line, date) : line;
}

export function setPriority(line: string, p: Priority): string {
  const m = TASK_RE.exec(line);
  if (!m) return line;
  let body = m[4].replace(/\s*[⏬🔽🔼⏫🔺]/gu, "");
  const emoji = PRIORITY_EMOJI[p];
  if (emoji) body = `${body.trimEnd()} ${emoji}`;
  return m[1] + m[2] + m[3] + body;
}

export function setStatus(line: string, status: TaskStatus, on: DateStr = todayStr()): string {
  const m = TASK_RE.exec(line);
  if (!m) return line;
  const mark = status === "open" ? " " : status === "done" ? "x" : "-";
  let out = m[1] + mark + m[3] + m[4];
  out = setOrStrip(out, FIELD_RE.done, status === "done" ? `✅ ${on}` : null);
  return out;
}

export function buildTaskLine(opts: {
  text: string;
  priority?: Priority;
  due?: DateStr;
  scheduled?: DateStr;
  effort?: number;
}): string {
  let line = `- [ ] ${opts.text.trim()}`;
  if (opts.priority != null) line = setPriority(line, opts.priority);
  if (opts.scheduled) line = setScheduled(line, opts.scheduled);
  if (opts.due) line = setDue(line, opts.due);
  if (opts.effort) line = setEffort(line, opts.effort);
  return line;
}
