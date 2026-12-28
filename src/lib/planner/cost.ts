/**
 * The planner's cost model. Integer cents only: no floating point on money. The one rounding rule
 * is round half up (5 / 2 -> 3), used for the reserve, the per person figure and the percent used.
 *
 * Rules (pinned by cost.test.ts):
 * - Hotel and apartment: rooms = ceil(people / 2), double occupancy. An apartment is priced at 0.9 of
 *   a room rate per unit. A hostel is a bed per person at 40 percent of a room rate.
 * - Food and transport: per person per day, for nights + 1 days less half a day each for arrival and
 *   departure (counted in half days so it stays an integer).
 * - Flights: the origin-to-destination band by style (low, mid, high) x people, or 0 when not included.
 * - Activities: per person items x people, per group items once, and an item whose group size limits
 *   exclude the group costs nothing (it is never scheduled either).
 * - Reserve: 10 percent of everything else, rounded half up, as its own line.
 */
import {
  FOOD_PER_PERSON_DAY,
  LODGING_PER_ROOM_NIGHT,
  TRANSPORT_PER_PERSON_DAY,
  flightBand,
} from "./sampleData";
import type { Accommodation, Activity, Breakdown, BudgetMode, CostParams, CostResult, Style } from "./types";

/** round-half-up(n / d) for non-negative integers. */
export function divRoundHalfUp(n: number, d: number): number {
  return Math.floor((2 * n + d) / (2 * d));
}

/** The whole group's budget in cents. */
export function budgetTotalMinor(input: { budgetMinor: number; budgetMode: BudgetMode; people: number }): number {
  return input.budgetMode === "per_person" ? input.budgetMinor * input.people : input.budgetMinor;
}

export function roomsFor(people: number): number {
  return Math.max(1, Math.ceil(people / 2));
}

/** Whether the group is inside the activity's group size limits (when it has any). */
export function isActivityEligible(activity: Activity, people: number): boolean {
  if (activity.groupMin !== undefined && people < activity.groupMin) return false;
  if (activity.groupMax !== undefined && people > activity.groupMax) return false;
  return true;
}

export function activityCost(activity: Activity, people: number): number {
  if (!isActivityEligible(activity, people)) return 0;
  return activity.pricingUnit === "per_person" ? activity.priceMinor * people : activity.priceMinor;
}

/** What a "no preference" stay means: an apartment on a budget style, a hotel otherwise. */
export function effectiveAccommodation(accommodation: Accommodation, style: Style): Exclude<Accommodation, "no_preference"> {
  if (accommodation !== "no_preference") return accommodation;
  return style === "budget" ? "apartment" : "hotel";
}

export function lodgingCost(params: Pick<CostParams, "people" | "nights" | "destination" | "style" | "accommodation">): number {
  const rate = LODGING_PER_ROOM_NIGHT[params.destination.costTier][params.style];
  const kind = effectiveAccommodation(params.accommodation, params.style);
  if (kind === "hostel") return divRoundHalfUp(rate * 40, 100) * params.people * params.nights;
  const unit = kind === "apartment" ? divRoundHalfUp(rate * 9, 10) : rate;
  return unit * roomsFor(params.people) * params.nights;
}

/** Amount per person per day x people for nights + 1 days less half a day at each end, in half days. */
export function perDayCost(perPersonPerDay: number, people: number, nights: number): number {
  const halfDays = 2 * (nights + 1) - 1 - 1;
  return divRoundHalfUp(perPersonPerDay * people * halfDays, 2);
}

export function computeCosts(params: CostParams): CostResult {
  const { people, nights, destination, style } = params;
  const tier = destination.costTier;
  const flights = params.includeFlights ? flightBand(params.departureRegion, destination.region)[style === "budget" ? "low" : style === "balanced" ? "mid" : "high"] * people : 0;
  const accommodation = lodgingCost(params);
  const food = perDayCost(FOOD_PER_PERSON_DAY[tier][style], people, nights);
  const transport = perDayCost(TRANSPORT_PER_PERSON_DAY[tier], people, nights);
  const activities = params.activities.reduce((sum, a) => sum + activityCost(a, people), 0);
  const subtotal = flights + accommodation + food + activities + transport;
  const reserve = divRoundHalfUp(subtotal, 10);
  const breakdown: Breakdown = { flights, accommodation, food, activities, transport, other: 0, reserve };
  const totalMinor = subtotal + reserve;
  return { breakdown, totalMinor, perPersonMinor: divRoundHalfUp(totalMinor, people) };
}

/** How the total sits against the group budget. A plan over budget is flagged, never trimmed. */
export function evaluateBudget(totalMinor: number, budgetTotal: number) {
  return {
    fitsBudget: totalMinor <= budgetTotal,
    overBudgetMinor: Math.max(0, totalMinor - budgetTotal),
    budgetUsedPercent: divRoundHalfUp(totalMinor * 100, budgetTotal),
  };
}
