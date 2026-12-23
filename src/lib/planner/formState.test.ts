import { describe, expect, it } from "vitest";
import { INITIAL_FORM, stepErrors, toPlannerInput, type FormState } from "./formState";
import { validatePlannerInput } from "./validate";

const filled: FormState = {
  ...INITIAL_FORM,
  budget: "2,500.50",
  people: "4",
  departureCity: "Chicago",
  departureRegion: "north_america",
  nights: "4",
};

describe("stepErrors", () => {
  it("blocks an empty budget and group size on step one", () => {
    expect(stepErrors(0, INITIAL_FORM)).toHaveLength(2);
    expect(stepErrors(0, { ...filled, budget: "0" })[0]).toMatch(/budget/i);
    expect(stepErrors(0, { ...filled, budget: "12.345" })).toHaveLength(1);
    expect(stepErrors(0, { ...filled, people: "51" })[0]).toMatch(/group size/i);
    expect(stepErrors(0, { ...filled, people: "2.5" })[0]).toMatch(/group size/i);
    expect(stepErrors(0, filled)).toEqual([]);
  });

  it("checks where and when on step two", () => {
    expect(stepErrors(1, INITIAL_FORM)).toHaveLength(3);
    expect(stepErrors(1, { ...filled, destinationMode: "known" })[0]).toMatch(/destination/i);
    expect(stepErrors(1, { ...filled, destinationMode: "known", destinationId: "bali" })).toEqual([]);
    expect(stepErrors(1, { ...filled, nights: "22" })[0]).toMatch(/nights/i);
    expect(stepErrors(1, { ...filled, flexibleDates: false })[0]).toMatch(/start date/i);
    expect(stepErrors(1, { ...filled, flexibleDates: false, startDate: "2027-05-03" })).toEqual([]);
    expect(stepErrors(1, filled)).toEqual([]);
  });

  it("has nothing to block on the last two steps", () => {
    expect(stepErrors(2, INITIAL_FORM)).toEqual([]);
    expect(stepErrors(3, INITIAL_FORM)).toEqual([]);
  });
});

describe("toPlannerInput", () => {
  it("converts typed answers to exact cents and passes the planner's own validation", () => {
    const raw = toPlannerInput(filled);
    expect(raw.budgetMinor).toBe(250050);
    const r = validatePlannerInput(raw);
    expect(r.ok).toBe(true);
  });

  it("uses a null date for flexible and ignores a stale destination", () => {
    const raw = toPlannerInput({ ...filled, destinationId: "bali", startDate: "2027-05-03" });
    expect(raw.startDate).toBeNull();
    expect(raw.destinationId).toBeNull();
    expect(toPlannerInput({ ...filled, flexibleDates: false, startDate: "2027-05-03" }).startDate).toBe("2027-05-03");
  });
});
