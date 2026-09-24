// A self-contained iCalendar (RFC 5545) reader tuned for Outlook's published feeds.
// Handles line folding, VTIMEZONE rules (including Outlook's "Customized Time Zone"),
// Windows zone names, all-day events, recurrence (RRULE/EXDATE/RECURRENCE-ID) and
// Outlook's busy status. No dependencies, no DOM.

export type BusyStatus = "busy" | "tentative" | "free" | "oof";

export interface CalEvent {
  uid: string;
  title: string;
  location?: string;
  start: number; // epoch ms
  end: number;
  allDay: boolean;
  busy: BusyStatus;
  calendar: string;
  color?: string;
}

interface Wall {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

interface Component {
  type: string;
  props: Prop[];
  children: Component[];
}

type ZoneFn = (w: Wall) => number;

// ---- Lexing --------------------------------------------------------------------------

function unescapeText(v: string): string {
  return v.replace(/\\([nN,;\\])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));
}

function parseProp(line: string): Prop | null {
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ":" && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const [name, ...rawParams] = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

export function parseComponents(text: string): Component {
  const root: Component = { type: "ROOT", props: [], children: [] };
  const stack = [root];
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  for (const line of lines) {
    if (!line.trim()) continue;
    const prop = parseProp(line);
    if (!prop) continue;
    const top = stack[stack.length - 1];
    if (prop.name === "BEGIN") {
      const c: Component = { type: prop.value.toUpperCase(), props: [], children: [] };
      top.children.push(c);
      stack.push(c);
    } else if (prop.name === "END") {
      if (stack.length > 1) stack.pop();
    } else {
      top.props.push(prop);
    }
  }
  return root;
}

const first = (c: Component, name: string) => c.props.find((p) => p.name === name);
const all = (c: Component, name: string) => c.props.filter((p) => p.name === name);

// ---- Wall-clock arithmetic ------------------------------------------------------------

const wallUTC = (w: Wall) => Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);

function wallFromUTC(ms: number): Wall {
  const t = new Date(ms);
  return {
    y: t.getUTCFullYear(),
    m: t.getUTCMonth() + 1,
    d: t.getUTCDate(),
    h: t.getUTCHours(),
    mi: t.getUTCMinutes(),
    s: t.getUTCSeconds(),
  };
}

const addDaysWall = (w: Wall, n: number): Wall => ({ ...wallFromUTC(Date.UTC(w.y, w.m - 1, w.d + n)), h: w.h, mi: w.mi, s: w.s });
const weekdayOf = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dateKey = (w: Wall) => w.y * 10000 + w.m * 100 + w.d;

function parseDateTime(v: string): { wall: Wall; utc: boolean; dateOnly: boolean } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v.trim());
  if (!m) return null;
  return {
    wall: { y: +m[1], m: +m[2], d: +m[3], h: +(m[4] ?? 0), mi: +(m[5] ?? 0), s: +(m[6] ?? 0) },
    utc: m[7] === "Z",
    dateOnly: m[4] === undefined,
  };
}

function parseOffset(v: string): number {
  const m = /^([+-])(\d{2})(\d{2})/.exec(v.trim());
  if (!m) return 0;
  return (m[1] === "-" ? -1 : 1) * (+m[2] * 60 + +m[3]);
}

function parseDuration(v: string): number {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return 0;
  const ms = ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 86400 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000;
  return m[1] === "-" ? -ms : ms;
}

// ---- Time zones -----------------------------------------------------------------------

const WINDOWS_ZONES: Record<string, string> = {
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "US Mountain Standard Time": "America/Phoenix",
  "Pacific Standard Time": "America/Los_Angeles",
  "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Atlantic Standard Time": "America/Halifax",
  "SA Pacific Standard Time": "America/Bogota",
  "E. South America Standard Time": "America/Sao_Paulo",
  "India Standard Time": "Asia/Kolkata",
  "China Standard Time": "Asia/Shanghai",
  "Singapore Standard Time": "Asia/Singapore",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "Arabian Standard Time": "Asia/Dubai",
  "Israel Standard Time": "Asia/Jerusalem",
  "South Africa Standard Time": "Africa/Johannesburg",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "E. Australia Standard Time": "Australia/Brisbane",
  "Cen. Australia Standard Time": "Australia/Adelaide",
  "W. Australia Standard Time": "Australia/Perth",
  "New Zealand Standard Time": "Pacific/Auckland",
  UTC: "UTC",
  "Coordinated Universal Time": "UTC",
};

const utcZone: ZoneFn = wallUTC;
const floatingZone: ZoneFn = (w) => new Date(w.y, w.m - 1, w.d, w.h, w.mi, w.s).getTime();

function intlZone(tz: string): ZoneFn | null {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    return null;
  }
  const offsetAt = (epoch: number) => {
    const p: Record<string, number> = {};
    for (const part of fmt.formatToParts(new Date(epoch))) if (part.type !== "literal") p[part.type] = +part.value;
    return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(epoch / 1000) * 1000;
  };
  return (w) => {
    const guess = wallUTC(w);
    const e = guess - offsetAt(guess);
    return guess - offsetAt(e);
  };
}

interface TzRule {
  start: Wall;
  from: number; // minutes
  to: number;
  month?: number;
  byday?: { n: number; wd: number };
  untilYear?: number;
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function nthWeekday(y: number, m: number, wd: number, n: number): number | null {
  if (n > 0) {
    const firstWd = weekdayOf(y, m, 1);
    const d = 1 + ((wd - firstWd + 7) % 7) + (n - 1) * 7;
    return d <= daysInMonth(y, m) ? d : null;
  }
  const dim = daysInMonth(y, m);
  const lastWd = weekdayOf(y, m, dim);
  const d = dim - ((lastWd - wd + 7) % 7) + (n + 1) * 7;
  return d >= 1 ? d : null;
}

function vtimezoneZone(vtz: Component): ZoneFn | null {
  const rules: TzRule[] = [];
  for (const sub of vtz.children) {
    if (sub.type !== "STANDARD" && sub.type !== "DAYLIGHT") continue;
    const start = parseDateTime(first(sub, "DTSTART")?.value ?? "");
    const to = first(sub, "TZOFFSETTO");
    if (!start || !to) continue;
    const rule: TzRule = {
      start: start.wall,
      from: parseOffset(first(sub, "TZOFFSETFROM")?.value ?? to.value),
      to: parseOffset(to.value),
    };
    const rr = first(sub, "RRULE");
    if (rr) {
      const parts = parseRRuleParts(rr.value);
      rule.month = parts.BYMONTH ? +parts.BYMONTH : start.wall.m;
      const bd = /^([+-]?\d)?([A-Z]{2})$/.exec(parts.BYDAY ?? "");
      if (bd) rule.byday = { n: bd[1] ? +bd[1] : 1, wd: WEEKDAYS.indexOf(bd[2]) };
      if (parts.UNTIL) rule.untilYear = +parts.UNTIL.slice(0, 4);
    }
    rules.push(rule);
  }
  if (!rules.length) return null;

  const transitions = (year: number) => {
    const out: { at: number; to: number }[] = [];
    for (const r of rules) {
      for (const y of [year - 1, year, year + 1]) {
        if (y < r.start.y || (r.untilYear && y > r.untilYear)) continue;
        let w: Wall;
        if (r.month && r.byday) {
          const d = nthWeekday(y, r.month, r.byday.wd, r.byday.n);
          if (d == null) continue;
          w = { ...r.start, y, m: r.month, d };
        } else if (y === r.start.y) {
          w = r.start;
        } else continue;
        out.push({ at: wallUTC(w) - r.from * 60000, to: r.to });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  };
  const fallback = (rules.find((r) => r.to === Math.min(...rules.map((x) => x.to))) ?? rules[0]).to;
  const offsetAt = (epoch: number) => {
    let off = fallback;
    for (const t of transitions(new Date(epoch).getUTCFullYear())) if (t.at <= epoch) off = t.to;
    return off * 60000;
  };
  return (w) => {
    const guess = wallUTC(w);
    const e = guess - offsetAt(guess - fallback * 60000);
    return guess - offsetAt(e);
  };
}

class ZoneResolver {
  private cache = new Map<string, ZoneFn>();
  constructor(private vtimezones: Map<string, Component>) {}

  get(tzid: string | undefined): ZoneFn {
    if (!tzid) return floatingZone;
    const hit = this.cache.get(tzid);
    if (hit) return hit;
    const vtz = this.vtimezones.get(tzid);
    const fn =
      (vtz && vtimezoneZone(vtz)) ?? intlZone(WINDOWS_ZONES[tzid] ?? tzid) ?? floatingZone;
    this.cache.set(tzid, fn);
    return fn;
  }
}

// ---- Recurrence -----------------------------------------------------------------------

function parseRRuleParts(v: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kv of v.split(";")) {
    const [k, val] = kv.split("=");
    if (k && val !== undefined) out[k.toUpperCase()] = val;
  }
  return out;
}

interface RRule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  until?: number; // epoch ms (inclusive)
  byday: { n: number; wd: number }[];
  bymonthday: number[];
  bymonth: number[];
  bysetpos: number[];
  wkst: number;
}

function parseRRule(v: string, zone: ZoneFn, allDay: boolean): RRule | null {
  const p = parseRRuleParts(v);
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(p.FREQ)) return null;
  const nums = (s?: string) => (s ? s.split(",").map(Number).filter((n) => !isNaN(n)) : []);
  let until: number | undefined;
  if (p.UNTIL) {
    const u = parseDateTime(p.UNTIL);
    if (u) {
      if (u.dateOnly) until = (allDay ? wallUTC(u.wall) : zone({ ...u.wall, h: 23, mi: 59, s: 59 }));
      else until = u.utc ? wallUTC(u.wall) : zone(u.wall);
    }
  }
  return {
    freq: p.FREQ as RRule["freq"],
    interval: Math.max(1, +(p.INTERVAL ?? 1) || 1),
    count: p.COUNT ? +p.COUNT : undefined,
    until,
    byday: (p.BYDAY ?? "")
      .split(",")
      .map((s) => /^([+-]?\d{1,2})?([A-Z]{2})$/.exec(s.trim()))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ n: m[1] ? +m[1] : 0, wd: WEEKDAYS.indexOf(m[2]) })),
    bymonthday: nums(p.BYMONTHDAY),
    bymonth: nums(p.BYMONTH),
    bysetpos: nums(p.BYSETPOS),
    wkst: p.WKST ? Math.max(0, WEEKDAYS.indexOf(p.WKST)) : 1,
  };
}

function applySetPos(dates: Wall[], setpos: number[]): Wall[] {
  if (!setpos.length) return dates;
  return setpos
    .map((i) => (i > 0 ? dates[i - 1] : dates[dates.length + i]))
    .filter((d): d is Wall => !!d)
    .sort((a, b) => wallUTC(a) - wallUTC(b));
}

function monthCandidates(rule: RRule, y: number, m: number, start: Wall): Wall[] {
  const dim = daysInMonth(y, m);
  const at = (d: number): Wall => ({ ...start, y, m, d });
  let days: number[] = [];
  if (rule.byday.length) {
    for (const { n, wd } of rule.byday) {
      if (n) {
        const d = nthWeekday(y, m, wd, n);
        if (d != null) days.push(d);
      } else {
        for (let d = 1; d <= dim; d++) if (weekdayOf(y, m, d) === wd) days.push(d);
      }
    }
    if (rule.bymonthday.length) {
      const allowed = new Set(rule.bymonthday.map((n) => (n > 0 ? n : dim + n + 1)));
      days = days.filter((d) => allowed.has(d));
    }
  } else if (rule.bymonthday.length) {
    days = rule.bymonthday.map((n) => (n > 0 ? n : dim + n + 1));
  } else {
    days = [start.d];
  }
  days = Array.from(new Set(days.filter((d) => d >= 1 && d <= dim))).sort((a, b) => a - b);
  return days.map(at);
}

/** Yields candidate wall-clock starts in order, beginning at or after dtstart. */
function* candidates(rule: RRule, start: Wall): Generator<Wall> {
  const startKey = dateKey(start);
  for (let k = 0; k < 50000; k++) {
    let batch: Wall[] = [];
    if (rule.freq === "DAILY") {
      const w = addDaysWall(start, k * rule.interval);
      if (!rule.byday.length || rule.byday.some((b) => b.wd === weekdayOf(w.y, w.m, w.d))) batch = [w];
    } else if (rule.freq === "WEEKLY") {
      const offset = (weekdayOf(start.y, start.m, start.d) - rule.wkst + 7) % 7;
      const weekStart = addDaysWall(start, -offset + k * 7 * rule.interval);
      const wds = rule.byday.length ? rule.byday.map((b) => b.wd) : [weekdayOf(start.y, start.m, start.d)];
      batch = Array.from(new Set(wds))
        .map((wd) => addDaysWall(weekStart, (wd - rule.wkst + 7) % 7))
        .sort((a, b) => wallUTC(a) - wallUTC(b));
      batch = applySetPos(batch, rule.bysetpos);
    } else if (rule.freq === "MONTHLY") {
      const idx = start.m - 1 + k * rule.interval;
      const y = start.y + Math.floor(idx / 12);
      const m = (idx % 12) + 1;
      if (!rule.bymonth.length || rule.bymonth.includes(m)) {
        batch = applySetPos(monthCandidates(rule, y, m, start), rule.bysetpos);
      }
    } else {
      const y = start.y + k * rule.interval;
      const months = rule.bymonth.length ? rule.bymonth : [start.m];
      batch = applySetPos(
        months.sort((a, b) => a - b).flatMap((m) => monthCandidates(rule, y, m, start)),
        rule.bysetpos
      );
    }
    for (const w of batch) if (dateKey(w) >= startKey) yield w;
  }
}

// ---- Events ---------------------------------------------------------------------------

interface VEvent {
  uid: string;
  title: string;
  location?: string;
  start: Wall;
  allDay: boolean;
  zone: ZoneFn;
  durationMs: number;
  rrule: RRule | null;
  exdates: Set<number>;
  recurrenceKey?: number;
  busy: BusyStatus;
  cancelled: boolean;
}

function occurrenceKey(w: Wall, allDay: boolean, zone: ZoneFn): number {
  return allDay ? dateKey(w) : zone(w);
}

function resolveTime(p: Prop, zones: ZoneResolver): { wall: Wall; zone: ZoneFn; allDay: boolean } | null {
  const dt = parseDateTime(p.value);
  if (!dt) return null;
  const allDay = dt.dateOnly || p.params.VALUE === "DATE";
  const zone = dt.utc ? utcZone : zones.get(p.params.TZID);
  return { wall: dt.wall, zone, allDay };
}

function busyStatus(c: Component): BusyStatus {
  const ms = first(c, "X-MICROSOFT-CDO-BUSYSTATUS")?.value.toUpperCase();
  if (ms === "FREE") return "free";
  if (ms === "TENTATIVE") return "tentative";
  if (ms === "OOF") return "oof";
  if (ms === "BUSY" || ms === "WORKINGELSEWHERE") return "busy";
  return first(c, "TRANSP")?.value.toUpperCase() === "TRANSPARENT" ? "free" : "busy";
}

function readEvent(c: Component, zones: ZoneResolver): VEvent | null {
  const dtstart = first(c, "DTSTART");
  if (!dtstart) return null;
  const s = resolveTime(dtstart, zones);
  if (!s) return null;
  const allDay = s.allDay || first(c, "X-MICROSOFT-CDO-ALLDAYEVENT")?.value.toUpperCase() === "TRUE";

  let durationMs: number;
  const dtend = first(c, "DTEND");
  const dur = first(c, "DURATION");
  if (dtend) {
    const e = resolveTime(dtend, zones);
    durationMs = e ? (allDay ? wallUTC(e.wall) - wallUTC(s.wall) : e.zone(e.wall) - s.zone(s.wall)) : 0;
  } else if (dur) {
    durationMs = parseDuration(dur.value);
  } else {
    durationMs = allDay ? 86400000 : 0;
  }
  if (allDay && durationMs < 86400000) durationMs = 86400000;

  const exdates = new Set<number>();
  for (const p of all(c, "EXDATE")) {
    const zone = p.params.TZID ? zones.get(p.params.TZID) : s.zone;
    for (const v of p.value.split(",")) {
      const dt = parseDateTime(v);
      if (!dt) continue;
      exdates.add(allDay ? dateKey(dt.wall) : (dt.utc ? utcZone : zone)(dt.wall));
    }
  }

  const rid = first(c, "RECURRENCE-ID");
  const ridTime = rid ? resolveTime(rid, zones) : null;
  const rrule = first(c, "RRULE");

  return {
    uid: first(c, "UID")?.value ?? `${first(c, "SUMMARY")?.value}-${dtstart.value}`,
    title: unescapeText(first(c, "SUMMARY")?.value ?? "(no title)"),
    location: first(c, "LOCATION") ? unescapeText(first(c, "LOCATION")!.value) || undefined : undefined,
    start: s.wall,
    allDay,
    zone: s.zone,
    durationMs: Math.max(0, durationMs),
    rrule: rrule && !ridTime ? parseRRule(rrule.value, s.zone, allDay) : null,
    exdates,
    recurrenceKey: ridTime ? occurrenceKey(ridTime.wall, allDay, ridTime.zone) : undefined,
    busy: busyStatus(c),
    cancelled: first(c, "STATUS")?.value.toUpperCase() === "CANCELLED",
  };
}

function toCalEvent(ev: VEvent, start: Wall, calendar: string, color?: string): CalEvent {
  let startMs: number;
  let endMs: number;
  if (ev.allDay) {
    startMs = new Date(start.y, start.m - 1, start.d).getTime();
    const days = Math.round(ev.durationMs / 86400000);
    endMs = new Date(start.y, start.m - 1, start.d + days).getTime();
  } else {
    startMs = ev.zone(start);
    endMs = startMs + ev.durationMs;
  }
  return {
    uid: ev.uid,
    title: ev.title,
    location: ev.location,
    start: startMs,
    end: endMs,
    allDay: ev.allDay,
    busy: ev.busy,
    calendar,
    color,
  };
}

export class ParsedCalendar {
  private masters: VEvent[] = [];
  private overrides = new Map<string, Map<number, VEvent>>();

  constructor(text: string, public name: string, public color?: string) {
    const root = parseComponents(text);
    const cal = root.children.find((c) => c.type === "VCALENDAR") ?? root;
    const vtimezones = new Map<string, Component>();
    for (const c of cal.children) {
      if (c.type === "VTIMEZONE") {
        const id = first(c, "TZID")?.value;
        if (id) vtimezones.set(id, c);
      }
    }
    const zones = new ZoneResolver(vtimezones);
    for (const c of cal.children) {
      if (c.type !== "VEVENT") continue;
      const ev = readEvent(c, zones);
      if (!ev) continue;
      if (ev.recurrenceKey !== undefined) {
        if (!this.overrides.has(ev.uid)) this.overrides.set(ev.uid, new Map());
        this.overrides.get(ev.uid)!.set(ev.recurrenceKey, ev);
      } else {
        this.masters.push(ev);
      }
    }
  }

  get eventCount(): number {
    return this.masters.length;
  }

  /** All occurrences overlapping [from, to). */
  between(from: number, to: number): CalEvent[] {
    const out: CalEvent[] = [];
    const push = (ev: VEvent, w: Wall) => {
      if (ev.cancelled) return;
      const e = toCalEvent(ev, w, this.name, this.color);
      if (e.end > from && e.start < to) out.push(e);
      else if (e.start === e.end && e.start >= from && e.start < to) out.push(e);
    };

    for (const ev of this.masters) {
      const overrides = this.overrides.get(ev.uid);
      if (!ev.rrule) {
        push(ev, ev.start);
        continue;
      }
      const rule = ev.rrule;
      let n = 0;
      for (const w of candidates(rule, ev.start)) {
        const key = occurrenceKey(w, ev.allDay, ev.zone);
        const startMs = ev.allDay ? new Date(w.y, w.m - 1, w.d).getTime() : key;
        const untilCmp = ev.allDay ? wallUTC(w) : key;
        if (rule.until !== undefined && untilCmp > rule.until) break;
        if (rule.count !== undefined && ++n > rule.count) break;
        if (startMs >= to) break;
        if (ev.exdates.has(key) || overrides?.has(key)) continue;
        if (startMs + ev.durationMs <= from) continue;
        push(ev, w);
      }
    }
    for (const byKey of this.overrides.values()) for (const ev of byKey.values()) push(ev, ev.start);
    return out.sort((a, b) => a.start - b.start || a.end - b.end);
  }
}
