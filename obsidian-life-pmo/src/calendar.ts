// Fetches and caches the published Outlook ICS feeds.

import { Events, Plugin, requestUrl } from "obsidian";
import { CalEvent, ParsedCalendar } from "./ics";
import { DateStr, addDays, localMidnight } from "./dates";
import type { LifePmoSettings } from "./settings";
import type { Interval } from "./scheduler";

const CACHE_FILE = "ics-cache.json";

export class CalendarService extends Events {
  private calendars: ParsedCalendar[] = [];
  lastSync?: number;
  lastError?: string;

  constructor(private plugin: Plugin, private settings: () => LifePmoSettings) {
    super();
  }

  private get cachePath(): string {
    return `${this.plugin.manifest.dir}/${CACHE_FILE}`;
  }

  /** Warm start from the last successful download so the planner works offline. */
  async loadCache(): Promise<void> {
    try {
      const adapter = this.plugin.app.vault.adapter;
      if (!(await adapter.exists(this.cachePath))) return;
      const raw = JSON.parse(await adapter.read(this.cachePath)) as { at: number; feeds: { url: string; text: string }[] };
      this.build(new Map(raw.feeds.map((f) => [f.url, f.text])));
      this.lastSync = raw.at;
      this.trigger("updated");
    } catch (e) {
      console.warn("Life PMO: ignoring unreadable calendar cache", e);
    }
  }

  private build(texts: Map<string, string>): void {
    this.calendars = this.settings()
      .calendars.filter((c) => c.enabled && texts.has(c.url))
      .map((c) => new ParsedCalendar(texts.get(c.url)!, c.name, c.color));
  }

  async refresh(verbose = false): Promise<string> {
    const feeds = this.settings().calendars.filter((c) => c.enabled && c.url);
    if (!feeds.length) {
      this.calendars = [];
      this.trigger("updated");
      return "No calendars configured.";
    }
    const texts = new Map<string, string>();
    const errors: string[] = [];
    await Promise.all(
      feeds.map(async (f) => {
        try {
          const res = await requestUrl({ url: f.url, throw: false });
          if (res.status >= 400 || !res.text.includes("BEGIN:VCALENDAR")) {
            throw new Error(`HTTP ${res.status}${res.status < 400 ? " (not an ICS feed)" : ""}`);
          }
          texts.set(f.url, res.text);
        } catch (e) {
          errors.push(`${f.name}: ${(e as Error).message}`);
        }
      })
    );
    if (texts.size) {
      this.build(texts);
      this.lastSync = Date.now();
      try {
        await this.plugin.app.vault.adapter.write(
          this.cachePath,
          JSON.stringify({ at: this.lastSync, feeds: Array.from(texts, ([url, text]) => ({ url, text })) })
        );
      } catch (e) {
        console.warn("Life PMO: could not write calendar cache", e);
      }
    }
    this.lastError = errors.length ? errors.join("; ") : undefined;
    this.trigger("updated");
    if (errors.length) return `Calendar sync issues — ${this.lastError}`;
    const count = this.calendars.reduce((n, c) => n + c.eventCount, 0);
    return verbose ? `Synced ${this.calendars.length} calendar(s), ${count} events.` : "";
  }

  eventsBetween(from: number, to: number): CalEvent[] {
    return this.calendars.flatMap((c) => c.between(from, to)).sort((a, b) => a.start - b.start);
  }

  eventsOn(day: DateStr): CalEvent[] {
    return this.eventsBetween(localMidnight(day), localMidnight(addDays(day, 1)));
  }

  /** Busy time on a day as minute intervals, clipped to that day. */
  busyOn(day: DateStr): Interval[] {
    const base = localMidnight(day);
    const tentative = this.settings().tentativeIsBusy;
    return this.eventsOn(day)
      .filter((e) => !e.allDay && (e.busy === "busy" || e.busy === "oof" || (tentative && e.busy === "tentative")))
      .map((e) => ({
        start: Math.max(0, Math.round((e.start - base) / 60000)),
        end: Math.min(1440, Math.round((e.end - base) / 60000)),
      }));
  }
}
