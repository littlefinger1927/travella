import { describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({ supabase: {} }));

import { DELETE_TABLES, tripFilters } from "./realtime";

describe("tripFilters", () => {
  const trip = "11111111-1111-4111-8111-111111111111";
  const filters = tripFilters(trip);

  it("filters every table to the one trip on the server", () => {
    expect(filters.every((f) => f.filter.endsWith(`=eq.${trip}`))).toBe(true);
    expect(filters.find((f) => f.table === "trips")?.filter).toBe(`id=eq.${trip}`);
    for (const t of [
      "members",
      "date_polls",
      "date_options",
      "proposals",
      "date_availability",
      "date_option_votes",
      "proposal_votes",
      "itinerary_items",
      "expenses",
      "settlements",
    ]) {
      expect(filters.find((f) => f.table === t)?.filter, t).toBe(`trip_id=eq.${trip}`);
    }
  });

  it("only trips and members reload the trip itself", () => {
    expect(filters.filter((f) => f.tripLevel).map((f) => f.table).sort()).toEqual(["members", "trips"]);
  });

  it("covers the same data tables for deletes", () => {
    const polls = filters.filter((f) => !f.tripLevel).map((f) => f.table).sort();
    expect([...DELETE_TABLES].sort()).toEqual(polls);
  });
});
