/**
 * Turns a sentence about a trip into answers for the /plan form. Two readers share this file's types:
 * the built-in one (interpretLocally, pure, runs in the browser) and the optional AI one (gemini.ts),
 * whose output is only trusted through sanitizeRequest. Neither produces prices: a budget is only ever
 * the number the person typed, and every cost is still calculated by the planner.
 */
import { formatMoney } from "../money";
import { DESTINATIONS } from "../planner/sampleData";
import type { FormState } from "../planner/formState";
import { ACCOMMODATIONS, INTERESTS, STYLES, type Accommodation, type Dietary, type Interest, type Region, type Style } from "../planner/types";

export type Answers = Partial<
  Pick<FormState, "people" | "nights" | "budget" | "budgetMode" | "departureCity" | "departureRegion" | "destinationMode" | "destinationId" | "interests" | "style" | "accommodation" | "includeFlights" | "dietary" | "accessibility">
>;

export const MAX_REQUEST_CHARS = 600;

const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen"];
const NUM = `(\\d{1,2}|${NUMBER_WORDS.join("|")})`;
const toNumber = (t: string) => (/^\d+$/.test(t) ? Number(t) : NUMBER_WORDS.indexOf(t.toLowerCase()) + 1);
const between = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;

const CITY_REGIONS: Record<string, Region> = {
  london: "europe", paris: "europe", berlin: "europe", madrid: "europe", amsterdam: "europe", dublin: "europe", rome: "europe", manchester: "europe",
  "new york": "north_america", chicago: "north_america", toronto: "north_america", "los angeles": "north_america", "san francisco": "north_america", miami: "north_america",
  "hong kong": "asia", singapore: "asia", delhi: "asia", mumbai: "asia", seoul: "asia", manila: "asia",
  sydney: "oceania", melbourne: "oceania", auckland: "oceania",
  "sao paulo": "south_america", "buenos aires": "south_america", bogota: "south_america",
  lagos: "africa", nairobi: "africa", johannesburg: "africa", accra: "africa",
  dubai: "middle_east", doha: "middle_east",
};

const INTEREST_WORDS: Record<Interest, RegExp> = {
  food: /\b(food|foodie|restaurants?|cuisine|eating|wine)\b/i,
  culture: /\b(culture|museums?|history|historic|art|architecture|festivals?)\b/i,
  nature: /\b(nature|hiking|mountains?|wildlife|scenery|parks?)\b/i,
  adventure: /\b(adventure|adventurous|exciting|surfing|diving|water ?sports|climbing)\b/i,
  nightlife: /\b(nightlife|clubs?|clubbing|bars?|party|parties)\b/i,
  relaxing: /\b(relax(?:ing)?|beach(?:es)?|spa|wellness|chill)\b/i,
  shopping: /\b(shopping|markets?)\b/i,
  family: /\b(family|kids?|children)\b/i,
};

const DIETARY_WORDS: Record<Dietary, RegExp> = {
  vegetarian: /\bvegetarian\b/i,
  vegan: /\bvegan\b/i,
  halal: /\bhalal\b/i,
  kosher: /\bkosher\b/i,
  gluten_free: /\bgluten[- ]free\b|\bcoeliac\b|\bceliac\b/i,
  allergies: /\ballerg(?:y|ies|ic)\b/i,
};

export function interpretLocally(text: string): { answers: Answers; notes: string[] } {
  const answers: Answers = {};
  const notes: string[] = [];
  const t = text.slice(0, MAX_REQUEST_CHARS);

  const withMe = new RegExp(`\\b(?:me|i) and ${NUM} (?:friends|others|people)\\b`, "i").exec(t);
  const group =
    new RegExp(`\\b${NUM} (?:friends|people|travell?ers|adults|of us|guests)\\b`, "i").exec(t) ?? new RegExp(`\\bwe(?: are|'re) ${NUM}\\b`, "i").exec(t);
  const people = withMe ? toNumber(withMe[1]) + 1 : group ? toNumber(group[1]) : /\b(a couple|my partner and i)\b/i.test(t) ? 2 : 0;
  if (between(people, 1, 50)) answers.people = String(people);

  const nights = new RegExp(`\\b${NUM}[- ]nights?\\b`, "i").exec(t);
  const days = new RegExp(`\\b${NUM}[- ]days?\\b`, "i").exec(t);
  const weeks = /\b(a|one|two) weeks?\b/i.exec(t);
  const n = nights ? toNumber(nights[1]) : days ? toNumber(days[1]) - 1 : weeks ? (/two/i.test(weeks[1]) ? 14 : 7) : 0;
  if (between(n, 1, 21)) answers.nights = String(n);

  const money = /(?:(US\$|\$|£|€|¥)\s?([\d,]+(?:\.\d{1,2})?)\s?(k\b)?)|(?:\b([\d,]+)\s?(k)?\s?(dollars|usd|pounds|gbp|euros?|eur)\b)/i.exec(t);
  if (money) {
    const unit = (money[1] ?? money[6] ?? "").toLowerCase();
    if (unit === "$" || unit === "us$" || unit === "dollars" || unit === "usd") {
      const raw = (money[2] ?? money[4]).replace(/,/g, "");
      const value = Number(raw) * (money[3] || money[5] ? 1000 : 1);
      if (value > 0 && value <= 10_000_000) {
        answers.budget = String(value);
        answers.budgetMode = /\b(per person|each|per head|apiece)\b/i.test(t) ? "per_person" : "total";
      }
    } else {
      notes.push("The planner works in US dollars, so enter your budget converted to dollars.");
    }
  }

  const from = /\b(?:from|leaving|departing)\s+([A-Z][\p{L}'-]+(?:\s[A-Z][\p{L}'-]+)?)/u.exec(t);
  if (from) {
    answers.departureCity = from[1];
    const region = CITY_REGIONS[from[1].toLowerCase()];
    if (region) answers.departureRegion = region;
  }

  const named = DESTINATIONS.find((d) => new RegExp(`\\b(?:to|in|visit(?:ing)?)\\s+${d.name}\\b`, "i").test(t));
  if (named) {
    answers.destinationMode = "known";
    answers.destinationId = named.id;
  } else if (/\b(somewhere|surprise|anywhere)\b/i.test(t)) {
    answers.destinationMode = "pick_for_us";
  }

  const interests = INTERESTS.filter((i) => INTEREST_WORDS[i].test(t));
  if (interests.length > 0) answers.interests = interests;

  if (/\b(luxury|luxurious|premium|five[- ]star|5[- ]star)\b/i.test(t)) answers.style = "premium";
  else if (/\b(cheap|backpack(?:ing|ers?)?|shoestring|low[- ]cost)\b/i.test(t)) answers.style = "budget";

  if (/\bhostels?\b/i.test(t)) answers.accommodation = "hostel";
  else if (/\b(apartments?|airbnb|flat)\b/i.test(t)) answers.accommodation = "apartment";
  else if (/\bhotels?\b/i.test(t)) answers.accommodation = "hotel";

  if (/\b(no flights|without flights|flights? (?:are |is )?(?:not needed|sorted|booked)|driving)\b/i.test(t)) answers.includeFlights = false;

  const dietary = (Object.keys(DIETARY_WORDS) as Dietary[]).filter((d) => DIETARY_WORDS[d].test(t));
  if (dietary.length > 0) answers.dietary = dietary;
  if (/\b(wheelchair|step[- ]free)\b/i.test(t)) answers.accessibility = ["step_free"];

  return { answers, notes };
}

/** Model output, reduced to known and in-range values. Health and diet answers are never taken from it. */
export function sanitizeRequest(raw: unknown): Answers {
  if (typeof raw !== "object" || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const out: Answers = {};
  if (typeof r.people === "number" && between(r.people, 1, 50)) out.people = String(r.people);
  if (typeof r.nights === "number" && between(r.nights, 1, 21)) out.nights = String(r.nights);
  if (typeof r.budgetAmount === "number" && r.budgetAmount > 0 && r.budgetAmount <= 10_000_000) {
    out.budget = String(Math.round(r.budgetAmount * 100) / 100);
    if (r.budgetMode === "total" || r.budgetMode === "per_person") out.budgetMode = r.budgetMode;
  }
  if (typeof r.departureCity === "string" && r.departureCity.trim().length >= 1 && r.departureCity.trim().length <= 80) {
    out.departureCity = r.departureCity.trim();
    const region = CITY_REGIONS[out.departureCity.toLowerCase()];
    if (region) out.departureRegion = region;
  }
  if (typeof r.destinationId === "string" && DESTINATIONS.some((d) => d.id === r.destinationId)) {
    out.destinationMode = "known";
    out.destinationId = r.destinationId;
  }
  if (Array.isArray(r.interests)) {
    const list = r.interests;
    const interests = INTERESTS.filter((i) => list.includes(i));
    if (interests.length > 0) out.interests = interests;
  }
  if (typeof r.style === "string" && (STYLES as readonly string[]).includes(r.style)) out.style = r.style as Style;
  if (typeof r.accommodation === "string" && (ACCOMMODATIONS as readonly string[]).includes(r.accommodation) && r.accommodation !== "no_preference") {
    out.accommodation = r.accommodation as Accommodation;
  }
  return out;
}

const PRIVATE_WORDS = /\b(wheelchair|step[- ]free|disab\w*|mobility|blind|deaf|hearing|pregnan\w*|medical|medication|diabet\w*|anxiety|depress\w*|allerg\w*|coeliac|celiac|gluten|vegetarian|vegan|halal|kosher|muslim|jewish|christian|hindu|religio\w*)\b/i;

/** What may be sent to an outside AI service: no health, diet or religion sentences, no contact details. */
export function stripPrivate(text: string): string {
  return text
    .slice(0, MAX_REQUEST_CHARS)
    .replace(/\S+@\S+\.\w+/g, "")
    .replace(/\+?\d[\d ()-]{8,}\d/g, "")
    .split(/(?<=[.!?;\n])\s+/)
    .filter((sentence) => !PRIVATE_WORDS.test(sentence))
    .join(" ")
    .trim();
}

export function describeFilled(a: Answers): string {
  const parts: string[] = [];
  if (a.people) parts.push(`${a.people} ${a.people === "1" ? "person" : "people"}`);
  if (a.nights) parts.push(`${a.nights} ${a.nights === "1" ? "night" : "nights"}`);
  if (a.budget) parts.push(`${formatMoney(Math.round(Number(a.budget) * 100), "USD")} ${a.budgetMode === "per_person" ? "per person" : "total"}`);
  if (a.departureCity) parts.push(`leaving from ${a.departureCity}`);
  const destination = DESTINATIONS.find((d) => d.id === a.destinationId);
  if (destination) parts.push(destination.name);
  else if (a.destinationMode === "pick_for_us") parts.push("destination picked for you");
  if (a.interests) parts.push(a.interests.join(", "));
  if (a.style) parts.push(`${a.style} style`);
  if (a.accommodation) parts.push(a.accommodation);
  if (a.includeFlights === false) parts.push("no flights");
  if (a.dietary || a.accessibility) parts.push("your food and access needs");
  return parts.join(", ");
}
