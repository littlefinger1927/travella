import { describe, expect, it } from "vitest";
import { comparePlans, freeActivities, freeTimeDays, paidActivities } from "./compare";
import { generatePlans } from "./generate";
import { CATEGORIES, type TripPlan } from "./types";
import { input } from "./testFixtures";

const lisbon = (budgetMinor = 400000) =>
  generatePlans(input({ destinationMode: "known", destinationId: "lisbon", budgetMinor })).plans;
const [lean, balanced, comfortable] = lisbon();

const ok = (plans: TripPlan[], opts?: Parameters<typeof comparePlans>[1]) => {
  const r = comparePlans(plans, opts);
  if (!r.ok) throw new Error(r.error);
  return r;
};
const row = (c: ReturnType<typeof ok>, key: string) => c.rows.find((r) => r.key === key)!;

describe("comparePlans", () => {
  it("refuses zero, one and four plans with a plain error, and never throws", () => {
    for (const plans of [[], [lean], [lean, balanced, comfortable, lean]]) {
      const r = comparePlans(plans);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error).toMatch(/two or three|up to three/);
    }
    expect(() => comparePlans(undefined as unknown as TripPlan[])).not.toThrow();
    expect(comparePlans(null as unknown as TripPlan[]).ok).toBe(false);
    expect(comparePlans([lean, undefined as unknown as TripPlan]).ok).toBe(false);
  });

  it("asserts US dollars", () => {
    const eur = { ...balanced, currency: "EUR" } as unknown as TripPlan;
    const r = comparePlans([lean, eur]);
    expect(!r.ok && r.error).toMatch(/US dollars/);
  });

  it("compares two plans and three plans, with a cell for every plan in every row", () => {
    for (const plans of [[lean, balanced], [lean, balanced, comfortable]]) {
      const c = ok(plans);
      expect(c.plans).toHaveLength(plans.length);
      for (const r of c.rows) expect(r.cells).toHaveLength(plans.length);
    }
  });

  it("per-person and total rows hold the plans' own numbers and the category rows sum to the total", () => {
    const c = ok([lean, balanced, comfortable]);
    expect(row(c, "total").cells.map((x) => x.value)).toEqual([lean.totalMinor, balanced.totalMinor, comfortable.totalMinor]);
    expect(row(c, "perPerson").cells.map((x) => x.value)).toEqual([lean.perPersonMinor, balanced.perPersonMinor, comfortable.perPersonMinor]);
    c.plans.forEach((_, i) => {
      const sum = CATEGORIES.reduce((s, cat) => s + row(c, `cat-${cat}`).cells[i].value!, 0);
      expect(sum).toBe(row(c, "total").cells[i].value);
    });
  });

  it("marks the lowest value with a flag on a numeric row, only when the values differ, and gives the spread", () => {
    const c = ok([lean, balanced, comfortable]);
    const total = row(c, "total");
    const min = Math.min(...total.cells.map((x) => x.value!));
    expect(total.cells.filter((x) => x.lowest).map((x) => x.value)).toEqual([min]);
    expect(total.spread).not.toBeNull();
    const nights = row(c, "nights"); // all four nights: nothing to mark
    expect(nights.cells.some((x) => x.lowest)).toBe(false);
    expect(nights.spread).toBeNull();
    // Text rows never get markers.
    for (const key of ["destination", "style", "fits"]) expect(row(c, key).cells.some((x) => x.lowest)).toBe(false);
    // Two plans with the same total mark both.
    const twin = { ...balanced, id: "twin" };
    const same = ok([balanced, twin, comfortable]);
    expect(row(same, "total").cells.filter((x) => x.lowest)).toHaveLength(2);
  });

  it("shows fit and the amount over or under in words", () => {
    const c = ok([lean, balanced], undefined);
    for (const [i, p] of [lean, balanced].entries()) {
      expect(row(c, "fits").cells[i].display).toBe(p.fitsBudget ? "✓ Fits" : "▲ Over budget");
      const gap = p.totalMinor - p.budgetTotalMinor;
      expect(row(c, "gap").cells[i].display).toMatch(gap > 0 ? /^Over by \$/ : gap < 0 ? /^Under by \$/ : /^Exactly on budget$/);
    }
  });

  it("counts paid activities, free activities and free-time days from the itinerary", () => {
    const c = ok([lean, balanced, comfortable]);
    [lean, balanced, comfortable].forEach((p, i) => {
      expect(row(c, "paid").cells[i].value).toBe(paidActivities(p));
      expect(row(c, "free").cells[i].value).toBe(freeActivities(p));
      expect(row(c, "freeDays").cells[i].value).toBe(freeTimeDays(p));
    });
    expect(freeTimeDays(lean)).toBeGreaterThan(0);
    expect(freeActivities(lean) + paidActivities(lean)).toBe(lean.itinerary.filter((i) => i.kind === "activity").length);
  });

  it("adds a votes row only when votes are given", () => {
    expect(ok([lean, balanced]).rows.some((r) => r.key === "votes")).toBe(false);
    const c = ok([lean, balanced], { votes: { [lean.id]: { up: 2, maybe: 1, down: 0 } } });
    expect(row(c, "votes").cells.map((x) => x.display)).toEqual(["2 interested, 1 maybe, 0 skip", "No votes yet"]);
    expect(row(c, "votes").cells.some((x) => x.lowest)).toBe(false);
    const zero = ok([lean, balanced], { votes: { [lean.id]: { up: 0, maybe: 0, down: 0 } } });
    expect(row(zero, "votes").cells.map((x) => x.display)).toEqual(["No votes yet", "No votes yet"]);
  });

  it("writes at most four plain difference lines from templates", () => {
    const c = ok([lean, balanced, comfortable]);
    expect(c.differences.length).toBeGreaterThan(0);
    expect(c.differences.length).toBeLessThanOrEqual(4);
    expect(c.differences[0]).toContain(lean.title);
    expect(c.differences.join(" ")).not.toMatch(/https?:|rating|verified/i);
    const other = generatePlans(input({ destinationMode: "known", destinationId: "bali" })).plans[1];
    const mixed = ok([balanced, other]);
    expect(mixed.differences.length).toBeLessThanOrEqual(4);
    expect(mixed.differences.join(" ")).toContain("Bali");
  });

  it("says when plans cost the same, and when none or all of them fit", () => {
    const c = ok([balanced, { ...balanced, id: "twin", title: "Twin" }]);
    expect(c.differences[0]).toMatch(/cost the same/);
    const rich = lisbon(100_000_000);
    expect(ok(rich).differences.join(" ")).toContain("All of these fit the budget");
    const poor = lisbon(100);
    expect(ok(poor).differences.join(" ")).toContain("None of these fit the budget");
  });

  it("is deterministic and does not change the plans it is given", () => {
    const before = JSON.stringify([lean, balanced]);
    expect(JSON.stringify(comparePlans([lean, balanced]))).toBe(JSON.stringify(comparePlans([lean, balanced])));
    expect(JSON.stringify([lean, balanced])).toBe(before);
  });
});
