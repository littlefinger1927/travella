/** The /plan form's state (all strings, as typed) and how it turns into planner input. React-free. */
import { isValidDay } from "../dateOverlap";
import { parseAmount } from "../money";
import { getDestination } from "./sampleData";
import { MAX_BUDGET_MINOR } from "./validate";
import type { Accessibility, Accommodation, BudgetMode, Dietary, DestinationMode, Interest, Region, Style } from "./types";

export type FormState = {
  budget: string;
  budgetMode: BudgetMode;
  people: string;
  departureCity: string;
  departureRegion: Region | "";
  destinationMode: DestinationMode;
  destinationId: string;
  nights: string;
  flexibleDates: boolean;
  startDate: string;
  interests: Interest[];
  style: Style;
  accommodation: Accommodation;
  includeFlights: boolean;
  dietary: Dietary[];
  accessibility: Accessibility[];
  /** Whether food and access reminders are saved in the plan that goes to the trip (default off). */
  includeReminders: boolean;
};

export const INITIAL_FORM: FormState = {
  budget: "",
  budgetMode: "total",
  people: "",
  departureCity: "",
  departureRegion: "",
  destinationMode: "pick_for_us",
  destinationId: "",
  nights: "",
  flexibleDates: true,
  startDate: "",
  interests: [],
  style: "balanced",
  accommodation: "no_preference",
  includeFlights: true,
  dietary: [],
  accessibility: [],
  includeReminders: false,
};

export const STEP_TITLES = ["Budget and group", "Where and when", "What you like", "Needs"] as const;

const wholeNumber = (text: string): number | null => (/^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : null);

/** Problems with the answers on one step (0-based), in plain words. */
export function stepErrors(step: number, f: FormState): string[] {
  const errors: string[] = [];
  if (step === 0) {
    if (parseAmount(f.budget, "USD", MAX_BUDGET_MINOR) === null) errors.push("Enter your budget as an amount more than zero, like 2500 or 2,500.50.");
    const n = wholeNumber(f.people);
    if (n === null || n < 1 || n > 50) errors.push("Group size must be a whole number from 1 to 50.");
  }
  if (step === 1) {
    const city = f.departureCity.trim();
    if (city.length < 1 || city.length > 80) errors.push("Enter the city you are leaving from (up to 80 characters).");
    if (!f.departureRegion) errors.push("Choose the region you are leaving from.");
    if (f.destinationMode === "known" && !getDestination(f.destinationId)) errors.push("Choose a destination.");
    const nights = wholeNumber(f.nights);
    if (nights === null || nights < 1 || nights > 21) errors.push("Trips can be 1 to 21 nights.");
    if (!f.flexibleDates && !isValidDay(f.startDate)) errors.push("Pick a start date, or choose flexible dates.");
  }
  return errors;
}

/** The raw object handed to validatePlannerInput. */
export function toPlannerInput(f: FormState): Record<string, unknown> {
  return {
    budgetMinor: parseAmount(f.budget, "USD", MAX_BUDGET_MINOR) ?? 0,
    budgetMode: f.budgetMode,
    people: wholeNumber(f.people) ?? 0,
    departureCity: f.departureCity,
    departureRegion: f.departureRegion,
    destinationMode: f.destinationMode,
    destinationId: f.destinationMode === "known" ? f.destinationId : null,
    nights: wholeNumber(f.nights) ?? 0,
    startDate: f.flexibleDates ? null : f.startDate,
    interests: f.interests,
    style: f.style,
    accommodation: f.accommodation,
    includeFlights: f.includeFlights,
    dietary: f.dietary,
    accessibility: f.accessibility,
  };
}
