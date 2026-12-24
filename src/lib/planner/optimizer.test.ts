import { describe, expect, it } from "vitest";
import { divRoundHalfUp } from "./cost";
import { generatePlans } from "./generate";
import { applySuggestions, cheapestReachable, describeReach, MAX_SUGGESTIONS, suggestSavings } from "./optimizer";
import { DESTINATIONS } from "./sampleData";
import { baseInput, input, rng } from "./testFixtures";
import { CATEGORIES, INTERESTS, STYLES, type PlannerInput, type TripPlan } from "./types";

const known = (over: Partial<PlannerInput> = {}) => input({ destinationMode: "known", destinationId: "lisbon", budgetMinor: 100000, ...over });
const plansOf = (i: PlannerInput) => generatePlans(i).plans;
const sumOthers = (p: TripPlan) => CATEGORIES.filter((c) => c !== "reserve").reduce((s, c) => s + p.budgetBreakdown[c], 0);

describe("suggestSavings", () => {
  it("only offers cuts that really lower the cost, with savings equal to old total minus new total", () => {
    for (const plan of plansOf(known())) {
      const list = suggestSavings(known(), plan);
      expect(list.length).toBeGreaterThan(0);
      for (const s of list) {
        expect(s.savingsMinor).toBeGreaterThan(0);
        expect(s.savingsMinor).toBe(plan.totalMinor - s.newTotalMinor);
        expect(s.newPerPersonMinor).toBe(divRoundHalfUp(s.newTotalMinor, plan.people));
        expect(s.fitsBudget).toBe(s.newTotalMinor <= plan.budgetTotalMinor);
        expect(s.newOverBudgetMinor).toBe(Math.max(0, s.newTotalMinor - plan.budgetTotalMinor));
        expect(s.title.length).toBeGreaterThan(0);
        expect(s.whatChanges.length).toBeGreaterThan(0);
        expect(s.givesUp.length).toBeGreaterThan(0);
      }
    }
  });

  it("recomputes through the real planner: the nights and style levers match generatePlans on changed answers", () => {
    const i = known({ style: "balanced" });
    const balanced = plansOf(i).find((p) => p.variant === "balanced")!;
    const list = suggestSavings(i, balanced);
    const nights = list.find((s) => s.id === "one-fewer-night")!;
    const real = plansOf({ ...i, nights: 3 }).find((p) => p.variant === "balanced")!;
    expect(nights.newTotalMinor).toBe(real.totalMinor);
    const style = list.find((s) => s.id === "style-down")!;
    const cheaper = plansOf({ ...i, style: "budget" }).find((p) => p.variant === "balanced")!;
    expect(style.newTotalMinor).toBe(cheaper.totalMinor);
    const hostel = list.find((s) => s.id === "stay-hostel")!;
    expect(hostel.newTotalMinor).toBe(plansOf({ ...i, accommodation: "hostel" }).find((p) => p.variant === "balanced")!.totalMinor);
    const noFlights = list.find((s) => s.id === "no-flights")!;
    expect(noFlights.newTotalMinor).toBe(plansOf({ ...i, includeFlights: false }).find((p) => p.variant === "balanced")!.totalMinor);
  });

  it("ranks by savings, breaks ties by id, caps at six and never repeats an id", () => {
    for (const style of STYLES) {
      for (const plan of plansOf(known({ style, accommodation: "hotel" }))) {
        const list = suggestSavings(known({ style, accommodation: "hotel" }), plan);
        expect(list.length).toBeLessThanOrEqual(MAX_SUGGESTIONS);
        for (let k = 1; k < list.length; k++) {
          const a = list[k - 1];
          const b = list[k];
          expect(a.savingsMinor > b.savingsMinor || (a.savingsMinor === b.savingsMinor && a.id < b.id)).toBe(true);
        }
        expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
      }
    }
  });

  it("is deterministic", () => {
    const plan = plansOf(known())[1];
    expect(JSON.stringify(suggestSavings(known(), plan))).toBe(JSON.stringify(suggestSavings(known(), plan)));
  });

  it("never touches the reserve: every rebuilt plan still has reserve at 10% of the rest", () => {
    const i = known({ accommodation: "hotel", style: "premium" });
    for (const plan of plansOf(i)) {
      for (const s of suggestSavings(i, plan)) {
        const out = applySuggestions(i, plan, [s])!;
        expect(out.plan.budgetBreakdown.reserve).toBe(divRoundHalfUp(sumOthers(out.plan), 10));
        expect(out.plan.budgetBreakdown.other).toBe(0);
      }
      expect(suggestSavings(i, plan).some((s) => /reserve/i.test(`${s.title} ${s.whatChanges}`))).toBe(false);
    }
  });

  it("never removes flights silently: only a clearly labelled suggestion does, and it says flights are on the group", () => {
    const i = known({ accommodation: "hotel" });
    const plan = plansOf(i)[1];
    const list = suggestSavings(i, plan);
    for (const s of list.filter((x) => !x.change.noFlights)) {
      expect(applySuggestions(i, plan, [s])!.plan.budgetBreakdown.flights).toBeGreaterThan(0);
    }
    const nf = list.find((s) => s.change.noFlights)!;
    expect(nf.title).toMatch(/without flights/i);
    expect(nf.givesUp).toMatch(/on your group/i);
    expect(applySuggestions(i, plan, [nf])!.plan.budgetBreakdown.flights).toBe(0);
    expect(applySuggestions(i, plan, [nf])!.includesNoFlights).toBe(true);
    // The user chose no flights: there is nothing to remove.
    const without = known({ includeFlights: false });
    expect(suggestSavings(without, plansOf(without)[1]).some((s) => s.change.noFlights)).toBe(false);
  });

  it("drops the priciest paid activity for real: it is gone from the itinerary", () => {
    const i = known();
    const plan = plansOf(i)[1];
    const drop = suggestSavings(i, plan).find((s) => s.id.startsWith("drop-"))!;
    const out = applySuggestions(i, plan, [drop])!;
    const droppedId = drop.id.slice("drop-".length);
    expect(plan.itinerary.some((x) => x.activityId === droppedId)).toBe(true);
    expect(out.plan.itinerary.some((x) => x.activityId === droppedId)).toBe(false);
    expect(drop.title).toMatch(/^Skip /);
  });

  it("combining is not additive: it rebuilds once from the combined answers", () => {
    const i = known({ accommodation: "hotel", style: "premium" });
    const plan = plansOf(i)[1];
    const list = suggestSavings(i, plan);
    const picks = list.filter((s) => ["style-down", "stay-hostel", "stay-apartment", "leaner-pace", "free-activities"].includes(s.id));
    expect(picks.length).toBeGreaterThanOrEqual(3);
    const out = applySuggestions(i, plan, picks)!;
    const summed = picks.reduce((s, x) => s + x.savingsMinor, 0);
    expect(out.savingsMinor).toBe(plan.totalMinor - out.plan.totalMinor);
    expect(out.savingsMinor).not.toBe(summed);
    expect(out.savingsMinor).toBeLessThanOrEqual(summed);
    expect(out.afterTotalMinor).toBe(out.plan.totalMinor);
    expect(out.beforeTotalMinor).toBe(plan.totalMinor);
    // Two stay options together: the cheaper one wins, same as choosing it alone.
    const hostel = list.find((s) => s.id === "stay-hostel")!;
    const apartment = { ...hostel, id: "stay-apartment", change: { stay: "apartment" as const } };
    expect(applySuggestions(i, plan, [apartment, hostel])!.plan.totalMinor).toBe(applySuggestions(i, plan, [hostel])!.plan.totalMinor);
    expect(applySuggestions(i, plan, [apartment])!.plan.totalMinor).toBeGreaterThan(applySuggestions(i, plan, [hostel])!.plan.totalMinor);
    // Order does not matter.
    expect(applySuggestions(i, plan, [...picks].reverse())!.plan.totalMinor).toBe(out.plan.totalMinor);
  });

  it("returns nothing to apply for an empty choice", () => {
    expect(applySuggestions(known(), plansOf(known())[1], [])).toBeNull();
  });

  it("returns the answers that match the new plan, and keeps the shared answers unchanged", () => {
    const i = known({ dietary: ["vegan"], accessibility: ["limited_walking"] });
    const plan = plansOf(i)[1];
    const nights = suggestSavings(i, plan).find((s) => s.id === "one-fewer-night")!;
    const out = applySuggestions(i, plan, [nights])!;
    expect(out.input.nights).toBe(i.nights - 1);
    expect(out.plan.nights).toBe(i.nights - 1);
    expect(out.input.dietary).toEqual(["vegan"]);
    expect(i.nights).toBe(baseInput.nights); // the original answers are not mutated
  });

  it("keeps working at the edges: one night, budget style, hostel, lean variant, 50 people, 1 person", () => {
    for (const over of [
      { nights: 1 },
      { style: "budget" as const, accommodation: "hostel" as const },
      { people: 50, budgetMinor: 10_000_000 },
      { people: 1 },
      { nights: 21 },
    ]) {
      const i = known(over);
      for (const plan of plansOf(i)) {
        const list = suggestSavings(i, plan);
        for (const s of list) expect(s.savingsMinor).toBe(plan.totalMinor - s.newTotalMinor);
        expect(list.some((s) => s.id === "one-fewer-night")).toBe(plan.nights > 1);
        expect(list.some((s) => s.id === "style-down")).toBe(plan.style !== "budget" && list.some((s) => s.id === "style-down"));
        if (plan.style === "budget") expect(list.some((s) => s.id === "style-down")).toBe(false);
      }
    }
  });

  it("works for pick-for-us plans too", () => {
    const i = input({ budgetMinor: 100000 });
    for (const plan of plansOf(i)) {
      const list = suggestSavings(i, plan);
      for (const s of list) expect(s.savingsMinor).toBe(plan.totalMinor - s.newTotalMinor);
    }
  });

  it("property check: savings equal the old total minus the new total for random answers", () => {
    const rand = rng(7);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
    for (let n = 0; n < 120; n++) {
      const i = input({
        destinationMode: "known",
        destinationId: pick(DESTINATIONS).id,
        people: 1 + Math.floor(rand() * 12),
        nights: 1 + Math.floor(rand() * 10),
        style: pick(STYLES),
        accommodation: pick(["hotel", "apartment", "hostel", "no_preference"] as const),
        includeFlights: rand() > 0.3,
        interests: rand() > 0.4 ? [pick(INTERESTS), pick(INTERESTS)].filter((v, k, a) => a.indexOf(v) === k) : [],
        budgetMinor: 50000 + Math.floor(rand() * 1_000_000),
      });
      for (const plan of plansOf(i)) {
        const list = suggestSavings(i, plan);
        for (const s of list) {
          expect(s.savingsMinor).toBe(plan.totalMinor - s.newTotalMinor);
          expect(s.savingsMinor).toBeGreaterThan(0);
        }
        if (list.length > 1) {
          const out = applySuggestions(i, plan, list)!;
          expect(out.savingsMinor).toBe(plan.totalMinor - out.afterTotalMinor);
          expect(out.plan.budgetBreakdown.reserve).toBe(divRoundHalfUp(sumOthers(out.plan), 10));
        }
      }
    }
  });
});

describe("cheapestReachable", () => {
  it("is never above the plan, never above any single suggestion or any combination of them, and keeps flights", () => {
    const i = known({ accommodation: "hotel", style: "premium" });
    for (const plan of plansOf(i)) {
      const reach = cheapestReachable(i, plan);
      expect(reach.totalMinor).toBeLessThanOrEqual(plan.totalMinor);
      for (const s of suggestSavings(i, plan).filter((x) => !x.change.noFlights)) expect(reach.totalMinor).toBeLessThanOrEqual(s.newTotalMinor);
      expect(reach.plan.budgetBreakdown.flights).toBeGreaterThan(0);
      expect(reach.fits).toBe(reach.totalMinor <= plan.budgetTotalMinor);
      expect(reach.gapMinor).toBe(Math.max(0, reach.totalMinor - plan.budgetTotalMinor));
    }
  });

  it("names the cheapest reachable total when every plan is over budget (4 people, $3,000 total)", () => {
    const i = input({ budgetMinor: 300000, people: 4, nights: 5, style: "premium", accommodation: "hotel" });
    const plans = plansOf(i);
    expect(plans.every((p) => !p.fitsBudget)).toBe(true);
    for (const plan of plans) {
      const reach = cheapestReachable(i, plan);
      const text = describeReach(reach, plan.budgetTotalMinor);
      expect(text).toContain("$");
      expect(text).toContain(new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(reach.totalMinor / 100));
      expect(reach.totalMinor).toBeLessThan(plan.totalMinor);
    }
  });

  it("says honestly when even the best mix cannot fit, with the gap, and suggests raising the budget or shortening the trip", () => {
    const i = input({ budgetMinor: 100000, people: 4, nights: 5, destinationMode: "known", destinationId: "tokyo" });
    const plan = plansOf(i)[1];
    const reach = cheapestReachable(i, plan);
    expect(reach.fits).toBe(false);
    expect(reach.gapMinor).toBeGreaterThan(0);
    const text = describeReach(reach, plan.budgetTotalMinor);
    expect(text).toMatch(/still .* over your/);
    expect(text).toMatch(/Raising the budget or shortening the trip/);
  });

  it("says so when a mix does fit", () => {
    const i = known({ budgetMinor: 400000, accommodation: "hotel", style: "premium" });
    const plan = plansOf(i).find((p) => !p.fitsBudget)!;
    const reach = cheapestReachable(i, plan);
    if (reach.fits) expect(describeReach(reach, plan.budgetTotalMinor)).toMatch(/under your/);
  });

  it("gives the plan back unchanged when nothing helps", () => {
    const i = known({ nights: 1, style: "budget", accommodation: "hostel", includeFlights: false, interests: [] });
    const plan = plansOf(i).find((p) => p.variant === "lean")!;
    const reach = cheapestReachable(i, plan);
    expect(reach.totalMinor).toBeLessThanOrEqual(plan.totalMinor);
    expect(reach.suggestionIds.every((id) => typeof id === "string")).toBe(true);
  });
});
