import { daysBetween, isValidDay } from "./dateOverlap";
import { DESTINATIONS } from "./planner/sampleData";

/** The sample destination a trip's free-text destination names exactly, or null. Used only to choose a photo. */
export function destinationIdFor(text: string): string | null {
  const t = text.trim().toLowerCase();
  const found = DESTINATIONS.find((d) => t === d.name.toLowerCase() || t === `${d.name}, ${d.country}`.toLowerCase());
  return found?.id ?? null;
}

/** How far off the trip is, or null when there is no start date to count from. */
export function countdown(start: string | null, end: string | null, today: string): string | null {
  if (!start || !isValidDay(start) || !isValidDay(today)) return null;
  const left = daysBetween(today, start);
  if (left > 0) return `${left} ${left === 1 ? "day" : "days"} to go`;
  return daysBetween(today, end && isValidDay(end) ? end : start) >= 0 ? "Happening now" : "Trip finished";
}
