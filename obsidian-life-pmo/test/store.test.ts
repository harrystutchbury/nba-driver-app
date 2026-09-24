import { describe, expect, it } from "vitest";
import { fakeApp } from "./obsidian-stub";
import { TaskStore } from "../src/store";
import { DEFAULT_SETTINGS } from "../src/settings";
import { writeWeeklyReview } from "../src/review";
import { addDays, today } from "../src/dates";
import { setStatus } from "../src/task";

const T = today();
const files = {
  "PMO/Projects/Kitchen.md": `---\ntype: project\narea: Home\nstatus: active\n---\n# Kitchen\n## Tasks\n- [ ] Get quotes ⏫ 📅 ${addDays(T, -2)}\n- [x] Measure ✅ ${addDays(T, -1)}\n`,
  "PMO/Projects/Marathon.md": `---\ntype: project\narea: Health\nstatus: on-hold\n---\n- [ ] Long run 📅 ${T}\n`,
  "Daily/today.md": `- [ ] Call builder [[Kitchen]] ⏳ ${T} [effort:: 20m]\n- [ ] Loose task 🔼\n- [ ] Blocked [block:: 09:00-10:00] ⏳ ${T}\n`,
};

describe("TaskStore", () => {
  it("indexes, links, ranks and reports health", async () => {
    const { app } = fakeApp(files);
    const store = new TaskStore(app, () => DEFAULT_SETTINGS);
    await store.rebuild();

    const kitchen = store.projects.get("PMO/Projects/Kitchen.md")!;
    expect(kitchen.tasks.map((t) => t.text)).toEqual(expect.arrayContaining(["Get quotes", "Measure", "Call builder [[Kitchen]]"]));
    const m = store.metrics(kitchen, 14);
    expect(m.health).toBe("red");
    expect(m.overdue).toBe(1);
    expect(m.nextAction?.text).toBe("Get quotes");

    // On-hold project's task stays out of today's plan; blocked task is not re-offered.
    expect(store.candidatesFor(T).map((t) => t.text)).toEqual(["Get quotes", "Call builder [[Kitchen]]"]);
    expect(store.blockedOn(T).map((t) => t.text)).toEqual(["Blocked"]);
  });

  it("edits the right line and survives shifted content", async () => {
    const { app, fs } = fakeApp(files);
    const store = new TaskStore(app, () => DEFAULT_SETTINGS);
    await store.rebuild();
    const t = store.all().find((x) => x.text === "Loose task")!;
    fs.set("Daily/today.md", "# inserted heading\n" + fs.get("Daily/today.md"));
    expect(await store.update(t, (l) => setStatus(l, "done", T))).toBe(true);
    expect(fs.get("Daily/today.md")).toContain(`- [x] Loose task 🔼 ✅ ${T}`);
  });

  it("writes a weekly review", async () => {
    const { app, fs } = fakeApp(files);
    const store = new TaskStore(app, () => DEFAULT_SETTINGS);
    await store.rebuild();
    const calendar = { busyOn: () => [{ start: 600, end: 660 }] };
    const plugin = { app, store, calendar, settings: DEFAULT_SETTINGS } as never;
    const file = await writeWeeklyReview(plugin);
    const md = fs.get(file.path)!;
    expect(md).toMatch(/## Slipped[\s\S]*Get quotes/);
    expect(md).toMatch(/🔴 \| \[\[PMO\/Projects\/Kitchen\\\|Kitchen\]\]/);
    expect(md).toContain("| Time in meetings this week | 7h |");

    // Regenerating keeps what the user wrote under Reflection.
    fs.set(file.path, fs.get(file.path)!.replace("**What went well?**\n- ", "**What went well?**\n- Shipped the quotes"));
    await writeWeeklyReview(plugin);
    expect(fs.get(file.path)).toContain("Shipped the quotes");
  });
});
