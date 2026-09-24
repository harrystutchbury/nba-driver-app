import { describe, expect, it } from "vitest";
import { autoPlan, freeSlots, quadrant, score } from "../src/scheduler";
import { parseTask } from "../src/task";

describe("freeSlots", () => {
  it("finds gaps between merged busy blocks", () => {
    const busy = [
      { start: 540, end: 600 },
      { start: 570, end: 630 },
      { start: 720, end: 780 },
    ];
    expect(freeSlots(busy, 480, 1020, 15)).toEqual([
      { start: 480, end: 540 },
      { start: 630, end: 720 },
      { start: 780, end: 1020 },
    ]);
  });
});

describe("autoPlan", () => {
  it("places in priority order, first fit, with buffers", () => {
    const r = autoPlan(
      [
        { item: "big", minutes: 90 },
        { item: "small", minutes: 30 },
        { item: "huge", minutes: 300 },
      ],
      [
        { start: 480, end: 540 },
        { start: 630, end: 780 },
      ],
      { buffer: 10 }
    );
    expect(r.placed).toEqual([
      { item: "big", block: { start: 630, end: 720 } },
      { item: "small", block: { start: 480, end: 510 } },
    ]);
    expect(r.unplaced).toEqual(["huge"]);
  });
});

describe("prioritisation", () => {
  const today = "2026-09-24";
  it("lets an overdue normal task outrank a relaxed high one", () => {
    const overdue = parseTask("- [ ] a 📅 2026-09-20")!;
    const high = parseTask("- [ ] b ⏫ 📅 2026-10-30")!;
    expect(score(overdue, today)).toBeGreaterThan(score(high, today));
  });
  it("assigns quadrants", () => {
    expect(quadrant(parseTask("- [ ] a ⏫ 📅 2026-09-25")!, today, 2)).toBe("do");
    expect(quadrant(parseTask("- [ ] a ⏫")!, today, 2)).toBe("schedule");
    expect(quadrant(parseTask("- [ ] a 📅 2026-09-24")!, today, 2)).toBe("delegate");
    expect(quadrant(parseTask("- [ ] a")!, today, 2)).toBe("drop");
  });
});
