import { describe, expect, it } from "vitest";
import { ParsedCalendar } from "../src/ics";

// Trimmed from a real Outlook "publish calendar" feed.
const OUTLOOK_TZ = `BEGIN:VTIMEZONE
TZID:GMT Standard Time
BEGIN:STANDARD
DTSTART:16010101T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0000
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T010000
TZOFFSETFROM:+0000
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE`;

const cal = (events: string) =>
  new ParsedCalendar(`BEGIN:VCALENDAR\nVERSION:2.0\n${OUTLOOK_TZ}\n${events}\nEND:VCALENDAR`.replace(/\n/g, "\r\n"), "Work");

const iso = (ms: number) => new Date(ms).toISOString();
const window = (a: string, b: string) => [Date.parse(a), Date.parse(b)] as const;

describe("ParsedCalendar", () => {
  it("applies VTIMEZONE daylight rules", () => {
    const c = cal(`BEGIN:VEVENT
UID:1
SUMMARY:Summer standup
DTSTART;TZID=GMT Standard Time:20260715T090000
DTEND;TZID=GMT Standard Time:20260715T091500
END:VEVENT
BEGIN:VEVENT
UID:2
SUMMARY:Winter standup
DTSTART;TZID=GMT Standard Time:20261215T090000
DTEND;TZID=GMT Standard Time:20261215T091500
END:VEVENT`);
    const evs = c.between(...window("2026-01-01T00:00:00Z", "2027-01-01T00:00:00Z"));
    expect(evs.map((e) => iso(e.start))).toEqual(["2026-07-15T08:00:00.000Z", "2026-12-15T09:00:00.000Z"]);
  });

  it("expands weekly BYDAY recurrences across DST, honouring EXDATE and overrides", () => {
    const c = cal(`BEGIN:VEVENT
UID:rec
SUMMARY:1:1 with Sam
DTSTART;TZID=GMT Standard Time:20261019T100000
DTEND;TZID=GMT Standard Time:20261019T103000
RRULE:FREQ=WEEKLY;BYDAY=MO,TH;COUNT=6
EXDATE;TZID=GMT Standard Time:20261022T100000
X-MICROSOFT-CDO-BUSYSTATUS:BUSY
END:VEVENT
BEGIN:VEVENT
UID:rec
RECURRENCE-ID;TZID=GMT Standard Time:20261026T100000
SUMMARY:1:1 with Sam (moved)
DTSTART;TZID=GMT Standard Time:20261026T140000
DTEND;TZID=GMT Standard Time:20261026T143000
END:VEVENT`);
    const evs = c.between(...window("2026-10-01T00:00:00Z", "2026-12-01T00:00:00Z"));
    expect(evs.map((e) => `${iso(e.start)} ${e.title}`)).toEqual([
      "2026-10-19T09:00:00.000Z 1:1 with Sam", // BST
      "2026-10-26T14:00:00.000Z 1:1 with Sam (moved)", // GMT after 25 Oct
      "2026-10-29T10:00:00.000Z 1:1 with Sam",
      "2026-11-02T10:00:00.000Z 1:1 with Sam",
      "2026-11-05T10:00:00.000Z 1:1 with Sam",
    ]);
  });

  it("handles monthly last-weekday with BYSETPOS, UNTIL, all-day and free events", () => {
    const c = cal(`BEGIN:VEVENT
UID:m
SUMMARY:Month-end close
DTSTART:20260130T160000Z
DTEND:20260130T170000Z
RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;UNTIL=20260501T000000Z
END:VEVENT
BEGIN:VEVENT
UID:a
SUMMARY:Holiday
DTSTART;VALUE=DATE:20260402
DTEND;VALUE=DATE:20260404
TRANSP:TRANSPARENT
END:VEVENT`);
    const evs = c.between(...window("2026-01-01T00:00:00Z", "2026-12-31T00:00:00Z"));
    const closes = evs.filter((e) => e.uid === "m").map((e) => iso(e.start).slice(0, 10));
    expect(closes).toEqual(["2026-01-30", "2026-02-27", "2026-03-31", "2026-04-30"]);
    const hol = evs.find((e) => e.uid === "a")!;
    expect(hol.allDay).toBe(true);
    expect(hol.busy).toBe("free");
    expect(Math.round((hol.end - hol.start) / 86400000)).toBe(2);
  });

  it("unfolds long lines and unescapes text", () => {
    const c = cal(`BEGIN:VEVENT
UID:f
SUMMARY:Quarterly planning\\, part one
 — continued
LOCATION:Room 4\; Floor 2
DTSTART:20260301T100000Z
DURATION:PT1H30M
END:VEVENT`);
    const [e] = c.between(...window("2026-03-01T00:00:00Z", "2026-03-02T00:00:00Z"));
    expect(e.title).toBe("Quarterly planning, part one— continued");
    expect(e.location).toBe("Room 4; Floor 2");
    expect(e.end - e.start).toBe(90 * 60000);
  });
});
