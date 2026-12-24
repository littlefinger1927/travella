import { describe, expect, it } from "vitest";
import { findDestinations, FIT_ORDER, type FinderInput } from "./finder";
import { generatePlans } from "./generate";
import { DESTINATIONS } from "./sampleData";
import { input } from "./testFixtures";

const base: FinderInput = {
  budgetMinor: 600000,
  budgetMode: "total",
  people: 4,
  nights: 4,
  departureRegion: "north_america",
  interests: ["food", "culture"],
  style: "balanced",
};
const ok = (over: Partial<FinderInput> = {}) => {
  const r = findDestinations({ ...base, ...over });
  if (!r.ok) throw new Error(r.errors.join(" "));
  return r.rows;
};

describe("findDestinations", () => {
  it("returns one preliminary row for each of the six sample destinations and says how many there are", () => {
    const r = findDestinations(base);
    expect(r.ok && r.sampleSize).toBe(6);
    const rows = ok();
    expect(rows.map((x) => x.destinationId).sort()).toEqual(DESTINATIONS.map((d) => d.id).sort());
    expect(rows.every((x) => x.preliminary === true)).toBe(true);
  });

  it("splits travel and on-site so that they sum to the total, and agrees with a real plan", () => {
    for (const row of ok()) {
      expect(row.travelMinor + row.onSiteMinor).toBe(row.totalMinor);
      const plan = generatePlans(input({ ...base, destinationMode: "known", destinationId: row.destinationId, nights: 4, departureRegion: "north_america", accommodation: "no_preference" })).plans.find((p) => p.variant === "balanced")!;
      // The default plan is the "balanced pacing, your style" plan: same maths as the Balanced variant.
      expect(plan.budgetBreakdown.flights).toBe(row.travelMinor);
      expect(plan.totalMinor).toBe(row.totalMinor);
    }
  });

  it("grades fit from total against budget with words, in order", () => {
    const rows = ok({ budgetMinor: 100_000_000 });
    expect(rows.every((r) => r.fit === "strong")).toBe(true);
    const tiny = ok({ budgetMinor: 100 });
    expect(tiny.every((r) => r.fit === "out of reach")).toBe(true);
    const mixed = ok({ budgetMinor: 450000 });
    const seen = new Set(mixed.map((r) => r.fit));
    expect(seen.size).toBeGreaterThan(1);
    for (const r of mixed) {
      const budget = 450000;
      const expected = r.totalMinor * 100 <= budget * 85 ? "strong" : r.totalMinor <= budget ? "possible" : r.totalMinor * 100 <= budget * 120 ? "stretch" : "out of reach";
      expect(r.fit).toBe(expected);
    }
  });

  it("sorts by fit, then interest match, then total, with ineligible places last", () => {
    for (const budget of [30000, 150000, 450000, 900000, 5_000_000]) {
      const rows = ok({ budgetMinor: budget });
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1];
        const b = rows[i];
        if (a.eligible !== b.eligible) {
          expect(a.eligible).toBe(true);
          continue;
        }
        const fa = FIT_ORDER.indexOf(a.fit);
        const fb = FIT_ORDER.indexOf(b.fit);
        expect(fa).toBeLessThanOrEqual(fb);
        if (fa === fb) {
          expect(a.interestMatch.score).toBeGreaterThanOrEqual(b.interestMatch.score);
          if (a.interestMatch.score === b.interestMatch.score) expect(a.totalMinor).toBeLessThanOrEqual(b.totalMinor);
        }
      }
    }
  });

  it("is stable: the same answers give identical output, and ties break by destination id", () => {
    expect(JSON.stringify(ok())).toBe(JSON.stringify(ok()));
    // No interests and an enormous budget: every fit and score ties, so only total and id decide.
    const rows = ok({ interests: [], budgetMinor: 100_000_000 });
    for (let i = 1; i < rows.length; i++) {
      if (rows[i - 1].totalMinor === rows[i].totalMinor) expect(rows[i - 1].destinationId < rows[i].destinationId).toBe(true);
    }
  });

  it("reports the season only when a month is given, and only from the best months", () => {
    expect(ok().every((r) => r.season === null)).toBe(true);
    expect(ok({ month: null }).every((r) => r.season === null)).toBe(true);
    for (let month = 1; month <= 12; month++) {
      for (const r of ok({ month })) {
        const dest = DESTINATIONS.find((d) => d.id === r.destinationId)!;
        expect(r.season).toBe(dest.bestMonths.includes(month) ? "good time" : "off-peak");
      }
    }
  });

  it("rejects a bad month, a bad budget and a bad group with plain errors instead of throwing", () => {
    for (const month of [0, 13, 1.5, -1]) {
      const r = findDestinations({ ...base, month });
      expect(r.ok).toBe(false);
    }
    expect(findDestinations({ ...base, budgetMinor: 0 }).ok).toBe(false);
    expect(findDestinations({ ...base, people: 51 }).ok).toBe(false);
    expect(findDestinations({ ...base, nights: 22 }).ok).toBe(false);
    const bad = findDestinations({ ...base, people: 0 });
    expect(!bad.ok && bad.errors.length).toBeGreaterThan(0);
  });

  it("reports how asked interests line up, from the destination scores", () => {
    const rows = ok({ interests: ["nature", "shopping"] });
    const bali = rows.find((r) => r.destinationId === "bali")!; // nature 3, shopping 1
    expect(bali.interestMatch.strong).toEqual(["nature"]);
    expect(bali.interestMatch.light).toEqual(["shopping"]);
    expect(bali.interestMatch.score).toBe(4);
    expect(ok({ interests: [] }).every((r) => r.interestMatch.score === 0)).toBe(true);
  });

  it("filters by access needs: places without eligible activities go last with the reason", () => {
    const rows = ok({ interests: ["nightlife"], accessibility: ["step_free", "limited_walking"] });
    const ineligible = rows.filter((r) => !r.eligible);
    const firstIneligible = rows.findIndex((r) => !r.eligible);
    if (ineligible.length > 0) {
      expect(rows.slice(firstIneligible).every((r) => !r.eligible)).toBe(true);
      for (const r of ineligible) expect(r.reason).toMatch(/No sample activities here match/);
    }
    for (const r of rows.filter((x) => x.eligible)) expect(r.reason).toBeNull();
  });

  it("handles a tiny budget, one person and fifty people", () => {
    expect(ok({ budgetMinor: 1 }).every((r) => r.fit === "out of reach")).toBe(true);
    const one = ok({ people: 1 });
    expect(one.every((r) => r.perPersonMinor === r.totalMinor)).toBe(true);
    const fifty = ok({ people: 50 });
    for (const r of fifty) {
      expect(r.travelMinor + r.onSiteMinor).toBe(r.totalMinor);
      expect(Number.isInteger(r.perPersonMinor)).toBe(true);
    }
  });

  it("per person budgets are scaled by group size before grading", () => {
    const perPerson = ok({ budgetMode: "per_person", budgetMinor: 150000, people: 4 });
    const total = ok({ budgetMode: "total", budgetMinor: 600000, people: 4 });
    expect(perPerson.map((r) => r.fit)).toEqual(total.map((r) => r.fit));
  });

  it("never invents a destination and never carries booking or weather wording", () => {
    const text = JSON.stringify(ok({ month: 7 }));
    expect(text).not.toMatch(/https?:|rating|verified|forecast|weather|crowd|available/i);
  });
});
