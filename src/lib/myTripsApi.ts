import { supabase } from "./supabase";
import { MY_TRIPS_LIMIT, sortTrips, type MyTrip, type TripStatus } from "./myTrips";

type Row = {
  role: "organizer" | "member";
  trips: {
    id: string;
    name: string;
    destination: string;
    start_date: string | null;
    end_date: string | null;
    status: TripStatus;
    members: { count: number }[];
  } | null;
};

export type MyTripsResult = {
  /** False when this browser has no session at all: nothing to look up, and no guest account is created. */
  hasSession: boolean;
  trips: MyTrip[];
  /** True when more trips exist than were loaded. */
  truncated: boolean;
};

/**
 * The trips the current session belongs to. Row level security already limits `trips` and `members` to
 * trips the caller is a member of; the explicit user filter keeps this list to the caller's own rows.
 * Never signs in: no session means an empty list.
 */
export async function loadMyTrips(): Promise<MyTripsResult> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  // A failed refresh is not "no trips": let the page offer Retry.
  if (sessionError) throw sessionError;
  const uid = sessionData.session?.user.id;
  if (!uid) return { hasSession: false, trips: [], truncated: false };
  const { data, error } = await supabase
    .from("members")
    // The foreign key names remove any doubt about which relationship to follow.
    .select("role, trips!members_trip_id_fkey(id, name, destination, start_date, end_date, status, members!members_trip_id_fkey(count))")
    .eq("user_id", uid)
    // People who left are not in the count.
    .is("trips.members.left_at", null)
    .order("created_at", { ascending: false })
    .limit(MY_TRIPS_LIMIT + 1);
  if (error) throw error;
  const rows = ((data ?? []) as unknown as Row[]).filter((r) => r.trips);
  const truncated = rows.length > MY_TRIPS_LIMIT;
  const trips: MyTrip[] = rows.slice(0, MY_TRIPS_LIMIT).map((r) => ({
    id: r.trips!.id,
    name: r.trips!.name,
    destination: r.trips!.destination,
    start_date: r.trips!.start_date,
    end_date: r.trips!.end_date,
    status: r.trips!.status,
    role: r.role,
    memberCount: r.trips!.members[0]?.count ?? 1,
  }));
  return { hasSession: true, trips: sortTrips(trips), truncated };
}
