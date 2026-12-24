import { addDays, daysBetween, formatFullDay, isValidDay } from "./dateOverlap";

export type ItineraryItem = {
  id: string;
  trip_id: string;
  day: string;
  /** "HH:MM" or "HH:MM:SS" (Postgres `time`), or null for an untimed item. */
  start_time: string | null;
  title: string;
  note: string | null;
  url: string | null;
  added_by: string;
  created_at: string;
  /** Set when the item came from a saved plan; null for items added by hand. */
  plan_proposal_id: string | null;
  /** A confirmed item is kept: no control changes it and it cannot be edited or removed until unconfirmed. */
  confirmed: boolean;
  /** The sample activity behind a planner item, when there is one. */
  activity_id: string | null;
};

export const MAX_ITINERARY_DAYS = 60;

/** Every ISO day from `start` to `end` inclusive (UTC math, so daylight saving never shifts a day). */
export function itineraryDays(start: string | null | undefined, end: string | null | undefined): string[] {
  if (!start || !end || !isValidDay(start) || !isValidDay(end)) return [];
  const span = daysBetween(start, end);
  if (!(span >= 0)) return [];
  const count = Math.min(span + 1, MAX_ITINERARY_DAYS);
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

/** "HH:MM" for a valid 24-hour time (seconds dropped), otherwise null. */
export function normalizeTime(t: string | null | undefined): string | null {
  if (!t) return null;
  const m = TIME.exec(t);
  return m ? `${m[1]}:${m[2]}` : null;
}

/** Timed items first (ascending), then untimed items in the order they were added. */
export function sortItems<T extends Pick<ItineraryItem, "id" | "start_time" | "created_at">>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const ta = normalizeTime(a.start_time);
    const tb = normalizeTime(b.start_time);
    if (ta && !tb) return -1;
    if (!ta && tb) return 1;
    if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
    if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** One bucket per day, in order. Items on days outside `days` are left out (never deleted). */
export function groupByDay<T extends ItineraryItem>(items: readonly T[], days: readonly string[]): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const d of days) out[d] = [];
  for (const it of items) out[it.day]?.push(it);
  for (const d of days) out[d] = sortItems(out[d]);
  return out;
}

/** "14:30" -> "2:30 pm". Empty for no time; unrecognised text is returned as written. */
export function formatTime(t: string | null | undefined): string {
  if (!t) return "";
  const m = TIME.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  const suffix = h >= 12 ? "pm" : "am";
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${suffix}`;
}

/** "Sat, Jun 5". */
export function formatDayHeading(iso: string): string {
  if (!isValidDay(iso)) return iso;
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** The long form used for spoken labels, for example "June 5, 2027". */
export { formatFullDay };

export function isWebLink(url: string | null | undefined): url is string {
  return !!url && /^https?:\/\//i.test(url);
}
