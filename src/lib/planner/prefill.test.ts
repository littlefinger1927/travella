import { describe, expect, it } from "vitest";
import { finderFromQuery, finderToQuery } from "./prefill";
import { buildPlan, generatePlans } from "./generate";
import { input } from "./testFixtures";

const args = { destinationId: "lisbon", nights: 4, people: 4, budgetMinor: 250050, budgetMode: "per_person" as const, interests: ["food", "culture"] as const, style: "premium" as const, region: "europe" as const };

describe("finder to plan prefill", () => {
  it("round trips the plain answers through a query string", () => {
    const q = finderToQuery(args);
    expect(finderFromQuery(new URLSearchParams(q))).toEqual({
      destinationMode: "known",
      destinationId: "lisbon",
      nights: "4",
      people: "4",
      budget: "2500.50",
      budgetMode: "per_person",
      interests: ["food", "culture"],
      style: "premium",
      departureRegion: "europe",
    });
  });

  it("never carries dietary or access answers, in either direction", () => {
    const q = finderToQuery({ ...args, ...({ dietary: ["vegan"], accessibility: ["step_free"] } as object) });
    expect(q).not.toMatch(/diet|vegan|access|step_free|halal|allerg/i);
    const read = finderFromQuery(new URLSearchParams("dest=bali&dietary=vegan&accessibility=step_free&diet=halal"));
    expect(JSON.stringify(read)).not.toMatch(/vegan|step_free|halal|dietary|accessibility/);
    expect(Object.keys(read).sort()).toEqual(["destinationId", "destinationMode"]);
  });

  it("ignores unknown or invalid values and never throws", () => {
    const read = finderFromQuery(new URLSearchParams("dest=atlantis&nights=0&people=99&budget=abc&mode=x&interests=food,skydiving&style=lux&region=moon"));
    expect(read).toEqual({ interests: ["food"] });
    expect(() => finderFromQuery(new URLSearchParams("nights=%E0%A4%A&budget="))).not.toThrow();
    expect(finderFromQuery(new URLSearchParams(""))).toEqual({});
  });

  it("puts interests in the canonical order, once", () => {
    expect(finderFromQuery(new URLSearchParams("interests=culture,food,food")).interests).toEqual(["food", "culture"]);
  });
});

describe("buildPlan", () => {
  it("matches the plans generatePlans makes (same ids, same totals)", () => {
    const i = input({ destinationMode: "known", destinationId: "lisbon" });
    for (const p of generatePlans(i).plans) {
      const again = buildPlan(i, "lisbon", p.variant)!;
      expect(again.id).toBe(p.id);
      expect(JSON.stringify(again)).toBe(JSON.stringify(p));
    }
    expect(buildPlan(i, "atlantis", null)).toBeNull();
  });

  it("gives extras their own plan id, and leaves ids alone without them", () => {
    const i = input({ destinationMode: "known", destinationId: "lisbon" });
    const plain = buildPlan(i, "lisbon", "balanced")!;
    expect(buildPlan(i, "lisbon", "balanced", {})!.id).toBe(plain.id);
    expect(buildPlan(i, "lisbon", "balanced", { preferFree: true })!.id).not.toBe(plain.id);
    expect(buildPlan(i, "lisbon", "balanced", { pacing: "lean" })!.id).not.toBe(plain.id);
  });
});
