import { describe, expect, it } from "vitest";
import { describeFilled, interpretLocally, sanitizeRequest, stripPrivate } from "./tripRequest";

const EXAMPLE =
  "We are four friends traveling from London for five days. Our total budget is $5,000. We want somewhere warm with beaches, great food and exciting activities. We prefer comfortable hotels and want to stay within budget.";

describe("interpretLocally", () => {
  it("reads the brief's example", () => {
    expect(interpretLocally(EXAMPLE).answers).toEqual({
      people: "4",
      nights: "4",
      budget: "5000",
      budgetMode: "total",
      departureCity: "London",
      departureRegion: "europe",
      destinationMode: "pick_for_us",
      interests: ["food", "adventure", "relaxing"],
      accommodation: "hotel",
    });
  });

  it("reads per-person budgets, nights, a named destination and dietary needs", () => {
    const r = interpretLocally("Me and 2 friends, 7 nights in Lisbon, $900 each, we are vegetarian, no flights needed");
    expect(r.answers).toMatchObject({ people: "3", nights: "7", budget: "900", budgetMode: "per_person", destinationMode: "known", destinationId: "lisbon", dietary: ["vegetarian"], includeFlights: false });
  });

  it("leaves out a budget in another currency and says so", () => {
    const r = interpretLocally("Six of us, 3 days, budget £2000");
    expect(r.answers.budget).toBeUndefined();
    expect(r.notes.join(" ")).toContain("US dollars");
    expect(r.answers.people).toBe("6");
  });

  it("finds nothing in unrelated text", () => {
    expect(interpretLocally("hello there").answers).toEqual({});
  });
});

describe("sanitizeRequest", () => {
  it("keeps only known, in-range values and never dietary or access answers", () => {
    expect(
      sanitizeRequest({ people: 4, nights: 99, budgetAmount: -5, budgetMode: "weekly", departureCity: "x".repeat(200), destinationId: "atlantis", interests: ["food", "lava"], style: "premium", accommodation: "castle", dietary: ["vegan"], price: 12 }),
    ).toEqual({ people: "4", interests: ["food"], style: "premium" });
    expect(sanitizeRequest(null)).toEqual({});
    expect(sanitizeRequest("nonsense")).toEqual({});
  });
});

describe("stripPrivate", () => {
  it("drops sentences about health or diet, and emails and phone numbers", () => {
    const out = stripPrivate("Four of us for 5 days. Sam uses a wheelchair. We are halal. Mail me at a@b.com or +44 7700 900123. Budget $5,000.");
    expect(out).toContain("Four of us");
    expect(out).toContain("$5,000");
    expect(out).not.toMatch(/wheelchair|halal|a@b\.com|7700/);
  });
});

describe("describeFilled", () => {
  it("lists what was filled in plain words", () => {
    expect(describeFilled({ people: "4", nights: "4", budget: "5000", budgetMode: "total" })).toBe("4 people, 4 nights, $5,000.00 total");
  });
});
