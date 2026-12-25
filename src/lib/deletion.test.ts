import { describe, expect, it } from "vitest";
import { tripContents, type TripCounts } from "./deletion";

const counts: TripCounts = { ideas: 1, itinerary: 2, expenses: 0, payments: 1, costs: 3, plans: 0 };

describe("tripContents", () => {
  it("names everything that goes, with how many there are", () => {
    expect(tripContents(counts)).toEqual([
      "Date options, free days and every vote",
      "1 idea",
      "2 itinerary items",
      "0 expenses",
      "1 recorded payment",
      "3 planned costs, the budget and spending limits",
      "0 saved plans and the planner answers",
      "The member list and the invite link",
    ]);
  });

  it("still names everything when the counts could not be read", () => {
    const lines = tripContents(null);
    expect(lines).toHaveLength(8);
    expect(lines).toContain("All ideas");
    expect(lines).toContain("All expenses");
  });
});
