import { describe, expect, it } from "vitest";
import {
  activityCost,
  budgetTotalMinor,
  computeCosts,
  divRoundHalfUp,
  evaluateBudget,
  isActivityEligible,
  roomsFor,
} from "./cost";
import { FLIGHT_BANDS, FOOD_PER_PERSON_DAY, LODGING_PER_ROOM_NIGHT, TRANSPORT_PER_PERSON_DAY, ACTIVITIES, getDestination } from "./sampleData";
import type { Activity, CostParams } from "./types";
import { CATEGORIES } from "./types";
import { rng } from "./testFixtures";

const lisbon = getDestination("lisbon")!; // tier 3, europe
const tier = lisbon.costTier;

const activity = (over: Partial<Activity> = {}): Activity => ({
  id: "t-1",
  destinationId: "lisbon",
  title: "Test activity",
  category: "culture",
  durationMinutes: 60,
  priceMinor: 2000,
  pricingUnit: "per_person",
  accessibility: { stepFree: true, limitedWalking: true },
  timeOfDay: "morning",
  source: "sample",
  ...over,
});

const params = (over: Partial<CostParams> = {}): CostParams => ({
  people: 4,
  nights: 4,
  destination: lisbon,
  departureRegion: "north_america",
  style: "balanced",
  accommodation: "hotel",
  includeFlights: true,
  activities: [],
  ...over,
});

const sum = (b: Record<string, number>) => Object.values(b).reduce((a, c) => a + c, 0);

describe("divRoundHalfUp", () => {
  it("rounds half up with integers only", () => {
    expect(divRoundHalfUp(5, 2)).toBe(3);
    expect(divRoundHalfUp(4, 2)).toBe(2);
    expect(divRoundHalfUp(1001, 2)).toBe(501);
    expect(divRoundHalfUp(1, 3)).toBe(0);
    expect(divRoundHalfUp(2, 3)).toBe(1);
    expect(divRoundHalfUp(0, 7)).toBe(0);
  });
});

describe("budget total", () => {
  it("is the amount for a group budget and amount x people for a per person budget", () => {
    expect(budgetTotalMinor({ budgetMinor: 300000, budgetMode: "total", people: 4 })).toBe(300000);
    expect(budgetTotalMinor({ budgetMinor: 300000, budgetMode: "per_person", people: 4 })).toBe(1200000);
    expect(budgetTotalMinor({ budgetMinor: 1e12, budgetMode: "per_person", people: 50 })).toBe(5e13);
  });
});

describe("rooms and accommodation", () => {
  it("uses ceil(people / 2) double-occupancy rooms for hotels", () => {
    expect([1, 2, 3, 4, 5, 50].map(roomsFor)).toEqual([1, 1, 2, 2, 3, 25]);
    const rate = LODGING_PER_ROOM_NIGHT[tier].balanced;
    expect(computeCosts(params({ people: 4, nights: 3 })).breakdown.accommodation).toBe(rate * 2 * 3);
    expect(computeCosts(params({ people: 5, nights: 3 })).breakdown.accommodation).toBe(rate * 3 * 3);
    expect(computeCosts(params({ people: 1, nights: 2 })).breakdown.accommodation).toBe(rate * 1 * 2);
  });

  it("prices an apartment at 0.9 of a room rate per unit, at least one unit", () => {
    const rate = LODGING_PER_ROOM_NIGHT[tier].balanced;
    expect(computeCosts(params({ accommodation: "apartment", people: 4, nights: 3 })).breakdown.accommodation).toBe(((rate * 9) / 10) * 2 * 3);
    expect(computeCosts(params({ accommodation: "apartment", people: 1, nights: 1 })).breakdown.accommodation).toBe((rate * 9) / 10);
  });

  it("prices a hostel as a bed per person at 40 percent of a room rate", () => {
    const rate = LODGING_PER_ROOM_NIGHT[tier].balanced;
    // 3 people: three beds, not two rooms.
    expect(computeCosts(params({ accommodation: "hostel", people: 3, nights: 2 })).breakdown.accommodation).toBe(((rate * 40) / 100) * 3 * 2);
  });

  it("treats no preference as an apartment on a budget style and a hotel otherwise", () => {
    const hotel = computeCosts(params({ accommodation: "hotel", style: "premium" })).breakdown.accommodation;
    expect(computeCosts(params({ accommodation: "no_preference", style: "premium" })).breakdown.accommodation).toBe(hotel);
    const apt = computeCosts(params({ accommodation: "apartment", style: "budget" })).breakdown.accommodation;
    expect(computeCosts(params({ accommodation: "no_preference", style: "budget" })).breakdown.accommodation).toBe(apt);
  });

  it("uses the style's lodging rate", () => {
    const [b, m, p] = (["budget", "balanced", "premium"] as const).map((style) => computeCosts(params({ style })).breakdown.accommodation);
    expect(b).toBeLessThan(m);
    expect(m).toBeLessThan(p);
  });
});

describe("flights, food and transport", () => {
  it("prices flights per person from the origin band: low, mid, high by style", () => {
    const band = FLIGHT_BANDS.north_america[lisbon.region];
    expect(computeCosts(params({ style: "budget" })).breakdown.flights).toBe(band.low * 4);
    expect(computeCosts(params({ style: "balanced" })).breakdown.flights).toBe(band.mid * 4);
    expect(computeCosts(params({ style: "premium" })).breakdown.flights).toBe(band.high * 4);
    expect(computeCosts(params({ departureRegion: "europe", style: "balanced" })).breakdown.flights).toBe(FLIGHT_BANDS.europe.europe.mid * 4);
  });

  it("gives zero flights when flights are not included", () => {
    const r = computeCosts(params({ includeFlights: false }));
    expect(r.breakdown.flights).toBe(0);
  });

  it("charges food and transport for nights days (nights + 1, less half a day at each end)", () => {
    for (const nights of [1, 2, 7, 21]) {
      const r = computeCosts(params({ nights, people: 3 }));
      expect(r.breakdown.food).toBe(FOOD_PER_PERSON_DAY[tier].balanced * 3 * nights);
      expect(r.breakdown.transport).toBe(TRANSPORT_PER_PERSON_DAY[tier] * 3 * nights);
    }
  });

  it("never invents spending in the 'other' category", () => {
    expect(computeCosts(params()).breakdown.other).toBe(0);
  });
});

describe("activities", () => {
  it("multiplies per person prices by the group and counts per group prices once", () => {
    expect(activityCost(activity({ priceMinor: 2000 }), 4)).toBe(8000);
    expect(activityCost(activity({ priceMinor: 12000, pricingUnit: "per_group" }), 4)).toBe(12000);
    expect(activityCost(activity({ priceMinor: 0 }), 4)).toBe(0);
    const r = computeCosts(params({ activities: [activity({ priceMinor: 2000 }), activity({ id: "t-2", priceMinor: 12000, pricingUnit: "per_group" })] }));
    expect(r.breakdown.activities).toBe(8000 + 12000);
  });

  it("skips an activity whose group size limits exclude the group", () => {
    const small = activity({ pricingUnit: "per_group", priceMinor: 9000, groupMin: 2, groupMax: 6 });
    expect(isActivityEligible(small, 4)).toBe(true);
    expect(isActivityEligible(small, 1)).toBe(false);
    expect(isActivityEligible(small, 7)).toBe(false);
    expect(isActivityEligible(small, 2)).toBe(true);
    expect(isActivityEligible(small, 6)).toBe(true);
    expect(activityCost(small, 7)).toBe(0);
    expect(activityCost(small, 1)).toBe(0);
    expect(computeCosts(params({ people: 7, activities: [small] })).breakdown.activities).toBe(0);
    expect(computeCosts(params({ people: 6, activities: [small] })).breakdown.activities).toBe(9000);
  });
});

describe("reserve", () => {
  it("is exactly 10 percent of everything else, rounded half up", () => {
    const base = computeCosts(params());
    const subtotal = sum(base.breakdown) - base.breakdown.reserve;
    expect(subtotal % 10).toBe(0);
    expect(base.breakdown.reserve).toBe(subtotal / 10);
    // Push the subtotal to end in 5 cents (rounds up) and in 4 cents (rounds down).
    const five = computeCosts(params({ people: 1, activities: [activity({ priceMinor: 45 })] }));
    const sub5 = sum(five.breakdown) - five.breakdown.reserve;
    expect(sub5 % 10).toBe(5);
    expect(five.breakdown.reserve).toBe((sub5 + 5) / 10);
    const four = computeCosts(params({ people: 1, activities: [activity({ priceMinor: 44 })] }));
    const sub4 = sum(four.breakdown) - four.breakdown.reserve;
    expect(sub4 % 10).toBe(4);
    expect(four.breakdown.reserve).toBe((sub4 - 4) / 10);
  });

  it("is its own line in the breakdown", () => {
    expect(computeCosts(params()).breakdown.reserve).toBeGreaterThan(0);
  });
});

describe("totals", () => {
  it("returns the seven categories in order, summing exactly to the total", () => {
    const r = computeCosts(params({ activities: [activity()] }));
    expect(Object.keys(r.breakdown)).toEqual([...CATEGORIES]);
    expect(sum(r.breakdown)).toBe(r.totalMinor);
    expect(Number.isInteger(r.totalMinor)).toBe(true);
  });

  it("rounds the per person figure half up", () => {
    const r = computeCosts(params({ people: 3, activities: [activity({ priceMinor: 45 })] }));
    expect(r.perPersonMinor).toBe(divRoundHalfUp(r.totalMinor, 3));
  });

  it("sums exactly across many random inputs (property check)", () => {
    const next = rng(2027);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
    for (let i = 0; i < 400; i++) {
      const destination = pick(["lisbon", "tokyo", "bali", "reykjavik", "mexico-city", "cape-town"].map((id) => getDestination(id)!));
      const acts = ACTIVITIES.filter((a) => a.destinationId === destination.id && next() < 0.5);
      const p = params({
        people: 1 + Math.floor(next() * 50),
        nights: 1 + Math.floor(next() * 21),
        destination,
        departureRegion: pick(["north_america", "europe", "asia", "oceania", "south_america", "africa", "middle_east"] as const),
        style: pick(["budget", "balanced", "premium"] as const),
        accommodation: pick(["hotel", "apartment", "hostel", "no_preference"] as const),
        includeFlights: next() < 0.5,
        activities: acts,
      });
      const r = computeCosts(p);
      expect(sum(r.breakdown), JSON.stringify(p)).toBe(r.totalMinor);
      for (const v of Object.values(r.breakdown)) expect(Number.isSafeInteger(v) && v >= 0).toBe(true);
      expect(r.perPersonMinor).toBe(divRoundHalfUp(r.totalMinor, p.people));
      const subtotal = r.totalMinor - r.breakdown.reserve;
      expect(r.breakdown.reserve).toBe(divRoundHalfUp(subtotal, 10));
    }
  });
});

describe("evaluateBudget", () => {
  it("fits at the exact boundary and is over by one cent just past it", () => {
    expect(evaluateBudget(100000, 100000)).toEqual({ fitsBudget: true, overBudgetMinor: 0, budgetUsedPercent: 100 });
    expect(evaluateBudget(100000, 99999)).toEqual({ fitsBudget: false, overBudgetMinor: 1, budgetUsedPercent: 100 });
    expect(evaluateBudget(100000, 100001).fitsBudget).toBe(true);
  });

  it("reports the share of the budget used, rounded half up, and is not capped at 100", () => {
    expect(evaluateBudget(50000, 100000).budgetUsedPercent).toBe(50);
    expect(evaluateBudget(150000, 100000)).toEqual({ fitsBudget: false, overBudgetMinor: 50000, budgetUsedPercent: 150 });
    expect(evaluateBudget(1, 200).budgetUsedPercent).toBe(1); // 0.5 rounds up
    expect(evaluateBudget(0, 200).budgetUsedPercent).toBe(0);
  });
});
