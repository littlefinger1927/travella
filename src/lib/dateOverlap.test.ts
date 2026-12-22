import { describe, expect, it } from "vitest";
import { addDays, bestFits, buildMonths, formatFullDay, formatRange } from "./dateOverlap";

describe("addDays", () => {
  it("crosses month and year boundaries", () => {
    expect(addDays("2027-05-31", 1)).toBe("2027-06-01");
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });
});

describe("bestFits", () => {
  const window = { windowStart: "2027-05-01", windowEnd: "2027-05-07" };

  it("ranks by members free, then by earliest start, and reports who is missing", () => {
    const fits = bestFits({
      ...window,
      nights: 1,
      memberIds: ["a", "b", "c"],
      availability: {
        a: ["2027-05-03", "2027-05-04", "2027-05-05"],
        b: ["2027-05-04", "2027-05-05"],
        c: ["2027-05-04"],
      },
    });
    expect(fits).toEqual([
      { start: "2027-05-04", end: "2027-05-05", free: 2, total: 3, everyone: false, missing: ["c"] },
      { start: "2027-05-03", end: "2027-05-04", free: 1, total: 3, everyone: false, missing: ["b", "c"] },
    ]);
  });

  it("counts a member only if free on every day of the stretch", () => {
    const fits = bestFits({
      ...window,
      nights: 2,
      memberIds: ["a"],
      availability: { a: ["2027-05-02", "2027-05-04"] },
    });
    expect(fits).toEqual([]);
  });

  it("puts stretches where everyone is free first and breaks ties by date", () => {
    const days = ["2027-05-04", "2027-05-05", "2027-05-06"];
    const fits = bestFits({
      ...window,
      nights: 1,
      memberIds: ["a", "b"],
      availability: { a: days, b: days },
    });
    expect(fits.map((f) => [f.start, f.everyone])).toEqual([
      ["2027-05-04", true],
      ["2027-05-05", true],
    ]);
  });

  it("never proposes a stretch that runs past the window", () => {
    const fits = bestFits({
      windowStart: "2027-05-01",
      windowEnd: "2027-05-03",
      nights: 3,
      memberIds: ["a"],
      availability: { a: ["2027-05-01", "2027-05-02", "2027-05-03"] },
    });
    expect(fits).toEqual([]);
  });

  it("respects the limit and handles nobody being free", () => {
    const all = Array.from({ length: 7 }, (_, i) => addDays("2027-05-01", i));
    const many = bestFits({ ...window, nights: 1, memberIds: ["a"], availability: { a: all }, limit: 2 });
    expect(many).toHaveLength(2);
    expect(bestFits({ ...window, nights: 1, memberIds: ["a"], availability: {} })).toEqual([]);
    expect(bestFits({ ...window, nights: 1, memberIds: [], availability: {} })).toEqual([]);
  });
});

describe("buildMonths", () => {
  it("groups days by month and pads the first row by weekday (Sunday first)", () => {
    const months = buildMonths("2027-05-30", "2027-06-02");
    expect(months.map((m) => m.label)).toEqual(["May 2027", "June 2027"]);
    expect(months[0].cells).toEqual(["2027-05-30", "2027-05-31"]);
    expect(months[1].cells).toEqual([null, null, "2027-06-01", "2027-06-02"]);
  });
});

describe("formatters", () => {
  it("formats days and ranges without timezone drift", () => {
    expect(formatFullDay("2027-05-03")).toBe("May 3, 2027");
    expect(formatRange("2027-05-04", "2027-05-07")).toBe("May 4 to May 7");
  });
});
