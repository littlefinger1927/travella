/**
 * Destination finder: for each of the sample destinations, what a default plan would cost against the
 * budget. Pure and deterministic. Everything here is a labelled, preliminary sample estimate in US
 * dollars: no real prices, no weather, no crowds, no availability. The season says only whether the
 * month is in the destination's general best months (guidance, not a forecast).
 */
import { budgetTotalMinor, divRoundHalfUp } from "./cost";
import { buildPlan, qualifies } from "./generate";
import { DESTINATIONS } from "./sampleData";
import { validatePlannerInput } from "./validate";
import type { Accessibility, BudgetMode, Interest, PlannerInput, Region, Style } from "./types";

export type Fit = "strong" | "possible" | "stretch" | "out of reach";
export type Season = "good time" | "off-peak";

export const FIT_ORDER: readonly Fit[] = ["strong", "possible", "stretch", "out of reach"];

/** What each word means, in plain language (shown next to the results). */
export const FIT_BLURB: Record<Fit, string> = {
  strong: "Comes in at 85% of your budget or less.",
  possible: "Fits your budget, with little to spare.",
  stretch: "Up to 20% over your budget.",
  "out of reach": "More than 20% over your budget.",
};

export type FinderInput = {
  /** Integer cents, 1..1e12. */
  budgetMinor: number;
  budgetMode: BudgetMode;
  people: number;
  nights: number;
  departureRegion: Region;
  interests: Interest[];
  style: Style;
  /** 1..12, or null / omitted when the month is open. */
  month?: number | null;
  accessibility?: Accessibility[];
};

export type FinderRow = {
  destinationId: string;
  name: string;
  country: string;
  blurb: string;
  fit: Fit;
  /** Flights, for the whole group. */
  travelMinor: number;
  /** Lodging, food, activities, local transport, other and the reserve, for the whole group. */
  onSiteMinor: number;
  totalMinor: number;
  perPersonMinor: number;
  /** How the asked interests line up with this place: strong (score 2 or 3), light (1), none (0). */
  interestMatch: { strong: Interest[]; light: Interest[]; none: Interest[]; score: number };
  /** null when no month was given. Only from the general best months. */
  season: Season | null;
  /** Always true: these rows are sample-based and not final. */
  preliminary: true;
  /** False when this place has no sample activities for the asked interests and access filters. */
  eligible: boolean;
  /** Why it is listed last, or null. */
  reason: string | null;
};

export type FinderResult =
  | { ok: true; rows: FinderRow[]; sampleSize: number }
  | { ok: false; errors: string[] };

function fitOf(totalMinor: number, budgetTotal: number): Fit {
  if (totalMinor * 100 <= budgetTotal * 85) return "strong";
  if (totalMinor <= budgetTotal) return "possible";
  if (totalMinor * 100 <= budgetTotal * 120) return "stretch";
  return "out of reach";
}

export function findDestinations(raw: FinderInput): FinderResult {
  const month = raw.month ?? null;
  const errors: string[] = [];
  if (month !== null && !(Number.isInteger(month) && month >= 1 && month <= 12)) errors.push("Choose a month from January to December, or leave it open.");
  // Reuse the planner's own checks on the shared answers (the rest are fixed defaults).
  const valid = validatePlannerInput({
    budgetMinor: raw.budgetMinor,
    budgetMode: raw.budgetMode,
    people: raw.people,
    departureCity: "Sample",
    departureRegion: raw.departureRegion,
    destinationMode: "pick_for_us",
    destinationId: null,
    nights: raw.nights,
    startDate: null,
    interests: raw.interests,
    style: raw.style,
    accommodation: "no_preference",
    includeFlights: true,
    dietary: [],
    accessibility: raw.accessibility ?? [],
  });
  if (!valid.ok) errors.push(...valid.errors);
  if (!valid.ok || errors.length > 0) return { ok: false, errors };
  const input: PlannerInput = valid.value;
  const budgetTotal = budgetTotalMinor(input);

  const rows: FinderRow[] = DESTINATIONS.map((dest) => {
    const plan = buildPlan(input, dest.id, null)!;
    const travelMinor = plan.budgetBreakdown.flights;
    const strong = input.interests.filter((i) => dest.interests[i] >= 2);
    const light = input.interests.filter((i) => dest.interests[i] === 1);
    const none = input.interests.filter((i) => dest.interests[i] === 0);
    const eligible = qualifies(dest, input);
    return {
      destinationId: dest.id,
      name: dest.name,
      country: dest.country,
      blurb: dest.blurb,
      fit: fitOf(plan.totalMinor, budgetTotal),
      travelMinor,
      onSiteMinor: plan.totalMinor - travelMinor,
      totalMinor: plan.totalMinor,
      perPersonMinor: divRoundHalfUp(plan.totalMinor, input.people),
      interestMatch: { strong, light, none, score: input.interests.reduce((sum, i) => sum + dest.interests[i], 0) },
      season: month === null ? null : dest.bestMonths.includes(month) ? "good time" : "off-peak",
      preliminary: true,
      eligible,
      reason: eligible
        ? null
        : input.interests.length > 0
          ? `No sample activities here match your interests${input.accessibility.length > 0 ? " and access needs" : ""} for a group of ${input.people}.`
          : `Too few sample activities here for a group of ${input.people}${input.accessibility.length > 0 ? " with those access needs" : ""}.`,
    };
  });

  rows.sort(
    (a, b) =>
      Number(b.eligible) - Number(a.eligible) ||
      FIT_ORDER.indexOf(a.fit) - FIT_ORDER.indexOf(b.fit) ||
      b.interestMatch.score - a.interestMatch.score ||
      a.totalMinor - b.totalMinor ||
      (a.destinationId < b.destinationId ? -1 : a.destinationId > b.destinationId ? 1 : 0),
  );
  return { ok: true, rows, sampleSize: DESTINATIONS.length };
}
