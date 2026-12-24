import { supabase } from "./supabase";
import type { ItineraryItem } from "./itinerary";

export async function loadItinerary(tripId: string): Promise<ItineraryItem[]> {
  const { data, error } = await supabase
    .from("itinerary_items")
    .select("id, trip_id, day, start_time, title, note, url, added_by, created_at, plan_proposal_id, confirmed, activity_id")
    .eq("trip_id", tripId)
    .order("day")
    .order("created_at");
  if (error) throw error;
  return (data ?? []) as ItineraryItem[];
}

async function call(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
}

export type ItemInput = {
  day: string;
  title: string;
  /** "HH:MM" or null. */
  startTime: string | null;
  note: string | null;
  url: string | null;
};

export const addItineraryItem = (trip: string, i: ItemInput) =>
  call("add_itinerary_item", {
    p_trip: trip,
    p_day: i.day,
    p_title: i.title,
    p_start_time: i.startTime,
    p_note: i.note,
    p_url: i.url,
  });

export const updateItineraryItem = (item: string, i: ItemInput) =>
  call("update_itinerary_item", {
    p_item: item,
    p_title: i.title,
    p_start_time: i.startTime,
    p_note: i.note,
    p_url: i.url,
    p_day: i.day,
  });

export const deleteItineraryItem = (item: string) => call("delete_itinerary_item", { p_item: item });
