import { useEffect, useRef } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export type TableFilter = {
  table: string;
  /** Server-side filter so a subscriber only receives rows of their own trip. */
  filter: string;
  /** Whether a change should also reload the trip itself (trip and member list). */
  tripLevel: boolean;
};

/** Tables whose DELETE events cannot be filtered by trip: only the opaque row id is sent. */
export const DELETE_TABLES = [
  "date_polls",
  "date_availability",
  "date_options",
  "date_option_votes",
  "proposals",
  "proposal_votes",
  "itinerary_items",
  "expenses",
  "settlements",
  "budget_items",
  "bookings",
  "plan_proposals",
  "plan_proposal_votes",
] as const;

export function tripFilters(tripId: string): TableFilter[] {
  const byTrip = (table: string): TableFilter => ({ table, filter: `trip_id=eq.${tripId}`, tripLevel: false });
  return [
    { table: "trips", filter: `id=eq.${tripId}`, tripLevel: true },
    { table: "members", filter: `trip_id=eq.${tripId}`, tripLevel: true },
    byTrip("date_polls"),
    byTrip("date_options"),
    byTrip("proposals"),
    byTrip("date_availability"),
    byTrip("date_option_votes"),
    byTrip("proposal_votes"),
    byTrip("itinerary_items"),
    byTrip("expenses"),
    byTrip("settlements"),
    byTrip("budget_items"),
    byTrip("bookings"),
    byTrip("plan_proposals"),
    byTrip("plan_proposal_votes"),
  ];
}

type Handlers = {
  /** The trip itself or its member list changed. */
  onTripChanged: () => void;
  /** Anything in the trip changed: reload the poll data. */
  onDataChanged: () => void;
  /** True if a deleted row id belongs to data this client has loaded. */
  knowsRow: (id: string) => boolean;
};

/** Reloads are debounced by this long, so a burst of events causes one refetch. */
export const RELOAD_DEBOUNCE_MS = 200;

/**
 * Opens a realtime channel for one trip and returns a function that closes it.
 *
 * Inserts and updates are filtered on the server (`trip_id=eq.<trip>`; `id=eq.<trip>` for trips),
 * and row-level security still applies to them. Supabase realtime does not apply filters or RLS to
 * DELETE events, so filtered subscriptions never receive deletes. To still hear about removals, an
 * unfiltered DELETE listener is added per table; it only carries the opaque row id (nothing about
 * trips, members or dates) and only triggers a reload when that id is one this client has loaded.
 *
 * Changes that happen before the channel is live (someone joins while it is connecting) are never
 * delivered, and neither are those during a dropped connection. So every time the channel reaches
 * SUBSCRIBED, including after an automatic reconnect, the trip and its data are reloaded. SUBSCRIBED
 * only means the join was accepted; the server confirms it is streaming Postgres changes with a later
 * "Subscribed to PostgreSQL" system message, so the same reload runs again then. Both reloads are
 * debounced into one when close together. Reloading does not touch the channel, so this cannot loop.
 *
 * `getHandlers` is read on every event so the latest handlers are always used.
 */
export function subscribeToTrip(
  client: Pick<SupabaseClient, "channel" | "removeChannel">,
  tripId: string,
  getHandlers: () => Handlers,
): () => void {
  let tripTimer: ReturnType<typeof setTimeout> | null = null;
  let dataTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  const fireTrip = () => {
    if (tripTimer) clearTimeout(tripTimer);
    tripTimer = setTimeout(() => getHandlers().onTripChanged(), RELOAD_DEBOUNCE_MS);
  };
  const fireData = () => {
    if (dataTimer) clearTimeout(dataTimer);
    dataTimer = setTimeout(() => getHandlers().onDataChanged(), RELOAD_DEBOUNCE_MS);
  };

  const channel = client.channel(`decide-${tripId}`);
  for (const { table, filter, tripLevel } of tripFilters(tripId)) {
    channel.on("postgres_changes", { event: "*", schema: "public", table, filter }, () => {
      if (tripLevel) fireTrip();
      fireData();
    });
  }
  for (const table of DELETE_TABLES) {
    channel.on("postgres_changes", { event: "DELETE", schema: "public", table }, (payload) => {
      const id = (payload.old as { id?: unknown } | undefined)?.id;
      if (typeof id === "string" && getHandlers().knowsRow(id)) fireData();
    });
  }
  // A deleted trip sends only its id, which is in the address: reload so the page says it is gone.
  channel.on("postgres_changes", { event: "DELETE", schema: "public", table: "trips" }, (payload) => {
    if ((payload.old as { id?: unknown } | undefined)?.id === tripId) fireTrip();
  });
  const catchUp = () => {
    if (closed) return;
    fireTrip();
    fireData();
  };
  // The server confirms that it is really streaming Postgres changes with this system message, which
  // can arrive seconds after SUBSCRIBED (seen on a cold local stack). A change in between is lost, so
  // catch up again here.
  channel.on("system", {}, (payload: { extension?: string; status?: string } | undefined) => {
    if (payload?.extension === "postgres_changes" && payload.status === "ok") catchUp();
  });
  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") catchUp();
  });
  return () => {
    closed = true;
    if (tripTimer) clearTimeout(tripTimer);
    if (dataTimer) clearTimeout(dataTimer);
    void client.removeChannel(channel);
  };
}

/** Subscribes to one trip's changes for as long as the component is mounted. See `subscribeToTrip`. */
export function useTripRealtime(tripId: string, handlers: Handlers) {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => subscribeToTrip(supabase, tripId, () => latest.current), [tripId]);
}
