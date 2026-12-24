import { describe, expect, it } from "vitest";
import { addDays } from "../dateOverlap";
import { buildItinerary, type BuildParams } from "./itineraryBuilder";
import { ACTIVITIES, getDestination } from "./sampleData";
import { isActivityEligible } from "./cost";

const dest = (id: string) => getDestination(id)!;

const params = (over: Partial<BuildParams> = {}): BuildParams => ({
  destination: dest("lisbon"),
  people: 4,
  nights: 4,
  startDate: null,
  interests: ["food", "culture"],
  dietary: [],
  accessibility: [],
  pacing: "balanced",
  ...over,
});

const byDay = <T extends { dayIndex: number }>(items: T[]) => {
  const m = new Map<number, T[]>();
  for (const i of items) m.set(i.dayIndex, [...(m.get(i.dayIndex) ?? []), i]);
  return m;
};

describe("shape", () => {
  it("produces a day for every day 1..nights+1, with arrival first and departure last", () => {
    const { items } = buildItinerary(params({ nights: 3 }));
    const days = byDay(items);
    expect([...days.keys()]).toEqual([1, 2, 3, 4]);
    expect(days.get(1)![0].kind).toBe("arrival");
    expect(days.get(4)!.at(-1)!.kind).toBe("departure");
    expect(items.filter((i) => i.kind === "arrival")).toHaveLength(1);
    expect(items.filter((i) => i.kind === "departure")).toHaveLength(1);
  });

  it("orders items by day and then by time, with valid HH:MM times", () => {
    const { items } = buildItinerary(params({ nights: 6 }));
    for (const i of items) expect(i.startTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
    for (let k = 1; k < items.length; k++) {
      const a = items[k - 1];
      const b = items[k];
      expect(a.dayIndex < b.dayIndex || (a.dayIndex === b.dayIndex && a.startTime <= b.startTime)).toBe(true);
    }
  });

  it("makes arrival and departure days lighter: at most one activity each", () => {
    for (const pacing of ["lean", "balanced", "comfortable"] as const) {
      const { items } = buildItinerary(params({ nights: 5, pacing }));
      const days = byDay(items);
      for (const d of [1, 6]) expect(days.get(d)!.filter((i) => i.kind === "activity").length).toBeLessThanOrEqual(1);
    }
  });

  it("gives middle days at most two activities and one explicit free-time block", () => {
    const { items } = buildItinerary(params({ nights: 4 }));
    const days = byDay(items);
    for (const d of [2, 3, 4]) {
      const list = days.get(d)!;
      expect(list.filter((i) => i.kind === "activity").length).toBeLessThanOrEqual(2);
      expect(list.filter((i) => i.kind === "free_time")).toHaveLength(1);
    }
  });

  it("has a one-night trip with just an arrival day and a departure day", () => {
    const { items } = buildItinerary(params({ nights: 1 }));
    expect([...byDay(items).keys()]).toEqual([1, 2]);
    expect(items.filter((i) => i.kind === "free_time")).toHaveLength(0);
  });

  it("handles the longest trip, 21 nights, without repeating any activity", () => {
    const { items, activities } = buildItinerary(params({ nights: 21 }));
    expect([...byDay(items).keys()]).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));
    const ids = items.filter((i) => i.activityId).map((i) => i.activityId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(activities.map((a) => a.id).sort()).toEqual([...ids].sort());
    // Only eight sample activities exist, so later days are honest free time, not filler.
    for (let d = 2; d <= 21; d++) expect(byDay(items).get(d)!.some((i) => i.kind === "free_time")).toBe(true);
  });

  it("marks every item as a sample and carries no price for non-activities", () => {
    const { items } = buildItinerary(params({ dietary: ["vegan"] }));
    for (const i of items) {
      expect(i.confidence).toBe("sample");
      if (i.kind !== "activity") {
        expect(i.priceMinor).toBe(0);
        expect(i.activityId).toBeNull();
      } else {
        expect(i.activityId).not.toBeNull();
      }
    }
  });

  it("uses the activity's own price and unit, and says the price is a sample estimate in the note", () => {
    const { items } = buildItinerary(params());
    for (const i of items.filter((x) => x.kind === "activity")) {
      const a = ACTIVITIES.find((x) => x.id === i.activityId)!;
      expect(i.priceMinor).toBe(a.priceMinor);
      expect(i.pricingUnit).toBe(a.pricingUnit);
      expect(i.title).toBe(a.title);
      expect(i.category).toBe(a.category);
      expect(i.note).toMatch(/sample estimate/i);
    }
  });
});

describe("choosing activities", () => {
  it("prefers activities that match the interests", () => {
    const food = buildItinerary(params({ interests: ["food"], nights: 2 })).activities;
    expect(food.some((a) => a.category === "food")).toBe(true);
    const nightlife = buildItinerary(params({ interests: ["nightlife"], nights: 2 })).activities;
    expect(nightlife.some((a) => a.category === "nightlife")).toBe(true);
    expect(JSON.stringify(food)).not.toBe(JSON.stringify(nightlife));
  });

  it("is deterministic", () => {
    expect(JSON.stringify(buildItinerary(params({ nights: 7 })))).toBe(JSON.stringify(buildItinerary(params({ nights: 7 }))));
  });

  it("never uses an activity whose group limits exclude the group", () => {
    const limited = ACTIVITIES.find((a) => a.destinationId === "bali" && a.groupMax !== undefined)!;
    const inRange = buildItinerary(params({ destination: dest("bali"), people: limited.groupMax!, interests: [limited.category], nights: 3 }));
    expect(inRange.activities.map((a) => a.id)).toContain(limited.id);
    const tooMany = buildItinerary(params({ destination: dest("bali"), people: limited.groupMax! + 1, interests: [limited.category], nights: 3 }));
    expect(tooMany.activities.map((a) => a.id)).not.toContain(limited.id);
    for (const a of tooMany.activities) expect(isActivityEligible(a, limited.groupMax! + 1)).toBe(true);
  });

  it("lean pacing keeps arrival and departure days free of paid plans and gives middle days one activity", () => {
    const { items } = buildItinerary(params({ nights: 4, pacing: "lean" }));
    const days = byDay(items);
    expect(days.get(1)!.filter((i) => i.kind === "activity")).toHaveLength(0);
    expect(days.get(5)!.filter((i) => i.kind === "activity")).toHaveLength(0);
    for (const d of [2, 3, 4]) expect(days.get(d)!.filter((i) => i.kind === "activity").length).toBeLessThanOrEqual(1);
  });
});

describe("accessibility", () => {
  it("uses only step-free activities when step-free is requested", () => {
    const { activities } = buildItinerary(params({ accessibility: ["step_free"], nights: 3 }));
    expect(activities.length).toBeGreaterThan(0);
    for (const a of activities) expect(a.accessibility.stepFree).toBe(true);
  });

  it("uses only limited-walking activities when that is requested", () => {
    const { activities } = buildItinerary(params({ accessibility: ["limited_walking"], nights: 3 }));
    expect(activities.length).toBeGreaterThan(0);
    for (const a of activities) expect(a.accessibility.limitedWalking).toBe(true);
  });

  it("falls back to free time, and says so, when too few accessible activities remain", () => {
    const r = buildItinerary(params({ destination: dest("reykjavik"), accessibility: ["step_free", "limited_walking"], nights: 8 }));
    const eligible = ACTIVITIES.filter((a) => a.destinationId === "reykjavik" && a.accessibility.stepFree && a.accessibility.limitedWalking);
    expect(r.activities.length).toBeLessThanOrEqual(eligible.length);
    expect(r.items.filter((i) => i.kind === "free_time").length).toBeGreaterThanOrEqual(7);
    expect(r.assumptions.join(" ")).toMatch(/step-free|walking/i);
    expect(r.assumptions.join(" ")).toMatch(/free time/i);
  });

  it("says plainly that visual and hearing needs are not filtered", () => {
    const r = buildItinerary(params({ accessibility: ["visual", "hearing"] }));
    expect(r.assumptions.join(" ")).toMatch(/visual|hearing/i);
    expect(r.assumptions.join(" ")).toMatch(/check/i);
  });
});

describe("dietary notes", () => {
  it("adds one plain meal note per day and never claims a place is suitable", () => {
    const { items } = buildItinerary(params({ nights: 3, dietary: ["vegetarian", "gluten_free"] }));
    const notes = items.filter((i) => i.kind === "meal_note");
    expect(notes).toHaveLength(4);
    expect(new Set(notes.map((n) => n.dayIndex)).size).toBe(4);
    for (const n of notes) {
      expect(n.title).toMatch(/^Food: look for /);
      expect(n.title).toMatch(/vegetarian/i);
      expect(n.title).toMatch(/gluten-free/i);
      expect(n.title).toMatch(/check each place before you go/i);
      expect(`${n.title} ${n.note}`).not.toMatch(/suitable|guarantee|safe|certified|friendly|suits/i);
      expect(n.priceMinor).toBe(0);
    }
  });

  it("tells people with allergies to tell every place", () => {
    const { items } = buildItinerary(params({ nights: 1, dietary: ["allergies"] }));
    expect(items.find((i) => i.kind === "meal_note")!.title).toMatch(/allerg/i);
  });

  it("adds none when there are no dietary needs", () => {
    expect(buildItinerary(params({ nights: 3 })).items.filter((i) => i.kind === "meal_note")).toHaveLength(0);
  });
});

describe("dates", () => {
  it("carries only dayIndex when dates are flexible", () => {
    const { items } = buildItinerary(params({ startDate: null }));
    for (const i of items) expect("day" in i).toBe(false);
  });

  it("puts real ISO days on every item, first day = start, last day = start + nights", () => {
    const start = "2027-05-03";
    const { items } = buildItinerary(params({ startDate: start, nights: 4 }));
    for (const i of items) expect(i.day).toBe(addDays(start, i.dayIndex - 1));
    expect(items[0].day).toBe(start);
    expect(items.at(-1)!.day).toBe("2027-05-07");
  });

  it("keeps every day inside the plan's range at the boundaries (one night, 21 nights, month and year ends)", () => {
    for (const [start, nights] of [["2027-05-03", 1], ["2027-12-31", 21], ["2028-02-28", 2], ["2027-05-03", 21]] as const) {
      const { items } = buildItinerary(params({ startDate: start, nights }));
      const first = start;
      const last = addDays(start, nights);
      for (const i of items) {
        expect(i.day! >= first && i.day! <= last, `${start}+${nights} ${i.day}`).toBe(true);
      }
      expect(items.some((i) => i.day === first)).toBe(true);
      expect(items.some((i) => i.day === last)).toBe(true);
    }
  });
});

describe("optimizer levers", () => {
  it("change nothing by default", () => {
    expect(JSON.stringify(buildItinerary(params({ dropActivityIds: [], preferFree: false })))).toBe(JSON.stringify(buildItinerary(params())));
  });

  it("dropActivityIds leaves that activity out, keeps its slot as free time and never reuses it", () => {
    const base = buildItinerary(params({ nights: 5 }));
    const victim = base.activities.find((a) => a.priceMinor > 0)!;
    const out = buildItinerary(params({ nights: 5, dropActivityIds: [victim.id] }));
    expect(out.activities.map((a) => a.id)).not.toContain(victim.id);
    expect(out.items.some((i) => i.activityId === victim.id)).toBe(false);
    expect(out.activities).toHaveLength(base.activities.length - 1);
    // Every other activity is exactly where it was.
    expect(out.items.filter((i) => i.kind === "activity").map((i) => i.activityId)).toEqual(
      base.items.filter((i) => i.kind === "activity" && i.activityId !== victim.id).map((i) => i.activityId),
    );
    // The itinerary does not claim the pool ran short just because one was dropped.
    expect(out.assumptions).toEqual(base.assumptions);
  });

  it("preferFree chooses free activities first within the matching interests, without repeating", () => {
    const base = buildItinerary(params({ nights: 6 }));
    const free = buildItinerary(params({ nights: 6, preferFree: true }));
    const cost = (xs: { priceMinor: number }[]) => xs.reduce((s, a) => s + a.priceMinor, 0);
    expect(cost(free.activities)).toBeLessThanOrEqual(cost(base.activities));
    expect(new Set(free.activities.map((a) => a.id)).size).toBe(free.activities.length);
    for (const a of free.activities) expect(isActivityEligible(a, 4)).toBe(true);
  });
});
