import { describe, expect, it } from "vitest";
import { sortTrips, tripDatesText, type MyTrip } from "./myTrips";

const t = (over: Partial<MyTrip>): MyTrip => ({
  id: "a", name: "Trip", destination: "", start_date: null, end_date: null, status: "planning", role: "member", memberCount: 1, ...over,
});

describe("sortTrips", () => {
  it("puts planning and locked before completed and cancelled", () => {
    const out = sortTrips([t({ id: "1", status: "completed", start_date: "2027-01-01" }), t({ id: "2", status: "locked", start_date: "2027-09-01" }), t({ id: "3", status: "cancelled" }), t({ id: "4", status: "planning" })]);
    expect(out.map((x) => x.id)).toEqual(["2", "4", "1", "3"]);
  });
  it("orders by start date, undated last, then name, then id", () => {
    const out = sortTrips([
      t({ id: "d", name: "Zed" }),
      t({ id: "c", name: "beta", start_date: "2027-05-01" }),
      t({ id: "b", name: "Alpha", start_date: "2027-05-01" }),
      t({ id: "a", name: "Alpha", start_date: "2027-05-01" }),
      t({ id: "e", name: "Early", start_date: "2027-01-01" }),
    ]);
    expect(out.map((x) => x.id)).toEqual(["e", "a", "b", "c", "d"]);
  });
  it("is stable and does not mutate its input", () => {
    const input = [t({ id: "2", name: "X" }), t({ id: "1", name: "X" })];
    const copy = [...input];
    expect(sortTrips(input).map((x) => x.id)).toEqual(["1", "2"]);
    expect(input).toEqual(copy);
  });
});

describe("tripDatesText", () => {
  it("says so when no dates are chosen", () => expect(tripDatesText({ start_date: null, end_date: null })).toBe("Dates not chosen yet"));
  it("formats a range", () => expect(tripDatesText({ start_date: "2027-05-03", end_date: "2027-05-04" })).toBe("May 3 to May 4"));
});
