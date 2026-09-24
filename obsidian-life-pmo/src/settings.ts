import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type LifePmoPlugin from "./main";

export interface CalendarFeed {
  name: string;
  url: string;
  color: string;
  enabled: boolean;
}

export interface LifePmoSettings {
  calendars: CalendarFeed[];
  refreshMinutes: number;
  dayStartHour: number;
  dayEndHour: number;
  defaultEffort: number;
  minFocusBlock: number;
  planBuffer: number;
  tentativeIsBusy: boolean;
  urgentWithinDays: number;
  stalledAfterDays: number;
  projectsFolder: string;
  inboxPath: string;
  reviewsFolder: string;
  areas: string[];
  excludeFolders: string[];
}

export const DEFAULT_SETTINGS: LifePmoSettings = {
  calendars: [],
  refreshMinutes: 15,
  dayStartHour: 7,
  dayEndHour: 21,
  defaultEffort: 30,
  minFocusBlock: 25,
  planBuffer: 5,
  tentativeIsBusy: true,
  urgentWithinDays: 2,
  stalledAfterDays: 14,
  projectsFolder: "PMO/Projects",
  inboxPath: "PMO/Inbox.md",
  reviewsFolder: "PMO/Reviews",
  areas: ["Health", "Career", "Finance", "Relationships", "Home", "Growth"],
  excludeFolders: ["Templates"],
};

export class LifePmoSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: LifePmoPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    const s = this.plugin.settings;
    const save = async () => {
      await this.plugin.saveSettings();
    };
    containerEl.empty();

    containerEl.createEl("h2", { text: "Outlook calendars" });
    const help = containerEl.createEl("p", { cls: "setting-item-description" });
    help.appendText("In Outlook on the web: Settings → Calendar → Shared calendars → Publish a calendar. ");
    help.appendText("Choose “Can view all details”, publish, then copy the ICS link here. The feed is read-only; ");
    help.appendText("your tasks stay in Obsidian.");

    s.calendars.forEach((cal, i) => {
      new Setting(containerEl)
        .setName(cal.name || `Calendar ${i + 1}`)
        .addText((t) =>
          t
            .setPlaceholder("Name")
            .setValue(cal.name)
            .onChange(async (v) => {
              cal.name = v;
              await save();
            })
        )
        .addText((t) => {
          t.inputEl.addClass("life-pmo-url-input");
          t.setPlaceholder("https://outlook.office365.com/owa/calendar/…/calendar.ics")
            .setValue(cal.url)
            .onChange(async (v) => {
              cal.url = v.trim().replace(/^webcal:/i, "https:");
              await save();
            });
        })
        .addColorPicker((c) =>
          c.setValue(cal.color).onChange(async (v) => {
            cal.color = v;
            await save();
            await this.plugin.calendar.loadCache();
          })
        )
        .addToggle((t) =>
          t.setValue(cal.enabled).onChange(async (v) => {
            cal.enabled = v;
            await save();
            await this.plugin.calendar.loadCache();
          })
        )
        .addExtraButton((b) =>
          b.setIcon("trash").setTooltip("Remove").onClick(async () => {
            s.calendars.splice(i, 1);
            await save();
            this.display();
          })
        );
    });

    new Setting(containerEl)
      .addButton((b) =>
        b.setButtonText("Add calendar").onClick(async () => {
          s.calendars.push({ name: "Outlook", url: "", color: "#0078d4", enabled: true });
          await save();
          this.display();
        })
      )
      .addButton((b) =>
        b
          .setButtonText("Refresh now")
          .setCta()
          .onClick(async () => {
            const res = await this.plugin.calendar.refresh(true);
            new Notice(res);
          })
      );

    new Setting(containerEl)
      .setName("Refresh every (minutes)")
      .addSlider((sl) =>
        sl
          .setLimits(5, 120, 5)
          .setValue(s.refreshMinutes)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.refreshMinutes = v;
            await save();
            this.plugin.scheduleRefresh();
          })
      );

    new Setting(containerEl)
      .setName("Count tentative meetings as busy")
      .addToggle((t) =>
        t.setValue(s.tentativeIsBusy).onChange(async (v) => {
          s.tentativeIsBusy = v;
          await save();
        })
      );

    containerEl.createEl("h2", { text: "Planner" });
    const hour = (name: string, key: "dayStartHour" | "dayEndHour") =>
      new Setting(containerEl).setName(name).addSlider((sl) =>
        sl
          .setLimits(0, 24, 1)
          .setValue(s[key])
          .setDynamicTooltip()
          .onChange(async (v) => {
            s[key] = v;
            await save();
          })
      );
    hour("Working day starts (hour)", "dayStartHour");
    hour("Working day ends (hour)", "dayEndHour");

    const num = (name: string, desc: string, key: keyof LifePmoSettings) =>
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addText((t) =>
          t.setValue(String(s[key])).onChange(async (v) => {
            const n = Number(v);
            if (!isNaN(n) && n >= 0) {
              (s as unknown as Record<string, number>)[key] = n;
              await save();
            }
          })
        );
    num("Default effort (minutes)", "Used when a task has no [effort:: ] field.", "defaultEffort");
    num("Minimum focus block (minutes)", "Gaps shorter than this don't count as free time.", "minFocusBlock");
    num("Buffer after planned blocks (minutes)", "Breathing room auto-plan leaves between tasks.", "planBuffer");

    containerEl.createEl("h2", { text: "Portfolio" });
    num("Urgent within (days)", "Due inside this window counts as urgent in the Eisenhower matrix.", "urgentWithinDays");
    num("Stalled after (days)", "Active projects with no completed task in this long are flagged.", "stalledAfterDays");

    const text = (name: string, desc: string, key: "projectsFolder" | "inboxPath" | "reviewsFolder") =>
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addText((t) =>
          t.setValue(s[key]).onChange(async (v) => {
            s[key] = v.trim();
            await save();
          })
        );
    text("Projects folder", "New projects go here. Any note with `type: project` in frontmatter counts, wherever it lives.", "projectsFolder");
    text("Inbox note", "Quick-captured tasks without a project land here.", "inboxPath");
    text("Reviews folder", "Weekly reviews are written here.", "reviewsFolder");

    new Setting(containerEl)
      .setName("Life areas")
      .setDesc("Comma-separated. Projects declare `area:` in frontmatter.")
      .addTextArea((t) =>
        t.setValue(s.areas.join(", ")).onChange(async (v) => {
          s.areas = v.split(",").map((x) => x.trim()).filter(Boolean);
          await save();
        })
      );

    new Setting(containerEl)
      .setName("Ignore folders")
      .setDesc("Comma-separated. Tasks in these folders are not indexed.")
      .addText((t) =>
        t.setValue(s.excludeFolders.join(", ")).onChange(async (v) => {
          s.excludeFolders = v.split(",").map((x) => x.trim()).filter(Boolean);
          await save();
          this.plugin.store.rebuild();
        })
      );
  }
}
