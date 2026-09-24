// Local calendar-date helpers. Dates are "YYYY-MM-DD" strings in the user's local zone;
// arithmetic goes through UTC so DST shifts never move a date.

export type DateStr = string;

const pad = (n: number) => String(n).padStart(2, "0");

export function toDateStr(d: Date): DateStr {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function today(): DateStr {
  return toDateStr(new Date());
}

export function parseDateStr(s: DateStr): { y: number; m: number; d: number } {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m, d };
}

export function addDays(s: DateStr, n: number): DateStr {
  const { y, m, d } = parseDateStr(s);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function diffDays(a: DateStr, b: DateStr): number {
  const pa = parseDateStr(a);
  const pb = parseDateStr(b);
  return Math.round((Date.UTC(pa.y, pa.m - 1, pa.d) - Date.UTC(pb.y, pb.m - 1, pb.d)) / 86400000);
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(s: DateStr): number {
  const { y, m, d } = parseDateStr(s);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function startOfWeek(s: DateStr): DateStr {
  return addDays(s, -((weekday(s) + 6) % 7)); // Monday
}

export function isoWeek(s: DateStr): { year: number; week: number } {
  const thursday = addDays(s, 3 - ((weekday(s) + 6) % 7));
  const year = parseDateStr(thursday).y;
  const week = Math.floor(diffDays(thursday, `${year}-01-01`) / 7) + 1;
  return { year, week };
}

/** Epoch ms of local midnight for a date string. */
export function localMidnight(s: DateStr): number {
  const { y, m, d } = parseDateStr(s);
  return new Date(y, m - 1, d).getTime();
}

export function minutesToHHMM(min: number): string {
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}

export function hhmmToMinutes(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 24 || mm > 59) return null;
  return h * 60 + mm;
}

export function formatDuration(min: number): string {
  if (min < 60) return `${Math.round(min)}m`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function dayLabel(s: DateStr): string {
  const { y, m, d } = parseDateStr(s);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
