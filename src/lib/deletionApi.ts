import { supabase } from "./supabase";
import type { TripCounts } from "./deletion";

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
