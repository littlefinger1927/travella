import { describe, expect, it } from "vitest";
import { parsePlan, type PlannerInput } from "../planner";
import { buildAiPlan, ideaBrief, parseDraft, parseIdeas } from "./ideas";

const input: PlannerInput = {
  budgetMinor: 180_000,
  budgetMode: "per_person",
  people: 3,
  departureCity: "Chicago",
  departureRegion: "north_america",
  destinationMode: "pick_for_us",
  destinationId: null,
  nights: 2,
  startDate: "2027-05-10",
  interests: ["food"],
  style: "balanced",
  accommodation: "hotel",
  includeFlights: true,
  dietary: ["vegan"],
  accessibility: ["step_free"],
};
const idea = { name: "Porto", country: "Portugal", why: "Great food by the river." };
const activity = (title: string, priceUsd: number) => ({ title, priceUsd, timeOfDay: "afternoon" });
const raw = () => ({
  flight: { low: 600, high: 800 },
  lodging: { low: 100, high: 200 },
  food: { low: 40, high: 60 },
  transport: { low: 10, high: 10 },
  days: [[activity("Walk the river", 0)], [activity("Food tour, see https://x.test/book", 75)], [activity("Market", 10)]],
});

describe("parseDraft", () => {
  it("accepts a complete reply and removes web addresses", () => {
    expect(parseDraft(raw(), input)!.days[1][0].title).toBe("Food tour, see");
  });

  it("rejects the whole reply rather than filling a gap", () => {
    const bad = [
      { ...raw(), lodging: undefined },
      { ...raw(), flight: undefined },
      { ...raw(), food: { low: 70, high: 60 } },
      { ...raw(), food: { low: -1, high: 60 } },
      { ...raw(), transport: { low: 10, high: 501 } },
      { ...raw(), lodging: { low: 100.5, high: 200 } },
      { ...raw(), days: raw().days.slice(1) },
      { ...raw(), days: [[], ...raw().days.slice(1)] },
      { ...raw(), days: [[activity("A", 5001)], ...raw().days.slice(1)] },
      { ...raw(), days: [[activity("www.spam.test", 1)], ...raw().days.slice(1)] },
      null,
    ];
    for (const b of bad) expect(parseDraft(b, input)).toBeNull();
  });

  it("needs no flight price when flights are left out", () => {
    expect(parseDraft({ ...raw(), flight: undefined }, { ...input, includeFlights: false })).not.toBeNull();
  });
});

describe("parseIdeas", () => {
  const three = { ideas: [idea, { ...idea, name: "Oaxaca", country: "Mexico" }, { ...idea, name: "Hoi An", country: "Vietnam" }] };
  it("wants exactly three different places", () => {
    expect(parseIdeas(three)).toHaveLength(3);
    expect(parseIdeas({ ideas: three.ideas.slice(1) })).toBeNull();
    expect(parseIdeas({ ideas: [idea, idea, three.ideas[1]] })).toBeNull();
    expect(parseIdeas({ ideas: [{ ...idea, why: "" }, ...three.ideas.slice(1)] })).toBeNull();
  });
});

describe("long text", () => {
  const why = (text: string) => parseIdeas({ ideas: [{ ...idea, why: text }, { ...idea, name: "A" }, { ...idea, name: "B" }] })![0].why;

  it("is cut after a whole sentence or word, never mid-word", () => {
    expect(why(`${"Good food. ".repeat(50)}`)).toMatch(/food\.$/);
    expect(why("delicious ".repeat(60))).toMatch(/delicious\.\.\.$/);
    expect(why("delicious ".repeat(60)).length).toBeLessThanOrEqual(400);
  });
});

describe("buildAiPlan", () => {
  const plan = buildAiPlan(input, idea, parseDraft(raw(), input)!);

  it("does the arithmetic itself, from the middle of each range", () => {
    // flights 700x3; 2 rooms x 2 nights x 150; food 50x3x2 days; transport 10x3x2; activities 85x3
    expect(plan.budgetBreakdown).toEqual({ flights: 210_000, accommodation: 60_000, food: 30_000, activities: 25_500, transport: 6_000, other: 0, reserve: 33_150 });
    expect(plan.totalMinor).toBe(364_650);
    expect(plan.perPersonMinor).toBe(121_550);
    expect(plan.fitsBudget).toBe(true);
  });

  it("is labelled as an AI estimate, never a sample, and can be saved and read back", () => {
    expect(plan.priceConfidence).toBe("ai");
    expect(JSON.stringify(plan)).not.toMatch(/sample/i);
    expect(JSON.stringify(plan)).not.toMatch(/vegan|step.free/i);
    expect(plan.destinationId).toBe("ai-porto");
    expect(plan.itinerary[0]).toMatchObject({ kind: "arrival", day: "2027-05-10", confidence: "ai" });
    expect(plan.itinerary.at(-1)).toMatchObject({ kind: "departure", dayIndex: 3 });
    expect(parsePlan(plan, plan.id)).not.toBeNull();
  });

  it("warns when only the high end is over budget", () => {
    const tight = buildAiPlan({ ...input, budgetMinor: 125_000 }, idea, parseDraft(raw(), input)!);
    expect(tight.fitsBudget).toBe(true);
    expect(tight.notes.join(" ")).toMatch(/Could go over your budget/);
    expect(plan.notes.join(" ")).not.toMatch(/Could go over/);
  });
});

describe("ideaBrief", () => {
  it("leaves out food and access needs and private words", () => {
    const brief = ideaBrief({ ...input, departureCity: "Chicago a@b.com" });
    expect(brief).toMatchObject({ people: 3, nights: 2, month: "May", groupBudgetUsd: 5400, departureCity: "Chicago", preferredDestination: null });
    expect(JSON.stringify(brief)).not.toMatch(/vegan|step_free|a@b/);
  });
});
