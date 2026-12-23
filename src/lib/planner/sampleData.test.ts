import { describe, expect, it } from "vitest";
import {
  ACTIVITIES,
  DESTINATIONS,
  FLIGHT_BANDS,
  FOOD_PER_PERSON_DAY,
  LODGING_PER_ROOM_NIGHT,
  TRANSPORT_PER_PERSON_DAY,
  activitiesFor,
  flightBand,
  getDestination,
} from "./sampleData";
import { INTERESTS, REGIONS, STYLES } from "./types";

describe("sample data", () => {
  it("has six destinations spread over regions and all four cost tiers", () => {
    expect(DESTINATIONS).toHaveLength(6);
    expect(new Set(DESTINATIONS.map((d) => d.id)).size).toBe(6);
    expect(new Set(DESTINATIONS.map((d) => d.region)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(DESTINATIONS.map((d) => d.costTier))).toEqual(new Set([1, 2, 3, 4]));
    for (const d of DESTINATIONS) {
      expect(d.source).toBe("sample");
      expect(d.blurb.length).toBeGreaterThan(10);
      expect(d.blurb.split(". ").length).toBe(1); // one plain sentence
      expect(d.bestMonths.length).toBeGreaterThan(0);
      for (const m of d.bestMonths) expect(m >= 1 && m <= 12 && Number.isInteger(m)).toBe(true);
      for (const i of INTERESTS) {
        const w = d.interests[i];
        expect(Number.isInteger(w) && w >= 0 && w <= 3, `${d.id} ${i}`).toBe(true);
      }
      expect(REGIONS).toContain(d.region);
      expect(getDestination(d.id)).toBe(d);
    }
  });

  it("has eight honest, modest activities per destination", () => {
    for (const d of DESTINATIONS) {
      const list = activitiesFor(d.id);
      expect(list, d.id).toHaveLength(8);
      expect(new Set(list.map((a) => a.category)).size).toBeGreaterThanOrEqual(4);
    }
    expect(new Set(ACTIVITIES.map((a) => a.id)).size).toBe(ACTIVITIES.length);
    for (const a of ACTIVITIES) {
      expect(a.source).toBe("sample");
      expect(INTERESTS).toContain(a.category);
      expect(Number.isInteger(a.priceMinor) && a.priceMinor >= 0).toBe(true);
      expect(a.priceMinor % 500, `${a.id} is a round number`).toBe(0);
      expect(a.durationMinutes).toBeGreaterThan(0);
      expect(["per_person", "per_group"]).toContain(a.pricingUnit);
      expect(["morning", "afternoon", "evening"]).toContain(a.timeOfDay);
      expect(typeof a.accessibility.stepFree).toBe("boolean");
      expect(typeof a.accessibility.limitedWalking).toBe("boolean");
      if (a.groupMin !== undefined && a.groupMax !== undefined) expect(a.groupMin).toBeLessThanOrEqual(a.groupMax);
    }
    expect(ACTIVITIES.some((a) => a.priceMinor === 0)).toBe(true);
    expect(ACTIVITIES.some((a) => a.pricingUnit === "per_group" && a.groupMax !== undefined)).toBe(true);
  });

  it("never names a provider, a rating, a booking link or an external id", () => {
    const text = JSON.stringify({ DESTINATIONS, ACTIVITIES });
    expect(text).not.toMatch(/https?:|www\.|rating|stars|booking|viator|getyourguide|tripadvisor|externalId|provider/i);
  });

  it("has a symmetric 7x7 flight matrix with low < mid < high and cheaper same-region hops", () => {
    for (const a of REGIONS) {
      let diag = 0;
      let cheapestOther = Infinity;
      for (const b of REGIONS) {
        const band = FLIGHT_BANDS[a][b];
        expect(Number.isInteger(band.low) && band.low > 0).toBe(true);
        expect(band.low).toBeLessThan(band.mid);
        expect(band.mid).toBeLessThan(band.high);
        expect(FLIGHT_BANDS[b][a]).toEqual(band);
        expect(flightBand(a, b)).toBe(band);
        if (a === b) diag = band.mid;
        else cheapestOther = Math.min(cheapestOther, band.mid);
      }
      expect(diag, a).toBeLessThan(cheapestOther);
    }
  });

  it("has lodging, food and transport rates that rise with cost tier and style", () => {
    for (const tier of [1, 2, 3, 4] as const) {
      const [b, m, p] = STYLES.map((s) => LODGING_PER_ROOM_NIGHT[tier][s]);
      expect(b).toBeLessThan(m);
      expect(m).toBeLessThan(p);
      const [fb, fm, fp] = STYLES.map((s) => FOOD_PER_PERSON_DAY[tier][s]);
      expect(fb).toBeLessThan(fm);
      expect(fm).toBeLessThan(fp);
      expect(TRANSPORT_PER_PERSON_DAY[tier]).toBeGreaterThan(0);
      if (tier > 1) {
        expect(LODGING_PER_ROOM_NIGHT[tier].balanced).toBeGreaterThan(LODGING_PER_ROOM_NIGHT[(tier - 1) as 1 | 2 | 3].balanced);
      }
    }
  });
});
