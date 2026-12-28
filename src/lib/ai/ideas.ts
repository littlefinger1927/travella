/**
 * AI trip ideas. Gemini proposes places, activities and unit prices; everything here checks those
 * replies and does the arithmetic itself. A reply that is incomplete or out of range is rejected
 * whole: a missing price is never turned into a zero. Pure: no network.
 */
import { addDays } from "../dateOverlap";
import { formatMoney } from "../money";
import { budgetTotalMinor, divRoundHalfUp, evaluateBudget, effectiveAccommodation, perDayCost, roomsFor } from "../planner/cost";
import { getDestination } from "../planner/sampleData";
import type { Breakdown, ItineraryItem, PlannerInput, TimeOfDay, TripPlan } from "../planner/types";
import { stripPrivate } from "./tripRequest";

export type Idea = { name: string; country: string; why: string };
type Range = { low: number; high: number };
export type Draft = {
  flight: Range | null;
  lodging: Range;
  food: Range;
  transport: Range;
  days: { title: string; priceUsd: number; timeOfDay: TimeOfDay }[][];
};

/** Highest believable price in whole US dollars. */
const MAX = { flight: 20_000, lodging: 5_000, food: 1_000, transport: 500, activity: 5_000 };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const TIMES: Record<TimeOfDay, string> = { morning: "10:00", afternoon: "14:00", evening: "19:00" };
const NOT_CHECKED = "AI estimate, not checked.";

/** Everything about the trip that goes to Gemini. Names, food needs and access needs are never in it. */
export function ideaBrief(input: PlannerInput) {
  return {
    people: input.people,
    nights: input.nights,
    month: input.startDate ? MONTHS[Number(input.startDate.slice(5, 7)) - 1] : null,
    groupBudgetUsd: Math.floor(budgetTotalMinor(input) / 100),
    departureCity: stripPrivate(input.departureCity),
    departureRegion: input.departureRegion,
    interests: input.interests,
    style: input.style,
    accommodation: effectiveAccommodation(input.accommodation, input.style),
    includeFlights: input.includeFlights,
    preferredDestination: (input.destinationId && getDestination(input.destinationId)?.name) || null,
  };
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Plain text of a sensible length with no web addresses, or null when nothing is left. */
function clean(x: unknown, max: number): string | null {
  if (typeof x !== "string") return null;
  const text = x.replace(/(https?:\/\/|www\.)\S*/gi, "").replace(/\s+/g, " ").trim();
  return shorten(text, max) || null;
}

/** Too long is cut after the last whole sentence that fits, or else the last whole word. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const sentence = head.search(/[.!?](?=[^.!?]*$)/);
  if (sentence > 0) return head.slice(0, sentence + 1);
  return `${head.slice(0, max - 3).replace(/\s+\S*$/, "")}...`;
}

const dollars = (x: unknown, max: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= max;

function range(x: unknown, max: number): Range | null {
  if (!isObj(x) || !dollars(x.low, max) || !dollars(x.high, max) || x.low > x.high) return null;
  return { low: x.low, high: x.high };
}

export function parseIdea(x: unknown): Idea | null {
  if (!isObj(x)) return null;
  const name = clean(x.name, 40);
  const country = clean(x.country, 35);
  const why = clean(x.why, 400);
  return name && country && why ? { name, country, why } : null;
}

export function parseIdeas(x: unknown): Idea[] | null {
  if (!isObj(x) || !Array.isArray(x.ideas) || x.ideas.length !== 3) return null;
  const ideas = x.ideas.map(parseIdea);
  if (!ideas.every((i): i is Idea => i !== null)) return null;
  return new Set(ideas.map((i) => `${i.name}|${i.country}`.toLowerCase())).size === 3 ? ideas : null;
}

export function parseDraft(x: unknown, input: Pick<PlannerInput, "nights" | "includeFlights">): Draft | null {
  if (!isObj(x) || !Array.isArray(x.days) || x.days.length !== input.nights + 1) return null;
  const flight = input.includeFlights ? range(x.flight, MAX.flight) : null;
  if (input.includeFlights && !flight) return null;
  const lodging = range(x.lodging, MAX.lodging);
  const food = range(x.food, MAX.food);
  const transport = range(x.transport, MAX.transport);
  if (!lodging || !food || !transport) return null;
  const days: Draft["days"] = [];
  for (const day of x.days) {
    if (!Array.isArray(day) || day.length < 1 || day.length > 3) return null;
    const out: Draft["days"][number] = [];
    for (const a of day) {
      if (!isObj(a) || !dollars(a.priceUsd, MAX.activity)) return null;
      const title = clean(a.title, 120);
      const timeOfDay = a.timeOfDay;
      if (!title || (timeOfDay !== "morning" && timeOfDay !== "afternoon" && timeOfDay !== "evening")) return null;
      out.push({ title, priceUsd: a.priceUsd, timeOfDay });
    }
    days.push(out);
  }
  return { flight, lodging, food, transport, days };
}

const usd = (minor: number) => formatMoney(minor, "USD");
type Pick3 = (r: Range) => number;

function costs(input: PlannerInput, draft: Draft, unit: Pick3): { breakdown: Breakdown; totalMinor: number } {
  const { people, nights } = input;
  const hostel = effectiveAccommodation(input.accommodation, input.style) === "hostel";
  const flights = draft.flight ? unit(draft.flight) * people : 0;
  const accommodation = unit(draft.lodging) * (hostel ? people : roomsFor(people)) * nights;
  const food = perDayCost(unit(draft.food), people, nights);
  const transport = perDayCost(unit(draft.transport), people, nights);
  const activities = draft.days.flat().reduce((sum, a) => sum + a.priceUsd * 100 * people, 0);
  const subtotal = flights + accommodation + food + activities + transport;
  const reserve = divRoundHalfUp(subtotal, 10);
  return { breakdown: { flights, accommodation, food, activities, transport, other: 0, reserve }, totalMinor: subtotal + reserve };
}

const slug = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function buildAiPlan(input: PlannerInput, idea: Idea, draft: Draft): TripPlan {
  const low = costs(input, draft, (r) => r.low * 100);
  const high = costs(input, draft, (r) => r.high * 100);
  const mid = costs(input, draft, (r) => (r.low + r.high) * 50);
  const budgetTotal = budgetTotalMinor(input);
  const fit = evaluateBudget(mid.totalMinor, budgetTotal);
  const place = `${idea.name}, ${idea.country}`;

  const item = (dayIndex: number, startTime: string, title: string, kind: ItineraryItem["kind"], priceUsd = 0): ItineraryItem => ({
    dayIndex,
    ...(input.startDate ? { day: addDays(input.startDate, dayIndex - 1) } : {}),
    startTime,
    title,
    note: kind !== "activity" ? "" : priceUsd === 0 ? "AI estimate: free." : `AI estimate: ${usd(priceUsd * 100)} per person.`,
    category: "other",
    priceMinor: priceUsd * 100,
    pricingUnit: "per_person",
    activityId: null,
    kind,
    confidence: "ai",
  });
  const itinerary = draft.days.flatMap((day, i) => {
    const items = day.map((a) => item(i + 1, TIMES[a.timeOfDay], a.title, "activity", a.priceUsd)).sort((a, b) => a.startTime.localeCompare(b.startTime));
    if (i === 0) items.unshift(item(1, "08:00", `Travel to ${idea.name}`, "arrival"));
    if (i === draft.days.length - 1) items.push(item(i + 1, "22:00", "Travel home", "departure"));
    return items;
  });

  const hostel = effectiveAccommodation(input.accommodation, input.style) === "hostel";
  const span = (r: Range) => `${usd(r.low * 100)} to ${usd(r.high * 100)}`;
  const assumptions = [
    "Prices are AI estimates in US dollars from Google's Gemini. Nothing here is checked against real prices or availability.",
    `The total could be anywhere from ${usd(low.totalMinor)} to ${usd(high.totalMinor)}. The figures shown use the middle of each range.`,
    draft.flight ? `Flights: ${span(draft.flight)} per person, round trip.` : "Flights are not included.",
    `Lodging: ${span(draft.lodging)} per ${hostel ? "bed" : "room"} per night${hostel ? "" : ", two to a room"}.`,
    `Food: ${span(draft.food)} per person per day.`,
    `Local transport: ${span(draft.transport)} per person per day.`,
    "Reserve: 10% of everything else is added on top as its own line.",
  ];
  const notes = [NOT_CHECKED];
  if (fit.fitsBudget && high.totalMinor > budgetTotal) notes.push(`Could go over your budget: the high end is ${usd(high.totalMinor)}.`);

  const id = slug(place) || "place";
  return {
    id: `plan-ai-${id}`,
    title: `${idea.name}, ${input.nights} ${input.nights === 1 ? "night" : "nights"}`,
    destination: place,
    destinationId: `ai-${slug(idea.name) || "place"}`.slice(0, 40),
    variant: null,
    summary: idea.why,
    style: input.style,
    nights: input.nights,
    people: input.people,
    startDate: input.startDate,
    currency: "USD",
    totalMinor: mid.totalMinor,
    perPersonMinor: divRoundHalfUp(mid.totalMinor, input.people),
    budgetMinor: input.budgetMinor,
    budgetMode: input.budgetMode,
    budgetTotalMinor: budgetTotal,
    budgetBreakdown: mid.breakdown,
    ...fit,
    itinerary,
    assumptions,
    priceConfidence: "ai",
    notes,
  };
}
