/**
 * Plan generation: pure and deterministic. No clock, no randomness, no network, no model calls.
 * Same input, byte-identical output. Every number is a labelled sample estimate in US dollars.
 */
import { formatMoney } from "../money";
import { budgetTotalMinor, computeCosts, evaluateBudget, isActivityEligible, effectiveAccommodation, roomsFor } from "./cost";
import { buildItinerary } from "./itineraryBuilder";
import {
  DESTINATIONS,
  FOOD_PER_PERSON_DAY,
  TRANSPORT_PER_PERSON_DAY,
  activitiesFor,
  getDestination,
} from "./sampleData";
import {
  REGION_LABELS,
  STYLES,
  type Destination,
  type Pacing,
  type PlannerInput,
  type PlannerResult,
  type Style,
  type TripPlan,
} from "./types";
import { validatePlannerInput } from "./validate";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const VARIANT_LABEL: Record<Pacing, string> = { lean: "Lean", balanced: "Balanced", comfortable: "Comfortable" };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** cyrb53: a small, stable, non-cryptographic hash, as 14 hex characters. */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, "0");
}

function stepStyle(style: Style, step: -1 | 0 | 1): Style {
  const i = Math.min(STYLES.length - 1, Math.max(0, STYLES.indexOf(style) + step));
  return STYLES[i];
}

function eligibleActivities(dest: Destination, input: PlannerInput) {
  const stepFree = input.accessibility.includes("step_free");
  const limited = input.accessibility.includes("limited_walking");
  return activitiesFor(dest.id)
    .filter((a) => isActivityEligible(a, input.people))
    .filter((a) => !stepFree || a.accessibility.stepFree)
    .filter((a) => !limited || a.accessibility.limitedWalking);
}

/** A destination qualifies when it has something matching what was asked for. */
export function qualifies(dest: Destination, input: PlannerInput): boolean {
  const eligible = eligibleActivities(dest, input);
  if (input.interests.length > 0) return eligible.some((a) => input.interests.includes(a.category));
  return eligible.length >= 2;
}

/** Optimizer levers passed through to the itinerary builder (see itineraryBuilder.ts). */
export type PlanExtras = { dropActivityIds?: readonly string[]; preferFree?: boolean; pacing?: Pacing; style?: Style };

function makePlan(input: PlannerInput, dest: Destination, style: Style, pacing: Pacing, variant: Pacing | null, extras: PlanExtras = {}): TripPlan {
  const built = buildItinerary({
    dropActivityIds: extras.dropActivityIds,
    preferFree: extras.preferFree,
    destination: dest,
    people: input.people,
    nights: input.nights,
    startDate: input.startDate,
    interests: input.interests,
    dietary: input.dietary,
    accessibility: input.accessibility,
    pacing,
  });
  const cost = computeCosts({
    people: input.people,
    nights: input.nights,
    destination: dest,
    departureRegion: input.departureRegion,
    style,
    accommodation: input.accommodation,
    includeFlights: input.includeFlights,
    activities: built.activities,
  });
  const budgetTotal = budgetTotalMinor(input);
  const fit = evaluateBudget(cost.totalMinor, budgetTotal);
  const kind = effectiveAccommodation(input.accommodation, style);
  const rooms = roomsFor(input.people);
  const stay =
    kind === "hostel"
      ? `${plural(input.people, "person", "people")}, a hostel bed each.`
      : `${plural(input.people, "person", "people")} in ${plural(rooms, kind === "hotel" ? "room" : "apartment unit", kind === "hotel" ? "rooms" : "apartment units")}, two to a room${input.people % 2 === 1 ? " (one has just one person)" : ""}.`;
  const assumptions = [
    stay,
    `${plural(input.nights, "night", "nights")}, ${input.nights + 1} days including arrival and departure.`,
    input.includeFlights
      ? `Flights: round trip per person, using a general ${style} fare band for departures from ${REGION_LABELS[input.departureRegion]}.`
      : "Flights are not included.",
    `Food: ${style} level, about ${formatMoney(FOOD_PER_PERSON_DAY[dest.costTier][style], "USD")} per person per day.`,
    `Local transport: about ${formatMoney(TRANSPORT_PER_PERSON_DAY[dest.costTier], "USD")} per person per day.`,
    "Reserve: 10% of everything else is added on top as its own line.",
    "All prices are sample estimates in US dollars, not a quote. Nothing here is checked against real prices or availability.",
    ...built.assumptions,
  ];
  const notes = ["Sample estimate, not a quote."];
  if (input.startDate) {
    const month = Number(input.startDate.slice(5, 7));
    notes.push(
      dest.bestMonths.includes(month)
        ? `${MONTHS[month - 1]} is usually a good time to visit ${dest.name} (general guidance, not a forecast).`
        : `${MONTHS[month - 1]} is outside the usual best months for ${dest.name} (general guidance, not a forecast).`,
    );
  }
  if (variant === "lean") notes.push("Lean: one style step down and a lighter schedule, with more free time.");
  if (variant === "comfortable") notes.push("Comfortable: one style step up, and an activity on the last morning if one is free.");
  // The id must not depend on anything sensitive: dietary and access answers and the city are left out.
  const { departureCity: _city, dietary: _diet, accessibility: _access, ...forId } = input;
  void _city;
  void _diet;
  void _access;
  return {
    // Extras are part of the id only when present, so ordinary plans keep the ids they always had.
    id: `plan-${hash(JSON.stringify(extraKey(extras) ? [forId, dest.id, variant, extraKey(extras)] : [forId, dest.id, variant]))}`,
    title: variant ? `${dest.name}: ${VARIANT_LABEL[variant]}` : `${dest.name}, ${plural(input.nights, "night", "nights")}`,
    destination: `${dest.name}, ${dest.country}`,
    destinationId: dest.id,
    variant,
    summary: `${dest.blurb} ${plural(input.nights, "night", "nights")} for ${plural(input.people, "person", "people")}, ${style} style.`,
    style,
    nights: input.nights,
    people: input.people,
    startDate: input.startDate,
    currency: "USD",
    totalMinor: cost.totalMinor,
    perPersonMinor: cost.perPersonMinor,
    budgetMinor: input.budgetMinor,
    budgetMode: input.budgetMode,
    budgetTotalMinor: budgetTotal,
    budgetBreakdown: cost.breakdown,
    ...fit,
    itinerary: built.items,
    assumptions,
    priceConfidence: "sample",
    notes,
  };
}

function extraKey(extras: PlanExtras): string {
  const drop = [...(extras.dropActivityIds ?? [])].sort().join(",");
  return `${drop ? `drop:${drop}` : ""}${extras.preferFree ? "|free" : ""}${extras.pacing ? `|pace:${extras.pacing}` : ""}${extras.style ? `|style:${extras.style}` : ""}`;
}

const VARIANT_STEP: Record<Pacing, -1 | 0 | 1> = { lean: -1, balanced: 0, comfortable: 1 };

/**
 * Builds one plan for a destination from the answers, the way generatePlans does: a variant sets the
 * style step and the pacing, and no variant means the answers' own style with balanced pacing. The
 * budget optimizer calls this to recompute every suggestion (never by hand). `extras.pacing` overrides
 * the pacing only and `extras.style` sets the plan's final style. Returns null when the destination is unknown.
 */
export function buildPlan(input: PlannerInput, destinationId: string, variant: Pacing | null, extras: PlanExtras = {}): TripPlan | null {
  const dest = getDestination(destinationId);
  if (!dest) return null;
  const style = extras.style ?? (variant ? stepStyle(input.style, VARIANT_STEP[variant]) : input.style);
  return makePlan(input, dest, style, extras.pacing ?? variant ?? "balanced", variant, extras);
}

const NOTHING = "match your interests and access needs";

export function generatePlans(raw: PlannerInput): PlannerResult {
  const valid = validatePlannerInput(raw);
  if (!valid.ok) return { plans: [], reason: valid.errors.join(" ") };
  const input = valid.value;

  if (input.destinationMode === "known") {
    const dest = getDestination(input.destinationId ?? "")!;
    if (!qualifies(dest, input)) {
      return { plans: [], reason: `We have no sample activities in ${dest.name} that ${NOTHING}. Try other interests, or choose another place.` };
    }
    const variants: [Pacing, -1 | 0 | 1][] = [["lean", -1], ["balanced", 0], ["comfortable", 1]];
    const seen = new Set<string>();
    const plans: TripPlan[] = [];
    for (const [variant, step] of variants) {
      const plan = makePlan(input, dest, stepStyle(input.style, step), variant, variant);
      const key = JSON.stringify([plan.style, plan.totalMinor, plan.itinerary]);
      if (seen.has(key)) continue;
      seen.add(key);
      plans.push(plan);
    }
    return { plans, reason: plans.length < 3 ? `Only ${plans.length} distinct plans for ${dest.name} with those answers.` : null };
  }

  const scored = DESTINATIONS.filter((d) => qualifies(d, input)).map((dest) => {
    const plan = makePlan(input, dest, input.style, "balanced", null);
    const weight = input.interests.reduce((sum, i) => sum + dest.interests[i], 0);
    const matches = eligibleActivities(dest, input).filter((a) => input.interests.includes(a.category)).length;
    const season = input.startDate && dest.bestMonths.includes(Number(input.startDate.slice(5, 7))) ? 8 : 0;
    const afford = plan.fitsBudget ? 15 : -Math.min(40, Math.ceil((plan.budgetUsedPercent - 100) / 5));
    const score = 10 * weight + 3 * matches + season + eligibleActivities(dest, input).length + afford;
    return { plan, score, id: dest.id };
  });
  scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  const plans = scored.slice(0, 3).map((s) => s.plan);
  if (plans.length === 0) {
    return { plans, reason: `None of our sample destinations have activities that ${NOTHING}. Try different interests or fewer access filters.` };
  }
  return {
    plans,
    reason: plans.length < 3 ? `Only ${plans.length} of our ${DESTINATIONS.length} sample destinations have activities that ${NOTHING}.` : null,
  };
}
