import { describe, expect, it } from "vitest";
import { countdown, destinationIdFor } from "./tripHeader";

describe("destinationIdFor", () => {
  it("matches a sample destination by its city, with or without the country", () => {
    expect(destinationIdFor("Lisbon")).toBe("lisbon");
    expect(destinationIdFor("  mexico city, Mexico ")).toBe("mexico-city");
  });
  it("never guesses", () => {
    expect(destinationIdFor("Lisbon or Porto")).toBeNull();
    expect(destinationIdFor("Lisbon, Maine")).toBeNull();
    expect(destinationIdFor("")).toBeNull();
  });
});

describe("countdown", () => {
  const at = (today: string, end: string | null = "2027-05-04") => countdown("2027-05-03", end, today);
  it("counts down to the first day", () => {
    expect(at("2026-12-28")).toBe("126 days to go");
    expect(at("2027-05-02")).toBe("1 day to go");
  });
  it("knows when the trip is on or over", () => {
    expect(at("2027-05-03")).toBe("Happening now");
    expect(at("2027-05-04")).toBe("Happening now");
    expect(at("2027-05-05")).toBe("Trip finished");
    expect(at("2027-05-04", null)).toBe("Trip finished");
  });
  it("says nothing without a start date", () => {
    expect(countdown(null, "2027-05-04", "2027-01-01")).toBeNull();
  });
});
