import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { computeDashboard, headcountOf, type BudgetItem, type BudgetTrip } from "../../src/lib/budget";
import { generatePlans, type PlannerInput, type TripPlan } from "../../src/lib/planner";
import { ACTIVITIES } from "../../src/lib/planner/sampleData";
import { suggestNewDay, type DayItem } from "../../src/lib/planner/dayEdit";
import { createTrip, guest, visitor } from "./helpers";

const byId = (id: string) => ACTIVITIES.find((a) => a.id === id)!;
// One per person, one per group (capped at 5 people), one free, and a per-person one for the cap tests.
const PER_PERSON = "lisbon-pastry-walk"; // $35 per person
const PER_GROUP = "bali-waterfalls-driver"; // $650 for the group, 1 to 5 people
const FREE = "lisbon-riverside-picnic";
const OTHER = "tokyo-street-food-tour";
const D1 = "2027-05-01";
const D2 = "2027-05-02";
const NIL = "00000000-0000-0000-0000-000000000000";

type Ctx = { org: SupabaseClient; friend: SupabaseClient; stranger: SupabaseClient; tripId: string; orgMember: string; friendMember: string };

/** A trip for 6 (May 1 to May 4, locked by default) with an organizer and one friend. */
async function setup(opts: { lock?: boolean } = {}): Promise<Ctx> {
  const org = await guest();
  const trip = await createTrip(org, "Explorer trip", "Organizer", 6);
  const friend = await guest();
  expect((await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" })).error).toBeNull();
  const stranger = await guest();
  if (opts.lock !== false) expect((await org.rpc("lock_dates", { p_trip: trip.id, p_start: "2027-05-01", p_end: "2027-05-04" })).error).toBeNull();
  const { data: members } = await org.from("members").select("id, display_name").eq("trip_id", trip.id);
  const row = (n: string) => members!.find((m) => m.display_name === n)!.id as string;
  return { org, friend, stranger, tripId: trip.id, orgMember: row("Organizer"), friendMember: row("Leo") };
}

const suggest = (who: SupabaseClient, c: Ctx, id: string, note: string | null = null) =>
  who.rpc("suggest_activity", { p_trip: c.tripId, p_activity_id: id, p_note: note });
const add = (who: SupabaseClient, c: Ctx, id: string, day: string | null = null, time: string | null = null) =>
  who.rpc("add_activity_to_trip", { p_trip: c.tripId, p_activity_id: id, p_day: day, p_start_time: time });

async function tables(c: Ctx) {
  const get = async (t: string) => {
    const { data, error } = await c.org.from(t).select("*").eq("trip_id", c.tripId).order("id");
    expect(error).toBeNull();
    return data ?? [];
  };
  return { budget: await get("budget_items"), items: await get("itinerary_items"), proposals: await get("proposals") };
}
const snapshot = async (c: Ctx) => JSON.stringify(await tables(c));

async function plannedTotal(c: Ctx): Promise<number> {
  const { data: t } = await c.org.from("trips").select("budget_minor, budget_mode, group_size, start_date, end_date, status").eq("id", c.tripId).single();
  const { data: members } = await c.org.from("members").select("id").eq("trip_id", c.tripId);
  const { data: items } = await c.org.from("budget_items").select("id, category, amount_minor, pricing_unit, member_id, settled_by_expense_id").eq("trip_id", c.tripId);
  const trip = { ...t!, budget_minor: t!.budget_minor === null ? null : Number(t!.budget_minor) } as BudgetTrip;
  const list = (items ?? []).map((i) => ({ ...i, amount_minor: Number(i.amount_minor) })) as BudgetItem[];
  return computeDashboard({ trip, headcount: headcountOf(members ?? [], trip.group_size), items: list, expenses: [] }).plannedTotal;
}

describe("the activity catalog", () => {
  it("mirrors the sample data exactly", async () => {
    const c = await guest();
    const { data, error } = await c.from("activity_catalog").select("*").order("id");
    expect(error).toBeNull();
    expect(data).toHaveLength(ACTIVITIES.length);
    const rows = new Map(data!.map((r) => [r.id as string, r]));
    for (const a of ACTIVITIES) {
      const r = rows.get(a.id);
      expect(r, a.id).toBeDefined();
      expect(
        {
          destination: r!.destination_id,
          title: r!.title,
          category: r!.category,
          minutes: r!.duration_minutes,
          price: Number(r!.price_minor),
          unit: r!.pricing_unit,
          min: r!.group_min ?? undefined,
          max: r!.group_max ?? undefined,
          stepFree: r!.step_free,
          limitedWalking: r!.limited_walking,
          time: r!.time_of_day,
          source: r!.source,
          currency: r!.currency,
        },
        a.id,
      ).toEqual({
        destination: a.destinationId,
        title: a.title,
        category: a.category,
        minutes: a.durationMinutes,
        price: a.priceMinor,
        unit: a.pricingUnit,
        min: a.groupMin,
        max: a.groupMax,
        stepFree: a.accessibility.stepFree,
        limitedWalking: a.accessibility.limitedWalking,
        time: a.timeOfDay,
        source: "sample",
        currency: "USD",
      });
    }
  });

  it("is readable by signed-in users only and writable by nobody", async () => {
    const c = await guest();
    expect((await visitor().from("activity_catalog").select("id").limit(1)).error).not.toBeNull();
    const ins = await c.from("activity_catalog").insert({ id: "x-1", destination_id: "lisbon", title: "Free money", category: "food", duration_minutes: 60, price_minor: 0, pricing_unit: "per_person", step_free: true, limited_walking: true, time_of_day: "morning" });
    expect(ins.error).not.toBeNull();
    const upd = await c.from("activity_catalog").update({ price_minor: 1 }).eq("id", PER_PERSON).select();
    expect(upd.error !== null || (upd.data ?? []).length === 0).toBe(true);
    const del = await c.from("activity_catalog").delete().eq("id", PER_PERSON).select();
    expect(del.error !== null || (del.data ?? []).length === 0).toBe(true);
    const after = await c.from("activity_catalog").select("price_minor").eq("id", PER_PERSON).single();
    expect(Number(after.data!.price_minor)).toBe(byId(PER_PERSON).priceMinor);
    expect((await visitor().from("activity_catalog").insert({ id: "x-2" })).error).not.toBeNull();
  });
});

describe("suggest_activity", () => {
  it("lets any member suggest and creates a normal proposal with the catalog title", async () => {
    const c = await setup();
    const r = await suggest(c.friend, c, PER_PERSON, "  \u200b Sounds fun \u3000 ");
    expect(r.error).toBeNull();
    const row = await c.org.from("proposals").select("kind, title, url, note, status, proposed_by, activity_id").eq("id", r.data).single();
    expect(row.data).toEqual({ kind: "activity", title: byId(PER_PERSON).title, url: null, note: "Sounds fun", status: "proposed", proposed_by: c.friendMember, activity_id: PER_PERSON });
    // The organizer can suggest too, and the existing vote and decide functions apply unchanged.
    const second = await suggest(c.org, c, OTHER);
    expect(second.error).toBeNull();
    expect((await c.org.rpc("vote_proposal", { p_proposal: r.data, p_vote: "up", p_note: null })).error).toBeNull();
    expect((await c.friend.rpc("vote_proposal", { p_proposal: r.data, p_vote: "maybe", p_note: null })).error).toBeNull();
    expect((await c.org.rpc("decide_proposal", { p_proposal: r.data, p_status: "confirmed" })).error).toBeNull();
    expect((await c.friend.rpc("decide_proposal", { p_proposal: second.data, p_status: "confirmed" })).error).not.toBeNull();
  });

  it("rejects outsiders, visitors, unknown activities and closed trips, creating nothing", async () => {
    const c = await setup();
    const before = await snapshot(c);
    expect((await suggest(c.stranger, c, PER_PERSON)).error?.message).toContain("not a member");
    expect((await suggest(visitor(), c, PER_PERSON)).error).not.toBeNull();
    for (const bad of ["made-up", "", "lisbon-pastry-walk ", "LISBON-PASTRY-WALK"]) {
      expect((await suggest(c.friend, c, bad)).error?.message, bad).toContain("not in the catalog");
    }
    expect((await c.friend.rpc("suggest_activity", { p_trip: c.tripId, p_activity_id: null, p_note: null })).error).not.toBeNull();
    expect((await c.friend.rpc("suggest_activity", { p_trip: NIL, p_activity_id: PER_PERSON, p_note: null })).error?.message).toContain("not a member");
    expect(await snapshot(c)).toBe(before);
    for (const status of ["completed", "cancelled"]) {
      const d = await setup();
      expect((await d.org.from("trips").update({ status }).eq("id", d.tripId)).error).toBeNull();
      expect((await suggest(d.friend, d, PER_PERSON)).error?.message, status).toContain("this trip is closed");
    }
  });

  it("cleans the note and never lets the client choose the title", async () => {
    const c = await setup();
    const ok = async (note: string | null, id: string) => {
      const r = await suggest(c.friend, c, id, note);
      expect(r.error).toBeNull();
      return (await c.org.from("proposals").select("note, title").eq("id", r.data).single()).data!;
    };
    expect((await ok("   ", ACTIVITIES[0].id)).note).toBeNull();
    expect((await ok(null, ACTIVITIES[1].id)).note).toBeNull();
    expect((await ok("x".repeat(500), ACTIVITIES[2].id)).note).toHaveLength(200);
    const hostile = await ok("<img src=x onerror=alert(1)>", ACTIVITIES[3].id);
    expect(hostile.note).toBe("<img src=x onerror=alert(1)>"); // stored as text, escaped by the UI
    expect(hostile.title).toBe(ACTIVITIES[3].title);
    // There is no title argument at all.
    const extra = await c.friend.rpc("suggest_activity", { p_trip: c.tripId, p_activity_id: ACTIVITIES[4].id, p_note: null, p_title: "Hacked" });
    expect(extra.error).not.toBeNull();
    const { data } = await c.org.from("proposals").select("title, activity_id").eq("trip_id", c.tripId);
    for (const p of data!) expect(p.title).toBe(byId(p.activity_id).title);
  });

  it("allows one live suggestion per activity and a new one after a rejection", async () => {
    const c = await setup();
    const first = await suggest(c.friend, c, PER_PERSON);
    expect(first.error).toBeNull();
    for (const who of [c.friend, c.org]) expect((await suggest(who, c, PER_PERSON)).error?.message).toContain("already suggested");
    // Confirmed still counts as live.
    expect((await c.org.rpc("decide_proposal", { p_proposal: first.data, p_status: "confirmed" })).error).toBeNull();
    expect((await suggest(c.org, c, PER_PERSON)).error?.message).toContain("already suggested");
    expect((await c.org.rpc("decide_proposal", { p_proposal: first.data, p_status: "rejected" })).error).toBeNull();
    const again = await suggest(c.org, c, PER_PERSON);
    expect(again.error).toBeNull();
    // The rejected one cannot be reopened while a live twin exists (the index is the backstop).
    const reopen = await c.org.rpc("decide_proposal", { p_proposal: first.data, p_status: "proposed" });
    expect(reopen.error).not.toBeNull();
    expect(reopen.error?.message).toContain("proposals_trip_activity_idx");
    // A different trip is independent.
    const other = await setup();
    expect((await suggest(other.friend, other, PER_PERSON)).error).toBeNull();
  });

  it("shares the proposal caps with propose_place", async () => {
    const c = await setup();
    for (let i = 0; i < 30; i++) {
      const r = await c.friend.rpc("propose_place", { p_trip: c.tripId, p_kind: "place", p_title: `Spot ${i}`, p_url: null, p_note: null });
      expect(r.error, String(i)).toBeNull();
    }
    expect((await suggest(c.friend, c, PER_PERSON)).error?.message).toContain("too many proposals");
    expect((await suggest(c.org, c, PER_PERSON)).error).toBeNull(); // someone else still can
    // Rejected ideas stop counting.
    const { data } = await c.friend.from("proposals").select("id").eq("trip_id", c.tripId).eq("proposed_by", c.friendMember).limit(1);
    expect((await c.org.rpc("decide_proposal", { p_proposal: data![0].id, p_status: "rejected" })).error).toBeNull();
    expect((await suggest(c.friend, c, OTHER)).error).toBeNull();
  });
});

describe("add_activity_to_trip", () => {
  it("is for the organizer only", async () => {
    const c = await setup();
    const before = await snapshot(c);
    expect((await add(c.friend, c, PER_PERSON, D1)).error?.message).toContain("only the organizer");
    expect((await add(c.stranger, c, PER_PERSON)).error?.message).toContain("not a member");
    expect((await add(visitor(), c, PER_PERSON)).error).not.toBeNull();
    expect((await c.friend.rpc("add_activity_to_trip", { p_trip: NIL, p_activity_id: PER_PERSON })).error?.message).toContain("not a member");
    expect(await snapshot(c)).toBe(before);
    // Members have no direct write path either.
    const direct = await c.friend.from("budget_items").insert({ trip_id: c.tripId, category: "activities", title: "x", amount_minor: 1, pricing_unit: "per_person", created_by: c.friendMember });
    expect(direct.error).not.toBeNull();
  });

  it("rejects an unknown activity, a bad time, a closed trip and does nothing", async () => {
    const c = await setup();
    const before = await snapshot(c);
    expect((await add(c.org, c, "made-up")).error?.message).toContain("not in the catalog");
    expect((await c.org.rpc("add_activity_to_trip", { p_trip: c.tripId, p_activity_id: null })).error).not.toBeNull();
    for (const t of ["25:00", "9:00", "09:60", "nine", "09:00:00", "09:00 "]) {
      expect((await add(c.org, c, PER_PERSON, D1, t)).error?.message, t).toContain("HH:MM");
    }
    expect(await snapshot(c)).toBe(before);
    for (const status of ["completed", "cancelled"]) {
      const d = await setup();
      expect((await d.org.from("trips").update({ status }).eq("id", d.tripId)).error).toBeNull();
      expect((await add(d.org, d, PER_PERSON)).error?.message, status).toContain("this trip is closed");
    }
  });

  it("adds a per-person activity to the budget so the total grows by price times the group", async () => {
    const c = await setup(); // group_size 6, 2 members: the headcount is 6
    const before = await plannedTotal(c);
    const r = await add(c.org, c, PER_PERSON);
    expect(r.error).toBeNull();
    expect(r.data).toEqual({ budget_item_id: expect.any(String), itinerary_item_id: null, free: false });
    const item = (await c.org.from("budget_items").select("*").eq("id", r.data.budget_item_id).single()).data!;
    expect(item).toMatchObject({
      category: "activities",
      title: `Activity: ${byId(PER_PERSON).title}`,
      pricing_unit: "per_person",
      source: "sample",
      confidence: "sample",
      activity_id: PER_PERSON,
      member_id: null,
      created_by: c.orgMember,
      settled_by_expense_id: null,
      plan_proposal_id: null,
    });
    expect(Number(item.amount_minor)).toBe(byId(PER_PERSON).priceMinor);
    expect((await plannedTotal(c)) - before).toBe(byId(PER_PERSON).priceMinor * 6);
    expect((await tables(c)).items).toHaveLength(0);
  });

  it("adds a per-group activity at its price, whatever the group size", async () => {
    const c = await setup();
    const before = await plannedTotal(c);
    const r = await add(c.org, c, PER_GROUP);
    expect(r.error).toBeNull();
    const item = (await c.org.from("budget_items").select("amount_minor, pricing_unit").eq("id", r.data.budget_item_id).single()).data!;
    expect(item.pricing_unit).toBe("per_group");
    expect(Number(item.amount_minor)).toBe(byId(PER_GROUP).priceMinor);
    expect((await plannedTotal(c)) - before).toBe(byId(PER_GROUP).priceMinor);
  });

  it("adds a free activity with no budget line and says so", async () => {
    const c = await setup();
    const none = await add(c.org, c, FREE);
    expect(none.error).toBeNull();
    expect(none.data).toEqual({ budget_item_id: null, itinerary_item_id: null, free: true });
    const t = await tables(c);
    expect(t.budget).toHaveLength(0);
    expect(t.items).toHaveLength(0);
    const day = await add(c.org, c, FREE, D2, "16:30");
    expect(day.error).toBeNull();
    expect(day.data).toEqual({ budget_item_id: null, itinerary_item_id: expect.any(String), free: true });
    expect((await tables(c)).budget).toHaveLength(0);
  });

  it("puts it on a day as a hand-added itinerary item", async () => {
    const c = await setup();
    const r = await add(c.org, c, PER_PERSON, D2, "09:30");
    expect(r.error).toBeNull();
    const row = (await c.friend.from("itinerary_items").select("*").eq("id", r.data.itinerary_item_id).single()).data!;
    expect(row).toMatchObject({
      day: D2,
      title: byId(PER_PERSON).title,
      note: "Added from Explore (sample estimate)",
      activity_id: PER_PERSON,
      plan_proposal_id: null,
      confirmed: false,
      added_by: c.orgMember,
      url: null,
    });
    expect(String(row.start_time).slice(0, 5)).toBe("09:30");
    expect(r.data.budget_item_id).toEqual(expect.any(String));
    const noTime = await add(c.org, c, "lisbon-old-town-walk", D1);
    expect(noTime.error).toBeNull();
    expect((await c.org.from("itinerary_items").select("start_time").eq("id", noTime.data.itinerary_item_id).single()).data!.start_time).toBeNull();
  });

  it("rejects a day outside the locked dates, or before they are locked, and creates nothing", async () => {
    const c = await setup();
    const before = await snapshot(c);
    for (const day of ["2027-04-30", "2027-05-05", "1999-01-01"]) {
      expect((await add(c.org, c, PER_PERSON, day, "10:00")).error?.message, day).toContain("outside the trip dates");
    }
    expect(await snapshot(c)).toBe(before); // atomic: no budget line either
    const open = await setup({ lock: false });
    const openBefore = await snapshot(open);
    expect((await add(open.org, open, PER_PERSON, D1)).error?.message).toContain("opens once the dates are locked");
    expect(await snapshot(open)).toBe(openBefore);
    // Without a day it still works before the dates are locked.
    expect((await add(open.org, open, PER_PERSON)).error).toBeNull();
  });

  it("refuses to add the same activity twice", async () => {
    const c = await setup();
    expect((await add(c.org, c, PER_PERSON)).error).toBeNull();
    const before = await snapshot(c);
    expect((await add(c.org, c, PER_PERSON)).error?.message).toContain("already in this trip");
    expect((await add(c.org, c, PER_PERSON, D1)).error?.message).toContain("already in this trip");
    expect(await snapshot(c)).toBe(before);
    // A free one is guarded by the itinerary item.
    expect((await add(c.org, c, FREE, D1)).error).toBeNull();
    expect((await add(c.org, c, FREE, D2)).error?.message).toContain("already in this trip");
    // Removing the budget line makes room again.
    const { data } = await c.org.from("budget_items").select("id").eq("trip_id", c.tripId).eq("activity_id", PER_PERSON).single();
    expect((await c.org.rpc("delete_budget_item", { p_item: data!.id })).error).toBeNull();
    expect((await add(c.org, c, PER_PERSON)).error).toBeNull();
  });

  it("refuses an activity that is already in a planner itinerary (no double counting)", async () => {
    const c = await setup();
    const input: PlannerInput = {
      budgetMinor: 400000, budgetMode: "total", people: 4, departureCity: "Chicago", departureRegion: "north_america",
      destinationMode: "known", destinationId: "lisbon", nights: 3, startDate: null, interests: ["food", "culture"],
      style: "balanced", accommodation: "hotel", includeFlights: true, dietary: [], accessibility: [],
    };
    const plan: TripPlan = generatePlans(input).plans[1];
    const saved = await c.org.rpc("save_plan_proposals", { p_trip: c.tripId, p_preferences: null, p_plans: [plan] });
    expect(saved.error).toBeNull();
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: (saved.data as string[])[0] })).error).toBeNull();
    const planned = (await tables(c)).items.filter((i) => i.activity_id && byIdOrNull(i.activity_id));
    expect(planned.length).toBeGreaterThan(0);
    const before = await snapshot(c);
    for (const i of planned) {
      expect((await add(c.org, c, i.activity_id as string, D1)).error?.message, i.activity_id).toContain("already in this trip");
    }
    expect(await snapshot(c)).toBe(before);
  });

  it("rejects trips that are not in US dollars", async () => {
    const c = await setup();
    expect((await c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "EUR" })).error).toBeNull();
    const before = await snapshot(c);
    expect((await add(c.org, c, PER_PERSON, D1)).error?.message).toContain("us dollars");
    expect(await snapshot(c)).toBe(before);
  });

  it("respects the budget and itinerary caps, creating nothing when one is hit", async () => {
    const c = await setup();
    for (let i = 0; i < 60; i++) {
      const r = await c.org.rpc("add_budget_item", { p_trip: c.tripId, p_category: "other", p_title: `Cost ${i}`, p_amount_minor: 100, p_pricing_unit: "per_group", p_member_id: null });
      expect(r.error, String(i)).toBeNull();
    }
    const before = await snapshot(c);
    expect((await add(c.org, c, PER_PERSON, D1)).error?.message).toContain("most planned costs");
    expect(await snapshot(c)).toBe(before);
    // A free activity needs no budget line, so the budget cap does not apply to it.
    expect((await add(c.org, c, FREE, D1)).error).toBeNull();

    const d = await setup();
    for (let i = 0; i < 40; i++) {
      const r = await d.org.rpc("add_itinerary_item", { p_trip: d.tripId, p_day: D1, p_title: `Stop ${i}`, p_start_time: null, p_note: null, p_url: null });
      expect(r.error, String(i)).toBeNull();
    }
    const dayBefore = await snapshot(d);
    expect((await add(d.org, d, PER_PERSON, D1)).error?.message).toContain("this day is full");
    expect(await snapshot(d)).toBe(dayBefore); // the budget line was rolled back too
    expect((await add(d.org, d, PER_PERSON, D2)).error).toBeNull();
  });

  it("keeps the link when the estimate is edited, and lets it be removed with the existing delete", async () => {
    const c = await setup();
    const r = await add(c.org, c, PER_PERSON);
    const id = r.data.budget_item_id as string;
    expect((await c.org.rpc("update_budget_item", { p_item: id, p_category: "activities", p_title: "Activity: Pastry walk (our version)", p_amount_minor: 4200, p_pricing_unit: "per_person", p_member_id: null })).error).toBeNull();
    const row = (await c.org.from("budget_items").select("activity_id, source, amount_minor").eq("id", id).single()).data!;
    expect(row.activity_id).toBe(PER_PERSON);
    expect(row.source).toBe("sample");
    expect(Number(row.amount_minor)).toBe(4200);
    expect((await add(c.org, c, PER_PERSON)).error?.message).toContain("already in this trip");
    expect((await c.org.rpc("delete_budget_item", { p_item: id })).error).toBeNull();
    expect((await tables(c)).budget).toHaveLength(0);
  });

  it("leaves an added item alone in the M2B day controls (hand-added and fixed)", async () => {
    const c = await setup();
    const input: PlannerInput = {
      budgetMinor: 400000, budgetMode: "total", people: 4, departureCity: "Chicago", departureRegion: "north_america",
      destinationMode: "known", destinationId: "lisbon", nights: 3, startDate: null, interests: ["food", "culture"],
      style: "balanced", accommodation: "hotel", includeFlights: true, dietary: [], accessibility: [],
    };
    const saved = await c.org.rpc("save_plan_proposals", { p_trip: c.tripId, p_preferences: null, p_plans: [generatePlans(input).plans[1]] });
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: (saved.data as string[])[0] })).error).toBeNull();
    const used = new Set((await tables(c)).items.map((i) => i.activity_id));
    const fresh = ACTIVITIES.find((a) => a.destinationId === "lisbon" && !used.has(a.id) && a.priceMinor > 0)!;
    const r = await add(c.org, c, fresh.id, D1, "10:00");
    expect(r.error).toBeNull();
    const addedId = r.data.itinerary_item_id as string;

    // The server refuses to remove or replace it.
    const attempt = await c.org.rpc("apply_itinerary_day_change", { p_trip: c.tripId, p_day: D1, p_remove: [addedId], p_add: [], p_activities_delta_minor: 0 });
    expect(attempt.error?.message).toContain("only planner items on this day that are not confirmed");
    expect((await c.org.from("itinerary_items").select("id").eq("id", addedId).single()).data).not.toBeNull();

    // The client logic marks it not adjustable, so "suggest a new day" never touches it.
    const rows = (await tables(c)).items.filter((i) => i.day === D1);
    const dayItems: DayItem[] = rows.map((i) => ({
      id: i.id as string,
      title: i.title as string,
      startTime: i.start_time ? String(i.start_time).slice(0, 5) : null,
      activityId: (i.activity_id as string | null) ?? null,
      adjustable: i.plan_proposal_id !== null && !i.confirmed,
      confirmed: !!i.confirmed,
    }));
    const change = suggestNewDay({
      destinationId: "lisbon", people: 4, day: D1, dayIndex: 1, items: dayItems,
      usedActivityIds: [...used, fresh.id].filter((x): x is string => !!x),
      filters: { stepFree: false, limitedWalking: false },
    });
    expect(change.remove.map((i) => i.id)).not.toContain(addedId);
    expect(change.add.map((a) => a.activityId)).not.toContain(fresh.id);
  });
});

function byIdOrNull(id: string) {
  return ACTIVITIES.find((a) => a.id === id) ?? null;
}
