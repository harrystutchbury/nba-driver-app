import { describe, expect, it } from "vitest";
import { buildTaskLine, parseTask, Priority, setBlock, setPriority, setStatus } from "../src/task";

describe("parseTask", () => {
  it("reads Tasks-plugin fields and inline fields", () => {
    const t = parseTask("  - [ ] Draft budget [[Home Reno]] #money ⏫ ⏳ 2026-09-25 📅 2026-09-30 [effort:: 1h30m] [block:: 09:00-10:30]")!;
    expect(t.status).toBe("open");
    expect(t.text).toBe("Draft budget [[Home Reno]] #money");
    expect(t.priority).toBe(Priority.High);
    expect(t.scheduled).toBe("2026-09-25");
    expect(t.due).toBe("2026-09-30");
    expect(t.effort).toBe(90);
    expect(t.block).toEqual({ start: 540, end: 630 });
    expect(t.links).toEqual(["Home Reno"]);
    expect(t.tags).toEqual(["money"]);
  });

  it("recognises done and cancelled, ignores plain bullets", () => {
    expect(parseTask("- [x] a ✅ 2026-09-01")!.done).toBe("2026-09-01");
    expect(parseTask("- [-] a")!.status).toBe("cancelled");
    expect(parseTask("- not a task")).toBeNull();
  });
});

describe("line mutation", () => {
  it("completes and reopens", () => {
    const done = setStatus("- [ ] Call mum 📅 2026-09-24", "done", "2026-09-24");
    expect(done).toBe("- [x] Call mum 📅 2026-09-24 ✅ 2026-09-24");
    expect(setStatus(done, "open")).toBe("- [ ] Call mum 📅 2026-09-24");
  });

  it("sets and replaces a block along with the scheduled date", () => {
    let l = setBlock("- [ ] Gym", "2026-09-25", { start: 420, end: 480 });
    expect(l).toBe("- [ ] Gym [block:: 07:00-08:00] ⏳ 2026-09-25");
    l = setBlock(l, "2026-09-26", { start: 1080, end: 1140 });
    expect(l).toBe("- [ ] Gym [block:: 18:00-19:00] ⏳ 2026-09-26");
    expect(setBlock(l, null, null)).toBe("- [ ] Gym ⏳ 2026-09-26");
  });

  it("swaps priority", () => {
    expect(setPriority("- [ ] a ⏫ 📅 2026-01-01", Priority.Low)).toBe("- [ ] a 📅 2026-01-01 🔽");
  });

  it("builds lines", () => {
    expect(buildTaskLine({ text: "Pay tax", priority: Priority.Highest, due: "2026-10-01", effort: 45 })).toBe(
      "- [ ] Pay tax 🔺 📅 2026-10-01 [effort:: 45m]"
    );
  });
});
