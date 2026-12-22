const DAY_MS = 86_400_000;

/** Add (or subtract) whole days to an ISO date (YYYY-MM-DD), in UTC so there is no timezone drift. */
export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export type Fit = {
  start: string;
  end: string;
  free: number;
  total: number;
  everyone: boolean;
  missing: string[];
};

export type BestFitsInput = {
  windowStart: string;
  windowEnd: string;
  /** A trip of N nights occupies N + 1 calendar days: arrive on `start`, leave on `end = start + N`. */
  nights: number;
  memberIds: string[];
  /** memberId -> ISO days the member is free. */
  availability: Record<string, string[]>;
  limit?: number;
};

/**
 * Best stretches inside the window. A member counts as free for a stretch only if free on every day
 * of it. Ranked by members free (desc), then earliest start. Stretches nobody can do are dropped.
 */
export function bestFits({
  windowStart,
  windowEnd,
  nights,
  memberIds,
  availability,
  limit = 5,
}: BestFitsInput): Fit[] {
  const free = new Map<string, Set<string>>();
  for (const id of memberIds) free.set(id, new Set(availability[id] ?? []));

  const fits: Fit[] = [];
  for (let start = windowStart; addDays(start, nights) <= windowEnd; start = addDays(start, 1)) {
    const days: string[] = [];
    for (let i = 0; i <= nights; i++) days.push(addDays(start, i));
    const missing = memberIds.filter((id) => !days.every((d) => free.get(id)!.has(d)));
    const count = memberIds.length - missing.length;
    if (count > 0) {
      fits.push({
        start,
        end: addDays(start, nights),
        free: count,
        total: memberIds.length,
        everyone: missing.length === 0,
        missing,
      });
    }
  }
  fits.sort((a, b) => b.free - a.free || (a.start < b.start ? -1 : 1));
  return fits.slice(0, limit);
}

export type Month = { key: string; label: string; cells: (string | null)[] };

/** Calendar months covering the window; `null` cells pad each month's first row (Sunday first). */
export function buildMonths(windowStart: string, windowEnd: string): Month[] {
  const months: Month[] = [];
  for (let day = windowStart; day <= windowEnd; day = addDays(day, 1)) {
    const key = day.slice(0, 7);
    let month = months[months.length - 1];
    if (!month || month.key !== key) {
      const date = new Date(`${day}T00:00:00Z`);
      month = {
        key,
        label: date.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
        cells: Array<string | null>(date.getUTCDay()).fill(null),
      };
      months.push(month);
    }
    month.cells.push(day);
  }
  return months;
}

export function formatDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function formatFullDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatRange(start: string, end: string): string {
  return `${formatDay(start)} to ${formatDay(end)}`;
}
