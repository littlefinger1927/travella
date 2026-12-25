import { describe, expect, it } from "vitest";
import { nextTabForKey, parseTab } from "./tripTabs";

describe("parseTab", () => {
  it("accepts the six tabs", () => {
    for (const t of ["overview", "itinerary", "activities", "votes", "budget", "bookings"]) expect(parseTab(t)).toBe(t);
  });
  it("falls back to overview for anything else", () => {
    for (const v of [null, undefined, "", "Votes", "plans", "__proto__", "overview ", "votes,budget"]) expect(parseTab(v)).toBe("overview");
  });
});

describe("nextTabForKey", () => {
  it("moves with the arrows and wraps", () => {
    expect(nextTabForKey("overview", "ArrowRight")).toBe("itinerary");
    expect(nextTabForKey("bookings", "ArrowRight")).toBe("overview");
    expect(nextTabForKey("overview", "ArrowLeft")).toBe("bookings");
    expect(nextTabForKey("votes", "ArrowLeft")).toBe("activities");
  });
  it("jumps with Home and End", () => {
    expect(nextTabForKey("votes", "Home")).toBe("overview");
    expect(nextTabForKey("votes", "End")).toBe("bookings");
  });
  it("ignores other keys", () => {
    expect(nextTabForKey("votes", "Enter")).toBeNull();
    expect(nextTabForKey("votes", "a")).toBeNull();
  });
});
