/**
 * Pure logic for the activity explorer: filtering, sorting, price words, URL state and the
 * per-device saved list. Everything here works on the SAMPLE catalog (src/lib/planner/sampleData.ts);
 * prices are labelled sample estimates in US dollars, never quotes. No network, no browser needed.
 */
import { ACTIVITIES, DESTINATIONS, getDestination } from "./planner/sampleData";
import { INTERESTS, type Activity, type Interest } from "./planner/types";

export const PRICE_FILTERS = ["any", "free", "under25", "25to75", "over75"] as const;
export type PriceFilter = (typeof PRICE_FILTERS)[number];
export const DURATION_FILTERS = ["any", "short", "half", "long"] as const;
export type DurationFilter = (typeof DURATION_FILTERS)[number];
export type DurationBucket = Exclude<DurationFilter, "any">;
export const SORTS = ["name", "price", "duration"] as const;
export type SortKey = (typeof SORTS)[number];

export type ExploreFilters = {
  query: string;
  destinationId: string | null;
  categories: Interest[];
  price: PriceFilter;
  duration: DurationFilter;
  groupSize: number | null;
  freeOnly: boolean;
  savedOnly: boolean;
};

export const DEFAULT_FILTERS: ExploreFilters = {
  query: "",
  destinationId: null,
  categories: [],
  price: "any",
  duration: "any",
  groupSize: null,
  freeOnly: false,
  savedOnly: false,
};

export const MAX_QUERY_LENGTH = 80;
export const MAX_GROUP_SIZE = 50;

// Price words -------------------------------------------------------------------------------------

function wholePeople(people: number | undefined): number {
  return typeof people === "number" && Number.isInteger(people) && people >= 1 ? people : 1;
}

/** Price per person in cents. A group price is divided by the people, half up. `people` defaults to 1. */
export function pricePerPersonMinor(a: Pick<Activity, "priceMinor" | "pricingUnit">, people?: number): number {
  if (a.pricingUnit === "per_person") return a.priceMinor;
  const n = wholePeople(people);
  return Math.floor((2 * a.priceMinor + n) / (2 * n));
}

/** What adding the activity costs the whole group, in cents (per person times the people, or the group price). */
export function groupCostMinor(a: Pick<Activity, "priceMinor" | "pricingUnit">, people: number): number {
  return a.pricingUnit === "per_person" ? a.priceMinor * wholePeople(people) : a.priceMinor;
}

/** Whole dollars when there are no cents, otherwise with cents: $40, $12.50. */
export function dollars(minor: number): string {
  const whole = Math.floor(minor / 100);
  const cents = minor % 100;
  const head = `$${whole.toLocaleString("en-US")}`;
  return cents === 0 ? head : `${head}.${String(cents).padStart(2, "0")}`;
}

/** "$40 per person", "$120 for the group" or "Free". */
export function priceLabel(a: Pick<Activity, "priceMinor" | "pricingUnit">): string {
  if (a.priceMinor === 0) return "Free";
  return `${dollars(a.priceMinor)} ${a.pricingUnit === "per_person" ? "per person" : "for the group"}`;
}

/** "45 min", "1 hour", "2 hours" or "1 h 30 min". */
export function durationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0) return h === 1 ? "1 hour" : `${h} hours`;
  return `${h} h ${m} min`;
}

export const SAMPLE_NOTE = "Sample estimate, not a quote";

const BY_ID = new Map(ACTIVITIES.map((a) => [a.id, a]));
export const KNOWN_ACTIVITY_IDS: ReadonlySet<string> = new Set(BY_ID.keys());

/** The sample activity for an id, or undefined for an unknown id (no guessing). */
export function activityById(id: string | null | undefined): Activity | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/** "$35 per person · 2 hours · Sample estimate, not a quote". */
export function catalogLine(a: Pick<Activity, "priceMinor" | "pricingUnit" | "durationMinutes">): string {
  return `${priceLabel(a)} · ${durationLabel(a.durationMinutes)} · ${SAMPLE_NOTE}`;
}

export function groupSuits(a: Pick<Activity, "groupMin" | "groupMax">, n: number): boolean {
  if (a.groupMin !== undefined && n < a.groupMin) return false;
  if (a.groupMax !== undefined && n > a.groupMax) return false;
  return true;
}

/** short: under 2 hours. half: 2 to 4 hours. long: over 4 hours. */
export function durationBucket(minutes: number): DurationBucket {
  if (minutes < 120) return "short";
  if (minutes <= 240) return "half";
  return "long";
}

export function accessibilityWords(a: Pick<Activity, "accessibility">): string[] {
  const out: string[] = [];
  if (a.accessibility.stepFree) out.push("Step-free");
  if (a.accessibility.limitedWalking) out.push("Low walking");
  return out;
}

function matchesPrice(a: Activity, price: PriceFilter, people: number): boolean {
  if (price === "any") return true;
  if (price === "free") return a.priceMinor === 0;
  const each = pricePerPersonMinor(a, people);
  if (price === "under25") return each < 2500;
  if (price === "25to75") return each >= 2500 && each <= 7500;
  return each > 7500;
}

// Filtering and sorting ---------------------------------------------------------------------------

/**
 * The activities that match every filter, in their original order. Price buckets use the price per
 * person for the chosen group size (1 when none is chosen), so a group price is compared fairly.
 */
export function filterActivities(
  all: readonly Activity[],
  filters: ExploreFilters,
  saved: ReadonlySet<string> | readonly string[],
): Activity[] {
  const savedSet = saved instanceof Set ? saved : new Set(saved);
  const q = filters.query.trim().toLowerCase();
  const people = filters.groupSize ?? 1;
  return all.filter((a) => {
    if (filters.destinationId !== null && a.destinationId !== filters.destinationId) return false;
    if (filters.categories.length > 0 && !filters.categories.includes(a.category)) return false;
    if (q) {
      const place = getDestination(a.destinationId)?.name ?? "";
      if (!a.title.toLowerCase().includes(q) && !place.toLowerCase().includes(q)) return false;
    }
    if (filters.freeOnly && a.priceMinor !== 0) return false;
    if (!matchesPrice(a, filters.price, people)) return false;
    if (filters.duration !== "any" && durationBucket(a.durationMinutes) !== filters.duration) return false;
    if (filters.groupSize !== null && !groupSuits(a, filters.groupSize)) return false;
    if (filters.savedOnly && !savedSet.has(a.id)) return false;
    return true;
  });
}

function compareText(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/** A new, deterministically ordered list. Ties break by title (ignoring case) then id. */
export function sortActivities(list: readonly Activity[], key: SortKey, people: number): Activity[] {
  const n = wholePeople(people);
  const primary = (a: Activity): number =>
    key === "price" ? pricePerPersonMinor(a, n) : key === "duration" ? a.durationMinutes : 0;
  return [...list].sort(
    (a, b) => primary(a) - primary(b) || compareText(a.title, b.title) || compareText(a.id, b.id),
  );
}

// URL state ---------------------------------------------------------------------------------------

function oneOf<T extends string>(allowed: readonly T[], value: string | null, fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Reads filters and sort from a query string. Anything unknown or malformed falls back to the default. */
export function filtersFromParams(params: URLSearchParams): { filters: ExploreFilters; sort: SortKey } {
  const dest = params.get("destination");
  const destinationId = dest !== null && DESTINATIONS.some((d) => d.id === dest) ? dest : null;
  const categories = [...new Set((params.get("cat") ?? "").split(","))].filter((c): c is Interest =>
    (INTERESTS as readonly string[]).includes(c),
  );
  const groupText = params.get("group");
  const group = groupText !== null && /^\d{1,2}$/.test(groupText) ? Number(groupText) : null;
  return {
    filters: {
      query: (params.get("q") ?? "").slice(0, MAX_QUERY_LENGTH),
      destinationId,
      categories,
      price: oneOf(PRICE_FILTERS, params.get("price"), "any"),
      duration: oneOf(DURATION_FILTERS, params.get("duration"), "any"),
      groupSize: group !== null && group >= 1 && group <= MAX_GROUP_SIZE ? group : null,
      freeOnly: params.get("free") === "1",
      savedOnly: params.get("saved") === "1",
    },
    sort: oneOf(SORTS, params.get("sort"), "name"),
  };
}

/** The query string (without "?") for the filters and sort; defaults are left out. */
export function filtersToQuery(filters: ExploreFilters, sort: SortKey): string {
  const p = new URLSearchParams();
  if (filters.query.trim()) p.set("q", filters.query);
  if (filters.destinationId) p.set("destination", filters.destinationId);
  if (filters.categories.length > 0) p.set("cat", filters.categories.join(","));
  if (filters.price !== "any") p.set("price", filters.price);
  if (filters.duration !== "any") p.set("duration", filters.duration);
  if (filters.groupSize !== null) p.set("group", String(filters.groupSize));
  if (filters.freeOnly) p.set("free", "1");
  if (filters.savedOnly) p.set("saved", "1");
  if (sort !== "name") p.set("sort", sort);
  return p.toString();
}

// Saved on this device ----------------------------------------------------------------------------

export const SAVED_KEY = "travella.saved-activities.v1";
export const MAX_SAVED = 200;

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * The per-device list of saved activity ids. Nothing leaves the device. Reads drop unknown and
 * repeated ids and keep at most 200; corrupt data counts as empty; a storage that throws (private
 * mode, full disk) never throws out of here.
 */
export function createSavedStore(storage: StorageLike | null, known: ReadonlySet<string>) {
  function read(): string[] {
    if (!storage) return [];
    let text: string | null;
    try {
      text = storage.getItem(SAVED_KEY);
    } catch {
      return [];
    }
    if (!text) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    for (const id of parsed) {
      if (typeof id === "string" && known.has(id) && !out.includes(id)) out.push(id);
      if (out.length >= MAX_SAVED) break;
    }
    return out;
  }

  function write(list: string[]) {
    if (!storage) return;
    try {
      storage.setItem(SAVED_KEY, JSON.stringify(list));
    } catch {
      // Could not save on this device; the list simply stays as it was.
    }
  }

  return {
    read,
    /** Adds the id when it is known and there is room, or removes it. Returns the new list. */
    toggle(id: string): string[] {
      if (!storage) return [];
      const list = read();
      if (list.includes(id)) {
        const next = list.filter((x) => x !== id);
        write(next);
        return next;
      }
      if (!known.has(id) || list.length >= MAX_SAVED) return list;
      const next = [...list, id];
      write(next);
      return next;
    },
    clear() {
      if (!storage) return;
      try {
        storage.removeItem(SAVED_KEY);
      } catch {
        // Nothing to do.
      }
    },
  };
}
