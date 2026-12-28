/**
 * Types for the trip planner. Everything the planner produces is a labelled SAMPLE estimate in US
 * dollars (integer cents): never a quote, never verified, never a booking link, a provider name, a
 * rating or an external id. The sample data lives in this repo (sampleData.ts) and says so in its
 * type (`source: "sample"`).
 */

export const REGIONS = ["north_america", "europe", "asia", "oceania", "south_america", "africa", "middle_east"] as const;
export type Region = (typeof REGIONS)[number];

export const REGION_LABELS: Record<Region, string> = {
  north_america: "North America",
  europe: "Europe",
  asia: "Asia",
  oceania: "Oceania",
  south_america: "South America",
  africa: "Africa",
  middle_east: "Middle East",
};

export const INTERESTS = ["food", "culture", "nature", "adventure", "nightlife", "relaxing", "shopping", "family"] as const;
export type Interest = (typeof INTERESTS)[number];

export const STYLES = ["budget", "balanced", "premium"] as const;
export type Style = (typeof STYLES)[number];

export const ACCOMMODATIONS = ["hotel", "apartment", "hostel", "no_preference"] as const;
export type Accommodation = (typeof ACCOMMODATIONS)[number];

export const DIETARY = ["vegetarian", "vegan", "halal", "kosher", "gluten_free", "allergies"] as const;
export type Dietary = (typeof DIETARY)[number];

export const ACCESSIBILITY = ["step_free", "limited_walking", "visual", "hearing"] as const;
export type Accessibility = (typeof ACCESSIBILITY)[number];

/** The seven budget categories (same names and order as the trip Budget section). */
export const CATEGORIES = ["flights", "accommodation", "food", "activities", "transport", "other", "reserve"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Breakdown = Record<Category, number>;

export type BudgetMode = "total" | "per_person";
export type DestinationMode = "pick_for_us" | "known";
export type PricingUnit = "per_person" | "per_group";
export type TimeOfDay = "morning" | "afternoon" | "evening";

export type PlannerInput = {
  /** Integer cents, 1..1e12. */
  budgetMinor: number;
  budgetMode: BudgetMode;
  /** 1..50. */
  people: number;
  /** Free text, kept for display only and never interpreted. */
  departureCity: string;
  departureRegion: Region;
  destinationMode: DestinationMode;
  /** Required when destinationMode is "known", otherwise null. */
  destinationId: string | null;
  /** 1..21. */
  nights: number;
  /** ISO date (YYYY-MM-DD), or null for flexible dates. */
  startDate: string | null;
  interests: Interest[];
  style: Style;
  accommodation: Accommodation;
  includeFlights: boolean;
  dietary: Dietary[];
  accessibility: Accessibility[];
};

export type Destination = {
  id: string;
  name: string;
  country: string;
  region: Region;
  /** 1 (cheapest) .. 4 (priciest). */
  costTier: 1 | 2 | 3 | 4;
  /** One plain sentence. */
  blurb: string;
  /** Month numbers 1..12. General guidance only, not a forecast. */
  bestMonths: number[];
  /** 0..3 per interest. */
  interests: Record<Interest, number>;
  source: "sample";
};

export type Activity = {
  id: string;
  destinationId: string;
  title: string;
  category: Interest;
  durationMinutes: number;
  /** USD cents. Per person or for the whole group, see pricingUnit. 0 means free. */
  priceMinor: number;
  pricingUnit: PricingUnit;
  groupMin?: number;
  groupMax?: number;
  accessibility: { stepFree: boolean; limitedWalking: boolean };
  timeOfDay: TimeOfDay;
  source: "sample";
};

export type FlightBand = { low: number; mid: number; high: number };

export type CostParams = {
  people: number;
  nights: number;
  destination: Destination;
  departureRegion: Region;
  style: Style;
  accommodation: Accommodation;
  includeFlights: boolean;
  /** The activities scheduled in the plan. Ineligible ones (group size) cost nothing. */
  activities: readonly Activity[];
};

export type CostResult = { breakdown: Breakdown; totalMinor: number; perPersonMinor: number };

export type ItineraryKind = "activity" | "free_time" | "arrival" | "departure" | "meal_note";

export type ItineraryItem = {
  /** 1..nights+1. */
  dayIndex: number;
  /** ISO day. Present only when the plan has a start date. */
  day?: string;
  startTime: string;
  title: string;
  note: string;
  category: Interest | "other";
  priceMinor: number;
  pricingUnit: PricingUnit;
  activityId: string | null;
  kind: ItineraryKind;
  confidence: "sample" | "ai";
};

export type Pacing = "lean" | "balanced" | "comfortable";

export type TripPlan = {
  /** Stable hash of the input, destination and variant. */
  id: string;
  title: string;
  /** "Lisbon, Portugal". */
  destination: string;
  destinationId: string;
  variant: Pacing | null;
  summary: string;
  style: Style;
  nights: number;
  people: number;
  startDate: string | null;
  currency: "USD";
  totalMinor: number;
  perPersonMinor: number;
  /** The budget as the person entered it (before conversion), so an organizer can reuse it. */
  budgetMinor: number;
  budgetMode: BudgetMode;
  budgetTotalMinor: number;
  budgetBreakdown: Breakdown;
  fitsBudget: boolean;
  overBudgetMinor: number;
  budgetUsedPercent: number;
  itinerary: ItineraryItem[];
  assumptions: string[];
  /** "ai": estimated by Gemini and not checked against anything. */
  priceConfidence: "sample" | "ai";
  notes: string[];
};

export type PlannerResult = {
  plans: TripPlan[];
  /** Why there are fewer than three plans, or none. Null when there are three. */
  reason: string | null;
};
