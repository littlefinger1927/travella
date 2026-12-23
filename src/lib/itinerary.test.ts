import { describe, expect, it } from "vitest";
import {
  formatDayHeading,
  formatTime,
  isWebLink,
  itineraryDays,
  groupByDay,
  MAX_ITINERARY_DAYS,
  normalizeTime,
  sortItems,
  type ItineraryItem,
} from "./itinerary";

function item(over: Partial<ItineraryItem> & { id: string }): ItineraryItem {
  return {
    trip_id: "t",
    day: "2027-06-05",
    start_time: null,
    title: over.id,
    note: null,
    url: null,
    added_by: "m",
    created_at: "2027-01-01T00:00:00Z",
    plan_proposal_id: null,
    confirmed: false,
    activity_id: null,
    ...over,
  };
}

describe("itineraryDays", () => {
  it("lists every day inclusive", () => {
    expect(itineraryDays("2027-06-04", "2027-06-06")).toEqual(["2027-06-04", "2027-06-05", "2027-06-06"]);
  });
  it("returns one day when start equals end", () => {
    expect(itineraryDays("2027-06-04", "2027-06-04")).toEqual(["2027-06-04"]);
  });
  it("crosses month and year boundaries and leap days", () => {
    expect(itineraryDays("2027-12-30", "2028-01-02")).toEqual(["2027-12-30", "2027-12-31", "2028-01-01", "2028-01-02"]);
    expect(itineraryDays("2028-02-28", "2028-03-01")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
  });
  it("is not thrown off by daylight saving changes", () => {
    expect(itineraryDays("2027-03-13", "2027-03-15")).toEqual(["2027-03-13", "2027-03-14", "2027-03-15"]);
    expect(itineraryDays("2027-10-30", "2027-11-01")).toEqual(["2027-10-30", "2027-10-31", "2027-11-01"]);
    expect(itineraryDays("2027-03-25", "2027-03-29")).toHaveLength(5);
  });
  it("returns only the first 60 days of a longer range", () => {
    const days = itineraryDays("2027-01-01", "2027-12-31");
    expect(MAX_ITINERARY_DAYS).toBe(60);
    expect(days).toHaveLength(60);
    expect(days[0]).toBe("2027-01-01");
    expect(days[59]).toBe("2027-03-01");
  });
  it("returns nothing for missing, invalid or reversed ranges", () => {
    expect(itineraryDays(null, "2027-06-06")).toEqual([]);
    expect(itineraryDays("2027-06-04", null)).toEqual([]);
    expect(itineraryDays("nope", "2027-06-06")).toEqual([]);
    expect(itineraryDays("2027-06-06", "2027-06-04")).toEqual([]);
  });
});

describe("sortItems", () => {
  it("puts timed items first by time, then untimed by creation", () => {
    const sorted = sortItems([
      item({ id: "walk", created_at: "2027-01-01T10:00:00Z" }),
      item({ id: "dinner", start_time: "20:00:00", created_at: "2027-01-01T09:00:00Z" }),
      item({ id: "museum", start_time: "09:30", created_at: "2027-01-01T11:00:00Z" }),
      item({ id: "swim", created_at: "2027-01-01T08:00:00Z" }),
    ]);
    expect(sorted.map((i) => i.id)).toEqual(["museum", "dinner", "swim", "walk"]);
  });
  it("treats 20:00 and 20:00:00 as the same time and breaks ties by creation then id", () => {
    const sorted = sortItems([
      item({ id: "b", start_time: "20:00:00", created_at: "2027-01-01T00:00:02Z" }),
      item({ id: "a", start_time: "20:00", created_at: "2027-01-01T00:00:01Z" }),
      item({ id: "c", start_time: "20:00", created_at: "2027-01-01T00:00:01Z" }),
    ]);
    expect(sorted.map((i) => i.id)).toEqual(["a", "c", "b"]);
  });
  it("does not change the input", () => {
    const input = [item({ id: "x" }), item({ id: "y", start_time: "08:00" })];
    sortItems(input);
    expect(input.map((i) => i.id)).toEqual(["x", "y"]);
  });
});

describe("formatTime", () => {
  it("formats 24 hour times as 12 hour with am/pm and no seconds", () => {
    expect(formatTime("14:30")).toBe("2:30 pm");
    expect(formatTime("14:30:00")).toBe("2:30 pm");
    expect(formatTime("09:05")).toBe("9:05 am");
    expect(formatTime("00:00")).toBe("12:00 am");
    expect(formatTime("12:00")).toBe("12:00 pm");
    expect(formatTime("23:59:59")).toBe("11:59 pm");
  });
  it("returns an empty string for nothing and the input for junk", () => {
    expect(formatTime(null)).toBe("");
    expect(formatTime("")).toBe("");
    expect(formatTime("25:00")).toBe("25:00");
    expect(formatTime("soon")).toBe("soon");
  });
});

describe("normalizeTime", () => {
  it("keeps HH:MM, trims seconds and rejects invalid", () => {
    expect(normalizeTime("08:15")).toBe("08:15");
    expect(normalizeTime("08:15:30")).toBe("08:15");
    expect(normalizeTime("")).toBeNull();
    expect(normalizeTime(null)).toBeNull();
    expect(normalizeTime("24:00")).toBeNull();
    expect(normalizeTime("8:15")).toBeNull();
  });
});

describe("formatDayHeading", () => {
  it("writes weekday, month and day", () => {
    expect(formatDayHeading("2027-06-05")).toBe("Sat, Jun 5");
    expect(formatDayHeading("2027-12-31")).toBe("Fri, Dec 31");
  });
  it("returns the input for an invalid day", () => {
    expect(formatDayHeading("nope")).toBe("nope");
  });
});

describe("isWebLink", () => {
  it("accepts http and https only", () => {
    expect(isWebLink("https://example.com")).toBe(true);
    expect(isWebLink("HTTP://example.com")).toBe(true);
    expect(isWebLink("javascript:alert(1)")).toBe(false);
    expect(isWebLink("ftp://example.com")).toBe(false);
    expect(isWebLink(null)).toBe(false);
  });
});

describe("groupByDay", () => {
  it("groups sorted items under the given days and drops items outside them", () => {
    const days = ["2027-06-04", "2027-06-05"];
    const grouped = groupByDay(
      [
        item({ id: "late", day: "2027-06-05", start_time: "21:00" }),
        item({ id: "early", day: "2027-06-05", start_time: "08:00" }),
        item({ id: "gone", day: "2027-06-09" }),
      ],
      days,
    );
    expect(grouped["2027-06-04"]).toEqual([]);
    expect(grouped["2027-06-05"].map((i) => i.id)).toEqual(["early", "late"]);
    expect(Object.keys(grouped)).toEqual(days);
  });
});
