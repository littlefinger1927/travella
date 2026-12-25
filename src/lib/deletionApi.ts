import { supabase } from "./supabase";
import type { Membership, TripCounts } from "./deletion";

const TABLES: Record<keyof TripCounts, string> = {
  ideas: "proposals",
  itinerary: "itinerary_items",
  expenses: "expenses",
  payments: "settlements",
  costs: "budget_items",
  plans: "plan_proposals",
};

export async function loadTripCounts(tripId: string): Promise<TripCounts> {
  const entries = await Promise.all(
    Object.entries(TABLES).map(async ([key, table]) => {
      const { count, error } = await supabase.from(table).select("id", { count: "exact", head: true }).eq("trip_id", tripId);
      if (error || count === null) throw error ?? new Error(`No count for ${table}`);
      return [key, count] as const;
    }),
  );
  return Object.fromEntries(entries) as TripCounts;
}

/** Every current membership of this user. Row level security hides trips they have left. */
export async function loadMemberships(userId: string): Promise<Membership[]> {
  const { data, error } = await supabase
    .from("members")
    .select("role, trips!members_trip_id_fkey(name, members!members_trip_id_fkey(id, user_id, display_name, left_at, created_at))")
    .eq("user_id", userId)
    .is("left_at", null)
    .order("created_at");
  if (error) throw error;
  return (data ?? []) as unknown as Membership[];
}
