/**
 * Builds the day-by-day itinerary from the sample activities. Pure and deterministic.
 *
 * - Days are 1..nights+1. Arrival and departure days are lighter (at most one activity); middle days
 *   get up to two activities and one explicit free-time block.
 * - Activities are chosen by interest match, then the destination's weight for the category, then id.
 *   Accessibility and group-size limits filter the pool. No activity repeats in a plan; when the pool
 *   runs out the day is honest free time, never filler.
 * - Dietary needs add a plain reminder per day. It never says a place is suitable.
 * - Real ISO days are added only when a start date is given.
 */
import { addDays } from "../dateOverlap";
import { formatMoney } from "../money";
import { isActivityEligible } from "./cost";
import { activitiesFor } from "./sampleData";
import type { Accessibility, Activity, Destination, Dietary, Interest, ItineraryItem, Pacing, TimeOfDay } from "./types";

export type BuildParams = {
  destination: Destination;
  people: number;
  nights: number;
  startDate: string | null;
  interests: readonly Interest[];
  dietary: readonly Dietary[];
  accessibility: readonly Accessibility[];
  pacing: Pacing;
  /**
   * Budget optimizer levers (both off by default, so ordinary plans are unchanged).
   * `dropActivityIds`: those activities are not scheduled (their slot becomes honest free time).
   * `preferFree`: within the activities that match the interests, free ones are chosen first.
   */
  dropActivityIds?: readonly string[];
  preferFree?: boolean;
};

export type BuildResult = { items: ItineraryItem[]; activities: Activity[]; assumptions: string[] };

const TIME: Record<TimeOfDay, string> = { morning: "09:30", afternoon: "14:00", evening: "19:00" };

const DIET_LABEL: Record<Exclude<Dietary, "allergies">, string> = {
  vegetarian: "vegetarian",
  vegan: "vegan",
  halal: "halal",
  kosher: "kosher",
  gluten_free: "gluten-free",
};

function list(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

export function dietaryReminder(dietary: readonly Dietary[]): string {
  const options = dietary.filter((d): d is Exclude<Dietary, "allergies"> => d !== "allergies").map((d) => DIET_LABEL[d]);
  const allergies = dietary.includes("allergies");
  const parts: string[] = [];
  if (options.length > 0) parts.push(`look for ${list(options)} options`);
  if (allergies) parts.push("tell every place about your allergies");
  return `Food: ${parts.join(" and ")} (check each place before you go)`;
}

function priceNote(a: Activity): string {
  if (a.priceMinor === 0) return "Sample estimate: free.";
  return `Sample estimate: ${formatMoney(a.priceMinor, "USD")} ${a.pricingUnit === "per_person" ? "per person" : "per group"}.`;
}

export function buildItinerary(p: BuildParams): BuildResult {
  const days = p.nights + 1;
  const stepFree = p.accessibility.includes("step_free");
  const limited = p.accessibility.includes("limited_walking");
  const eligible = activitiesFor(p.destination.id)
    .filter((a) => isActivityEligible(a, p.people))
    .filter((a) => !stepFree || a.accessibility.stepFree)
    .filter((a) => !limited || a.accessibility.limitedWalking);
  const matched = (a: Activity) => (p.interests.includes(a.category) ? 1 : 0);
  const freeFirst = (a: Activity) => (p.preferFree && a.priceMinor === 0 ? 1 : 0);
  const pool = [...eligible].sort(
    (a, b) =>
      matched(b) - matched(a) ||
      freeFirst(b) - freeFirst(a) ||
      p.destination.interests[b.category] - p.destination.interests[a.category] ||
      (a.id < b.id ? -1 : 1),
  );
  const dropped = new Set(p.dropActivityIds ?? []);
  const used = new Set<string>();
  const chosen: Activity[] = [];
  const take = (times: TimeOfDay[]): Activity | null => {
    for (const t of times) {
      const a = pool.find((x) => !used.has(x.id) && x.timeOfDay === t);
      if (a) {
        used.add(a.id);
        chosen.push(a);
        // A dropped activity still holds its slot (and is never reused), but is not scheduled.
        return dropped.has(a.id) ? null : a;
      }
    }
    return null;
  };

  const items: ItineraryItem[] = [];
  const push = (dayIndex: number, startTime: string, rest: Omit<ItineraryItem, "dayIndex" | "startTime" | "confidence" | "day">) => {
    const item: ItineraryItem = { dayIndex, startTime, ...rest, confidence: "sample" };
    if (p.startDate) item.day = addDays(p.startDate, dayIndex - 1);
    items.push(item);
  };
  const activityItem = (dayIndex: number, a: Activity) =>
    push(dayIndex, TIME[a.timeOfDay], {
      title: a.title,
      note: priceNote(a),
      category: a.category,
      priceMinor: a.priceMinor,
      pricingUnit: a.pricingUnit,
      activityId: a.id,
      kind: "activity",
    });
  const plain = (dayIndex: number, startTime: string, kind: ItineraryItem["kind"], title: string, note: string, category: ItineraryItem["category"] = "other") =>
    push(dayIndex, startTime, { title, note, category, priceMinor: 0, pricingUnit: "per_person", activityId: null, kind });

  const dest = p.destination.name;
  let wanted = 0;
  for (let d = 1; d <= days; d++) {
    const perDay: { first: Activity | null; second: Activity | null } = { first: null, second: null };
    if (d === 1) {
      plain(d, "12:00", "arrival", `Arrive in ${dest}`, "Check in, drop your bags and get your bearings.");
      if (p.pacing !== "lean") {
        wanted++;
        perDay.first = take(["evening", "afternoon"]);
      }
    } else if (d === days) {
      if (p.pacing === "comfortable") {
        wanted++;
        perDay.first = take(["morning"]);
      }
    } else {
      wanted += p.pacing === "lean" ? 1 : 2;
      perDay.first = take(["morning", "afternoon"]);
      if (p.pacing !== "lean") perDay.second = take(perDay.first?.timeOfDay === "afternoon" ? ["evening"] : ["afternoon", "evening"]);
      const freeAt = perDay.first?.timeOfDay === "morning" ? "12:30" : "10:00";
      plain(d, freeAt, "free_time", "Free time", "Rest, wander or change plans. Nothing is booked.");
    }
    for (const a of [perDay.first, perDay.second]) if (a) activityItem(d, a);
    if (p.dietary.length > 0) {
      const full = dietaryReminder(p.dietary);
      // Titles are capped at 120 characters; a long list moves into the note.
      const short = full.length <= 120;
      plain(d, "12:15", "meal_note", short ? full : "Food: check each place before you go", short ? "A reminder only, not a recommendation of any place." : `${full}. A reminder only, not a recommendation of any place.`, "food");
    }
    if (d === days) plain(d, "14:00", "departure", `Head home from ${dest}`, "Leave time for check-out and getting to the airport or station.");
  }
  // Day, then time; at equal times arrival comes first and departure last.
  items.sort(
    (a, b) =>
      a.dayIndex - b.dayIndex || (a.startTime < b.startTime ? -1 : a.startTime > b.startTime ? 1 : 0) || rank(a) - rank(b),
  );

  const assumptions: string[] = [];
  const filters = [stepFree ? "step-free" : null, limited ? "limited walking" : null].filter((x): x is string => !!x);
  if (filters.length > 0) {
    assumptions.push(`Only sample activities marked ${list(filters)} are used.`);
    if (chosen.length < wanted) assumptions.push("Few sample activities meet those needs, so some days are free time. Always check each place yourself.");
  } else if (chosen.length < wanted) {
    assumptions.push(`We have only ${pool.length} sample activities for ${dest}, so the other days are free time.`);
  }
  if (p.accessibility.includes("visual") || p.accessibility.includes("hearing")) {
    assumptions.push("We can't filter sample activities for visual or hearing needs. Please check each place yourself.");
  }
  return { items, activities: chosen.filter((a) => !dropped.has(a.id)), assumptions };
}

function rank(i: ItineraryItem): number {
  return i.kind === "arrival" ? 0 : i.kind === "departure" ? 2 : 1;
}
