import { describe, expect, it } from "vitest";
import { itemDayFor, parsePlan } from "./planGuard";
import { generatePlans } from "./generate";
import { baseInput } from "./testFixtures";

const real = () => JSON.parse(JSON.stringify(generatePlans({ ...baseInput, destinationMode: "known", destinationId: "lisbon", startDate: "2027-05-03" }).plans[1]));

describe("parsePlan", () => {
  it("accepts every real plan the planner makes", () => {
    for (const id of ["bali", "lisbon", "tokyo"]) {
      for (const plan of generatePlans({ ...baseInput, destinationMode: "known", destinationId: id, dietary: ["vegan"], accessibility: ["step_free"] }).plans) {
        expect(parsePlan(JSON.parse(JSON.stringify(plan)))).not.toBeNull();
      }
    }
  });

  it("accepts what the database stores: null time and note, no category", () => {
    const p = real();
    p.itinerary = p.itinerary.map((i: Record<string, unknown>) => {
      const { category: _c, ...rest } = i;
      void _c;
      return { ...rest, startTime: null, note: null };
    });
    const parsed = parsePlan(p);
    expect(parsed).not.toBeNull();
    expect(parsed!.itinerary[0].startTime).toBe("");
    expect(parsed!.itinerary[0].note).toBe("");
  });

  it("returns null, never throws, for empty and malformed payloads", () => {
    const bad: unknown[] = [null, undefined, {}, [], "x", 5, true, { ...real(), itinerary: null }, { ...real(), totalMinor: "5" }, { ...real(), currency: "EUR" },
      { ...real(), priceConfidence: "verified" }, { ...real(), budgetBreakdown: { flights: 1 } }, { ...real(), nights: 0 }, { ...real(), title: "" },
      { ...real(), assumptions: [1] }, { ...real(), fitsBudget: "yes" }, { ...real(), startDate: "2027-02-31" },
      { ...real(), itinerary: [{ title: "x" }] }, { ...real(), itinerary: [{ ...real().itinerary[0], day: "nope" }] },
      { ...real(), itinerary: [{ ...real().itinerary[0], dayIndex: -3 }] }, { ...real(), itinerary: [{ ...real().itinerary[0], kind: "booking" }] },
      { ...real(), notes: Array.from({ length: 21 }, () => "a") }];
    for (const b of bad) expect(() => parsePlan(b)).not.toThrow();
    for (const b of bad) expect(parsePlan(b)).toBeNull();
  });
});

describe("itemDayFor", () => {
  it("mirrors the server: own day, else start + dayIndex - 1, else null", () => {
    expect(itemDayFor({ dayIndex: 1 }, "2027-05-03")).toBe("2027-05-03");
    expect(itemDayFor({ dayIndex: 3 }, "2027-05-03")).toBe("2027-05-05");
    expect(itemDayFor({ dayIndex: 2, day: "2027-06-01" }, "2027-05-03")).toBe("2027-06-01");
    expect(itemDayFor({ dayIndex: 2, day: "2027-02-31" }, "2027-05-03")).toBeNull();
    expect(itemDayFor({ dayIndex: 0 }, "2027-05-03")).toBeNull();
    expect(itemDayFor({ dayIndex: 1.5 }, "2027-05-03")).toBeNull();
    expect(itemDayFor({ dayIndex: 99 }, "2027-05-03")).toBeNull();
    expect(itemDayFor({ dayIndex: Number.NaN }, "2027-05-03")).toBeNull();
    expect(itemDayFor({ dayIndex: 1 }, "garbage")).toBeNull();
  });
});
