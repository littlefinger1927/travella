import { describe, expect, it } from "vitest";
import { validatePlannerInput } from "./validate";
import { baseInput, input } from "./testFixtures";

function errorsFor(over: Record<string, unknown>): string {
  const r = validatePlannerInput({ ...baseInput, ...over });
  expect(r.ok, JSON.stringify(over)).toBe(false);
  return r.ok ? "" : r.errors.join(" | ");
}

describe("validatePlannerInput", () => {
  it("accepts a good input and returns it normalised", () => {
    const r = validatePlannerInput({ ...baseInput, departureCity: "  Chicago  ", interests: ["culture", "food", "food"], dietary: ["vegan", "halal"] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.departureCity).toBe("Chicago");
      expect(r.value.interests).toEqual(["food", "culture"]); // canonical order, no duplicates
      expect(r.value.dietary).toEqual(["vegan", "halal"]);
    }
  });

  it("rejects things that are not an object", () => {
    for (const bad of [null, undefined, 5, "x", []]) expect(validatePlannerInput(bad).ok).toBe(false);
  });

  it("checks the budget: a whole number of cents from 1 to 1e12", () => {
    expect(errorsFor({ budgetMinor: 0 })).toMatch(/budget/i);
    expect(errorsFor({ budgetMinor: -5 })).toMatch(/budget/i);
    expect(errorsFor({ budgetMinor: 10.5 })).toMatch(/budget/i);
    expect(errorsFor({ budgetMinor: "4000" })).toMatch(/budget/i);
    expect(errorsFor({ budgetMinor: Number.NaN })).toMatch(/budget/i);
    expect(errorsFor({ budgetMinor: 1e12 + 1 })).toMatch(/budget/i);
    expect(validatePlannerInput(input({ budgetMinor: 1 })).ok).toBe(true);
    expect(validatePlannerInput(input({ budgetMinor: 1e12 })).ok).toBe(true);
  });

  it("checks the budget mode", () => {
    expect(errorsFor({ budgetMode: "weekly" })).toMatch(/group or per person/i);
    expect(validatePlannerInput(input({ budgetMode: "per_person" })).ok).toBe(true);
  });

  it("checks the group size: 1 to 50 whole people", () => {
    for (const people of [0, 51, 2.5, "4", -1]) expect(errorsFor({ people })).toMatch(/group size/i);
    expect(validatePlannerInput(input({ people: 1 })).ok).toBe(true);
    expect(validatePlannerInput(input({ people: 50 })).ok).toBe(true);
  });

  it("checks the departure city text: 1 to 80 characters after trimming", () => {
    expect(errorsFor({ departureCity: "   " })).toMatch(/city/i);
    expect(errorsFor({ departureCity: "x".repeat(81) })).toMatch(/city/i);
    expect(errorsFor({ departureCity: 5 })).toMatch(/city/i);
    expect(validatePlannerInput(input({ departureCity: "x".repeat(80) })).ok).toBe(true);
  });

  it("checks the departure region", () => {
    expect(errorsFor({ departureRegion: "atlantis" })).toMatch(/region/i);
    for (const r of ["north_america", "europe", "asia", "oceania", "south_america", "africa", "middle_east"]) {
      expect(validatePlannerInput(input({ departureRegion: r as never })).ok, r).toBe(true);
    }
  });

  it("checks the destination mode and, when known, the destination", () => {
    expect(errorsFor({ destinationMode: "surprise" })).toMatch(/pick|destination/i);
    expect(errorsFor({ destinationMode: "known", destinationId: null })).toMatch(/destination/i);
    expect(errorsFor({ destinationMode: "known", destinationId: "narnia" })).toMatch(/destination/i);
    expect(validatePlannerInput(input({ destinationMode: "known", destinationId: "lisbon" })).ok).toBe(true);
    // A leftover id is ignored when we are picking for them.
    const r = validatePlannerInput(input({ destinationMode: "pick_for_us", destinationId: "narnia" }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.destinationId).toBeNull();
  });

  it("checks the nights: 1 to 21 whole nights", () => {
    for (const nights of [0, 22, 1.5, "3"]) expect(errorsFor({ nights })).toMatch(/nights/i);
    expect(validatePlannerInput(input({ nights: 1 })).ok).toBe(true);
    expect(validatePlannerInput(input({ nights: 21 })).ok).toBe(true);
  });

  it("checks the start date: a real ISO date, or null for flexible", () => {
    for (const startDate of ["2027-02-30", "2027-5-3", "next week", "1999-12-31", "2101-01-01", 20270503]) {
      expect(errorsFor({ startDate }), String(startDate)).toMatch(/date/i);
    }
    expect(validatePlannerInput(input({ startDate: "2027-05-03" })).ok).toBe(true);
    expect(validatePlannerInput(input({ startDate: null })).ok).toBe(true);
    const empty = validatePlannerInput({ ...baseInput, startDate: "" });
    expect(empty.ok && empty.value.startDate).toBeNull();
  });

  it("checks the choice lists", () => {
    expect(errorsFor({ interests: ["food", "skydiving"] })).toMatch(/interest/i);
    expect(errorsFor({ interests: "food" })).toMatch(/interest/i);
    expect(errorsFor({ style: "lavish" })).toMatch(/style/i);
    expect(errorsFor({ accommodation: "tent" })).toMatch(/stay|accommodation/i);
    expect(errorsFor({ includeFlights: "yes" })).toMatch(/flights/i);
    expect(errorsFor({ dietary: ["keto"] })).toMatch(/dietary/i);
    expect(errorsFor({ accessibility: ["wheelchair"] })).toMatch(/access/i);
    expect(validatePlannerInput(input({ interests: [], dietary: [], accessibility: [] })).ok).toBe(true);
  });

  it("reports every problem at once, kindly", () => {
    const r = validatePlannerInput({ ...baseInput, budgetMinor: 0, people: 0, nights: 99 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBe(3);
  });
});
