/**
 * SAMPLE data for the planner. Honest and modest: round, plausible numbers in US dollars (cents),
 * written for this app. They are not quotes, not live prices and not from any provider. There are no
 * ratings, no booking links and no external ids anywhere in here, on purpose.
 */
import {
  REGIONS,
  type Activity,
  type Destination,
  type FlightBand,
  type Interest,
  type PricingUnit,
  type Region,
  type Style,
  type TimeOfDay,
} from "./types";

type Weights = [food: number, culture: number, nature: number, adventure: number, nightlife: number, relaxing: number, shopping: number, family: number];
const weights = (w: Weights): Destination["interests"] => ({
  food: w[0],
  culture: w[1],
  nature: w[2],
  adventure: w[3],
  nightlife: w[4],
  relaxing: w[5],
  shopping: w[6],
  family: w[7],
});

export const DESTINATIONS: Destination[] = [
  {
    id: "bali",
    name: "Bali",
    country: "Indonesia",
    region: "asia",
    costTier: 1,
    blurb: "Rice terraces, temples and beaches at friendly prices.",
    bestMonths: [5, 6, 7, 8, 9],
    interests: weights([2, 2, 3, 2, 1, 3, 1, 2]),
    source: "sample",
  },
  {
    id: "mexico-city",
    name: "Mexico City",
    country: "Mexico",
    region: "north_america",
    costTier: 2,
    blurb: "A huge, lively city of markets, museums and late dinners.",
    bestMonths: [3, 4, 5, 10, 11],
    interests: weights([3, 3, 1, 1, 3, 1, 2, 2]),
    source: "sample",
  },
  {
    id: "cape-town",
    name: "Cape Town",
    country: "South Africa",
    region: "africa",
    costTier: 2,
    blurb: "Mountain, ocean and winelands within an easy drive of each other.",
    bestMonths: [11, 12, 1, 2, 3],
    interests: weights([2, 2, 3, 3, 2, 1, 1, 2]),
    source: "sample",
  },
  {
    id: "lisbon",
    name: "Lisbon",
    country: "Portugal",
    region: "europe",
    costTier: 3,
    blurb: "Hilly, sunny and walkable, with great food and river views.",
    bestMonths: [4, 5, 6, 9, 10],
    interests: weights([3, 3, 1, 1, 3, 2, 2, 2]),
    source: "sample",
  },
  {
    id: "tokyo",
    name: "Tokyo",
    country: "Japan",
    region: "asia",
    costTier: 4,
    blurb: "A giant, tidy city of neighbourhoods, food counters and quiet shrines.",
    bestMonths: [3, 4, 5, 10, 11],
    interests: weights([3, 3, 1, 1, 3, 1, 3, 2]),
    source: "sample",
  },
  {
    id: "reykjavik",
    name: "Reykjavik",
    country: "Iceland",
    region: "europe",
    costTier: 4,
    blurb: "A small capital that is a base for glaciers, waterfalls and hot springs.",
    bestMonths: [6, 7, 8, 9],
    interests: weights([1, 1, 3, 3, 1, 3, 0, 2]),
    source: "sample",
  },
];

export function getDestination(id: string): Destination | undefined {
  return DESTINATIONS.find((d) => d.id === id);
}

type Row = [
  slug: string,
  title: string,
  category: Interest,
  minutes: number,
  priceMinor: number,
  time: TimeOfDay,
  stepFree: boolean,
  limitedWalking: boolean,
  group?: { unit: PricingUnit; min?: number; max?: number },
];

function activities(destinationId: string, rows: Row[]): Activity[] {
  return rows.map(([slug, title, category, durationMinutes, priceMinor, timeOfDay, stepFree, limitedWalking, group]) => {
    const a: Activity = {
      id: `${destinationId}-${slug}`,
      destinationId,
      title,
      category,
      durationMinutes,
      priceMinor,
      pricingUnit: group?.unit ?? "per_person",
      accessibility: { stepFree, limitedWalking },
      timeOfDay,
      source: "sample",
    };
    if (group?.min !== undefined) a.groupMin = group.min;
    if (group?.max !== undefined) a.groupMax = group.max;
    return a;
  });
}

export const ACTIVITIES: Activity[] = [
  ...activities("bali", [
    ["waterfalls-driver", "Private driver to waterfalls and rice terraces", "nature", 480, 65000, "morning", false, false, { unit: "per_group", min: 1, max: 5 }],
    ["temple-guide", "Temple visit with a local guide", "culture", 150, 2000, "morning", false, false],
    ["cooking-class", "Balinese cooking class", "food", 240, 3500, "morning", true, true],
    ["beach-sunset", "Beach sunset by the water", "relaxing", 180, 0, "afternoon", true, true],
    ["surf-lesson", "Beginner surf lesson", "adventure", 120, 3500, "morning", false, false],
    ["volcano-hike", "Volcano sunrise hike", "adventure", 480, 5500, "morning", false, false],
    ["spa-massage", "Traditional spa massage", "relaxing", 90, 2500, "afternoon", true, true],
    ["art-market", "Art market browse", "shopping", 120, 0, "afternoon", false, true],
  ]),
  ...activities("mexico-city", [
    ["taco-crawl", "Taco crawl through Roma and Condesa", "food", 150, 4500, "evening", false, false],
    ["anthropology-museum", "Anthropology museum visit", "culture", 180, 2500, "morning", true, true],
    ["boat-ride", "Canal boat ride", "relaxing", 150, 12000, "afternoon", false, true, { unit: "per_group", min: 1, max: 12 }],
    ["wrestling-night", "Wrestling night", "nightlife", 150, 3500, "evening", true, true],
    ["pyramids-trip", "Pyramids day trip", "adventure", 420, 6500, "morning", false, false],
    ["castle-park", "Park and hilltop castle", "nature", 180, 1500, "afternoon", true, false],
    ["market-browse", "Neighbourhood market browse", "shopping", 120, 0, "afternoon", false, false],
    ["market-cooking", "Market visit and cooking class", "food", 210, 7500, "morning", true, true],
  ]),
  ...activities("cape-town", [
    ["cable-car", "Table Mountain cable car", "nature", 180, 3500, "morning", true, false],
    ["winelands", "Winelands tasting day", "food", 360, 6500, "morning", true, false],
    ["penguin-beach", "Penguin beach visit", "family", 120, 1500, "afternoon", true, true],
    ["island-museum", "Island museum tour", "culture", 270, 4500, "morning", true, false],
    ["shark-dive", "Shark cage dive", "adventure", 300, 12500, "morning", false, false],
    ["old-quarter-walk", "Old quarter walking tour", "culture", 120, 2000, "morning", false, false],
    ["sundowner-music", "Waterfront sundowner and live music", "nightlife", 150, 2500, "evening", true, true],
    ["cape-drive", "Scenic drive to the cape", "nature", 360, 90000, "afternoon", true, true, { unit: "per_group", min: 1, max: 6 }],
  ]),
  ...activities("lisbon", [
    ["pastry-walk", "Custard tart tasting walk", "food", 120, 3500, "morning", false, false],
    ["old-town-walk", "Old town walking tour", "culture", 150, 2500, "morning", false, false],
    ["tile-museum", "Tile museum visit", "culture", 90, 1000, "afternoon", true, true],
    ["fado-evening", "Fado evening with dinner", "nightlife", 150, 6500, "evening", true, true],
    ["hill-town-trip", "Hill town day trip by train", "nature", 360, 4500, "morning", false, false],
    ["riverside-picnic", "Riverside park picnic", "relaxing", 120, 0, "afternoon", true, true],
    ["factory-market", "Creative market browse", "shopping", 120, 0, "afternoon", true, true],
    ["coast-kayak", "Coastal kayak outing", "adventure", 180, 5500, "morning", false, false],
  ]),
  ...activities("tokyo", [
    ["street-food-tour", "Street food tour", "food", 150, 6000, "morning", false, false],
    ["old-temple-walk", "Old temple district walk", "culture", 150, 0, "morning", true, false],
    ["digital-art-museum", "Digital art museum", "culture", 120, 4000, "afternoon", true, true],
    ["izakaya-evening", "Izakaya evening", "nightlife", 150, 5500, "evening", false, false],
    ["shrine-forest-path", "Shrine and forest path", "nature", 120, 0, "morning", true, false],
    ["bathhouse-soak", "Public bathhouse soak", "relaxing", 120, 2500, "afternoon", false, true],
    ["shopping-stroll", "Fashion district shopping stroll", "shopping", 180, 0, "afternoon", false, false],
    ["mountain-hike", "Mountain day hike", "adventure", 420, 1500, "morning", false, false],
  ]),
  ...activities("reykjavik", [
    ["golden-circle", "Small-group Golden Circle tour", "nature", 540, 12000, "morning", false, false],
    ["lagoon-soak", "Geothermal lagoon soak", "relaxing", 180, 8500, "afternoon", true, true],
    ["whale-watch", "Whale watching boat trip", "adventure", 210, 9500, "morning", false, false],
    ["glacier-walk", "Guided glacier walk", "adventure", 360, 15000, "morning", false, false],
    ["harbour-museum", "Harbour museum visit", "culture", 90, 2500, "afternoon", true, true],
    ["northern-lights", "Northern lights evening tour", "nature", 240, 10500, "evening", false, true],
    ["harbour-seafood", "Seafood dinner on the harbour", "food", 120, 7500, "evening", true, true],
    ["swimming-pool", "Local swimming pool and hot tubs", "family", 120, 1000, "afternoon", true, true],
  ]),
];

export function activitiesFor(destinationId: string): Activity[] {
  return ACTIVITIES.filter((a) => a.destinationId === destinationId);
}

// Flights -------------------------------------------------------------------------------------------
// Round trip, per person, in whole dollars: the middle fare for each pair of regions. Same-region
// short hops are cheaper. The low and high bands are derived from it (about 0.75x and 1.6x, rounded
// to ten dollars) with integer arithmetic.

const MID_DOLLARS: Record<Region, Partial<Record<Region, number>>> = {
  north_america: { north_america: 300, europe: 700, asia: 1100, oceania: 1500, south_america: 650, africa: 1300, middle_east: 1100 },
  europe: { europe: 200, asia: 900, oceania: 1700, south_america: 1000, africa: 650, middle_east: 500 },
  asia: { asia: 350, oceania: 800, south_america: 2000, africa: 1300, middle_east: 650 },
  oceania: { oceania: 400, south_america: 1700, africa: 1900, middle_east: 1500 },
  south_america: { south_america: 400, africa: 1500, middle_east: 1700 },
  africa: { africa: 450, middle_east: 750 },
  middle_east: { middle_east: 300 },
};

function tenDollarsRounded(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator * 10) / (2 * denominator * 10)) * 10;
}

function band(midDollars: number): FlightBand {
  return {
    low: tenDollarsRounded(midDollars * 3, 4) * 100,
    mid: midDollars * 100,
    high: tenDollarsRounded(midDollars * 8, 5) * 100,
  };
}

function buildFlightBands(): Record<Region, Record<Region, FlightBand>> {
  const out = {} as Record<Region, Record<Region, FlightBand>>;
  for (const a of REGIONS) out[a] = {} as Record<Region, FlightBand>;
  for (const a of REGIONS) {
    for (const b of REGIONS) {
      const mid = MID_DOLLARS[a][b] ?? MID_DOLLARS[b][a];
      if (mid === undefined) throw new Error(`missing flight band ${a} to ${b}`);
      out[a][b] = band(mid);
    }
  }
  return out;
}

/** Round-trip fare per person in USD cents, by origin then destination region. */
export const FLIGHT_BANDS = buildFlightBands();

export function flightBand(from: Region, to: Region): FlightBand {
  return FLIGHT_BANDS[from][to];
}

// On the ground -------------------------------------------------------------------------------------

type Tier = 1 | 2 | 3 | 4;

/** USD cents per room per night. */
export const LODGING_PER_ROOM_NIGHT: Record<Tier, Record<Style, number>> = {
  1: { budget: 6000, balanced: 9000, premium: 15000 },
  2: { budget: 8000, balanced: 12000, premium: 20000 },
  3: { budget: 10000, balanced: 16000, premium: 28000 },
  4: { budget: 13000, balanced: 20000, premium: 38000 },
};

/** USD cents per person per day for meals. */
export const FOOD_PER_PERSON_DAY: Record<Tier, Record<Style, number>> = {
  1: { budget: 2500, balanced: 4000, premium: 7000 },
  2: { budget: 3000, balanced: 5000, premium: 9000 },
  3: { budget: 3500, balanced: 6000, premium: 11000 },
  4: { budget: 4500, balanced: 7500, premium: 14000 },
};

/** USD cents per person per day for local transport (any style). */
export const TRANSPORT_PER_PERSON_DAY: Record<Tier, number> = { 1: 600, 2: 900, 3: 1200, 4: 1500 };
