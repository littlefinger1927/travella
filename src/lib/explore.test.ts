import { describe, expect, it } from "vitest";
import { ACTIVITIES, DESTINATIONS } from "./planner/sampleData";
import type { Activity } from "./planner/types";
import {
  DEFAULT_FILTERS,
  SAVED_KEY,
  accessibilityWords,
  KNOWN_ACTIVITY_IDS,
  activityById,
  catalogLine,
  createSavedStore,
  durationLabel,
  durationBucket,
  filterActivities,
  filtersFromParams,
  filtersToQuery,
  groupCostMinor,
  groupSuits,
  priceLabel,
  pricePerPersonMinor,
  sortActivities,
  type ExploreFilters,
} from "./explore";

const f = (over: Partial<ExploreFilters> = {}): ExploreFilters => ({ ...DEFAULT_FILTERS, ...over });
const ids = (list: readonly Activity[]) => list.map((a) => a.id);
const none = new Set<string>();

function act(over: Partial<Activity> & { id: string }): Activity {
  return {
    destinationId: "lisbon",
    title: over.id,
    category: "food",
    durationMinutes: 120,
    priceMinor: 1000,
    pricingUnit: "per_person",
    accessibility: { stepFree: false, limitedWalking: false },
    timeOfDay: "morning",
    source: "sample",
    ...over,
  };
}

describe("filterActivities", () => {
  it("returns everything with default filters", () => {
    expect(filterActivities(ACTIVITIES, f(), none)).toHaveLength(ACTIVITIES.length);
  });

  it("filters by destination", () => {
    const out = filterActivities(ACTIVITIES, f({ destinationId: "tokyo" }), none);
    expect(out).toHaveLength(8);
    expect(out.every((a) => a.destinationId === "tokyo")).toBe(true);
  });

  it("filters by categories (any of them)", () => {
    const out = filterActivities(ACTIVITIES, f({ categories: ["food", "nightlife"] }), none);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((a) => a.category === "food" || a.category === "nightlife")).toBe(true);
    expect(new Set(out.map((a) => a.category))).toEqual(new Set(["food", "nightlife"]));
  });

  it("searches title and destination name, ignoring case and surrounding spaces", () => {
    expect(ids(filterActivities(ACTIVITIES, f({ query: "  SURF " }), none))).toEqual(["bali-surf-lesson"]);
    const lisbon = filterActivities(ACTIVITIES, f({ query: "lIsBoN" }), none);
    expect(lisbon).toHaveLength(8);
    expect(lisbon.every((a) => a.destinationId === "lisbon")).toBe(true);
    expect(filterActivities(ACTIVITIES, f({ query: "mexico city" }), none)).toHaveLength(8);
  });

  it("does not match the country or the id", () => {
    expect(filterActivities(ACTIVITIES, f({ query: "portugal" }), none)).toHaveLength(0);
    expect(filterActivities(ACTIVITIES, f({ query: "temple-guide" }), none)).toHaveLength(0);
  });

  it("filters by free only", () => {
    const out = filterActivities(ACTIVITIES, f({ freeOnly: true }), none);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((a) => a.priceMinor === 0)).toBe(true);
    expect(ids(filterActivities(ACTIVITIES, f({ price: "free" }), none))).toEqual(ids(out));
  });

  it("filters by price at the exact boundaries", () => {
    const list = [
      act({ id: "zero", priceMinor: 0 }),
      act({ id: "p2499", priceMinor: 2499 }),
      act({ id: "p2500", priceMinor: 2500 }),
      act({ id: "p7500", priceMinor: 7500 }),
      act({ id: "p7501", priceMinor: 7501 }),
    ];
    expect(ids(filterActivities(list, f({ price: "under25" }), none))).toEqual(["zero", "p2499"]);
    expect(ids(filterActivities(list, f({ price: "25to75" }), none))).toEqual(["p2500", "p7500"]);
    expect(ids(filterActivities(list, f({ price: "over75" }), none))).toEqual(["p7501"]);
    expect(ids(filterActivities(list, f({ price: "free" }), none))).toEqual(["zero"]);
    expect(ids(filterActivities(list, f({ price: "any" }), none))).toHaveLength(5);
  });

  it("buckets a per-group price by its share for the chosen group size", () => {
    const list = [act({ id: "g", priceMinor: 30000, pricingUnit: "per_group", groupMin: 1, groupMax: 12 })];
    expect(filterActivities(list, f({ price: "over75" }), none)).toHaveLength(1); // 1 person: $300
    expect(filterActivities(list, f({ price: "25to75", groupSize: 6 }), none)).toHaveLength(1); // $50 each
    expect(filterActivities(list, f({ price: "over75", groupSize: 6 }), none)).toHaveLength(0);
  });

  it("filters by duration bucket", () => {
    const list = [
      act({ id: "m119", durationMinutes: 119 }),
      act({ id: "m120", durationMinutes: 120 }),
      act({ id: "m240", durationMinutes: 240 }),
      act({ id: "m241", durationMinutes: 241 }),
    ];
    expect(ids(filterActivities(list, f({ duration: "short" }), none))).toEqual(["m119"]);
    expect(ids(filterActivities(list, f({ duration: "half" }), none))).toEqual(["m120", "m240"]);
    expect(ids(filterActivities(list, f({ duration: "long" }), none))).toEqual(["m241"]);
  });

  it("filters by group size and keeps activities with no limits", () => {
    const driver = ACTIVITIES.find((a) => a.id === "bali-waterfalls-driver")!;
    expect(driver.groupMax).toBe(5);
    const six = filterActivities(ACTIVITIES, f({ destinationId: "bali", groupSize: 6 }), none);
    expect(ids(six)).not.toContain("bali-waterfalls-driver");
    expect(ids(six)).toContain("bali-temple-guide");
    const five = filterActivities(ACTIVITIES, f({ destinationId: "bali", groupSize: 5 }), none);
    expect(ids(five)).toContain("bali-waterfalls-driver");
  });

  it("filters to saved activities, and ignores ids that are not in the list", () => {
    const out = filterActivities(ACTIVITIES, f({ savedOnly: true }), new Set(["lisbon-tile-museum", "nope"]));
    expect(ids(out)).toEqual(["lisbon-tile-museum"]);
    expect(filterActivities(ACTIVITIES, f({ savedOnly: true }), none)).toEqual([]);
  });

  it("combines every filter and can return nothing", () => {
    const out = filterActivities(
      ACTIVITIES,
      f({ destinationId: "lisbon", categories: ["culture"], price: "under25", duration: "short", groupSize: 2, query: "tile" }),
      none,
    );
    expect(ids(out)).toEqual(["lisbon-tile-museum"]);
    expect(filterActivities(ACTIVITIES, f({ destinationId: "lisbon", categories: ["culture"], freeOnly: true }), none)).toEqual([]);
    expect(filterActivities([], f(), none)).toEqual([]);
  });

  it("keeps the input order and does not change the input", () => {
    const copy = [...ACTIVITIES];
    const out = filterActivities(ACTIVITIES, f({ destinationId: "tokyo" }), none);
    expect(ids(out)).toEqual(ids(ACTIVITIES.filter((a) => a.destinationId === "tokyo")));
    expect(ACTIVITIES).toEqual(copy);
  });
});

describe("sortActivities", () => {
  const list = [
    act({ id: "b", title: "Bravo", priceMinor: 3000, durationMinutes: 90 }),
    act({ id: "a2", title: "alpha", priceMinor: 3000, durationMinutes: 90 }),
    act({ id: "a1", title: "Alpha", priceMinor: 0, durationMinutes: 240 }),
    act({ id: "g", title: "Group", priceMinor: 12000, pricingUnit: "per_group", durationMinutes: 60 }),
  ];

  it("sorts by name, case-insensitively, ties by id", () => {
    expect(ids(sortActivities(list, "name", 1))).toEqual(["a1", "a2", "b", "g"]);
  });

  it("sorts by price per person, ties by name then id", () => {
    expect(ids(sortActivities(list, "price", 1))).toEqual(["a1", "a2", "b", "g"]);
    // 12000 for 6 people is 2000 each: now cheaper than 3000.
    expect(ids(sortActivities(list, "price", 6))).toEqual(["a1", "g", "a2", "b"]);
  });

  it("sorts by duration, shortest first, ties by name then id", () => {
    expect(ids(sortActivities(list, "duration", 1))).toEqual(["g", "a2", "b", "a1"]);
  });

  it("is deterministic and does not mutate", () => {
    const before = ids(list);
    const reversed = [...list].reverse();
    for (const key of ["name", "price", "duration"] as const) {
      expect(ids(sortActivities(reversed, key, 3))).toEqual(ids(sortActivities(list, key, 3)));
    }
    expect(ids(list)).toEqual(before);
  });
});

describe("price helpers", () => {
  it("pricePerPersonMinor keeps per-person prices and divides per-group ones, half up", () => {
    expect(pricePerPersonMinor(act({ id: "x", priceMinor: 4000 }), 5)).toBe(4000);
    const g = (p: number) => act({ id: "g", priceMinor: p, pricingUnit: "per_group" });
    expect(pricePerPersonMinor(g(12000), 4)).toBe(3000);
    expect(pricePerPersonMinor(g(10000), 3)).toBe(3333); // 3333.33
    expect(pricePerPersonMinor(g(10001), 3)).toBe(3334); // 3333.67
    expect(pricePerPersonMinor(g(5), 2)).toBe(3); // 2.5 rounds up
    expect(pricePerPersonMinor(g(0), 4)).toBe(0);
  });

  it("people defaults to 1 and bad values count as 1", () => {
    const g = act({ id: "g", priceMinor: 9000, pricingUnit: "per_group" });
    expect(pricePerPersonMinor(g)).toBe(9000);
    expect(pricePerPersonMinor(g, 0)).toBe(9000);
    expect(pricePerPersonMinor(g, -3)).toBe(9000);
    expect(pricePerPersonMinor(g, Number.NaN)).toBe(9000);
    expect(pricePerPersonMinor(g, 2.5)).toBe(9000);
  });

  it("groupCostMinor is price times people for per person, the price for a group", () => {
    expect(groupCostMinor(act({ id: "a", priceMinor: 3500 }), 4)).toBe(14000);
    expect(groupCostMinor(act({ id: "b", priceMinor: 12000, pricingUnit: "per_group" }), 4)).toBe(12000);
    expect(groupCostMinor(act({ id: "c", priceMinor: 3500 }), 0)).toBe(3500);
  });

  it("priceLabel names the unit", () => {
    expect(priceLabel(act({ id: "a", priceMinor: 4000 }))).toBe("$40 per person");
    expect(priceLabel(act({ id: "b", priceMinor: 12000, pricingUnit: "per_group" }))).toBe("$120 for the group");
    expect(priceLabel(act({ id: "c", priceMinor: 0 }))).toBe("Free");
    expect(priceLabel(act({ id: "d", priceMinor: 0, pricingUnit: "per_group" }))).toBe("Free");
    expect(priceLabel(act({ id: "e", priceMinor: 1250 }))).toBe("$12.50 per person");
    expect(priceLabel(act({ id: "f", priceMinor: 125000, pricingUnit: "per_group" }))).toBe("$1,250 for the group");
  });
});

describe("groupSuits, durationBucket, accessibilityWords", () => {
  it("groupSuits is inclusive at min and max and false outside", () => {
    const a = act({ id: "a", groupMin: 2, groupMax: 6 });
    expect(groupSuits(a, 1)).toBe(false);
    expect(groupSuits(a, 2)).toBe(true);
    expect(groupSuits(a, 6)).toBe(true);
    expect(groupSuits(a, 7)).toBe(false);
  });

  it("no min or max means it suits everyone", () => {
    expect(groupSuits(act({ id: "a" }), 1)).toBe(true);
    expect(groupSuits(act({ id: "a" }), 50)).toBe(true);
    expect(groupSuits(act({ id: "a", groupMax: 5 }), 1)).toBe(true);
    expect(groupSuits(act({ id: "a", groupMin: 3 }), 2)).toBe(false);
    expect(groupSuits(act({ id: "a", groupMin: 3 }), 99)).toBe(true);
  });

  it("durationBucket splits at 2 and 4 hours", () => {
    expect(durationBucket(0)).toBe("short");
    expect(durationBucket(119)).toBe("short");
    expect(durationBucket(120)).toBe("half");
    expect(durationBucket(240)).toBe("half");
    expect(durationBucket(241)).toBe("long");
  });

  it("accessibilityWords uses plain words and may be empty", () => {
    expect(accessibilityWords(act({ id: "a", accessibility: { stepFree: true, limitedWalking: true } }))).toEqual(["Step-free", "Low walking"]);
    expect(accessibilityWords(act({ id: "a", accessibility: { stepFree: true, limitedWalking: false } }))).toEqual(["Step-free"]);
    expect(accessibilityWords(act({ id: "a", accessibility: { stepFree: false, limitedWalking: true } }))).toEqual(["Low walking"]);
    expect(accessibilityWords(act({ id: "a" }))).toEqual([]);
  });
});

describe("URL state", () => {
  it("round-trips filters through the query string", () => {
    const filters = f({
      query: "tile",
      destinationId: "lisbon",
      categories: ["culture", "food"],
      price: "25to75",
      duration: "half",
      groupSize: 4,
      freeOnly: true,
      savedOnly: true,
    });
    const qs = filtersToQuery(filters, "price");
    const parsed = filtersFromParams(new URLSearchParams(qs));
    expect(parsed.filters).toEqual(filters);
    expect(parsed.sort).toBe("price");
  });

  it("omits defaults", () => {
    expect(filtersToQuery(f(), "name")).toBe("");
  });

  it("ignores unknown, malformed and hostile values", () => {
    const p = filtersFromParams(
      new URLSearchParams("destination=atlantis&cat=food,bogus,food&price=cheap&duration=forever&group=-4&sort=random&q=" + "x".repeat(500)),
    );
    expect(p.filters.destinationId).toBeNull();
    expect(p.filters.categories).toEqual(["food"]);
    expect(p.filters.price).toBe("any");
    expect(p.filters.duration).toBe("any");
    expect(p.filters.groupSize).toBeNull();
    expect(p.sort).toBe("name");
    expect(p.filters.query.length).toBeLessThanOrEqual(80);
    expect(filtersFromParams(new URLSearchParams("group=1e9")).filters.groupSize).toBeNull();
    expect(filtersFromParams(new URLSearchParams("group=7.5")).filters.groupSize).toBeNull();
    expect(filtersFromParams(new URLSearchParams("group=12")).filters.groupSize).toBe(12);
    expect(DESTINATIONS.map((d) => d.id)).toContain("lisbon");
  });
});

describe("saved store", () => {
  function memory(initial?: string) {
    const data = new Map<string, string>();
    if (initial !== undefined) data.set(SAVED_KEY, initial);
    return {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
  }
  const known = new Set(ACTIVITIES.map((a) => a.id));

  it("uses the documented key", () => {
    expect(SAVED_KEY).toBe("travella.saved-activities.v1");
  });

  it("starts empty, toggles on and off, and persists", () => {
    const m = memory();
    const store = createSavedStore(m, known);
    expect(store.read()).toEqual([]);
    expect(store.toggle("lisbon-tile-museum")).toEqual(["lisbon-tile-museum"]);
    expect(store.toggle("tokyo-street-food-tour")).toEqual(["lisbon-tile-museum", "tokyo-street-food-tour"]);
    expect(JSON.parse(m.data.get(SAVED_KEY)!)).toEqual(["lisbon-tile-museum", "tokyo-street-food-tour"]);
    expect(createSavedStore(m, known).read()).toEqual(["lisbon-tile-museum", "tokyo-street-food-tour"]);
    expect(store.toggle("lisbon-tile-museum")).toEqual(["tokyo-street-food-tour"]);
  });

  it("refuses unknown ids", () => {
    const store = createSavedStore(memory(), known);
    expect(store.toggle("made-up")).toEqual([]);
    expect(store.read()).toEqual([]);
  });

  it("drops unknown and duplicate ids on read", () => {
    const m = memory(JSON.stringify(["lisbon-tile-museum", "gone", "lisbon-tile-museum", 7, null, "tokyo-street-food-tour"]));
    expect(createSavedStore(m, known).read()).toEqual(["lisbon-tile-museum", "tokyo-street-food-tour"]);
  });

  it("caps the list at 200", () => {
    const many = new Set(Array.from({ length: 300 }, (_, i) => `id-${i}`));
    const m = memory(JSON.stringify([...many]));
    const store = createSavedStore(m, many);
    expect(store.read()).toHaveLength(200);
    expect(store.toggle("id-250")).toHaveLength(200); // full: a new one is not added
    expect(store.toggle("id-0")).toHaveLength(199); // removing still works
    expect(store.toggle("id-250")).toHaveLength(200);
  });

  it("treats corrupt data as empty", () => {
    for (const bad of ["{not json", "42", '"x"', '{"a":1}', "null", ""]) {
      expect(createSavedStore(memory(bad), known).read(), bad).toEqual([]);
    }
  });

  it("clears", () => {
    const m = memory();
    const store = createSavedStore(m, known);
    store.toggle("lisbon-tile-museum");
    store.clear();
    expect(store.read()).toEqual([]);
    expect(m.data.has(SAVED_KEY)).toBe(false);
  });

  it("survives storage that throws or is missing", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    const store = createSavedStore(broken, known);
    expect(store.read()).toEqual([]);
    expect(() => store.toggle("lisbon-tile-museum")).not.toThrow();
    expect(() => store.clear()).not.toThrow();
    const nothing = createSavedStore(null, known);
    expect(nothing.read()).toEqual([]);
    expect(nothing.toggle("lisbon-tile-museum")).toEqual([]);
  });
});

describe("catalog words", () => {
  it("durationLabel reads naturally", () => {
    expect(durationLabel(45)).toBe("45 min");
    expect(durationLabel(60)).toBe("1 hour");
    expect(durationLabel(120)).toBe("2 hours");
    expect(durationLabel(90)).toBe("1 h 30 min");
    expect(durationLabel(480)).toBe("8 hours");
  });

  it("catalogLine always says it is a sample estimate", () => {
    expect(catalogLine(act({ id: "a", priceMinor: 3500, durationMinutes: 120 }))).toBe("$35 per person · 2 hours · Sample estimate, not a quote");
    expect(catalogLine(act({ id: "b", priceMinor: 0, durationMinutes: 90 }))).toBe("Free · 1 h 30 min · Sample estimate, not a quote");
  });

  it("finds known activities and nothing else", () => {
    expect(activityById("lisbon-tile-museum")?.title).toBe("Tile museum visit");
    expect(activityById("nope")).toBeUndefined();
    expect(activityById(null)).toBeUndefined();
    expect(activityById("constructor")).toBeUndefined();
    expect(KNOWN_ACTIVITY_IDS.size).toBe(ACTIVITIES.length);
  });
});
