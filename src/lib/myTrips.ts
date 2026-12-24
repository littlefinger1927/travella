import { formatFullDay, formatRange } from "./dateOverlap";

export const MY_TRIPS_LIMIT = 100;

export type TripStatus = "planning" | "locked" | "completed" | "cancelled";

export type MyTrip = {
  id: string;
  name: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  status: TripStatus;
  role: "organizer" | "member";
  memberCount: number;
};

export const STATUS_TEXT: Record<TripStatus, string> = {
  planning: "Planning",
  locked: "Dates locked",
  completed: "Completed",
  cancelled: "Cancelled",
};

const ACTIVE: ReadonlySet<TripStatus> = new Set(["planning", "locked"]);

/**
 * Planning and locked trips first, then the earliest start date (trips with no dates after those that
 * have them), then name, then id so the order never shuffles between loads.
 */
export function sortTrips(trips: readonly MyTrip[]): MyTrip[] {
  return [...trips].sort((a, b) => {
    const activeDiff = Number(ACTIVE.has(b.status)) - Number(ACTIVE.has(a.status));
    if (activeDiff) return activeDiff;
    if (a.start_date !== b.start_date) {
      if (a.start_date === null) return 1;
      if (b.start_date === null) return -1;
      return a.start_date < b.start_date ? -1 : 1;
    }
    const byName = a.name.localeCompare(b.name, "en", { sensitivity: "base" });
    if (byName) return byName;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function tripDatesText(t: Pick<MyTrip, "start_date" | "end_date">): string {
  if (t.start_date && t.end_date) return formatRange(t.start_date, t.end_date);
  if (t.start_date) return `From ${formatFullDay(t.start_date)}`;
  if (t.end_date) return `Until ${formatFullDay(t.end_date)}`;
  return "Dates not chosen yet";
}
