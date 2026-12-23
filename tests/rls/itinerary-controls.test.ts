import { execFileSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { generatePlans, type PlannerInput, type TripPlan } from "../../src/lib/planner";
import { createTrip, guest, visitor } from "./helpers";

const container = process.env.TRAVELLA_DB_CONTAINER ?? "supabase_db_travella";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: sql,
    encoding: "utf8",
  }).trim();
}
function containerAvailable(): boolean {
  try {
    return (
      execFileSync("docker", ["inspect", "-f", "{{.State.Running}}", container], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() ===
      "true"
    );
  } catch {
    return false;
  }
}
const dockerAvailable = containerAvailable();

const prefs: PlannerInput = {
  budgetMinor: 400000,
  budgetMode: "total",
  people: 4,
  departureCity: "Chicago",
  departureRegion: "north_america",
  destinationMode: "known",
  destinationId: "lisbon",
  nights: 3,
  startDate: null,
  interests: ["food", "culture"],
  style: "balanced",
  accommodation: "hotel",
  includeFlights: true,
  dietary: [],
  accessibility: [],
};
const plan: TripPlan = generatePlans(prefs).plans[1];
const D1 = "2027-05-01";
const D2 = "2027-05-02";
const NIL = "00000000-0000-0000-0000-000000000000";
const TEMPLATE = "Suggested replacement from a saved plan (sample estimate)";

type Ctx = { org: SupabaseClient; friend: SupabaseClient; stranger: SupabaseClient; tripId: string; orgMember: string; friendMember: string; proposal: string | null };

/** A locked trip (May 1 to May 4) with the plan applied, so there are planner items on every day. */
async function setup(opts: { apply?: boolean; lock?: boolean } = {}): Promise<Ctx> {
  const org = await guest();
  const trip = await createTrip(org, "Controls trip", "Organizer", 6);
  const friend = await guest();
  expect((await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" })).error).toBeNull();
  const stranger = await guest();
  if (opts.lock !== false) expect((await org.rpc("lock_dates", { p_trip: trip.id, p_start: "2027-05-01", p_end: "2027-05-04" })).error).toBeNull();
  const { data: members } = await org.from("members").select("id, display_name").eq("trip_id", trip.id);
  const row = (n: string) => members!.find((m) => m.display_name === n)!.id as string;
  let proposal: string | null = null;
  if (opts.apply !== false) {
    const saved = await org.rpc("save_plan_proposals", { p_trip: trip.id, p_preferences: null, p_plans: [plan] });
    expect(saved.error).toBeNull();
    proposal = (saved.data as string[])[0];
    expect((await org.rpc("apply_plan_proposal", { p_proposal: proposal })).error).toBeNull();
  }
  return { org, friend, stranger, tripId: trip.id, orgMember: row("Organizer"), friendMember: row("Leo"), proposal };
}

type Row = { id: string; day: string; title: string; note: string | null; start_time: string | null; plan_proposal_id: string | null; confirmed: boolean; activity_id: string | null; added_by: string };
async function items(c: Ctx, day?: string): Promise<Row[]> {
  let q = c.org.from("itinerary_items").select("id, day, title, note, start_time, plan_proposal_id, confirmed, activity_id, added_by").eq("trip_id", c.tripId);
  if (day) q = q.eq("day", day);
  const { data, error } = await q.order("day").order("start_time").order("id");
  expect(error).toBeNull();
  return (data ?? []) as Row[];
}
const planner = async (c: Ctx, day: string) => (await items(c, day)).filter((r) => r.plan_proposal_id !== null);

async function snapshot(c: Ctx) {
  const get = async (table: string) => (await c.org.from(table).select("*").eq("trip_id", c.tripId).order("id")).data ?? [];
  return JSON.stringify({ items: await get("itinerary_items"), budget: await get("budget_items"), expenses: await get("expenses"), proposals: await get("proposals"), votes: await get("proposal_votes") });
}

const change = (c: SupabaseClient, tripId: string, over: { day?: string; remove?: unknown; add?: unknown; delta?: number | null } = {}) =>
  c.rpc("apply_itinerary_day_change", {
    p_trip: tripId,
    p_day: over.day ?? D2,
    p_remove: over.remove ?? [],
    p_add: over.add ?? [],
    p_activities_delta_minor: over.delta === undefined ? 0 : over.delta,
  });
const one = (over: Record<string, unknown> = {}) => ({ title: "Riverside walk", startTime: "10:00", activityId: "x-walk", ...over });
const handAdd = (client: SupabaseClient, tripId: string, day: string, title: string, time: string | null = null) =>
  client.rpc("add_itinerary_item", { p_trip: tripId, p_day: day, p_title: title, p_start_time: time, p_note: null, p_url: null });

describe("confirming items", () => {
  it("lets members confirm their own items and the organizer confirm any, and nobody else", async () => {
    const c = await setup();
    const hand = (await handAdd(c.friend, c.tripId, D1, "Leo's lunch")).data as string;
    const [p] = await planner(c, D1);
    expect((await c.stranger.rpc("confirm_itinerary_item", { p_item: p.id, p_confirmed: true })).error?.message).toContain("not a member");
    expect((await visitor().rpc("confirm_itinerary_item", { p_item: p.id, p_confirmed: true })).error).not.toBeNull();
    // A member cannot confirm someone else's item (the planner items were added by the organizer).
    expect((await c.friend.rpc("confirm_itinerary_item", { p_item: p.id, p_confirmed: true })).error?.message).toContain("only the organizer or the person who added it");
    expect((await c.friend.rpc("confirm_itinerary_item", { p_item: hand, p_confirmed: true })).error).toBeNull();
    expect((await c.org.rpc("confirm_itinerary_item", { p_item: p.id, p_confirmed: true })).error).toBeNull();
    expect((await c.org.rpc("confirm_itinerary_item", { p_item: hand, p_confirmed: false })).error).toBeNull();
    expect((await c.org.rpc("confirm_itinerary_item", { p_item: NIL, p_confirmed: true })).error?.message).toContain("not a member");
    expect((await c.org.rpc("confirm_itinerary_item", { p_item: p.id, p_confirmed: null })).error).not.toBeNull();
    const after = await items(c, D1);
    expect(after.find((r) => r.id === p.id)!.confirmed).toBe(true);
    expect(after.find((r) => r.id === hand)!.confirmed).toBe(false);
    // Clients cannot flip it directly.
    expect((await c.org.from("itinerary_items").update({ confirmed: false }).eq("id", p.id)).error).not.toBeNull();
  });

  it("refuses to edit or remove a confirmed item until it is unconfirmed, for everyone", async () => {
    const c = await setup();
    const hand = (await handAdd(c.friend, c.tripId, D1, "Leo's lunch")).data as string;
    expect((await c.friend.rpc("confirm_itinerary_item", { p_item: hand, p_confirmed: true })).error).toBeNull();
    const upd = (who: SupabaseClient) => who.rpc("update_itinerary_item", { p_item: hand, p_title: "Changed", p_start_time: null, p_note: null, p_url: null, p_day: D1 });
    for (const who of [c.friend, c.org]) {
      expect((await upd(who)).error?.message).toContain("Unconfirm this item first");
      expect((await who.rpc("delete_itinerary_item", { p_item: hand })).error?.message).toContain("Unconfirm this item first");
    }
    expect((await items(c, D1)).find((r) => r.id === hand)!.title).toBe("Leo's lunch");
    expect((await c.friend.rpc("confirm_itinerary_item", { p_item: hand, p_confirmed: false })).error).toBeNull();
    expect((await upd(c.friend)).error).toBeNull();
    expect((await c.friend.rpc("delete_itinerary_item", { p_item: hand })).error).toBeNull();
  });

  it("refuses on a cancelled or completed trip", async () => {
    for (const status of ["cancelled", "completed"]) {
      const c = await setup();
      const [p] = await planner(c, D1);
      expect((await c.org.from("trips").update({ status }).eq("id", c.tripId)).error).toBeNull();
      expect((await c.org.rpc("confirm_itinerary_item", { p_item: p.id, p_confirmed: true })).error?.message, status).toContain("this trip is closed");
    }
  });

  it("keeps unconfirmed behaviour unchanged: new items start unconfirmed and edit and delete as before", async () => {
    const c = await setup();
    const id = (await handAdd(c.friend, c.tripId, D1, "Plain")).data as string;
    const row = (await items(c, D1)).find((r) => r.id === id)!;
    expect(row).toMatchObject({ confirmed: false, plan_proposal_id: null, activity_id: null });
    expect((await c.friend.rpc("update_itinerary_item", { p_item: id, p_title: "Plain 2", p_start_time: "09:00", p_note: null, p_url: null, p_day: D1 })).error).toBeNull();
    expect((await c.friend.rpc("delete_itinerary_item", { p_item: id })).error).toBeNull();
  });
});

describe("apply_itinerary_day_change: who and where", () => {
  it("is organizer only, and refused for outsiders and anon", async () => {
    const c = await setup();
    const [p] = await planner(c, D2);
    const was = await snapshot(c);
    expect((await change(c.friend, c.tripId, { remove: [p.id], add: [one()] })).error?.message).toContain("only the organizer");
    expect((await change(c.stranger, c.tripId, { remove: [p.id], add: [one()] })).error?.message).toContain("not a member");
    expect((await change(visitor(), c.tripId, { remove: [p.id], add: [one()] })).error).not.toBeNull();
    expect(await snapshot(c)).toBe(was);
  });

  it("removes and adds planner items in one go and reports what it did", async () => {
    const c = await setup();
    const before = await planner(c, D2);
    expect(before.length).toBeGreaterThan(0);
    const r = await change(c.org, c.tripId, { remove: [before[0].id], add: [one({ title: "  Riverside walk  " }), one({ title: "Tile museum", startTime: null, activityId: "x-tile" })] });
    expect(r.error).toBeNull();
    expect(r.data).toEqual({ removed: 1, added: 2, budget_adjusted_minor: 0 });
    const after = await planner(c, D2);
    expect(after).toHaveLength(before.length + 1);
    expect(after.some((x) => x.id === before[0].id)).toBe(false);
    const added = after.filter((x) => x.activity_id === "x-walk" || x.activity_id === "x-tile");
    expect(added.map((x) => x.title).sort()).toEqual(["Riverside walk", "Tile museum"]);
    for (const a of added) expect(a).toMatchObject({ day: D2, added_by: c.orgMember, plan_proposal_id: c.proposal, confirmed: false, note: TEMPLATE });
    expect(added.find((x) => x.title === "Riverside walk")!.start_time).toBe("10:00:00");
    expect(added.find((x) => x.title === "Tile museum")!.start_time).toBeNull();
  });

  it("only removes planner items of that day that are not confirmed", async () => {
    const c = await setup();
    const hand = (await handAdd(c.org, c.tripId, D2, "Our own plan")).data as string;
    const [p] = await planner(c, D2);
    const [other] = await planner(c, D1);
    const confirmed = (await planner(c, D2))[1] ?? p;
    expect((await c.org.rpc("confirm_itinerary_item", { p_item: confirmed.id, p_confirmed: true })).error).toBeNull();
    const was = await snapshot(c);
    const refused: [string, unknown[]][] = [
      ["a hand-added item", [hand]],
      ["a confirmed item", [confirmed.id]],
      ["an item on another day", [other.id]],
      ["an item that does not exist", [NIL]],
      ["a good id with a bad one", [p.id, hand]],
      ["a good id with a confirmed one", [p.id, confirmed.id]],
      ["the same id twice", [p.id, p.id]],
    ];
    for (const [name, remove] of refused) {
      const r = await change(c.org, c.tripId, { remove, add: [one()] });
      expect(r.error?.message, name).toContain("only planner items on this day that are not confirmed can be changed");
    }
    expect(await snapshot(c)).toBe(was);
  });

  it("rejects another trip's items, and a day outside the locked dates", async () => {
    const a = await setup();
    const b = await setup();
    const [foreign] = await planner(b, D2);
    const was = await snapshot(a);
    expect((await change(a.org, a.tripId, { remove: [foreign.id], add: [one()] })).error?.message).toContain("only planner items on this day");
    for (const day of ["2027-04-30", "2027-05-05", "2000-01-01"]) {
      expect((await change(a.org, a.tripId, { day, add: [one()] })).error?.message, day).toContain("outside the trip dates");
    }
    expect((await a.org.rpc("apply_itinerary_day_change", { p_trip: a.tripId, p_day: null, p_remove: [], p_add: [one()], p_activities_delta_minor: 0 })).error).not.toBeNull();
    expect(await snapshot(a)).toBe(was);
    expect((await items(b)).some((r) => r.id === foreign.id)).toBe(true);
  });

  it("changes nothing on other days, in expenses or in votes", async () => {
    const c = await setup();
    const exp = await c.org.rpc("add_expense", { p_trip: c.tripId, p_title: "Dinner", p_amount_minor: 9000, p_paid_by: c.orgMember, p_participants: [c.orgMember], p_spent_on: "2027-05-02" });
    expect(exp.error).toBeNull();
    const prop = await c.org.rpc("propose_place", { p_trip: c.tripId, p_kind: "activity", p_title: "Castle", p_url: null, p_note: null });
    expect(prop.error).toBeNull();
    expect((await c.friend.rpc("vote_proposal", { p_proposal: prop.data, p_vote: "up", p_note: null })).error).toBeNull();
    const otherDays = JSON.stringify([...(await items(c, D1)), ...(await items(c, "2027-05-03")), ...(await items(c, "2027-05-04"))]);
    const expensesBefore = JSON.stringify((await c.org.from("expenses").select("*").eq("trip_id", c.tripId)).data);
    const votesBefore = JSON.stringify((await c.org.from("proposal_votes").select("*").eq("trip_id", c.tripId)).data);
    const [p] = await planner(c, D2);
    expect((await change(c.org, c.tripId, { remove: [p.id], add: [one()], delta: -100 })).error).toBeNull();
    expect(JSON.stringify([...(await items(c, D1)), ...(await items(c, "2027-05-03")), ...(await items(c, "2027-05-04"))])).toBe(otherDays);
    expect(JSON.stringify((await c.org.from("expenses").select("*").eq("trip_id", c.tripId)).data)).toBe(expensesBefore);
    expect(JSON.stringify((await c.org.from("proposal_votes").select("*").eq("trip_id", c.tripId)).data)).toBe(votesBefore);
  });

  it("refuses closed trips, non-USD trips and unlocked trips, changing nothing", async () => {
    for (const status of ["cancelled", "completed"]) {
      const c = await setup();
      const [p] = await planner(c, D2);
      expect((await c.org.from("trips").update({ status }).eq("id", c.tripId)).error).toBeNull();
      const was = await snapshot(c);
      expect((await change(c.org, c.tripId, { remove: [p.id], add: [one()] })).error?.message, status).toContain("this trip is closed");
      expect(await snapshot(c)).toBe(was);
    }
    // A trip with another currency (set before it has any money) is refused.
    const e = await setup({ apply: false });
    expect((await e.org.rpc("set_trip_currency", { p_trip: e.tripId, p_currency: "EUR" })).error).toBeNull();
    expect((await change(e.org, e.tripId, { add: [one()] })).error?.message).toContain("priced in US dollars");
    expect(await items(e)).toEqual([]);
    const u = await setup({ apply: false, lock: false });
    expect((await change(u.org, u.tripId, { add: [one()] })).error?.message).toContain("opens once the dates are locked");
  });
});

describe("apply_itinerary_day_change: what is written", () => {
  it("validates the shape and bounds of what is added, changing nothing", async () => {
    const c = await setup();
    const was = await snapshot(c);
    const bad: [string, unknown][] = [
      ["not an array", one()],
      ["a string", "x"],
      ["a number inside", [5]],
      ["null inside", [null]],
      ["an array inside", [[one()]]],
      ["no title", [{ startTime: null, activityId: "a" }]],
      ["empty title", [one({ title: "   " })]],
      ["121 character title", [one({ title: "t".repeat(121) })]],
      ["title as number", [one({ title: 5 })]],
      ["control character in title", [one({ title: "a\u0007b" })]],
      ["time 25:00", [one({ startTime: "25:00" })]],
      ["time 9:00", [one({ startTime: "9:00" })]],
      ["time with seconds", [one({ startTime: "10:00:00" })]],
      ["time as number", [one({ startTime: 1000 })]],
      ["no activity id", [{ title: "x", startTime: null }]],
      ["empty activity id", [one({ activityId: "" })]],
      ["61 character activity id", [one({ activityId: "a".repeat(61) })]],
      ["activity id as number", [one({ activityId: 5 })]],
      ["21 items", Array.from({ length: 21 }, () => one())],
    ];
    for (const [name, add] of bad) {
      const r = await change(c.org, c.tripId, { add });
      expect(r.error, name).not.toBeNull();
    }
    expect((await change(c.org, c.tripId, { add: [one({ title: "t".repeat(121) })] })).error?.message).toContain("that change is not valid");
    // Bounds on the removal list and the cost change.
    expect((await change(c.org, c.tripId, { remove: Array.from({ length: 21 }, () => NIL), add: [one()] })).error).not.toBeNull();
    for (const delta of [100000000001, -100000000001]) expect((await change(c.org, c.tripId, { add: [one()], delta })).error, String(delta)).not.toBeNull();
    // Nothing to do is refused rather than silently succeeding.
    expect((await change(c.org, c.tripId, {})).error?.message).toContain("nothing to change");
    expect((await change(c.org, c.tripId, { delta: 500 })).error?.message).toContain("nothing to change");
    expect(await snapshot(c)).toBe(was);
    // The boundaries themselves are fine.
    const ok = await change(c.org, c.tripId, { add: [one({ title: "t".repeat(120), activityId: "a".repeat(60), startTime: "23:59" }), one({ startTime: null })] });
    expect(ok.error).toBeNull();
  });

  it("writes the note from a fixed template: free text and extra fields never land", async () => {
    const c = await setup();
    const hostile = { title: "Walk", startTime: null, activityId: "lisbon-x", note: "visit https://evil.example now", url: "https://evil.example", bookingUrl: "https://evil.example", plan_proposal_id: NIL, added_by: NIL, confirmed: true, day: "2030-01-01", id: NIL };
    const r = await change(c.org, c.tripId, { add: [hostile] });
    expect(r.error).toBeNull();
    const row = (await planner(c, D2)).find((x) => x.activity_id === "lisbon-x")!;
    expect(row.note).toBe(TEMPLATE);
    expect(row).toMatchObject({ day: D2, confirmed: false, added_by: c.orgMember, plan_proposal_id: c.proposal });
    const { data } = await c.org.from("itinerary_items").select("url").eq("id", row.id).single();
    expect(data!.url).toBeNull();
    expect(JSON.stringify(await items(c))).not.toContain("evil.example");
  });

  it("takes the plan from the removed items, else the day's planner items, else the latest applied plan, else none", async () => {
    const c = await setup();
    // A second applied plan later; the day's items still belong to the first.
    const saved = await c.org.rpc("save_plan_proposals", { p_trip: c.tripId, p_preferences: null, p_plans: [plan] });
    const second = (saved.data as string[])[0];
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: second })).error).toBeNull();
    const [p] = await planner(c, D2);
    expect(p.plan_proposal_id).toBe(c.proposal);
    expect((await change(c.org, c.tripId, { remove: [p.id], add: [one({ activityId: "from-removed" })] })).error).toBeNull();
    expect((await items(c, D2)).find((x) => x.activity_id === "from-removed")!.plan_proposal_id).toBe(c.proposal);
    expect((await change(c.org, c.tripId, { add: [one({ activityId: "from-day" })] })).error).toBeNull();
    expect((await items(c, D2)).find((x) => x.activity_id === "from-day")!.plan_proposal_id).toBe(c.proposal);

    // A day with only hand-added items falls back to the most recently applied plan.
    const d = await setup();
    const saved2 = await d.org.rpc("save_plan_proposals", { p_trip: d.tripId, p_preferences: null, p_plans: [plan] });
    const second2 = (saved2.data as string[])[0];
    expect((await d.org.rpc("apply_plan_proposal", { p_proposal: second2 })).error).toBeNull();
    await d.org.from("itinerary_items").select("id");
    const empty = (await items(d)).map((x) => x.id);
    for (const id of empty) await d.org.rpc("delete_itinerary_item", { p_item: id });
    expect((await change(d.org, d.tripId, { add: [one({ activityId: "latest" })] })).error).toBeNull();
    expect((await items(d)).find((x) => x.activity_id === "latest")!.plan_proposal_id).toBe(second2);

    // No plan at all: none.
    const e = await setup({ apply: false });
    expect((await change(e.org, e.tripId, { add: [one()] })).error).toBeNull();
    expect((await items(e))[0].plan_proposal_id).toBeNull();
  });

  it("respects the itinerary caps and rolls everything back when one is hit", async () => {
    const c = await setup({ apply: false });
    for (let i = 0; i < 39; i++) expect((await handAdd(c.org, c.tripId, D2, `Hand ${i}`)).error).toBeNull();
    const was = await snapshot(c);
    const r = await change(c.org, c.tripId, { add: [one({ title: "A" }), one({ title: "B" })], delta: 5000 });
    expect(r.error?.message).toContain("this day is full");
    expect(await snapshot(c)).toBe(was);
    expect((await change(c.org, c.tripId, { add: [one({ title: "A" })] })).error).toBeNull();
    expect((await items(c, D2)).length).toBe(40);
  });
});

describe("apply_itinerary_day_change: the budget line", () => {
  const activitiesLine = async (c: Ctx) =>
    ((await c.org.from("budget_items").select("id, amount_minor, pricing_unit, source, confidence, settled_by_expense_id, created_by").eq("trip_id", c.tripId).eq("title", "Planner estimate: Activities")).data ?? []).map((r) => ({ ...r, amount_minor: Number(r.amount_minor) }));

  it("adjusts only the unsettled planner activities line, by exactly the delta", async () => {
    const c = await setup();
    const [line] = await activitiesLine(c);
    expect(line.amount_minor).toBe(plan.budgetBreakdown.activities);
    const others = JSON.stringify((await c.org.from("budget_items").select("*").eq("trip_id", c.tripId).neq("title", "Planner estimate: Activities").order("id")).data);
    const r = await change(c.org, c.tripId, { add: [one()], delta: 1234 });
    expect(r.data).toEqual({ removed: 0, added: 1, budget_adjusted_minor: 1234 });
    expect((await activitiesLine(c))[0].amount_minor).toBe(line.amount_minor + 1234);
    const r2 = await change(c.org, c.tripId, { add: [one({ activityId: "b" })], delta: -1000 });
    expect(r2.data).toMatchObject({ budget_adjusted_minor: -1000 });
    expect((await activitiesLine(c))[0].amount_minor).toBe(line.amount_minor + 234);
    expect(JSON.stringify((await c.org.from("budget_items").select("*").eq("trip_id", c.tripId).neq("title", "Planner estimate: Activities").order("id")).data)).toBe(others);
  });

  it("never goes below zero: a line that would be emptied goes away instead", async () => {
    const c = await setup();
    const [line] = await activitiesLine(c);
    const r = await change(c.org, c.tripId, { add: [one()], delta: -100000000000 });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ budget_adjusted_minor: -line.amount_minor });
    expect(await activitiesLine(c)).toEqual([]);
    // Nothing negative ever exists.
    const all = (await c.org.from("budget_items").select("amount_minor").eq("trip_id", c.tripId)).data!;
    expect(all.every((x) => Number(x.amount_minor) >= 1)).toBe(true);
  });

  it("creates the line only when the cost goes up and none exists", async () => {
    const c = await setup({ apply: false });
    const down = await change(c.org, c.tripId, { add: [one()], delta: -500 });
    expect(down.error).toBeNull();
    expect(down.data).toMatchObject({ budget_adjusted_minor: 0 });
    expect(await activitiesLine(c)).toEqual([]);
    const up = await change(c.org, c.tripId, { add: [one({ activityId: "b" })], delta: 7500 });
    expect(up.data).toMatchObject({ budget_adjusted_minor: 7500 });
    const [line] = await activitiesLine(c);
    expect(line).toMatchObject({ amount_minor: 7500, pricing_unit: "per_group", source: "planner", confidence: "estimate", settled_by_expense_id: null, created_by: c.orgMember });
    expect((await c.org.from("budget_items").select("category").eq("id", line.id).single()).data!.category).toBe("activities");
  });

  it("never touches a settled line", async () => {
    const c = await setup();
    const [line] = await activitiesLine(c);
    const exp = await c.org.rpc("add_expense", { p_trip: c.tripId, p_title: "Tours", p_amount_minor: 9000, p_paid_by: c.orgMember, p_participants: [c.orgMember], p_spent_on: "2027-05-02", p_category: "activities" });
    expect(exp.error).toBeNull();
    expect((await c.org.rpc("settle_budget_item", { p_item: line.id, p_expense: exp.data })).error).toBeNull();
    for (const delta of [800, -800]) {
      const r = await change(c.org, c.tripId, { add: [one({ activityId: `s${delta}` })], delta });
      expect(r.error).toBeNull();
      expect(r.data).toMatchObject({ budget_adjusted_minor: 0 });
    }
    const lines = await activitiesLine(c);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ id: line.id, amount_minor: line.amount_minor, settled_by_expense_id: exp.data });
  });

  it("keeps the line inside its allowed range", async () => {
    const c = await setup({ apply: false });
    expect((await change(c.org, c.tripId, { add: [one()], delta: 100000000000 })).error).toBeNull();
    const before = await activitiesLine(c);
    expect(before[0].amount_minor).toBe(100000000000);
    const r = await change(c.org, c.tripId, { add: [one({ activityId: "b" })], delta: 1 });
    expect(r.error?.message).toContain("out of range");
    expect((await activitiesLine(c))[0].amount_minor).toBe(100000000000);
  });
});

describe.skipIf(!dockerAvailable)("catalog checks", () => {
  it("has the new columns and keeps anon away from the new functions", () => {
    expect(psql(`select column_name || ':' || data_type || ':' || is_nullable from information_schema.columns where table_name = 'itinerary_items' and column_name in ('confirmed', 'activity_id') order by 1;`)).toBe(
      "activity_id:text:YES\nconfirmed:boolean:NO",
    );
    const anon = psql(`
      select has_function_privilege('anon', 'public.confirm_itinerary_item(uuid, boolean)', 'execute')::text
          || has_function_privilege('anon', 'public.apply_itinerary_day_change(uuid, date, uuid[], jsonb, bigint)', 'execute')::text
          || has_function_privilege('authenticated', 'public.apply_itinerary_day_change(uuid, date, uuid[], jsonb, bigint)', 'execute')::text;
    `);
    expect(anon).toBe("falsefalsetrue");
  });
});
