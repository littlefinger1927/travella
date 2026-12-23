import { describe, expect, it } from "vitest";
import { generatePlans } from "./generate";
import { NEUTRAL_FILTER_LINE, redactPlanForSharing } from "./redact";
import { baseInput } from "./testFixtures";
import type { Accessibility, Dietary } from "./types";

const DIETARY: Dietary[] = ["vegetarian", "vegan", "halal", "kosher", "gluten_free", "allergies"];
const ACCESS: Accessibility[] = ["step_free", "limited_walking", "visual", "hearing"];
const WORDS = /vegetarian|vegan|halal|kosher|gluten|allerg|step-free|limited walking|visual|hearing|dietary|access need|food: look for|check each place/i;

function plans() {
  return generatePlans({ ...baseInput, destinationMode: "known", destinationId: "lisbon", interests: [], nights: 5, dietary: DIETARY, accessibility: ACCESS }).plans;
}

describe("redactPlanForSharing", () => {
  it("the plan shown to the user does contain the reminders (so redaction has something to remove)", () => {
    const p = plans()[1];
    expect(p.itinerary.some((i) => i.kind === "meal_note")).toBe(true);
    expect(p.assumptions.some((a) => /step-free|limited walking|visual or hearing/.test(a))).toBe(true);
  });

  it("with reminders off, removes every meal note and all dietary or access wording", () => {
    for (const plan of plans()) {
      const r = redactPlanForSharing(plan, false);
      expect(r.itinerary.some((i) => i.kind === "meal_note")).toBe(false);
      expect(JSON.stringify([r.assumptions, r.notes, r.summary])).not.toMatch(WORDS);
      for (const i of r.itinerary.filter((x) => x.kind !== "activity")) expect(`${i.title} ${i.note}`).not.toMatch(WORDS);
      expect(r.assumptions).not.toContain(NEUTRAL_FILTER_LINE);
    }
  });

  it("leaves prices, totals and the rest of the itinerary exactly as they were", () => {
    for (const plan of plans()) {
      const r = redactPlanForSharing(plan, false);
      expect(r.totalMinor).toBe(plan.totalMinor);
      expect(r.budgetBreakdown).toEqual(plan.budgetBreakdown);
      expect(r.itinerary).toEqual(plan.itinerary.filter((i) => i.kind !== "meal_note"));
      expect(r.id).toBe(plan.id);
    }
  });

  it("does not mutate the original plan", () => {
    const plan = plans()[0];
    const before = JSON.stringify(plan);
    redactPlanForSharing(plan, false);
    redactPlanForSharing(plan, true);
    expect(JSON.stringify(plan)).toBe(before);
  });

  it("with reminders on, keeps the food reminders and replaces access wording with one neutral line", () => {
    const plan = plans()[1];
    const r = redactPlanForSharing(plan, true);
    expect(r.itinerary).toEqual(plan.itinerary);
    expect(r.assumptions.filter((a) => a === NEUTRAL_FILTER_LINE)).toHaveLength(1);
    expect(r.assumptions.join(" ")).not.toMatch(/step-free|limited walking|visual or hearing/);
  });

  it("with reminders on and no access needs, adds no neutral line", () => {
    const plan = generatePlans({ ...baseInput, destinationMode: "known", destinationId: "lisbon", dietary: ["vegan"], accessibility: [] }).plans[1];
    expect(redactPlanForSharing(plan, true).assumptions).not.toContain(NEUTRAL_FILTER_LINE);
  });

  it("is a no-op when there are no dietary or access answers", () => {
    const plan = generatePlans({ ...baseInput, destinationMode: "known", destinationId: "lisbon", dietary: [], accessibility: [] }).plans[1];
    expect(redactPlanForSharing(plan, false)).toEqual(plan);
    expect(redactPlanForSharing(plan, true)).toEqual(plan);
  });
});

describe("redaction leaves nothing derived from the sensitive answers", () => {
  it("serialized plans contain none of the sensitive words, for every option at once and one by one", () => {
    const words = /vegetarian|vegan|halal|kosher|gluten|allerg|step-free|walking|visual|hearing|wheelchair/i;
    const inputs: [Dietary[], Accessibility[]][] = [[DIETARY, ACCESS], ...DIETARY.map((d): [Dietary[], Accessibility[]] => [[d], []]), ...ACCESS.map((a): [Dietary[], Accessibility[]] => [[], [a]])];
    for (const dest of ["bali", "lisbon", "tokyo", "cape-town"]) {
      for (const [dietary, accessibility] of inputs) {
        for (const plan of generatePlans({ ...baseInput, destinationMode: "known", destinationId: dest, interests: [], nights: 5, dietary, accessibility }).plans) {
          expect(JSON.stringify(redactPlanForSharing(plan, false)), `${dest} ${dietary} ${accessibility}`).not.toMatch(words);
        }
      }
    }
  });
});
