import { describe, expect, it } from "vitest";
import { friendlyError } from "./friendlyError";

describe("friendlyError", () => {
  const fallback = "Something else";

  it.each([
    ["this trip is closed", "This trip is closed, so it can't be changed."],
    ["too many date options", "This trip already has the most date options it can hold. Remove one first."],
    ["too many date options: you can add up to 4", "You've added as many date options as you can. Remove one first."],
    ["too many proposals", "This trip already has the most ideas it can hold. Remove one first."],
    ["too many proposals: you can have up to 30 open", "You have as many open ideas as you can. Remove or finish one first."],
    ["only the organizer can lock the dates", "Only the organizer can do that."],
    [
      "only the organizer or the person who added it can remove this",
      "Only the organizer or the person who added it can remove this.",
    ],
    ["not a member of this trip", "You're not a member of this trip."],
    ["a day is outside the poll window", "That day is outside the poll's window."],
    ["a date poll is already open", "A date poll is already open for this trip."],
    ["already suggested to the group", "Already suggested to the group."],
    ['duplicate key value violates unique constraint "proposals_trip_activity_idx"', "Already suggested to the group."],
    ["that activity is already in this trip", "That activity is already in this trip."],
    ["that activity is not in the catalog", "That activity isn't in the catalog."],
    ["only the organizer can add an activity to the trip", "Only the organizer can add an activity to the trip."],
    ["activity prices are in us dollars; this trip uses another currency", "Activity prices are in US dollars, so adding is unavailable for this trip."],
    ["the start time must be HH:MM", "The start time must look like 14:30."],
  ])("maps %j", (message, expected) => {
    expect(friendlyError({ message }, fallback)).toBe(expected);
  });

  it("works with Error objects, strings and mixed case", () => {
    expect(friendlyError(new Error("THIS TRIP IS CLOSED"), fallback)).toContain("closed");
    expect(friendlyError("not a member of this trip", fallback)).toContain("not a member");
  });

  it("keeps the fallback for unknown or empty errors", () => {
    expect(friendlyError({ message: "connection reset by peer" }, fallback)).toBe(fallback);
    expect(friendlyError(null, fallback)).toBe(fallback);
    expect(friendlyError(undefined, fallback)).toBe(fallback);
    expect(friendlyError({}, fallback)).toBe(fallback);
    expect(friendlyError(42, fallback)).toBe(fallback);
  });
});
