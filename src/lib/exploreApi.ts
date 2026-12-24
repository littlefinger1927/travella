import { supabase } from "./supabase";

export type AddActivityResult = {
  budget_item_id: string | null;
  itinerary_item_id: string | null;
  /** True when the activity has no price, so no budget line was made. */
  free: boolean;
};

/** Any member: suggests a sample activity to the group as a normal place proposal. */
export async function suggestActivity(tripId: string, activityId: string, note: string | null = null): Promise<string> {
  const { data, error } = await supabase.rpc("suggest_activity", { p_trip: tripId, p_activity_id: activityId, p_note: note });
  if (error) throw error;
  return data as string;
}

/** Organizer only: adds the activity's sample estimate to the budget and, with a day, to the itinerary. */
export async function addActivityToTrip(
  tripId: string,
  activityId: string,
  day: string | null,
  startTime: string | null,
): Promise<AddActivityResult> {
  const { data, error } = await supabase.rpc("add_activity_to_trip", {
    p_trip: tripId,
    p_activity_id: activityId,
    p_day: day,
    p_start_time: startTime,
  });
  if (error) throw error;
  return data as AddActivityResult;
}

/** The activity ids this trip already has: budget lines, itinerary items and live suggestions. */
export type TripActivityIds = { inTrip: Set<string>; suggested: Set<string> };

export async function loadTripActivityIds(tripId: string): Promise<TripActivityIds> {
  const [budget, items, proposals] = await Promise.all([
    supabase.from("budget_items").select("activity_id").eq("trip_id", tripId).not("activity_id", "is", null),
    supabase.from("itinerary_items").select("activity_id").eq("trip_id", tripId).not("activity_id", "is", null),
    supabase.from("proposals").select("activity_id").eq("trip_id", tripId).neq("status", "rejected").not("activity_id", "is", null),
  ]);
  if (budget.error) throw budget.error;
  if (items.error) throw items.error;
  if (proposals.error) throw proposals.error;
  const ids = (rows: { activity_id: string | null }[] | null) =>
    new Set((rows ?? []).map((r) => r.activity_id).filter((x): x is string => !!x));
  return { inTrip: new Set([...ids(budget.data), ...ids(items.data)]), suggested: ids(proposals.data) };
}
