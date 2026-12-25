import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({ supabase: {} }));

import { DELETE_TABLES, RELOAD_DEBOUNCE_MS, subscribeToTrip, tripFilters } from "./realtime";

describe("tripFilters", () => {
  const trip = "11111111-1111-4111-8111-111111111111";
  const filters = tripFilters(trip);

  it("filters every table to the one trip on the server", () => {
    expect(filters.every((f) => f.filter.endsWith(`=eq.${trip}`))).toBe(true);
    expect(filters.find((f) => f.table === "trips")?.filter).toBe(`id=eq.${trip}`);
    for (const t of [
      "members",
      "date_polls",
      "date_options",
      "proposals",
      "date_availability",
      "date_option_votes",
      "proposal_votes",
      "itinerary_items",
      "expenses",
      "settlements",
      "budget_items",
      "plan_proposals",
      "plan_proposal_votes",
    ]) {
      expect(filters.find((f) => f.table === t)?.filter, t).toBe(`trip_id=eq.${trip}`);
    }
  });

  it("only trips and members reload the trip itself", () => {
    expect(filters.filter((f) => f.tripLevel).map((f) => f.table).sort()).toEqual(["members", "trips"]);
  });

  it("covers the same data tables for deletes", () => {
    const polls = filters.filter((f) => !f.tripLevel).map((f) => f.table).sort();
    expect([...DELETE_TABLES].sort()).toEqual(polls);
  });
});

describe("subscribeToTrip", () => {
  type Listener = { type: string; opts: { event: string; table: string; filter?: string }; cb: (payload: { old?: unknown }) => void };

  function fakeClient() {
    const listeners: Listener[] = [];
    let statusCb: (status: string) => void = () => {};
    const subscribe = vi.fn((cb: (status: string) => void) => {
      statusCb = cb;
    });
    const channel = {
      on: vi.fn((type: string, opts: Listener["opts"], cb: Listener["cb"]) => {
        listeners.push({ type, opts, cb });
        return channel;
      }),
      subscribe,
    };
    const client = { channel: vi.fn(() => channel), removeChannel: vi.fn() };
    const system = (payload: unknown) => listeners.filter((l) => l.type === "system").forEach((l) => l.cb(payload as never));
    return { client: client as never, raw: client, listeners, subscribe, status: (s: string) => statusCb(s), system };
  }

  function handlers(known: string[] = []) {
    return {
      onTripChanged: vi.fn(),
      onDataChanged: vi.fn(),
      knowsRow: vi.fn((id: string) => known.includes(id)),
    };
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const trip = "11111111-1111-4111-8111-111111111111";

  it("opens one channel with the filtered listeners and one unfiltered DELETE listener per table", () => {
    const f = fakeClient();
    subscribeToTrip(f.client, trip, () => handlers());
    expect(f.raw.channel).toHaveBeenCalledWith(`decide-${trip}`);
    expect(f.listeners.filter((l) => l.type === "postgres_changes" && l.opts.event === "*")).toHaveLength(tripFilters(trip).length);
    const deletes = f.listeners.filter((l) => l.opts.event === "DELETE");
    expect(deletes.map((l) => l.opts.table).sort()).toEqual([...DELETE_TABLES, "trips"].sort());
    expect(deletes.every((l) => l.opts.filter === undefined)).toBe(true);
    expect(f.subscribe).toHaveBeenCalledTimes(1);
    expect(f.listeners.filter((l) => l.type === "system")).toHaveLength(1);
  });

  it("reloads the trip and the data once when the channel becomes SUBSCRIBED (join race)", async () => {
    const f = fakeClient();
    const h = handlers();
    subscribeToTrip(f.client, trip, () => h);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.onTripChanged).not.toHaveBeenCalled(); // nothing before the channel is live
    f.status("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS + 1);
    expect(h.onTripChanged).toHaveBeenCalledTimes(1);
    expect(h.onDataChanged).toHaveBeenCalledTimes(1);
  });

  it("reloads again when the server confirms it is streaming Postgres changes (after SUBSCRIBED)", async () => {
    const f = fakeClient();
    const h = handlers();
    subscribeToTrip(f.client, trip, () => h);
    f.status("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(500);
    expect(h.onDataChanged).toHaveBeenCalledTimes(1);
    // A member joined between SUBSCRIBED and the server really streaming changes: refetch picks them up.
    f.system({ extension: "postgres_changes", status: "ok", message: "Subscribed to PostgreSQL" });
    await vi.advanceTimersByTimeAsync(500);
    expect(h.onTripChanged).toHaveBeenCalledTimes(2);
    expect(h.onDataChanged).toHaveBeenCalledTimes(2);
    // Other or failed system messages do nothing.
    f.system({ extension: "postgres_changes", status: "error" });
    f.system({ extension: "system", status: "ok" });
    f.system(undefined);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.onDataChanged).toHaveBeenCalledTimes(2);
  });

  it("reloads again after a reconnect, but not for other statuses", async () => {
    const f = fakeClient();
    const h = handlers();
    subscribeToTrip(f.client, trip, () => h);
    f.status("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(300);
    for (const s of ["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"]) f.status(s);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.onDataChanged).toHaveBeenCalledTimes(1);
    f.status("SUBSCRIBED"); // reconnected
    await vi.advanceTimersByTimeAsync(300);
    expect(h.onTripChanged).toHaveBeenCalledTimes(2);
    expect(h.onDataChanged).toHaveBeenCalledTimes(2);
  });

  it("does not loop: reloading never re-subscribes or reloads again by itself", async () => {
    const f = fakeClient();
    const h = handlers();
    subscribeToTrip(f.client, trip, () => h);
    f.status("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.subscribe).toHaveBeenCalledTimes(1);
    expect(f.raw.channel).toHaveBeenCalledTimes(1);
    expect(h.onTripChanged).toHaveBeenCalledTimes(1);
    expect(h.onDataChanged).toHaveBeenCalledTimes(1);
  });

  it("coalesces a SUBSCRIBED reload with a change event that arrives at the same time", async () => {
    const f = fakeClient();
    const h = handlers();
    subscribeToTrip(f.client, trip, () => h);
    f.status("SUBSCRIBED");
    f.listeners.find((l) => l.opts.table === "members" && l.opts.event === "*")!.cb({});
    await vi.advanceTimersByTimeAsync(500);
    expect(h.onTripChanged).toHaveBeenCalledTimes(1);
    expect(h.onDataChanged).toHaveBeenCalledTimes(1);
  });

  it("keeps the DELETE leak guard: only ids this client has loaded cause a reload", async () => {
    const f = fakeClient();
    const h = handlers(["known-id"]);
    subscribeToTrip(f.client, trip, () => h);
    const del = f.listeners.find((l) => l.opts.event === "DELETE" && l.opts.table === "expenses")!;
    del.cb({ old: { id: "someone-elses-row" } });
    del.cb({ old: {} });
    del.cb({});
    await vi.advanceTimersByTimeAsync(500);
    expect(h.onDataChanged).not.toHaveBeenCalled();
    del.cb({ old: { id: "known-id" } });
    await vi.advanceTimersByTimeAsync(500);
    expect(h.onDataChanged).toHaveBeenCalledTimes(1);
    expect(h.onTripChanged).not.toHaveBeenCalled();
  });

  it("reloads the trip when this trip is deleted, not another", async () => {
    const f = fakeClient();
    const h = handlers();
    subscribeToTrip(f.client, trip, () => h);
    const del = f.listeners.find((l) => l.opts.event === "DELETE" && l.opts.table === "trips")!;
    del.cb({ old: { id: "22222222-2222-4222-8222-222222222222" } });
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS + 1);
    expect(h.onTripChanged).not.toHaveBeenCalled();
    del.cb({ old: { id: trip } });
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS + 1);
    expect(h.onTripChanged).toHaveBeenCalledTimes(1);
  });

  it("cleans up: removes the channel and drops pending or late reloads", async () => {
    const f = fakeClient();
    const h = handlers();
    const stop = subscribeToTrip(f.client, trip, () => h);
    f.status("SUBSCRIBED");
    stop();
    expect(f.raw.removeChannel).toHaveBeenCalledTimes(1);
    f.status("SUBSCRIBED"); // late status after close
    f.system({ extension: "postgres_changes", status: "ok" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.onTripChanged).not.toHaveBeenCalled();
    expect(h.onDataChanged).not.toHaveBeenCalled();
  });
});
