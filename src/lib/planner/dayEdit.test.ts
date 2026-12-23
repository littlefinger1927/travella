import { describe, expect, it } from "vitest";
import { buildItinerary } from "./itineraryBuilder";
import { isActivityEligible } from "./cost";
import {
  FREE_TIME_ACTIVITY_ID,
  costOfActivity,
  diffDay,
  makeDayCheaper,
  moreFreeTime,
  replaceItem,
  suggestNewDay,
  type DayChange,
  type DayContext,
  type DayItem,
} from "./dayEdit";
import { ACTIVITIES, DESTINATIONS, activitiesFor, getDestination } from "./sampleData";
import { rng } from "./testFixtures";

const act = (id: string) => ACTIVITIES.find((a) => a.id === id)!;
const cost = (id: string, people: number) => {
  const a = act(id);
  return isActivityEligible(a, people) ? (a.pricingUnit === "per_person" ? a.priceMinor * people : a.priceMinor) : 0;
};

const item = (id: string, over: Partial<DayItem> = {}): DayItem => ({
  id,
  title: id,
  startTime: null,
  activityId: null,
  adjustable: true,
  confirmed: false,
  ...over,
});
const planned = (id: string, activityId: string, startTime: string, over: Partial<DayItem> = {}): DayItem =>
  item(id, { title: act(activityId).title, activityId, startTime, ...over });

/** A Lisbon day for four people: a morning walk, an afternoon museum, an evening fado dinner, free time, and a hand-made item. */
function ctx(over: Partial<DayContext> = {}): DayContext {
  const items: DayItem[] = [
    planned("p-morning", "lisbon-old-town-walk", "09:30"),
    planned("p-afternoon", "lisbon-tile-museum", "14:00"),
    planned("p-evening", "lisbon-fado-evening", "19:00"),
    item("p-free", { title: "Free time", startTime: "12:30" }),
    item("hand", { title: "Our own dinner", startTime: "20:30", adjustable: false }),
  ];
  return {
    destinationId: "lisbon",
    people: 4,
    day: "2027-05-02",
    dayIndex: 2,
    items,
    usedActivityIds: items.map((i) => i.activityId).filter((x): x is string => !!x),
    filters: { stepFree: false, limitedWalking: false },
    ...over,
  };
}

const afterCost = (c: DayContext, ch: DayChange) =>
  [...ch.keep.map((i) => i.activityId), ...ch.add.map((i) => i.activityId)].reduce((s, id) => s + (id && activitiesFor(c.destinationId).some((a) => a.id === id) ? cost(id, c.people) : 0), 0);
const beforeCost = (c: DayContext) => c.items.reduce((s, i) => s + (i.activityId && activitiesFor(c.destinationId).some((a) => a.id === i.activityId) ? cost(i.activityId, c.people) : 0), 0);

/** Everything every control must guarantee, whatever the day looks like. */
function expectSound(c: DayContext, ch: DayChange) {
  const removeIds = new Set(ch.remove.map((i) => i.id));
  for (const i of c.items) {
    if (!i.adjustable || i.confirmed) expect(removeIds.has(i.id), `${i.id} must not be removed`).toBe(false);
    expect(ch.keep.some((k) => k.id === i.id) !== removeIds.has(i.id)).toBe(true);
  }
  expect(ch.keep.length + ch.remove.length).toBe(c.items.length);
  expect(ch.activitiesCostBeforeMinor).toBe(beforeCost(c));
  expect(ch.activitiesCostAfterMinor).toBe(afterCost(c, ch));
  expect(ch.deltaMinor).toBe(ch.activitiesCostAfterMinor - ch.activitiesCostBeforeMinor);
  for (const n of [ch.activitiesCostBeforeMinor, ch.activitiesCostAfterMinor, ch.deltaMinor]) expect(Number.isInteger(n)).toBe(true);
  const used = new Set(c.usedActivityIds);
  const seen = new Set<string>();
  for (const a of ch.add) {
    expect(a.activityId.length).toBeGreaterThan(0);
    expect(a.title.length).toBeGreaterThan(0);
    expect(a.title.length).toBeLessThanOrEqual(120);
    if (a.startTime !== null) expect(a.startTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
    if (a.activityId === FREE_TIME_ACTIVITY_ID) {
      expect(a.costMinor).toBe(0);
      continue;
    }
    const real = act(a.activityId);
    expect(real, a.activityId).toBeDefined();
    expect(real.destinationId).toBe(c.destinationId);
    expect(used.has(a.activityId)).toBe(false);
    expect(seen.has(a.activityId)).toBe(false);
    seen.add(a.activityId);
    expect(isActivityEligible(real, c.people)).toBe(true);
    expect(a.title).toBe(real.title);
    if (c.filters.stepFree) expect(real.accessibility.stepFree).toBe(true);
    if (c.filters.limitedWalking) expect(real.accessibility.limitedWalking).toBe(true);
  }
  if (ch.add.length === 0 && ch.remove.length === 0) expect(ch.notes.join(" ")).toContain("Nothing to change here");
  else expect(ch.notes.join(" ")).not.toContain("Nothing to change here");
}

const controls: [string, (c: DayContext) => DayChange][] = [
  ["suggestNewDay", suggestNewDay],
  ["makeDayCheaper", makeDayCheaper],
  ["moreFreeTime", moreFreeTime],
  ["replaceItem", (c) => replaceItem(c, c.items.find((i) => i.adjustable && !i.confirmed && i.activityId)?.id ?? "none")],
];

describe("suggestNewDay", () => {
  it("replaces every adjustable activity with an unused one of the same time of day, keeping count and times", () => {
    const c = ctx();
    const ch = suggestNewDay(c);
    expectSound(c, ch);
    expect(ch.remove.map((i) => i.id).sort()).toEqual(["p-afternoon", "p-evening", "p-morning"]);
    expect(ch.add).toHaveLength(3);
    expect(ch.add.map((a) => a.startTime).sort()).toEqual(["09:30", "14:00", "19:00"]);
    // Free time and the hand-made dinner stay exactly as they were.
    expect(ch.keep.map((i) => i.id).sort()).toEqual(["hand", "p-free"]);
    const morning = ch.add.find((a) => a.startTime === "09:30")!;
    expect(act(morning.activityId).timeOfDay).toBe("morning");
    // Strongest interest first: Lisbon weights food and culture at 3; the old town walk is in use, so the pastry walk wins.
    expect(morning.activityId).toBe("lisbon-pastry-walk");
  });

  it("falls back to a free-time block when nothing unused fits that part of the day, and says so", () => {
    const c = ctx(); // the only evening activity (fado) is already in the plan
    const ch = suggestNewDay(c);
    const evening = ch.add.find((a) => a.startTime === "19:00")!;
    expect(evening.activityId).toBe(FREE_TIME_ACTIVITY_ID);
    expect(evening.title).toBe("Free time");
    expect(evening.costMinor).toBe(0);
    expect(ch.notes.join(" ")).toMatch(/evening/i);
  });

  it("never suggests an activity already used anywhere in the trip", () => {
    const c = ctx({ usedActivityIds: ["lisbon-pastry-walk", "lisbon-old-town-walk", "lisbon-tile-museum", "lisbon-fado-evening", "lisbon-factory-market"] });
    const ch = suggestNewDay(c);
    expectSound(c, ch);
    expect(ch.add.some((a) => a.activityId === "lisbon-pastry-walk" || a.activityId === "lisbon-factory-market")).toBe(false);
  });

  it("leaves confirmed and hand-added items alone, even when they look like activities", () => {
    const c = ctx();
    c.items[0] = { ...c.items[0], confirmed: true };
    c.items[1] = { ...c.items[1], adjustable: false };
    const ch = suggestNewDay(c);
    expectSound(c, ch);
    expect(ch.remove.map((i) => i.id)).toEqual(["p-evening"]);
    expect(ch.keep.map((i) => i.id)).toContain("p-morning");
    expect(ch.keep.map((i) => i.id)).toContain("p-afternoon");
  });

  it("honors the access filters", () => {
    for (const filters of [{ stepFree: true, limitedWalking: false }, { stepFree: false, limitedWalking: true }, { stepFree: true, limitedWalking: true }]) {
      const c = ctx({ filters });
      const ch = suggestNewDay(c);
      expectSound(c, ch);
      for (const a of ch.add) if (a.activityId !== FREE_TIME_ACTIVITY_ID) {
        if (filters.stepFree) expect(act(a.activityId).accessibility.stepFree).toBe(true);
        if (filters.limitedWalking) expect(act(a.activityId).accessibility.limitedWalking).toBe(true);
      }
    }
  });

  it("returns an empty change with a clear note when there is nothing adjustable", () => {
    const c = ctx({ items: [item("hand", { adjustable: false }), planned("p", "lisbon-tile-museum", "14:00", { confirmed: true })] });
    const ch = suggestNewDay(c);
    expect(ch.remove).toEqual([]);
    expect(ch.add).toEqual([]);
    expect(ch.deltaMinor).toBe(0);
    expect(ch.notes).toEqual(["Nothing to change here"]);
    expectSound(c, ch);
  });
});

describe("replaceItem", () => {
  it("picks the next best unused activity in the same category and time of day", () => {
    // Lisbon afternoon culture: only the tile museum, which is in use. Use the morning culture walk instead.
    const c = ctx({ usedActivityIds: ["lisbon-old-town-walk", "lisbon-tile-museum", "lisbon-fado-evening"] });
    const ch = replaceItem(c, "p-morning");
    expectSound(c, ch);
    // No other morning culture activity exists, so it falls back to the best morning activity of another category.
    expect(ch.remove.map((i) => i.id)).toEqual(["p-morning"]);
    expect(ch.add).toHaveLength(1);
    expect(ch.add[0].startTime).toBe("09:30");
    expect(act(ch.add[0].activityId).timeOfDay).toBe("morning");
    expect(ch.add[0].activityId).toBe("lisbon-pastry-walk");
  });

  it("prefers the same category when one is available", () => {
    const c = ctx({
      items: [planned("a", "lisbon-riverside-picnic", "14:00")],
      usedActivityIds: ["lisbon-riverside-picnic"],
    });
    // Afternoon relaxing: none left; same time of day instead (best weight, then id).
    const ch = replaceItem(c, "a");
    expect(act(ch.add[0].activityId).timeOfDay).toBe("afternoon");
    const bali = ctx({
      destinationId: "bali",
      items: [planned("b", "bali-beach-sunset", "14:00")].map((i) => ({ ...i, activityId: "bali-beach-sunset" })),
      usedActivityIds: ["bali-beach-sunset"],
    });
    const rb = replaceItem(bali, "b");
    // Bali afternoon relaxing: the spa massage is the other relaxing afternoon activity.
    expect(rb.add[0].activityId).toBe("bali-spa-massage");
    expectSound(bali, rb);
  });

  it("falls back to a free-time block with a note when nothing qualifies, and keeps the time", () => {
    const c = ctx({ filters: { stepFree: true, limitedWalking: true }, usedActivityIds: activitiesFor("lisbon").map((a) => a.id) });
    const ch = replaceItem(c, "p-evening");
    expectSound(c, ch);
    expect(ch.add).toHaveLength(1);
    expect(ch.add[0]).toMatchObject({ activityId: FREE_TIME_ACTIVITY_ID, title: "Free time", startTime: "19:00", costMinor: 0 });
    expect(ch.notes.join(" ")).toMatch(/free time/i);
    expect(ch.deltaMinor).toBe(-cost("lisbon-fado-evening", 4));
  });

  it("refuses to touch confirmed, hand-added or unknown items", () => {
    const c = ctx();
    c.items[0] = { ...c.items[0], confirmed: true };
    for (const id of ["p-morning", "hand", "nope"]) {
      const ch = replaceItem(c, id);
      expect(ch.remove).toEqual([]);
      expect(ch.add).toEqual([]);
      expect(ch.notes).toEqual(["Nothing to change here"]);
    }
  });
});

describe("makeDayCheaper", () => {
  it("swaps each paid activity for a strictly cheaper unused one of the same time of day, never raising a cost", () => {
    const c = ctx();
    const ch = makeDayCheaper(c);
    expectSound(c, ch);
    expect(ch.deltaMinor).toBeLessThan(0);
    for (const removed of ch.remove) {
      const a = ch.add.find((x) => x.startTime === removed.startTime)!;
      expect(a.costMinor).toBeLessThan(cost(removed.activityId!, c.people));
    }
    // The afternoon museum (1000 per person) becomes one of the free afternoon activities.
    expect(ch.add.find((a) => a.startTime === "14:00")!.costMinor).toBe(0);
  });

  it("leaves an item alone when nothing strictly cheaper exists", () => {
    const c = ctx({ items: [planned("a", "lisbon-tile-museum", "14:00")], usedActivityIds: ["lisbon-tile-museum", "lisbon-riverside-picnic", "lisbon-factory-market"] });
    const ch = makeDayCheaper(c);
    expect(ch.remove).toEqual([]);
    expect(ch.add).toEqual([]);
    expect(ch.notes).toEqual(["Nothing to change here"]);
    expect(ch.deltaMinor).toBe(0);
  });

  it("never picks a used activity or two of the same", () => {
    const c = ctx({
      items: [planned("a", "lisbon-tile-museum", "14:00"), planned("b", "lisbon-fado-evening", "19:00"), planned("m", "lisbon-hill-town-trip", "09:30")],
      usedActivityIds: ["lisbon-tile-museum", "lisbon-fado-evening", "lisbon-hill-town-trip", "lisbon-riverside-picnic"],
    });
    const ch = makeDayCheaper(c);
    expectSound(c, ch);
    expect(ch.add.map((a) => a.activityId)).not.toContain("lisbon-riverside-picnic");
    expect(new Set(ch.add.map((a) => a.activityId)).size).toBe(ch.add.length);
  });

  it("skips free activities and confirmed ones", () => {
    const c = ctx({ items: [planned("free", "lisbon-riverside-picnic", "14:00"), planned("conf", "lisbon-tile-museum", "14:00", { confirmed: true })], usedActivityIds: ["lisbon-riverside-picnic", "lisbon-tile-museum"] });
    const ch = makeDayCheaper(c);
    expect(ch.remove).toEqual([]);
    expect(ch.notes).toEqual(["Nothing to change here"]);
  });
});

describe("moreFreeTime", () => {
  it("turns the lowest-scoring adjustable paid activity into a titled free-time block at the same time", () => {
    const c = ctx({
      items: [planned("a", "lisbon-hill-town-trip", "09:30"), planned("b", "lisbon-old-town-walk", "10:00"), planned("hand", "lisbon-pastry-walk", "11:00", { adjustable: false })],
      usedActivityIds: ["lisbon-hill-town-trip", "lisbon-old-town-walk", "lisbon-pastry-walk"],
    });
    const ch = moreFreeTime(c);
    expectSound(c, ch);
    // Nature weighs 1 in Lisbon, culture 3: the hill town trip goes.
    expect(ch.remove.map((i) => i.id)).toEqual(["a"]);
    expect(ch.add).toEqual([expect.objectContaining({ activityId: FREE_TIME_ACTIVITY_ID, title: "Free time", startTime: "09:30", costMinor: 0 })]);
    expect(ch.deltaMinor).toBe(-cost("lisbon-hill-town-trip", 4));
  });

  it("removes exactly one item and never a confirmed or hand-added one", () => {
    const c = ctx();
    c.items[0] = { ...c.items[0], confirmed: true };
    const ch = moreFreeTime(c);
    expectSound(c, ch);
    expect(ch.remove).toHaveLength(1);
    expect(["p-afternoon", "p-evening"]).toContain(ch.remove[0].id);
  });

  it("returns an empty change with a note when nothing adjustable and paid is left", () => {
    const c = ctx({ items: [item("hand", { adjustable: false }), item("free"), planned("conf", "lisbon-fado-evening", "19:00", { confirmed: true }), planned("nopay", "lisbon-riverside-picnic", "14:00")] });
    const ch = moreFreeTime(c);
    expect(ch.remove).toEqual([]);
    expect(ch.add).toEqual([]);
    expect(ch.notes).toEqual(["Nothing to change here"]);
    expect(ch.keep).toHaveLength(4);
  });
});

describe("diffDay", () => {
  it("sorts the day into kept, removed and added", () => {
    const before = [item("a"), item("b"), item("c")];
    const d = diffDay(before, [before[0], before[2], { title: "New", startTime: null, activityId: "x" }]);
    expect(d.keep.map((i) => i.id)).toEqual(["a", "c"]);
    expect(d.remove.map((i) => i.id)).toEqual(["b"]);
    expect(d.add).toEqual([{ title: "New", startTime: null, activityId: "x" }]);
  });
});

describe("guarantees across many days", () => {
  it("holds every property on randomized days, for every control", () => {
    const next = rng(20270502);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)];
    for (let n = 0; n < 400; n++) {
      const dest = pick(DESTINATIONS);
      const pool = activitiesFor(dest.id);
      const people = 1 + Math.floor(next() * 14);
      const count = Math.floor(next() * 6);
      const items: DayItem[] = [];
      for (let k = 0; k < count; k++) {
        const a = pick(pool);
        if (items.some((i) => i.activityId === a.id)) continue;
        const r = next();
        items.push({ id: `i${k}`, title: a.title, startTime: next() < 0.9 ? pick(["09:30", "12:00", "14:00", "16:59", "19:00", "21:15"]) : null, activityId: a.id, adjustable: r < 0.8, confirmed: r > 0.6 && r < 0.8 || r > 0.93 });
      }
      if (next() < 0.5) items.push({ id: "free", title: "Free time", startTime: "12:30", activityId: null, adjustable: true, confirmed: false });
      if (next() < 0.5) items.push({ id: "hand", title: "Hand", startTime: "20:00", activityId: null, adjustable: false, confirmed: false });
      const extraUsed = pool.filter(() => next() < 0.3).map((a) => a.id);
      const c: DayContext = {
        destinationId: dest.id,
        people,
        day: "2027-05-02",
        items,
        usedActivityIds: [...new Set([...items.map((i) => i.activityId).filter((x): x is string => !!x), ...extraUsed])],
        filters: { stepFree: next() < 0.3, limitedWalking: next() < 0.3 },
      };
      const copy = JSON.stringify(c);
      for (const [name, run] of controls) {
        const ch = run(c);
        expectSound(c, ch);
        expect(JSON.stringify(run(c)), `${name} is deterministic`).toBe(JSON.stringify(ch));
        if (name === "makeDayCheaper") {
          expect(ch.deltaMinor).toBeLessThanOrEqual(0);
          expect(ch.add.every((a) => a.activityId !== FREE_TIME_ACTIVITY_ID)).toBe(true);
        }
        if (name === "moreFreeTime") {
          expect(ch.deltaMinor).toBeLessThanOrEqual(0);
          expect(ch.remove.length).toBeLessThanOrEqual(1);
        }
      }
      expect(JSON.stringify(c), "the context is never mutated").toBe(copy);
    }
  });

  it("keeps the destination: every suggestion comes from the same destination's sample catalog", () => {
    for (const d of DESTINATIONS) {
      const pool = activitiesFor(d.id);
      const items = pool.slice(0, 3).map((a, i) => planned(`i${i}`, a.id, ["09:30", "14:00", "19:00"][i]));
      const c: DayContext = { destinationId: d.id, people: 4, day: "2027-06-01", items, usedActivityIds: items.map((i) => i.activityId!), filters: { stepFree: false, limitedWalking: false } };
      for (const [, run] of controls) for (const a of run(c).add) if (a.activityId !== FREE_TIME_ACTIVITY_ID) expect(act(a.activityId).destinationId).toBe(d.id);
    }
  });

  it("respects group size limits: an activity the group cannot do is never suggested", () => {
    // Bali's private driver is for 1 to 5 people, Cape Town's scenic drive for 1 to 6, Mexico City's boat for 1 to 12.
    const cases: [string, number, string][] = [["bali", 6, "bali-waterfalls-driver"], ["cape-town", 7, "cape-town-cape-drive"], ["mexico-city", 13, "mexico-city-boat-ride"]];
    for (const [dest, people, banned] of cases) {
      const pool = activitiesFor(dest);
      const items = pool.filter((a) => a.id !== banned).slice(0, 4).map((a, i) => planned(`i${i}`, a.id, ["09:30", "14:00", "19:00", "10:00"][i]));
      const c: DayContext = { destinationId: dest, people, day: "2027-06-01", items, usedActivityIds: items.map((i) => i.activityId!), filters: { stepFree: false, limitedWalking: false } };
      for (const [name, run] of controls) expect(run(c).add.some((a) => a.activityId === banned), `${dest} ${name}`).toBe(false);
    }
    // Inside the limits it is a valid suggestion.
    const ok = ctx({ destinationId: "bali", people: 3, items: [planned("i", "bali-temple-guide", "09:30")], usedActivityIds: ["bali-temple-guide"] });
    expect(suggestNewDay(ok).add.length).toBe(1);
  });

  it("works on generated plans: first day, last day, a one-night trip, with every control", () => {
    for (const nights of [1, 2, 4]) {
      const dest = getDestination("lisbon")!;
      const built = buildItinerary({ destination: dest, people: 4, nights, startDate: "2027-05-01", interests: ["food", "culture"], dietary: [], accessibility: [], pacing: "balanced" });
      const used = built.items.map((i) => i.activityId).filter((x): x is string => !!x);
      for (let d = 1; d <= nights + 1; d++) {
        const items: DayItem[] = built.items
          .filter((i) => i.dayIndex === d && (i.kind === "activity" || i.kind === "free_time"))
          .map((i, k) => ({ id: `d${d}-${k}`, title: i.title, startTime: i.startTime, activityId: i.activityId, adjustable: true, confirmed: false }));
        const c: DayContext = { destinationId: dest.id, people: 4, day: built.items.find((i) => i.dayIndex === d)!.day ?? "2027-05-01", dayIndex: d, items, usedActivityIds: used, filters: { stepFree: false, limitedWalking: false } };
        for (const [, run] of controls) expectSound(c, run(c));
      }
    }
  });
});

describe("cost arithmetic", () => {
  it("is exact integers: the delta is after minus before, per person items times people, per group once", () => {
    const c: DayContext = {
      destinationId: "bali",
      people: 3,
      day: "2027-05-02",
      items: [planned("d", "bali-waterfalls-driver", "09:30")], // 65000 for the group
      usedActivityIds: ["bali-waterfalls-driver"],
      filters: { stepFree: false, limitedWalking: false },
    };
    const ch = replaceItem(c, "d");
    expect(ch.activitiesCostBeforeMinor).toBe(65000);
    const added = ch.add[0];
    expect(added.costMinor).toBe(cost(added.activityId, 3));
    expect(ch.deltaMinor).toBe(added.costMinor - 65000);
    expect(ch.activitiesCostAfterMinor).toBe(added.costMinor);
  });
});

describe("costOfActivity", () => {
  it("prices per person items by the group, per group items once, and anything unknown or not allowed at nothing", () => {
    expect(costOfActivity("lisbon", 4, "lisbon-tile-museum")).toBe(4000);
    expect(costOfActivity("bali", 3, "bali-waterfalls-driver")).toBe(65000);
    expect(costOfActivity("bali", 6, "bali-waterfalls-driver")).toBe(0);
    expect(costOfActivity("lisbon", 4, FREE_TIME_ACTIVITY_ID)).toBe(0);
    expect(costOfActivity("lisbon", 4, "bali-temple-guide")).toBe(0);
    expect(costOfActivity("lisbon", 4, null)).toBe(0);
  });
});
