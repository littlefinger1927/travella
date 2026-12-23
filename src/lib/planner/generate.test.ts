import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays } from "../dateOverlap";
import { divRoundHalfUp } from "./cost";
import { generatePlans } from "./generate";
import { DESTINATIONS, getDestination } from "./sampleData";
import { CATEGORIES, INTERESTS, type PlannerInput, type TripPlan } from "./types";
import { baseInput, input, rng } from "./testFixtures";

afterEach(() => vi.restoreAllMocks());

const sum = (b: Record<string, number>) => Object.values(b).reduce((a, c) => a + c, 0);

/** Every key anywhere in the value, to prove nothing booking-shaped is ever produced. */
function keysOf(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      keysOf(v, out);
    }
  }
  return out;
}
const strings = (value: unknown, out: string[] = []): string[] => {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => strings(v, out));
  return out;
};

function checkPlan(plan: TripPlan, inp: PlannerInput) {
  expect(plan.currency).toBe("USD");
  expect(plan.priceConfidence).toBe("sample");
  expect(Object.keys(plan.budgetBreakdown)).toEqual([...CATEGORIES]);
  expect(sum(plan.budgetBreakdown)).toBe(plan.totalMinor);
  expect(plan.perPersonMinor).toBe(divRoundHalfUp(plan.totalMinor, inp.people));
  const budget = inp.budgetMode === "per_person" ? inp.budgetMinor * inp.people : inp.budgetMinor;
  expect(plan.fitsBudget).toBe(plan.totalMinor <= budget);
  expect(plan.overBudgetMinor).toBe(Math.max(0, plan.totalMinor - budget));
  expect(plan.budgetUsedPercent).toBe(divRoundHalfUp(plan.totalMinor * 100, budget));
  expect(plan.budgetMinor).toBe(inp.budgetMinor);
  expect(plan.budgetMode).toBe(inp.budgetMode);
  expect(plan.nights).toBe(inp.nights);
  expect(plan.people).toBe(inp.people);
  expect(plan.assumptions.length).toBeGreaterThanOrEqual(6);
  expect(plan.title.length).toBeGreaterThan(0);
  expect(plan.title.length).toBeLessThanOrEqual(120);
  expect(plan.destination.length).toBeLessThanOrEqual(120);
  expect(plan.itinerary.length).toBeLessThanOrEqual(400);
  for (const item of plan.itinerary) {
    expect(item.confidence).toBe("sample");
    expect(item.dayIndex).toBeGreaterThanOrEqual(1);
    expect(item.dayIndex).toBeLessThanOrEqual(inp.nights + 1);
    expect(item.title.length).toBeGreaterThanOrEqual(1);
    expect(item.title.length).toBeLessThanOrEqual(120);
    expect(Number.isInteger(item.priceMinor) && item.priceMinor >= 0).toBe(true);
  }
  // Honesty: nothing that looks like a booking, a provider, a rating or an external id.
  expect(keysOf(plan).filter((k) => /url|link|provider|rating|stars|review|booking|external|href/i.test(k))).toEqual([]);
  expect(strings(plan).filter((s) => /https?:|www\.|viator|getyourguide|tripadvisor|booking\.com|★/i.test(s))).toEqual([]);
  expect(plan.notes.concat(plan.assumptions).join(" ")).toMatch(/sample/i);
}

describe("input handling", () => {
  it("returns no plans and a friendly reason for invalid input", () => {
    const r = generatePlans({ ...baseInput, people: 0 });
    expect(r.plans).toEqual([]);
    expect(r.reason).toMatch(/group size/i);
  });
});

describe("pick for us", () => {
  const r = generatePlans(input());

  it("returns three plans for three distinct destinations", () => {
    expect(r.plans).toHaveLength(3);
    expect(new Set(r.plans.map((p) => p.destinationId)).size).toBe(3);
    expect(r.reason).toBeNull();
    for (const p of r.plans) checkPlan(p, baseInput);
  });

  it("gives each plan a stable, different id and names the destination in the title", () => {
    expect(new Set(r.plans.map((p) => p.id)).size).toBe(3);
    expect(generatePlans(input()).plans.map((p) => p.id)).toEqual(r.plans.map((p) => p.id));
    for (const p of r.plans) expect(p.title).toContain(getDestination(p.destinationId)!.name);
  });

  it("favours destinations that match the interests", () => {
    const nature = generatePlans(input({ interests: ["nature", "adventure"], budgetMinor: 5_000_000 })).plans.map((p) => p.destinationId);
    expect(nature).toContain("reykjavik");
    expect(nature).not.toContain("lisbon");
    const city = generatePlans(input({ interests: ["nightlife", "shopping", "food"], budgetMinor: 5_000_000 })).plans.map((p) => p.destinationId);
    expect(city).toContain("tokyo");
    expect(city).not.toContain("bali");
  });

  it("prefers the cheaper destinations when the budget is tight", () => {
    const tight = generatePlans(input({ interests: [], budgetMinor: 250_000, nights: 4 })).plans;
    const roomy = generatePlans(input({ interests: [], budgetMinor: 50_000_000, nights: 4 })).plans;
    const avg = (ps: TripPlan[]) => ps.reduce((a, p) => a + p.totalMinor, 0) / ps.length;
    expect(avg(tight)).toBeLessThanOrEqual(avg(roomy));
  });

  it("gives a small season bonus when the start month is a good month, and says so in the notes", () => {
    const withDate = generatePlans(input({ startDate: "2027-05-10", interests: [] })).plans;
    expect(withDate.length).toBeGreaterThan(0);
    for (const p of withDate) {
      const d = getDestination(p.destinationId)!;
      const good = d.bestMonths.includes(5);
      expect(p.notes.join(" ")).toMatch(good ? /usually a good time/i : /outside the usual/i);
      expect(p.notes.join(" ")).toMatch(/general guidance/i);
    }
    // No date, no season claim.
    for (const p of generatePlans(input({ startDate: null })).plans) expect(p.notes.join(" ")).not.toMatch(/good time|outside the usual/i);
  });
});

describe("known destination", () => {
  const known = (over: Partial<PlannerInput> = {}) => input({ destinationMode: "known", destinationId: "lisbon", ...over });

  it("returns three variants of the one destination: Lean, Balanced, Comfortable", () => {
    const r = generatePlans(known());
    expect(r.plans).toHaveLength(3);
    expect(r.plans.map((p) => p.variant)).toEqual(["lean", "balanced", "comfortable"]);
    expect(r.plans.every((p) => p.destinationId === "lisbon")).toBe(true);
    expect(r.plans.map((p) => p.title)).toEqual(["Lisbon: Lean", "Lisbon: Balanced", "Lisbon: Comfortable"]);
    expect(r.plans.map((p) => p.style)).toEqual(["budget", "balanced", "premium"]);
    const [lean, balanced, comfortable] = r.plans;
    expect(lean.totalMinor).toBeLessThan(balanced.totalMinor);
    expect(balanced.totalMinor).toBeLessThan(comfortable.totalMinor);
    for (const p of r.plans) checkPlan(p, known());
  });

  it("clamps the style step at both ends", () => {
    expect(generatePlans(known({ style: "budget" })).plans.map((p) => p.style)).toEqual(["budget", "budget", "balanced"]);
    expect(generatePlans(known({ style: "premium" })).plans.map((p) => p.style)).toEqual(["balanced", "premium", "premium"]);
  });

  it("keeps the variants different even when the style is clamped", () => {
    const r = generatePlans(known({ style: "premium" }));
    expect(r.plans.length).toBeGreaterThanOrEqual(2);
    expect(new Set(r.plans.map((p) => JSON.stringify([p.style, p.totalMinor, p.itinerary]))).size).toBe(r.plans.length);
  });

  it("the Lean plan schedules fewer paid activities than the Balanced plan", () => {
    const [lean, balanced] = generatePlans(known({ nights: 5 })).plans;
    const paid = (p: TripPlan) => p.itinerary.filter((i) => i.kind === "activity").length;
    expect(paid(lean)).toBeLessThan(paid(balanced));
  });
});

describe("when little or nothing fits", () => {
  it("returns fewer than three plans, without filler, and says why", () => {
    const r = generatePlans(input({ interests: ["family"] }));
    expect(r.plans.length).toBeGreaterThanOrEqual(1);
    expect(r.plans.length).toBeLessThan(3);
    expect(new Set(r.plans.map((p) => p.destinationId)).size).toBe(r.plans.length);
    expect(r.reason).toMatch(/only \d/i);
  });

  it("returns an empty result with a friendly reason when nothing fits", () => {
    const r = generatePlans(input({ interests: ["adventure"], accessibility: ["step_free"] }));
    expect(r.plans).toEqual([]);
    expect(r.reason).toMatch(/no sample destination|none of our sample/i);
    expect(r.reason).toMatch(/interests|access/i);
  });

  it("does the same for a known destination that has nothing matching", () => {
    const r = generatePlans(input({ destinationMode: "known", destinationId: "bali", interests: ["adventure"], accessibility: ["step_free"] }));
    expect(r.plans).toEqual([]);
    expect(r.reason).toContain("Bali");
  });

  it("never trims a plan to fit: an over budget plan is returned and flagged", () => {
    const r = generatePlans(input({ budgetMinor: 1000 }));
    expect(r.plans.length).toBe(3);
    for (const p of r.plans) {
      expect(p.fitsBudget).toBe(false);
      expect(p.overBudgetMinor).toBe(p.totalMinor - 1000);
      expect(p.budgetUsedPercent).toBeGreaterThan(100);
    }
  });
});

describe("budget fit", () => {
  it("converts a per person budget to a group budget exactly", () => {
    const group = generatePlans(input({ budgetMinor: 2_000_000, budgetMode: "total", destinationMode: "known", destinationId: "bali" })).plans;
    const each = generatePlans(input({ budgetMinor: 500_000, budgetMode: "per_person", destinationMode: "known", destinationId: "bali" })).plans;
    expect(each.map((p) => p.totalMinor)).toEqual(group.map((p) => p.totalMinor));
    expect(each.map((p) => p.fitsBudget)).toEqual(group.map((p) => p.fitsBudget));
    expect(each.map((p) => p.budgetUsedPercent)).toEqual(group.map((p) => p.budgetUsedPercent));
  });

  it("fits exactly at the total and is over by one cent below it", () => {
    const known = (budgetMinor: number) => input({ destinationMode: "known", destinationId: "bali", budgetMinor });
    const total = generatePlans(known(10_000_000)).plans[1].totalMinor;
    const exact = generatePlans(known(total)).plans[1];
    expect(exact.fitsBudget).toBe(true);
    expect(exact.overBudgetMinor).toBe(0);
    const under = generatePlans(known(total - 1)).plans[1];
    expect(under.fitsBudget).toBe(false);
    expect(under.overBudgetMinor).toBe(1);
  });

  it("leaves flights out when asked", () => {
    for (const p of generatePlans(input({ includeFlights: false })).plans) {
      expect(p.budgetBreakdown.flights).toBe(0);
      expect(p.assumptions.join(" ")).toMatch(/flights are not included/i);
    }
  });
});

describe("dates", () => {
  it("dates every item inside the plan's range when a start date is given", () => {
    const r = generatePlans(input({ startDate: "2027-12-30", nights: 5 }));
    for (const p of r.plans) {
      expect(p.startDate).toBe("2027-12-30");
      for (const i of p.itinerary) {
        expect(i.day! >= "2027-12-30" && i.day! <= addDays("2027-12-30", 5)).toBe(true);
      }
    }
    for (const p of generatePlans(input({ startDate: null })).plans) {
      expect(p.startDate).toBeNull();
      for (const i of p.itinerary) expect("day" in i).toBe(false);
    }
  });
});

describe("assumptions", () => {
  it("lists the people, rooms, nights, flight origin, meals, transport, reserve and currency in plain words", () => {
    const [p] = generatePlans(input({ people: 5, nights: 3 })).plans;
    const text = p.assumptions.join("\n");
    expect(text).toMatch(/5 people/);
    expect(text).toMatch(/3 rooms/);
    expect(text).toMatch(/3 nights/);
    expect(text).toMatch(/North America/);
    expect(text).toMatch(/food/i);
    expect(text).toMatch(/local transport/i);
    expect(text).toMatch(/10%/);
    expect(text).toMatch(/US dollars/);
    expect(text).toMatch(/not a quote/i);
    expect(text).not.toMatch(/Chicago/); // the city is display-only and never reaches a plan
  });
});

describe("determinism and sensitivity", () => {
  it("gives byte-identical output for the same input and never reads the clock or randomness", () => {
    const random = vi.spyOn(Math, "random");
    const now = vi.spyOn(Date, "now");
    const a = JSON.stringify(generatePlans(input({ startDate: "2027-05-10", dietary: ["vegan"] })));
    const b = JSON.stringify(generatePlans(input({ startDate: "2027-05-10", dietary: ["vegan"] })));
    expect(a).toBe(b);
    expect(random).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
  });

  it("changes when one interest changes", () => {
    const a = JSON.stringify(generatePlans(input({ interests: ["food"] })));
    const b = JSON.stringify(generatePlans(input({ interests: ["nature"] })));
    expect(a).not.toBe(b);
  });

  it("ignores the order interests were ticked in and the departure city text", () => {
    const a = JSON.stringify(generatePlans(input({ interests: ["food", "culture"] })));
    expect(JSON.stringify(generatePlans(input({ interests: ["culture", "food"] })))).toBe(a);
    expect(JSON.stringify(generatePlans(input({ departureCity: "Somewhere else" })))).toBe(a);
  });
});

describe("property check over many random inputs", () => {
  it("keeps every honesty and arithmetic invariant", () => {
    const next = rng(99);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
    const subset = <T,>(xs: readonly T[]) => xs.filter(() => next() < 0.3);
    for (let i = 0; i < 150; i++) {
      const inp: PlannerInput = {
        budgetMinor: 1 + Math.floor(next() * 20_000_000),
        budgetMode: pick(["total", "per_person"] as const),
        people: 1 + Math.floor(next() * 50),
        departureCity: "Anywhere",
        departureRegion: pick(["north_america", "europe", "asia", "oceania", "south_america", "africa", "middle_east"] as const),
        destinationMode: next() < 0.5 ? "known" : "pick_for_us",
        destinationId: pick(DESTINATIONS).id,
        nights: 1 + Math.floor(next() * 21),
        startDate: next() < 0.5 ? null : addDays("2027-01-01", Math.floor(next() * 700)),
        interests: subset(INTERESTS),
        style: pick(["budget", "balanced", "premium"] as const),
        accommodation: pick(["hotel", "apartment", "hostel", "no_preference"] as const),
        includeFlights: next() < 0.7,
        dietary: subset(["vegetarian", "vegan", "halal", "kosher", "gluten_free", "allergies"] as const),
        accessibility: subset(["step_free", "limited_walking", "visual", "hearing"] as const),
      };
      const r = generatePlans(inp);
      expect(r.plans.length).toBeLessThanOrEqual(3);
      if (r.plans.length < 3) expect(r.reason, JSON.stringify(inp)).not.toBeNull();
      expect(new Set(r.plans.map((p) => p.id)).size).toBe(r.plans.length);
      for (const p of r.plans) checkPlan(p, { ...inp, destinationId: inp.destinationMode === "known" ? inp.destinationId : null });
    }
  });
});

describe("plan id", () => {
  it("does not depend on dietary or access answers or the city, so it cannot confirm a guessed need", () => {
    const base = { ...baseInput, destinationMode: "known" as const, destinationId: "lisbon" };
    const a = generatePlans({ ...base, dietary: [], accessibility: [] }).plans.map((p) => p.id);
    const b = generatePlans({ ...base, dietary: ["halal", "allergies"], accessibility: ["step_free", "hearing"], departureCity: "Elsewhere" }).plans.map((p) => p.id);
    expect(b).toEqual(a);
    expect(generatePlans({ ...base, nights: 5 }).plans.map((p) => p.id)).not.toEqual(a);
  });
});
