import { supabase } from "./supabase";
import type { DayChange } from "./planner";

async function call(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
}

/** Organizer or the item's author. A confirmed item is kept: it cannot be edited or removed until unconfirmed. */
export const confirmItineraryItem = (item: string, confirmed: boolean) =>
  call("confirm_itinerary_item", { p_item: item, p_confirmed: confirmed });

export type DayChangeResult = { removed: number; added: number; budget_adjusted_minor: number };

/**
 * What is sent for a previewed change: the ids to remove, the new items (title, time and activity id
 * only; the server writes the note) and the exact cost difference. The access choices used to make
 * the suggestion are never part of it.
 */
export function dayChangeArgs(trip: string, day: string, change: DayChange) {
  return {
    p_trip: trip,
    p_day: day,
    p_remove: change.remove.map((i) => i.id),
    p_add: change.add.map((a) => ({ title: a.title, startTime: a.startTime, activityId: a.activityId })),
    p_activities_delta_minor: change.deltaMinor,
  };
}

export const applyDayChange = (trip: string, day: string, change: DayChange) =>
  call("apply_itinerary_day_change", dayChangeArgs(trip, day, change)) as Promise<DayChangeResult>;
