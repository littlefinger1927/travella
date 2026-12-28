/**
 * Defensive parsing of a saved plan. The database rebuilds what it stores, but the screen still never
 * trusts a payload: anything that is not exactly the shape the UI reads becomes `null` (shown as "This
 * plan could not be shown") and nothing here throws.
 */
import { addDays, isValidDay } from "../dateOverlap";
import { CATEGORIES, type ItineraryItem, type ItineraryKind, type PricingUnit, type Style, type TripPlan } from "./types";

const KINDS: readonly ItineraryKind[] = ["activity", "free_time", "arrival", "departure", "meal_note"];
const UNITS: readonly PricingUnit[] = ["per_person", "per_group"];
const STYLE_VALUES: readonly string[] = ["budget", "balanced", "premium"];
const VARIANTS: readonly string[] = ["lean", "balanced", "comfortable"];

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isInt = (x: unknown, lo: number, hi: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;
const isStr = (x: unknown, lo: number, hi: number): x is string => typeof x === "string" && x.length >= lo && x.length <= hi;
const MAX = 1_000_000_000_000;

function parseItem(raw: unknown, confidence: TripPlan["priceConfidence"]): ItineraryItem | null {
  if (!isObj(raw)) return null;
  const { dayIndex, day, startTime, title, note, kind, pricingUnit, priceMinor, activityId } = raw;
  if (!isInt(dayIndex, 1, 61) || !isStr(title, 1, 120)) return null;
  if (typeof kind !== "string" || !KINDS.includes(kind as ItineraryKind)) return null;
  if (typeof pricingUnit !== "string" || !UNITS.includes(pricingUnit as PricingUnit)) return null;
  if (!isInt(priceMinor, 0, 100_000_000_000)) return null;
  if (day != null && !isValidDay(day)) return null;
  if (startTime != null && !(typeof startTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(startTime))) return null;
  if (note != null && !isStr(note, 0, 500)) return null;
  if (activityId != null && !isStr(activityId, 0, 60)) return null;
  return {
    dayIndex,
    ...(typeof day === "string" ? { day } : {}),
    startTime: typeof startTime === "string" ? startTime : "",
    title,
    note: typeof note === "string" ? note : "",
    category: "other",
    priceMinor,
    pricingUnit: pricingUnit as PricingUnit,
    activityId: typeof activityId === "string" ? activityId : null,
    kind: kind as ItineraryKind,
    confidence,
  };
}

function strings(raw: unknown, maxItems: number, maxLen: number): string[] | null {
  if (!Array.isArray(raw) || raw.length > maxItems) return null;
  return raw.every((s) => isStr(s, 1, maxLen)) ? (raw as string[]) : null;
}

/** The plan, or null when the payload is empty, malformed or not what this screen can show. */
export function parsePlan(raw: unknown, id = ""): TripPlan | null {
  try {
    if (!isObj(raw)) return null;
    if (!isStr(raw.title, 1, 120) || !isStr(raw.destination, 1, 120) || !isStr(raw.destinationId, 1, 40)) return null;
    if (!isStr(raw.summary, 1, 500)) return null;
    if (typeof raw.style !== "string" || !STYLE_VALUES.includes(raw.style)) return null;
    if (raw.variant !== null && (typeof raw.variant !== "string" || !VARIANTS.includes(raw.variant))) return null;
    if (!isInt(raw.nights, 1, 60) || !isInt(raw.people, 1, 200)) return null;
    if (raw.startDate !== null && !isValidDay(raw.startDate)) return null;
    if (raw.currency !== "USD" || (raw.priceConfidence !== "sample" && raw.priceConfidence !== "ai")) return null;
    const confidence = raw.priceConfidence;
    for (const k of ["totalMinor", "perPersonMinor", "budgetMinor", "budgetTotalMinor", "overBudgetMinor", "budgetUsedPercent"] as const) {
      if (!isInt(raw[k], 0, MAX)) return null;
    }
    if (raw.budgetMode !== "total" && raw.budgetMode !== "per_person") return null;
    if (typeof raw.fitsBudget !== "boolean") return null;
    if (!isObj(raw.budgetBreakdown) || Object.keys(raw.budgetBreakdown).length !== CATEGORIES.length) return null;
    const breakdown = {} as TripPlan["budgetBreakdown"];
    for (const c of CATEGORIES) {
      const v = raw.budgetBreakdown[c];
      if (!isInt(v, 0, MAX)) return null;
      breakdown[c] = v;
    }
    if (!Array.isArray(raw.itinerary) || raw.itinerary.length > 400) return null;
    const itinerary: ItineraryItem[] = [];
    for (const r of raw.itinerary) {
      const item = parseItem(r, confidence);
      if (!item) return null;
      itinerary.push(item);
    }
    const assumptions = strings(raw.assumptions, 20, 300);
    const notes = strings(raw.notes, 20, 300);
    if (!assumptions || !notes) return null;
    return {
      id,
      title: raw.title,
      destination: raw.destination,
      destinationId: raw.destinationId,
      variant: raw.variant as TripPlan["variant"],
      summary: raw.summary,
      style: raw.style as Style,
      nights: raw.nights,
      people: raw.people,
      startDate: raw.startDate,
      currency: "USD",
      totalMinor: raw.totalMinor as number,
      perPersonMinor: raw.perPersonMinor as number,
      budgetMinor: raw.budgetMinor as number,
      budgetMode: raw.budgetMode,
      budgetTotalMinor: raw.budgetTotalMinor as number,
      budgetBreakdown: breakdown,
      fitsBudget: raw.fitsBudget,
      overBudgetMinor: raw.overBudgetMinor as number,
      budgetUsedPercent: raw.budgetUsedPercent as number,
      itinerary,
      assumptions,
      priceConfidence: confidence,
      notes,
    };
  } catch {
    return null;
  }
}

/**
 * The day an itinerary item would land on, mirroring apply_plan_proposal: its own day when it has one,
 * otherwise the trip's first day plus dayIndex - 1. Anything invalid is null (treated as out of range).
 */
export function itemDayFor(item: Pick<ItineraryItem, "day" | "dayIndex">, tripStart: string): string | null {
  if (typeof item.day === "string") return isValidDay(item.day) ? item.day : null;
  if (!isInt(item.dayIndex, 1, 61) || !isValidDay(tripStart)) return null;
  const day = addDays(tripStart, item.dayIndex - 1);
  return isValidDay(day) ? day : null;
}
