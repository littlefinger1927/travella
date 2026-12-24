/**
 * The /plan form prefill that travels in a link from the destination finder. Only plain, non-sensitive
 * answers go in the query string: destination, nights, people, budget amount and mode, interests, style
 * and the coarse departure region. Dietary and access answers are never read or written here.
 */
import { formatAmountInput, parseAmount } from "../money";
import { MAX_BUDGET_MINOR } from "./validate";
import { getDestination } from "./sampleData";
import { INTERESTS, REGIONS, STYLES, type BudgetMode, type Interest, type Region, type Style } from "./types";
import type { FormState } from "./formState";

export type PlanPrefill = Partial<Pick<FormState, "destinationMode" | "destinationId" | "nights" | "people" | "budget" | "budgetMode" | "interests" | "style" | "departureRegion">>;

export function finderToQuery(a: {
  destinationId: string;
  nights: number;
  people: number;
  budgetMinor: number;
  budgetMode: BudgetMode;
  interests: readonly Interest[];
  style: Style;
  region: Region;
}): string {
  const q = new URLSearchParams();
  q.set("dest", a.destinationId);
  q.set("nights", String(a.nights));
  q.set("people", String(a.people));
  q.set("budget", formatAmountInput(a.budgetMinor, "USD"));
  q.set("mode", a.budgetMode);
  if (a.interests.length > 0) q.set("interests", a.interests.join(","));
  q.set("style", a.style);
  q.set("region", a.region);
  return q.toString();
}

const whole = (t: string | null, lo: number, hi: number): string | null => (t !== null && /^\d{1,3}$/.test(t) && Number(t) >= lo && Number(t) <= hi ? String(Number(t)) : null);

/** Reads only known, valid values; anything else is ignored. Never throws. */
export function finderFromQuery(params: { get(name: string): string | null }): PlanPrefill {
  const out: PlanPrefill = {};
  const dest = params.get("dest");
  if (dest && getDestination(dest)) {
    out.destinationMode = "known";
    out.destinationId = dest;
  }
  const nights = whole(params.get("nights"), 1, 21);
  if (nights) out.nights = nights;
  const people = whole(params.get("people"), 1, 50);
  if (people) out.people = people;
  const budget = params.get("budget");
  if (budget && parseAmount(budget, "USD", MAX_BUDGET_MINOR) !== null) out.budget = budget;
  const mode = params.get("mode");
  if (mode === "total" || mode === "per_person") out.budgetMode = mode;
  const interests = (params.get("interests") ?? "").split(",").filter((i): i is Interest => (INTERESTS as readonly string[]).includes(i));
  if (interests.length > 0) out.interests = INTERESTS.filter((i) => interests.includes(i));
  const style = params.get("style");
  if (style && (STYLES as readonly string[]).includes(style)) out.style = style as Style;
  const region = params.get("region");
  if (region && (REGIONS as readonly string[]).includes(region)) out.departureRegion = region as Region;
  return out;
}
