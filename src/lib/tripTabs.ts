export const TRIP_TABS = [
  { id: "overview", label: "Overview" },
  { id: "itinerary", label: "Itinerary" },
  { id: "activities", label: "Activities" },
  { id: "votes", label: "Votes" },
  { id: "budget", label: "Budget" },
  { id: "bookings", label: "Bookings" },
] as const;

export type TripTab = (typeof TRIP_TABS)[number]["id"];

const IDS: ReadonlySet<string> = new Set(TRIP_TABS.map((t) => t.id));

/** The tab named by `?tab=`. Anything missing or unknown is the Overview. */
export function parseTab(value: string | null | undefined): TripTab {
  return value && IDS.has(value) ? (value as TripTab) : "overview";
}

/** The next tab for a keyboard key in a tab list, or null when the key does nothing. */
export function nextTabForKey(current: TripTab, key: string): TripTab | null {
  const i = TRIP_TABS.findIndex((t) => t.id === current);
  const last = TRIP_TABS.length - 1;
  if (key === "ArrowRight") return TRIP_TABS[i === last ? 0 : i + 1].id;
  if (key === "ArrowLeft") return TRIP_TABS[i === 0 ? last : i - 1].id;
  if (key === "Home") return TRIP_TABS[0].id;
  if (key === "End") return TRIP_TABS[last].id;
  return null;
}

export const tabDomId = (tab: TripTab) => `trip-tab-${tab}`;
export const panelDomId = (tab: TripTab) => `trip-panel-${tab}`;
