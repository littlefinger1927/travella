import { describe, expect, it } from "vitest";
import { planDeletion, tripContents, type TripCounts } from "./deletion";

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

const member = (user_id: string | null, display_name: string, created_at: string, left_at: string | null = null) => ({
  id: `${display_name}-${created_at}`,
  user_id,
  display_name,
  created_at,
  left_at,
});

describe("planDeletion", () => {
  it("says which trips are deleted, which pass to whom, and which are only left", () => {
    const me = member("me", "Maya", "2026-01-01T00:00:00+00:00");
    const plan = planDeletion(
      [
        { role: "organizer", trips: { name: "Alone", members: [me, member("x", "Gone", "2026-01-02T00:00:00+00:00", "2026-01-03")] } },
        {
          role: "organizer",
          trips: {
            name: "Handed",
            members: [
              member("s", "Sam", "2026-01-04T00:00:00+00:00"),
              me,
              member(null, "No user", "2026-01-02T00:00:00+00:00"),
              member("l", "Leo", "2026-01-03T00:00:00+00:00"),
            ],
          },
        },
        { role: "member", trips: { name: "Theirs", members: [me] } },
      ],
      "me",
    );
    expect(plan).toEqual({ deleted: ["Alone"], passed: [{ trip: "Handed", to: "Leo" }], left: ["Theirs"] });
  });
});
