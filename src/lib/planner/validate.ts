import { isValidDay } from "../dateOverlap";
import { getDestination } from "./sampleData";
import {
  ACCESSIBILITY,
  ACCOMMODATIONS,
  DIETARY,
  INTERESTS,
  REGIONS,
  STYLES,
  type PlannerInput,
} from "./types";

export type PlannerValidation = { ok: true; value: PlannerInput } | { ok: false; errors: string[] };

export const MAX_BUDGET_MINOR = 1_000_000_000_000;

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

/** A subset of `allowed`, de-duplicated and in the canonical order, or null if anything is not allowed. */
function subset<T extends string>(value: unknown, allowed: readonly T[]): T[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every((v) => typeof v === "string" && (allowed as readonly string[]).includes(v))) return null;
  return allowed.filter((a) => value.includes(a));
}

/** Checks every answer and returns friendly errors, all at once. Normalises the value it returns. */
export function validatePlannerInput(raw: unknown): PlannerValidation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, errors: ["Answer the questions to see plans."] };
  const r = raw as Record<string, unknown>;
  const errors: string[] = [];

  if (!isInt(r.budgetMinor) || r.budgetMinor < 1) errors.push("Enter a budget of more than zero.");
  else if (r.budgetMinor > MAX_BUDGET_MINOR) errors.push("That budget is too large.");
  if (r.budgetMode !== "total" && r.budgetMode !== "per_person") errors.push("Choose whether the budget is for the group or per person.");
  if (!isInt(r.people) || r.people < 1 || r.people > 50) errors.push("Group size must be a whole number from 1 to 50.");

  const city = typeof r.departureCity === "string" ? r.departureCity.trim() : "";
  if (city.length < 1 || city.length > 80) errors.push("Enter the city you are leaving from (up to 80 characters).");
  if (typeof r.departureRegion !== "string" || !(REGIONS as readonly string[]).includes(r.departureRegion)) {
    errors.push("Choose the region you are leaving from.");
  }

  let destinationId: string | null = null;
  if (r.destinationMode !== "pick_for_us" && r.destinationMode !== "known") {
    errors.push("Choose whether we pick the destination or you do.");
  } else if (r.destinationMode === "known") {
    if (typeof r.destinationId !== "string" || !getDestination(r.destinationId)) errors.push("Choose one of the destinations.");
    else destinationId = r.destinationId;
  }

  if (!isInt(r.nights) || r.nights < 1 || r.nights > 21) errors.push("Trips can be 1 to 21 nights.");

  let startDate: string | null = null;
  if (r.startDate !== null && r.startDate !== undefined && r.startDate !== "") {
    if (!isValidDay(r.startDate)) errors.push("Use a real start date, or choose flexible dates.");
    else startDate = r.startDate;
  }

  const interests = subset(r.interests, INTERESTS);
  if (!interests) errors.push("Pick interests from the list.");
  if (typeof r.style !== "string" || !(STYLES as readonly string[]).includes(r.style)) errors.push("Choose a travel style.");
  if (typeof r.accommodation !== "string" || !(ACCOMMODATIONS as readonly string[]).includes(r.accommodation)) {
    errors.push("Choose where you would like to stay.");
  }
  if (typeof r.includeFlights !== "boolean") errors.push("Choose whether to include flights.");
  const dietary = subset(r.dietary, DIETARY);
  if (!dietary) errors.push("Pick dietary needs from the list.");
  const accessibility = subset(r.accessibility, ACCESSIBILITY);
  if (!accessibility) errors.push("Pick access needs from the list.");

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      budgetMinor: r.budgetMinor as number,
      budgetMode: r.budgetMode as PlannerInput["budgetMode"],
      people: r.people as number,
      departureCity: city,
      departureRegion: r.departureRegion as PlannerInput["departureRegion"],
      destinationMode: r.destinationMode as PlannerInput["destinationMode"],
      destinationId,
      nights: r.nights as number,
      startDate,
      interests: interests!,
      style: r.style as PlannerInput["style"],
      accommodation: r.accommodation as PlannerInput["accommodation"],
      includeFlights: r.includeFlights as boolean,
      dietary: dietary!,
      accessibility: accessibility!,
    },
  };
}
