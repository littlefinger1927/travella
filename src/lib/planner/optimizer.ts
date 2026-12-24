/**
 * Budget optimizer: concrete cuts a group can choose from when a plan is over budget. Pure and
 * deterministic. Every number comes from rebuilding the plan through the real planner code
 * (buildPlan -> buildItinerary + computeCosts); nothing is estimated by hand. Nothing is applied here:
 * the caller shows the effect and the person chooses. The reserve is never a lever (it stays 10% of
 * everything else, recomputed by the cost code). Flights are never removed silently.
 */
import { formatMoney } from "../money";
import { activityCost, effectiveAccommodation } from "./cost";
import { buildPlan, type PlanExtras } from "./generate";
import { activitiesFor } from "./sampleData";
import { STYLES, type Accommodation, type PlannerInput, type Style, type TripPlan } from "./types";

export const MAX_SUGGESTIONS = 6;
const usd = (minor: number) => formatMoney(minor, "USD");
type Kind = "hostel" | "apartment" | "hotel";
const STAY_RANK: Kind[] = ["hostel", "apartment", "hotel"];

/** What one suggestion changes. Several can be combined; they are merged, then recomputed once. */
export type SavingsChange = {
  styleDown?: true;
  nightsMinus?: 1;
  /** Swap to this kind of stay. */
  stay?: Kind;
  /** Do not schedule these activities (their slot becomes free time). */
  dropActivityIds?: string[];
  preferFree?: true;
  lean?: true;
  noFlights?: true;
};

export type Suggestion = {
  /** Stable for the same answers and plan. */
  id: string;
  title: string;
  whatChanges: string;
  givesUp: string;
  savingsMinor: number;
  newTotalMinor: number;
  newPerPersonMinor: number;
  /** After this change alone. */
  fitsBudget: boolean;
  /** After this change alone: how far over (0 when it fits). */
  newOverBudgetMinor: number;
  change: SavingsChange;
};

export type SavingsOutcome = {
  /** The recomputed plan. */
  plan: TripPlan;
  /** The answers that match the recomputed plan (for saving a trip's preferences). */
  input: PlannerInput;
  beforeTotalMinor: number;
  beforePerPersonMinor: number;
  beforeOverBudgetMinor: number;
  afterTotalMinor: number;
  afterPerPersonMinor: number;
  afterOverBudgetMinor: number;
  savingsMinor: number;
  fitsBudget: boolean;
  /** One line per selected suggestion, what the group gives up. */
  givesUp: string[];
  includesNoFlights: boolean;
};

const lower = (s: Style): Style => STYLES[Math.max(0, STYLES.indexOf(s) - 1)];

/** Activities of the plan with what each costs the group, priciest first (ties by id). */
function paidActivities(plan: TripPlan) {
  const byId = new Map(activitiesFor(plan.destinationId).map((a) => [a.id, a]));
  const seen = new Set<string>();
  const out: { id: string; title: string; cost: number }[] = [];
  for (const item of plan.itinerary) {
    if (item.kind !== "activity" || !item.activityId || seen.has(item.activityId)) continue;
    seen.add(item.activityId);
    const a = byId.get(item.activityId);
    if (!a) continue;
    const cost = activityCost(a, plan.people);
    if (cost > 0) out.push({ id: a.id, title: a.title, cost });
  }
  return out.sort((x, y) => y.cost - x.cost || (x.id < y.id ? -1 : 1));
}

function merge(changes: SavingsChange[]): SavingsChange {
  const out: SavingsChange = {};
  for (const c of changes) {
    if (c.styleDown) out.styleDown = true;
    if (c.nightsMinus) out.nightsMinus = 1;
    if (c.stay && (!out.stay || STAY_RANK.indexOf(c.stay) < STAY_RANK.indexOf(out.stay))) out.stay = c.stay;
    if (c.dropActivityIds) out.dropActivityIds = [...new Set([...(out.dropActivityIds ?? []), ...c.dropActivityIds])].sort();
    if (c.preferFree) out.preferFree = true;
    if (c.lean) out.lean = true;
    if (c.noFlights) out.noFlights = true;
  }
  return out;
}

/** Rebuilds the plan with the change applied, through the real planner code. */
function rebuild(input: PlannerInput, plan: TripPlan, change: SavingsChange): { plan: TripPlan; input: PlannerInput } | null {
  const next: PlannerInput = {
    ...input,
    nights: Math.max(1, input.nights - (change.nightsMinus ? 1 : 0)),
    accommodation: change.stay ?? input.accommodation,
    includeFlights: change.noFlights ? false : input.includeFlights,
    style: change.styleDown ? lower(input.style) : input.style,
  };
  const extras: PlanExtras = {};
  if (change.styleDown) extras.style = lower(plan.style);
  if (change.dropActivityIds) extras.dropActivityIds = change.dropActivityIds;
  if (change.preferFree) extras.preferFree = true;
  if (change.lean && plan.variant !== "lean") extras.pacing = "lean";
  const built = buildPlan(next, plan.destinationId, plan.variant, extras);
  return built ? { plan: built, input: next } : null;
}

type Candidate = { id: string; title: string; whatChanges: string; givesUp: string; change: SavingsChange };

function candidates(input: PlannerInput, plan: TripPlan): Candidate[] {
  const out: Candidate[] = [];
  if (plan.style !== "budget") {
    out.push({
      id: "style-down",
      title: `Step down to ${lower(plan.style)} style`,
      whatChanges: `Stays, food and flights move from ${plan.style} to ${lower(plan.style)} sample prices.`,
      givesUp: "Simpler places to stay and eat.",
      change: { styleDown: true },
    });
  }
  if (plan.nights > 1) {
    out.push({
      id: "one-fewer-night",
      title: "Take one night off",
      whatChanges: `The trip goes from ${plan.nights} to ${plan.nights - 1} nights.`,
      givesUp: "A day in the destination.",
      change: { nightsMinus: 1 },
    });
  }
  const kind = effectiveAccommodation(input.accommodation, plan.style);
  for (const cheaper of STAY_RANK.slice(0, STAY_RANK.indexOf(kind))) {
    out.push({
      id: `stay-${cheaper}`,
      title: cheaper === "hostel" ? "Stay in hostel beds" : "Stay in an apartment",
      whatChanges: `Lodging changes from ${kind === "hotel" ? "hotel rooms" : "apartments"} to ${cheaper === "hostel" ? "a hostel bed each" : "apartment units"}.`,
      givesUp: cheaper === "hostel" ? "Privacy and your own room." : "Hotel services and some comfort.",
      change: { stay: cheaper },
    });
  }
  const paid = paidActivities(plan);
  if (paid.length > 0) {
    out.push({
      id: `drop-${paid[0].id}`,
      title: `Skip ${paid[0].title}`,
      whatChanges: `The priciest paid activity (${usd(paid[0].cost)} for the group) leaves the itinerary and its slot becomes free time.`,
      givesUp: `${paid[0].title}.`,
      change: { dropActivityIds: [paid[0].id] },
    });
    out.push({
      id: "free-activities",
      title: "Choose free activities where they exist",
      whatChanges: "Free sample activities that match your interests are chosen before paid ones.",
      givesUp: "Some of the paid highlights.",
      change: { preferFree: true },
    });
  }
  if (plan.variant !== "lean") {
    out.push({
      id: "leaner-pace",
      title: "Plan a lighter schedule",
      whatChanges: "One activity a day instead of two, with more free time.",
      givesUp: "Some of the planned activities.",
      change: { lean: true },
    });
  }
  if (input.includeFlights && plan.budgetBreakdown.flights > 0) {
    out.push({
      id: "no-flights",
      title: "Price this without flights",
      whatChanges: "Takes flights out of the total.",
      givesUp: "Flights are then on your group to book and pay for. They are not included anywhere in this plan.",
      change: { noFlights: true },
    });
  }
  return out;
}

function outcome(input: PlannerInput, plan: TripPlan, built: { plan: TripPlan; input: PlannerInput }, givesUp: string[], noFlights: boolean): SavingsOutcome {
  const budget = plan.budgetTotalMinor;
  return {
    plan: built.plan,
    input: built.input,
    beforeTotalMinor: plan.totalMinor,
    beforePerPersonMinor: plan.perPersonMinor,
    beforeOverBudgetMinor: Math.max(0, plan.totalMinor - budget),
    afterTotalMinor: built.plan.totalMinor,
    afterPerPersonMinor: built.plan.perPersonMinor,
    afterOverBudgetMinor: built.plan.overBudgetMinor,
    savingsMinor: plan.totalMinor - built.plan.totalMinor,
    fitsBudget: built.plan.fitsBudget,
    givesUp,
    includesNoFlights: noFlights,
  };
}

/**
 * Up to six suggestions that really lower the cost of this plan, biggest savings first (ties by id).
 * `input` is the live form state the plan was made from. Dietary and access answers are only used here,
 * in memory, to rebuild the plan.
 */
export function suggestSavings(input: PlannerInput, plan: TripPlan): Suggestion[] {
  const out: Suggestion[] = [];
  for (const c of candidates(input, plan)) {
    const built = rebuild(input, plan, c.change);
    if (!built) continue;
    const savings = plan.totalMinor - built.plan.totalMinor;
    if (savings <= 0) continue;
    out.push({
      id: c.id,
      title: c.title,
      whatChanges: c.whatChanges,
      givesUp: c.givesUp,
      savingsMinor: savings,
      newTotalMinor: built.plan.totalMinor,
      newPerPersonMinor: built.plan.perPersonMinor,
      fitsBudget: built.plan.fitsBudget,
      newOverBudgetMinor: built.plan.overBudgetMinor,
      change: c.change,
    });
  }
  out.sort((a, b) => b.savingsMinor - a.savingsMinor || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out.slice(0, MAX_SUGGESTIONS);
}

/**
 * Applies the chosen suggestions together. The changes overlap, so the savings are NOT added up: the
 * merged change is rebuilt once and the before and after totals come from that single rebuild.
 */
export function applySuggestions(input: PlannerInput, plan: TripPlan, chosen: readonly Suggestion[]): SavingsOutcome | null {
  if (chosen.length === 0) return null;
  const change = merge(chosen.map((s) => s.change));
  const built = rebuild(input, plan, change);
  if (!built) return null;
  return outcome(input, plan, built, chosen.map((s) => s.givesUp), !!change.noFlights);
}

export type Reach = {
  /** The lowest total any mix of the suggested cuts reaches (flights kept). */
  totalMinor: number;
  perPersonMinor: number;
  fits: boolean;
  /** How far over the budget it still is, 0 when it fits. */
  gapMinor: number;
  /** Which suggestions make up that mix (ids, sorted). */
  suggestionIds: string[];
  plan: TripPlan;
};

/**
 * The cheapest total reachable by mixing every cut that helps (flights are never part of it: that is
 * the group's choice). Tries every mix, so it is exact for the levers above.
 */
export function cheapestReachable(input: PlannerInput, plan: TripPlan): Reach {
  const helpful = candidates(input, plan)
    .filter((c) => !c.change.noFlights)
    .filter((c) => {
      const built = rebuild(input, plan, c.change);
      return !!built && built.plan.totalMinor < plan.totalMinor;
    });
  let best: { reach: Reach; size: number } = {
    reach: { totalMinor: plan.totalMinor, perPersonMinor: plan.perPersonMinor, fits: plan.fitsBudget, gapMinor: plan.overBudgetMinor, suggestionIds: [], plan },
    size: 0,
  };
  const n = helpful.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    const picked = helpful.filter((_, i) => mask & (1 << i));
    const built = rebuild(input, plan, merge(picked.map((c) => c.change)));
    if (!built) continue;
    const better =
      built.plan.totalMinor < best.reach.totalMinor || (built.plan.totalMinor === best.reach.totalMinor && picked.length < best.size);
    if (better) {
      best = {
        reach: {
          totalMinor: built.plan.totalMinor,
          perPersonMinor: built.plan.perPersonMinor,
          fits: built.plan.fitsBudget,
          gapMinor: built.plan.overBudgetMinor,
          suggestionIds: picked.map((c) => c.id).sort(),
          plan: built.plan,
        },
        size: picked.length,
      };
    }
  }
  return best.reach;
}

/** The honest sentence for when a plan is over budget. */
export function describeReach(reach: Reach, budgetTotalMinor: number): string {
  if (reach.fits) {
    return `The cheapest we can make this is ${usd(reach.totalMinor)}, which is ${usd(budgetTotalMinor - reach.totalMinor)} under your ${usd(budgetTotalMinor)} budget. Choose the cuts you are happy with.`;
  }
  return `Even with every cut we can suggest, the cheapest this gets is ${usd(reach.totalMinor)}. That is still ${usd(reach.gapMinor)} over your ${usd(budgetTotalMinor)} budget. Raising the budget or shortening the trip would help.`;
}
