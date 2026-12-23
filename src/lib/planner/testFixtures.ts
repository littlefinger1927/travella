import type { PlannerInput } from "./types";

/** A valid input for tests. */
export const baseInput: PlannerInput = {
  budgetMinor: 400000,
  budgetMode: "total",
  people: 4,
  departureCity: "Chicago",
  departureRegion: "north_america",
  destinationMode: "pick_for_us",
  destinationId: null,
  nights: 4,
  startDate: null,
  interests: ["food", "culture"],
  style: "balanced",
  accommodation: "hotel",
  includeFlights: true,
  dietary: [],
  accessibility: [],
};

export const input = (over: Partial<PlannerInput> = {}): PlannerInput => ({ ...baseInput, ...over });

/** Small deterministic PRNG so the randomized property checks are repeatable. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
