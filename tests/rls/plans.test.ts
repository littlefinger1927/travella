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
if (!dockerAvailable) console.warn(`Skipping direct SQL checks: Docker container "${container}" is not running.`);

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
  dietary: ["vegetarian"],
  accessibility: [],
};
const plansFor = (over: Partial<PlannerInput> = {}): TripPlan[] => generatePlans({ ...prefs, ...over }).plans;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

type Ctx = { org: SupabaseClient; friend: SupabaseClient; third: SupabaseClient; stranger: SupabaseClient; tripId: string; inviteCode: string; orgMember: string; friendMember: string };

async function setup(opts: { lock?: boolean; size?: number } = {}): Promise<Ctx> {
  const org = await guest();
  const trip = await createTrip(org, "Plans trip", "Organizer", opts.size ?? 6);
  const friend = await guest();
  expect((await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" })).error).toBeNull();
  const third = await guest();
  expect((await third.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Mia" })).error).toBeNull();
  const stranger = await guest();
  if (opts.lock) expect((await org.rpc("lock_dates", { p_trip: trip.id, p_start: "2027-05-01", p_end: "2027-05-04" })).error).toBeNull();
  const { data: members } = await org.from("members").select("id, display_name").eq("trip_id", trip.id);
  const row = (n: string) => members!.find((m) => m.display_name === n)!.id as string;
  return { org, friend, third, stranger, tripId: trip.id, inviteCode: trip.invite_code, orgMember: row("Organizer"), friendMember: row("Leo") };
}

const save = (c: SupabaseClient, tripId: string, plans: unknown, preferences: unknown = prefs) =>
  c.rpc("save_plan_proposals", { p_trip: tripId, p_preferences: preferences, p_plans: plans });

async function saveOne(c: Ctx, by: SupabaseClient = c.org, plan: TripPlan = plansFor()[1]): Promise<string> {
  const r = await save(by, c.tripId, [plan]);
  expect(r.error).toBeNull();
  return (r.data as string[])[0];
}

async function snapshot(c: Ctx) {
  const get = async (table: string) => (await c.org.from(table).select("*").eq("trip_id", c.tripId)).data ?? [];
  return JSON.stringify({
    expenses: await get("expenses"),
    items: await get("itinerary_items"),
    budget: await get("budget_items"),
    proposals: await get("proposals"),
    votes: await get("proposal_votes"),
  });
}

describe("access", () => {
  it("lets only members read, and only through the functions write", async () => {
    const c = await setup();
    const id = await saveOne(c);
    expect((await c.friend.from("plan_proposals").select("id")).data).toHaveLength(1);
    expect((await c.stranger.from("plan_proposals").select("id")).data ?? []).toEqual([]);
    expect((await c.stranger.from("trip_preferences").select("id")).data ?? []).toEqual([]);
    expect((await c.friend.from("trip_preferences").select("id")).data).toHaveLength(1);
    expect((await save(c.stranger, c.tripId, [plansFor()[0]])).error).not.toBeNull();
    expect((await c.stranger.rpc("dismiss_plan_proposal", { p_proposal: id })).error).not.toBeNull();
    expect((await c.stranger.rpc("apply_plan_proposal", { p_proposal: id })).error).not.toBeNull();
    // No direct writes for clients.
    expect((await c.org.from("plan_proposals").update({ status: "applied" }).eq("id", id)).error ?? { ok: 1 }).toBeTruthy();
    expect((await c.org.from("plan_proposals").select("status").eq("id", id).single()).data?.status).toBe("proposed");
    expect((await c.org.from("plan_proposals").insert({ trip_id: c.tripId, title: "x", destination: "y", payload: {}, total_minor: 1, created_by: c.orgMember })).error).not.toBeNull();
    expect((await c.org.from("plan_proposals").delete().eq("id", id)).error ?? { ok: 1 }).toBeTruthy();
    expect((await c.org.from("plan_proposals").select("id").eq("id", id)).data).toHaveLength(1);
  });

  it("does not let anon execute any of the functions", async () => {
    const c = await setup();
    const id = await saveOne(c);
    const anon = visitor();
    expect((await save(anon, c.tripId, [plansFor()[0]])).error).not.toBeNull();
    expect((await anon.rpc("dismiss_plan_proposal", { p_proposal: id })).error).not.toBeNull();
    expect((await anon.rpc("apply_plan_proposal", { p_proposal: id })).error).not.toBeNull();
  });
});

describe("save_plan_proposals validation", () => {
  it("accepts one to three real plans and stores them untouched", async () => {
    const c = await setup();
    const plans = plansFor();
    expect(plans).toHaveLength(3);
    const r = await save(c.friend, c.tripId, plans);
    expect(r.error).toBeNull();
    expect(r.data).toHaveLength(3);
    const { data } = await c.org.from("plan_proposals").select("title, destination, total_minor, status, payload").eq("trip_id", c.tripId).order("total_minor");
    expect(data).toHaveLength(3);
    for (const row of data!) {
      expect(row.status).toBe("proposed");
      expect(row.payload.priceConfidence).toBe("sample");
      expect(row.payload.currency).toBe("USD");
    }
    expect(data!.map((d) => Number(d.total_minor)).sort()).toEqual(plans.map((p) => p.totalMinor).sort());
  });

  it("rejects bad shapes with friendly check errors", async () => {
    const c = await setup();
    const good = plansFor()[0];
    const bad: [string, unknown][] = [
      ["not an array", good],
      ["null", null],
      ["empty array", []],
      ["four plans", [good, good, good, good]],
      ["a string inside", ["x"]],
      ["empty title", [{ ...clone(good), title: "  " }]],
      ["long title", [{ ...clone(good), title: "x".repeat(121) }]],
      ["no destination", [{ ...clone(good), destination: "" }]],
      ["wrong currency", [{ ...clone(good), currency: "EUR" }]],
      ["verified prices", [{ ...clone(good), priceConfidence: "verified" }]],
      ["fractional total", [{ ...clone(good), totalMinor: 1.5 }]],
      ["negative total", [{ ...clone(good), totalMinor: -1 }]],
      ["huge total", [{ ...clone(good), totalMinor: 1e13 }]],
      ["string total", [{ ...clone(good), totalMinor: "100" }]],
      ["breakdown does not add up", [{ ...clone(good), budgetBreakdown: { ...good.budgetBreakdown, food: good.budgetBreakdown.food + 1 } }]],
      ["breakdown missing a category", [{ ...clone(good), budgetBreakdown: { flights: 1 } }]],
      ["itinerary not an array", [{ ...clone(good), itinerary: "none" }]],
      ["401 itinerary items", [{ ...clone(good), itinerary: Array.from({ length: 401 }, () => good.itinerary[0]) }]],
      ["item without a title", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], title: "" }] }]],
      ["item with a negative price", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], priceMinor: -5 }] }]],
      ["item with a huge price", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], priceMinor: 1e12 }] }]],
      ["oversize once rebuilt", [{ ...clone(good), itinerary: Array.from({ length: 400 }, () => ({ ...good.itinerary[1], title: "t".repeat(120), note: "n".repeat(500) })) }]],
      ["nights 0", [{ ...clone(good), nights: 0 }]],
      ["nights 61", [{ ...clone(good), nights: 61 }]],
      ["people 201", [{ ...clone(good), people: 201 }]],
      ["fractional people", [{ ...clone(good), people: 2.5 }]],
      ["bad budget mode", [{ ...clone(good), budgetMode: "weekly" }]],
      ["fitsBudget as text", [{ ...clone(good), fitsBudget: "yes" }]],
      ["negative over budget", [{ ...clone(good), overBudgetMinor: -1 }]],
      ["huge per person", [{ ...clone(good), perPersonMinor: 1e13 }]],
      ["bad style", [{ ...clone(good), style: "lavish" }]],
      ["bad variant", [{ ...clone(good), variant: "wild" }]],
      ["start date that is not real", [{ ...clone(good), startDate: "2027-02-31" }]],
      ["start date in 1999", [{ ...clone(good), startDate: "1999-12-31" }]],
      ["start date in 2101", [{ ...clone(good), startDate: "2101-01-01" }]],
      ["summary as number", [{ ...clone(good), summary: 5 }]],
      ["title with a control character", [{ ...clone(good), title: "a\u0007b" }]],
      ["breakdown with an eighth key", [{ ...clone(good), budgetBreakdown: { ...good.budgetBreakdown, extra: 0 } }]],
      ["21 assumptions", [{ ...clone(good), assumptions: Array.from({ length: 21 }, () => "a") }]],
      ["a 301 character note", [{ ...clone(good), notes: ["n".repeat(301)] }]],
      ["assumptions with a non-string", [{ ...clone(good), assumptions: [1] }]],
      ["item day not a real date", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], day: "2027-13-01" }] }]],
      ["item day in 1999", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], day: "1999-05-01" }] }]],
      ["item day as number", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], day: 20270501 }] }]],
      ["item time 25:00", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], startTime: "25:00" }] }]],
      ["item dayIndex 0", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], dayIndex: 0 }] }]],
      ["item dayIndex 62", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], dayIndex: 62 }] }]],
      ["item kind unknown", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], kind: "booking" }] }]],
      ["item pricing unit unknown", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], pricingUnit: "per_night" }] }]],
      ["item note 501 characters", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], note: "n".repeat(501) }] }]],
      ["item activityId 61 characters", [{ ...clone(good), itinerary: [{ ...good.itinerary[0], activityId: "a".repeat(61) }] }]],
      ["item that is not an object", [{ ...clone(good), itinerary: ["x"] }]],
    ];
    for (const [name, plans] of bad) {
      const r = await save(c.org, c.tripId, plans);
      expect(r.error, name).not.toBeNull();
    }
    expect((await c.org.from("plan_proposals").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
    const friendly = await save(c.org, c.tripId, [{ ...clone(good), currency: "EUR" }]);
    expect(friendly.error?.message).toContain("that plan is not valid");
  });

  it("caps rows per member at 12 whatever their status, so save-dismiss-save cannot grow forever", async () => {
    const c = await setup();
    const plans = plansFor();
    for (let i = 0; i < 4; i++) expect((await save(c.friend, c.tripId, plans)).error).toBeNull(); // 12 rows
    const over = await save(c.friend, c.tripId, [plans[0]]);
    expect(over.error?.message).toContain("saved the most plans you can");
    // Dismissing frees nothing: the row stays so the cap holds.
    const { data } = await c.friend.from("plan_proposals").select("id").eq("trip_id", c.tripId);
    expect(data).toHaveLength(12);
    for (const row of data!.slice(0, 3)) expect((await c.friend.rpc("dismiss_plan_proposal", { p_proposal: row.id })).error).toBeNull();
    expect((await save(c.friend, c.tripId, [plans[0]])).error?.message).toContain("saved the most plans you can");
    expect((await c.friend.from("plan_proposals").select("id").eq("trip_id", c.tripId)).data).toHaveLength(12);
  });

  it("counts only proposed and applied plans towards the trip's 30, and keeps 6 for the organizer", async () => {
    const c = await setup();
    const plans = plansFor();
    // Two members fill their 12 each: 24 live plans. Members are now stopped by the reserve.
    for (let i = 0; i < 4; i++) expect((await save(c.friend, c.tripId, plans)).error).toBeNull();
    for (let i = 0; i < 4; i++) expect((await save(c.third, c.tripId, plans)).error).toBeNull();
    const fourth = await guest();
    expect((await fourth.rpc("join_trip", { p_code: c.inviteCode, p_display_name: "Zed" })).error).toBeNull();
    const blocked = await save(fourth, c.tripId, [plans[0]]);
    expect(blocked.error?.message).toContain("most plans it can hold for members (24)");
    // A member cannot lock the organizer out: the organizer still has the reserved 6.
    for (let i = 0; i < 2; i++) expect((await save(c.org, c.tripId, plans)).error).toBeNull();
    expect((await c.org.from("plan_proposals").select("id").eq("trip_id", c.tripId)).data).toHaveLength(30);
    expect((await save(c.org, c.tripId, [plans[0]])).error?.message).toContain("most plans it can hold (30)");
  });

  it("does not count dismissed stubs towards the trip total, so they cannot lock anyone out", async () => {
    const c = await setup();
    const plans = plansFor();
    // The friend saves and dismisses 12 times: 12 stubs, 0 live plans.
    for (let i = 0; i < 4; i++) {
      const r = await save(c.friend, c.tripId, plans);
      expect(r.error).toBeNull();
      for (const id of r.data as string[]) expect((await c.friend.rpc("dismiss_plan_proposal", { p_proposal: id })).error).toBeNull();
    }
    // The friend is stopped by their own per-member cap, not the trip's total.
    expect((await save(c.friend, c.tripId, [plans[0]])).error?.message).toContain("saved the most plans you can");
    // Everyone else still has the full live allowance: third 12 + organizer 6 + ... all succeed.
    for (let i = 0; i < 4; i++) expect((await save(c.third, c.tripId, plans)).error).toBeNull();
    for (let i = 0; i < 2; i++) expect((await save(c.org, c.tripId, plans)).error).toBeNull();
    const live = await c.org.from("plan_proposals").select("id").eq("trip_id", c.tripId).eq("status", "proposed");
    expect(live.data).toHaveLength(18);
  });

  it("clears a dismissed plan's payload but keeps the row", async () => {
    const c = await setup();
    const id = await saveOne(c);
    expect((await c.org.rpc("dismiss_plan_proposal", { p_proposal: id })).error).toBeNull();
    const { data } = await c.org.from("plan_proposals").select("status, payload, title, total_minor").eq("id", id).single();
    expect(data!.status).toBe("dismissed");
    expect(data!.payload).toEqual({});
    expect(data!.title.length).toBeGreaterThan(0);
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: id })).error?.message).toContain("already been applied or dismissed");
  });

  it("refuses on a cancelled or completed trip", async () => {
    for (const status of ["cancelled", "completed"]) {
      const c = await setup();
      expect((await c.org.from("trips").update({ status }).eq("id", c.tripId)).error).toBeNull();
      const r = await save(c.org, c.tripId, [plansFor()[0]]);
      expect(r.error?.message, status).toContain("this trip is closed");
    }
  });
});

describe("rebuilt, whitelisted storage", () => {
  it("stores a rebuilt object: unknown keys are dropped, known ones are normalized", async () => {
    const c = await setup();
    const good = clone(plansFor()[1]);
    const dirty = {
      ...good,
      padding: "a".repeat(50000),
      evil: { nested: true },
      title: "  Lisbon: Balanced  ",
      itinerary: good.itinerary.map((i) => ({ ...i, bookingUrl: "https://example.com", rating: 5, category: "food" })),
    };
    const r = await save(c.org, c.tripId, [dirty]);
    expect(r.error).toBeNull();
    const { data } = await c.org.from("plan_proposals").select("title, payload").eq("trip_id", c.tripId).single();
    expect(data!.title).toBe("Lisbon: Balanced");
    expect(data!.payload.title).toBe("Lisbon: Balanced");
    expect(Object.keys(data!.payload).sort()).toEqual(
      ["assumptions", "budgetBreakdown", "budgetMinor", "budgetMode", "budgetTotalMinor", "budgetUsedPercent", "currency", "destination", "destinationId", "fitsBudget", "itinerary", "nights", "notes", "overBudgetMinor", "people", "perPersonMinor", "priceConfidence", "startDate", "style", "summary", "title", "totalMinor", "variant"].sort(),
    );
    for (const item of data!.payload.itinerary) {
      expect(Object.keys(item).sort()).toEqual(["activityId", "day", "dayIndex", "kind", "note", "priceMinor", "pricingUnit", "startTime", "title"]);
    }
    expect(data!.payload.id).toBeUndefined();
    const text = JSON.stringify(data!.payload);
    expect(text).not.toContain(good.id);
    expect(text).not.toContain("evil");
    expect(text).not.toContain("example.com");
    expect(text).not.toContain("padding");
    // A genuine plan survives untouched, apart from the keys the screen never reads.
    expect(data!.payload.itinerary).toHaveLength(good.itinerary.length);
    expect(data!.payload.budgetBreakdown).toEqual(good.budgetBreakdown);
  });

  it("accepts real plans for every destination and variant, within the size limit", async () => {
    const c = await setup();
    for (const destinationId of ["bali", "mexico-city", "cape-town", "lisbon", "tokyo", "reykjavik"]) {
      const plans = plansFor({ destinationId, nights: 21, dietary: ["vegetarian", "vegan", "halal", "kosher", "gluten_free", "allergies"], accessibility: ["step_free", "limited_walking", "visual", "hearing"], interests: [] });
      for (const plan of plans) expect((await save(c.org, c.tripId, [plan])).error, `${destinationId} ${plan.title}`).toBeNull();
      await c.org.rpc("purge_dismissed_plans", { p_trip: c.tripId });
      const { data } = await c.org.from("plan_proposals").select("id").eq("trip_id", c.tripId);
      for (const row of data!) await c.org.rpc("dismiss_plan_proposal", { p_proposal: row.id });
      await c.org.rpc("purge_dismissed_plans", { p_trip: c.tripId });
    }
  });
});

describe("purge_dismissed_plans", () => {
  it("lets only the organizer hard-delete dismissed stubs, never live plans", async () => {
    const c = await setup();
    const keep = await saveOne(c, c.friend);
    const applied = await saveOne(c);
    const gone1 = await saveOne(c, c.friend);
    const gone2 = await saveOne(c, c.third);
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: applied })).error).toBeNull();
    for (const id of [gone1]) expect((await c.friend.rpc("dismiss_plan_proposal", { p_proposal: id })).error).toBeNull();
    expect((await c.third.rpc("dismiss_plan_proposal", { p_proposal: gone2 })).error).toBeNull();
    expect((await c.friend.rpc("purge_dismissed_plans", { p_trip: c.tripId })).error?.message).toContain("only the organizer can clear");
    expect((await c.stranger.rpc("purge_dismissed_plans", { p_trip: c.tripId })).error).not.toBeNull();
    expect((await visitor().rpc("purge_dismissed_plans", { p_trip: c.tripId })).error).not.toBeNull();
    const r = await c.org.rpc("purge_dismissed_plans", { p_trip: c.tripId });
    expect(r.error).toBeNull();
    expect(r.data).toBe(2);
    const { data } = await c.org.from("plan_proposals").select("id, status").eq("trip_id", c.tripId).order("created_at");
    expect(data!.map((d) => d.id).sort()).toEqual([keep, applied].sort());
    expect((await c.org.rpc("purge_dismissed_plans", { p_trip: c.tripId })).data).toBe(0);
  });

  it("gives a member their room back and refuses on a closed trip", async () => {
    const c = await setup();
    const plans = plansFor();
    for (let i = 0; i < 4; i++) {
      const r = await save(c.friend, c.tripId, plans);
      for (const id of r.data as string[]) await c.friend.rpc("dismiss_plan_proposal", { p_proposal: id });
    }
    expect((await save(c.friend, c.tripId, [plans[0]])).error?.message).toContain("saved the most plans you can");
    expect((await c.org.rpc("purge_dismissed_plans", { p_trip: c.tripId })).data).toBe(12);
    expect((await save(c.friend, c.tripId, [plans[0]])).error).toBeNull();
    expect((await c.org.from("trips").update({ status: "cancelled" }).eq("id", c.tripId)).error).toBeNull();
    expect((await c.org.rpc("purge_dismissed_plans", { p_trip: c.tripId })).error?.message).toContain("this trip is closed");
  });
});

describe("preferences", () => {
  it("never stores the free-text departure city", async () => {
    const c = await setup();
    await saveOne(c);
    const { data } = await c.org.from("trip_preferences").select("payload").eq("trip_id", c.tripId).single();
    expect(data!.payload.departureCity).toBeUndefined();
    expect(JSON.stringify(data!.payload)).not.toContain("Chicago");
    expect(data!.payload.budgetMinor).toBe(400000);
  });

  it("never stores dietary or access answers, or anything else the plan does not need", async () => {
    const c = await setup();
    const sensitive = { ...prefs, dietary: ["halal", "kosher", "allergies", "gluten_free"], accessibility: ["step_free", "limited_walking", "visual", "hearing"], notes: "diabetic", extra: { x: 1 } };
    expect((await save(c.org, c.tripId, [plansFor()[0]], sensitive)).error).toBeNull();
    const { data } = await c.org.from("trip_preferences").select("payload").eq("trip_id", c.tripId).single();
    expect(Object.keys(data!.payload).sort()).toEqual(
      ["accommodation", "budgetMinor", "budgetMode", "destinationId", "destinationMode", "includeFlights", "interests", "nights", "people", "startDate", "style"].sort(),
    );
    const text = JSON.stringify(data!.payload);
    for (const word of ["halal", "kosher", "allerg", "gluten", "step_free", "limited_walking", "visual", "hearing", "diabetic", "Chicago", "dietary", "accessibility"]) {
      expect(text, word).not.toContain(word);
    }
  });

  it("lets a member create them only when none exist, and only the organizer overwrite them", async () => {
    const c = await setup();
    await saveOne(c, c.friend);
    const read = async () => (await c.org.from("trip_preferences").select("payload").eq("trip_id", c.tripId).single()).data!.payload;
    expect((await read()).budgetMinor).toBe(400000);
    // A member's later answers are ignored (kept as they were); the save itself still works.
    expect((await save(c.third, c.tripId, [plansFor()[0]], { ...prefs, budgetMinor: 999 })).error).toBeNull();
    expect((await read()).budgetMinor).toBe(400000);
    expect((await save(c.org, c.tripId, [plansFor()[0]], { ...prefs, budgetMinor: 123456 })).error).toBeNull();
    expect((await read()).budgetMinor).toBe(123456);
    expect((await c.org.from("trip_preferences").select("id").eq("trip_id", c.tripId)).data).toHaveLength(1);
  });

  it("rejects malformed answers and accepts none at all", async () => {
    const c = await setup();
    expect((await save(c.org, c.tripId, [plansFor()[0]], { budgetMinor: 0, budgetMode: "total" })).error).not.toBeNull();
    expect((await save(c.org, c.tripId, [plansFor()[0]], { budgetMinor: 5, budgetMode: "weekly" })).error).not.toBeNull();
    expect((await save(c.org, c.tripId, [plansFor()[0]], "text")).error).not.toBeNull();
    expect((await save(c.org, c.tripId, [plansFor()[0]], null)).error).toBeNull();
    expect((await c.org.from("trip_preferences").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });
});

describe("dismiss_plan_proposal", () => {
  it("lets the organizer or the creator dismiss, only while proposed", async () => {
    const c = await setup();
    const mine = await saveOne(c, c.friend);
    expect((await c.third.rpc("dismiss_plan_proposal", { p_proposal: mine })).error?.message).toContain("only the organizer or the person");
    expect((await c.friend.rpc("dismiss_plan_proposal", { p_proposal: mine })).error).toBeNull();
    expect((await c.org.rpc("dismiss_plan_proposal", { p_proposal: mine })).error?.message).toContain("has not been applied");
    const other = await saveOne(c, c.friend);
    expect((await c.org.rpc("dismiss_plan_proposal", { p_proposal: other })).error).toBeNull();
    const applied = await saveOne(c);
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: applied })).error).toBeNull();
    expect((await c.org.rpc("dismiss_plan_proposal", { p_proposal: applied })).error).not.toBeNull();
    expect((await c.org.from("plan_proposals").select("status").eq("id", applied).single()).data?.status).toBe("applied");
  });
});

describe("apply_plan_proposal", () => {
  it("is organizer only, and only while proposed", async () => {
    const c = await setup({ lock: true });
    const id = await saveOne(c, c.friend);
    expect((await c.friend.rpc("apply_plan_proposal", { p_proposal: id })).error?.message).toContain("only the organizer can apply");
    expect((await c.third.rpc("apply_plan_proposal", { p_proposal: id })).error).not.toBeNull();
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: id })).error).toBeNull();
    const again = await c.org.rpc("apply_plan_proposal", { p_proposal: id });
    expect(again.error?.message).toContain("already been applied or dismissed");
    const dismissed = await saveOne(c);
    await c.org.rpc("dismiss_plan_proposal", { p_proposal: dismissed });
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: dismissed })).error?.message).toContain("already been applied or dismissed");
    // Applying twice added the rows once.
    const { data } = await c.org.from("budget_items").select("id").eq("trip_id", c.tripId).eq("source", "planner");
    expect(data!.length).toBeGreaterThan(0);
    expect(data!.length).toBeLessThanOrEqual(6);
  });

  it("refuses a trip that is not in US dollars", async () => {
    const c = await setup({ lock: true });
    expect((await c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "EUR" })).error).toBeNull();
    const id = await saveOne(c);
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id, p_budget_minor: 400000, p_budget_mode: "total" });
    expect(r.error?.message).toContain("priced in US dollars");
    expect((await c.org.from("budget_items").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
    expect((await c.org.from("plan_proposals").select("status").eq("id", id).single()).data?.status).toBe("proposed");
  });

  it("adds planner estimates (never verified, labelled, traceable) and sets the budget only when there is none", async () => {
    const c = await setup({ lock: true });
    const plan = plansFor()[1];
    const id = await saveOne(c, c.friend, plan);
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id, p_budget_minor: 400000, p_budget_mode: "total" });
    expect(r.error).toBeNull();
    const nonZero = Object.entries(plan.budgetBreakdown).filter(([, v]) => v > 0);
    expect(r.data.budget_items_added).toBe(nonZero.length);
    const { data: items } = await c.org.from("budget_items").select("category, title, amount_minor, pricing_unit, source, confidence, plan_proposal_id, member_id").eq("trip_id", c.tripId);
    expect(items).toHaveLength(nonZero.length);
    for (const i of items!) {
      expect(i.source).toBe("planner");
      expect(i.confidence).toBe("estimate");
      expect(i.pricing_unit).toBe("per_group");
      expect(i.plan_proposal_id).toBe(id);
      expect(i.member_id).toBeNull();
      expect(i.title).toMatch(/^Planner estimate: [A-Z]/);
      expect(Number(i.amount_minor)).toBe(plan.budgetBreakdown[i.category as keyof typeof plan.budgetBreakdown]);
    }
    expect(items!.reduce((s, i) => s + Number(i.amount_minor), 0)).toBe(plan.totalMinor);
    const { data: trip } = await c.org.from("trips").select("budget_minor, budget_mode").eq("id", c.tripId).single();
    expect(Number(trip!.budget_minor)).toBe(400000);
    expect(trip!.budget_mode).toBe("total");
    expect(r.data.budget_set).toBe(true);
  });

  it("never lets a planted preference decide the budget", async () => {
    const c = await setup({ lock: true });
    // A member plants a huge budget as the saved answers before the organizer saves anything.
    expect((await save(c.friend, c.tripId, [plansFor()[0]], { ...prefs, budgetMinor: 999999999, budgetMode: "per_person" })).error).toBeNull();
    const id = await saveOne(c);
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: id })).error).toBeNull();
    expect((await c.org.from("trips").select("budget_minor").eq("id", c.tripId).single()).data?.budget_minor).toBeNull();
    const d = await setup({ lock: true });
    expect((await save(d.friend, d.tripId, [plansFor()[0]], { ...prefs, budgetMinor: 999999999, budgetMode: "per_person" })).error).toBeNull();
    const id2 = await saveOne(d);
    // Even the old-style "set the budget" intent has no effect without an explicit amount.
    expect((await d.org.rpc("apply_plan_proposal", { p_proposal: id2, p_budget_minor: null, p_budget_mode: "total" })).error).toBeNull();
    expect((await d.org.from("trips").select("budget_minor").eq("id", d.tripId).single()).data?.budget_minor).toBeNull();
  });

  it("sets the budget only from an explicit amount, and only when the trip has none", async () => {
    const c = await setup({ lock: true });
    const id = await saveOne(c);
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id, p_budget_minor: 123400, p_budget_mode: "per_person" });
    expect(r.error).toBeNull();
    expect(r.data.budget_set).toBe(true);
    const { data } = await c.org.from("trips").select("budget_minor, budget_mode").eq("id", c.tripId).single();
    expect(Number(data!.budget_minor)).toBe(123400);
    expect(data!.budget_mode).toBe("per_person");
    // A second plan with another amount does not overwrite it.
    const id2 = await saveOne(c);
    const r2 = await c.org.rpc("apply_plan_proposal", { p_proposal: id2, p_budget_minor: 55500, p_budget_mode: "total" });
    expect(r2.error).toBeNull();
    expect(r2.data.budget_set).toBe(false);
    expect(Number((await c.org.from("trips").select("budget_minor").eq("id", c.tripId).single()).data?.budget_minor)).toBe(123400);
  });

  it("rejects an invalid explicit amount or mode, applying nothing", async () => {
    const c = await setup({ lock: true });
    const id = await saveOne(c);
    const before = await snapshot(c);
    const bad: [number | null, string | null][] = [[0, "total"], [-5, "total"], [1e12 + 1, "total"], [100, "weekly"], [100, null]];
    for (const [amount, mode] of bad) {
      const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id, p_budget_minor: amount, p_budget_mode: mode });
      expect(r.error, `${amount} ${mode}`).not.toBeNull();
    }
    expect(await snapshot(c)).toBe(before);
    expect((await c.org.from("plan_proposals").select("status").eq("id", id).single()).data?.status).toBe("proposed");
    // A non-organizer cannot set a budget this way either.
    const r = await c.friend.rpc("apply_plan_proposal", { p_proposal: id, p_budget_minor: 100, p_budget_mode: "total" });
    expect(r.error?.message).toContain("only the organizer can apply");
    expect((await c.org.from("trips").select("budget_minor").eq("id", c.tripId).single()).data?.budget_minor).toBeNull();
  });

  it("never overwrites an existing budget, and leaves it alone unless asked", async () => {
    const c = await setup({ lock: true });
    expect((await c.org.rpc("set_trip_budget", { p_trip: c.tripId, p_amount: 777700, p_mode: "per_person" })).error).toBeNull();
    const id = await saveOne(c);
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: id, p_budget_minor: 400000, p_budget_mode: "total" })).error).toBeNull();
    const { data } = await c.org.from("trips").select("budget_minor, budget_mode").eq("id", c.tripId).single();
    expect(Number(data!.budget_minor)).toBe(777700);
    expect(data!.budget_mode).toBe("per_person");

    const d = await setup({ lock: true });
    const id2 = await saveOne(d);
    expect((await d.org.rpc("apply_plan_proposal", { p_proposal: id2 })).error).toBeNull();
    expect((await d.org.from("trips").select("budget_minor").eq("id", d.tripId).single()).data?.budget_minor).toBeNull();
  });

  it("adds itinerary items on locked days with the day's reminders in the note, and traces them", async () => {
    const c = await setup({ lock: true });
    const plan = plansFor()[1]; // 3 nights = 4 days = May 1 to May 4
    const id = await saveOne(c, c.org, plan);
    const candidates = plan.itinerary.filter((i) => i.kind === "activity" || i.kind === "free_time");
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ itinerary_items_added: candidates.length, itinerary_items_skipped: 0 });
    const { data: rows } = await c.org.from("itinerary_items").select("day, start_time, title, note, plan_proposal_id, added_by, activity_id, confirmed").eq("trip_id", c.tripId).order("day").order("start_time");
    expect(rows).toHaveLength(candidates.length);
    // The activity id travels with each item (null for free time); nothing starts confirmed.
    expect(rows!.map((x) => x.activity_id).filter((x) => x).sort()).toEqual(candidates.map((i) => i.activityId).filter((x): x is string => !!x).sort());
    expect(rows!.filter((x) => x.title === "Free time").every((x) => x.activity_id === null)).toBe(true);
    expect(rows!.every((x) => x.confirmed === false)).toBe(true);
    for (const row of rows!) {
      expect(row.plan_proposal_id).toBe(id);
      expect(row.added_by).toBe(c.orgMember);
      expect(row.day >= "2027-05-01" && row.day <= "2027-05-04").toBe(true);
    }
    // Only activities and free time became items; the note is the server's fixed template, never text from the plan.
    expect(rows!.some((x) => /^Arrive in/.test(x.title) || /^Head home/.test(x.title) || /^Food:/.test(x.title))).toBe(false);
    for (const row of rows!) expect(row.note).toBe('From the plan "Lisbon: Balanced" saved by Organizer (sample estimate)');
  });

  it("writes no free text from the plan: a hostile note, link or title suffix never reaches the itinerary", async () => {
    const c = await setup({ lock: true });
    const plan = clone(plansFor()[1]);
    plan.itinerary = plan.itinerary.map((i) => ({ ...i, note: "Click https://evil.example/pay now", activityId: "x" }));
    const id = await saveOne(c, c.org, plan);
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: id })).error).toBeNull();
    const { data: rows } = await c.org.from("itinerary_items").select("title, note, start_time").eq("trip_id", c.tripId);
    expect(rows!.length).toBeGreaterThan(0);
    for (const row of rows!) {
      expect(row.note).not.toContain("evil.example");
      expect(row.note).toMatch(/^From the plan "Lisbon: Balanced" saved by Organizer \(sample estimate\)$/);
    }
    const titles = plan.itinerary.filter((i) => i.kind === "activity" || i.kind === "free_time").map((i) => i.title).sort();
    expect(rows!.map((r) => r.title).sort()).toEqual(titles);
  });

  it("names the member who saved the plan, not the organizer who applied it", async () => {
    const c = await setup({ lock: true });
    const id = await saveOne(c, c.friend);
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: id })).error).toBeNull();
    const { data: rows } = await c.org.from("itinerary_items").select("note").eq("trip_id", c.tripId);
    for (const row of rows!) expect(row.note).toBe('From the plan "Lisbon: Balanced" saved by Leo (sample estimate)');
  });

  it("drops items outside the locked dates and counts them", async () => {
    const c = await setup({ lock: true });
    const plan = plansFor({ nights: 6 })[1]; // 7 days; only 4 fit
    const id = await saveOne(c, c.org, plan);
    const candidates = plan.itinerary.filter((i) => i.kind === "activity" || i.kind === "free_time");
    const inside = candidates.filter((i) => i.dayIndex <= 4).length;
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id });
    expect(r.error).toBeNull();
    expect(r.data.itinerary_items_added).toBe(inside);
    expect(r.data.itinerary_items_skipped).toBe(candidates.length - inside);
    expect(candidates.length - inside).toBeGreaterThan(0);
  });

  it("uses the plan's own dates when it has them and drops days outside the trip", async () => {
    const c = await setup({ lock: true });
    // The plan starts a day late, so its last day (May 5) is outside May 1 to 4.
    const plan = plansFor({ startDate: "2027-05-02" })[1];
    const id = await saveOne(c, c.org, plan);
    const candidates = plan.itinerary.filter((i) => i.kind === "activity" || i.kind === "free_time");
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id });
    expect(r.error).toBeNull();
    const outside = candidates.filter((i) => i.day! > "2027-05-04").length;
    expect(r.data.itinerary_items_skipped).toBe(outside);
    const { data } = await c.org.from("itinerary_items").select("day").eq("trip_id", c.tripId);
    expect(data!.every((x) => x.day >= "2027-05-02" && x.day <= "2027-05-04")).toBe(true);
  });

  it("adds no itinerary items before the dates are locked, but still adds the estimates", async () => {
    const c = await setup({ lock: false });
    const plan = plansFor()[1];
    const id = await saveOne(c, c.org, plan);
    const candidates = plan.itinerary.filter((i) => i.kind === "activity" || i.kind === "free_time");
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ itinerary_items_added: 0, itinerary_items_skipped: candidates.length });
    expect(r.data.budget_items_added).toBeGreaterThan(0);
    expect((await c.org.from("itinerary_items").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });

  it("skips an item whose title is already on that day, and never touches what the group entered", async () => {
    const c = await setup({ lock: true });
    const plan = plansFor()[1];
    // The group already has free time on May 2 (different capitalisation) and its own plans.
    expect((await c.friend.rpc("add_itinerary_item", { p_trip: c.tripId, p_day: "2027-05-02", p_title: "free TIME", p_start_time: "10:00", p_note: "ours", p_url: null })).error).toBeNull();
    expect((await c.friend.rpc("add_itinerary_item", { p_trip: c.tripId, p_day: "2027-05-03", p_title: "Dinner with Priya", p_start_time: null, p_note: null, p_url: null })).error).toBeNull();
    expect((await c.friend.rpc("add_budget_item", { p_trip: c.tripId, p_category: "food", p_title: "Our own food estimate", p_amount_minor: 12345, p_pricing_unit: "per_group", p_member_id: null })).error).toBeNull();
    expect((await c.friend.rpc("add_expense", { p_trip: c.tripId, p_title: "Taxi", p_amount_minor: 2500, p_paid_by: c.friendMember, p_participants: [c.friendMember], p_spent_on: "2027-05-01" })).error).toBeNull();
    expect((await c.friend.rpc("propose_place", { p_trip: c.tripId, p_kind: "activity", p_title: "Castle", p_url: null, p_note: null })).error).toBeNull();
    const { data: place } = await c.org.from("proposals").select("id").eq("trip_id", c.tripId).single();
    expect((await c.friend.rpc("vote_proposal", { p_proposal: place!.id, p_vote: "up", p_note: null })).error).toBeNull();
    const before = await snapshot(c);

    const id = await saveOne(c, c.org, plan);
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id });
    expect(r.error).toBeNull();
    const dayTwoFree = plan.itinerary.filter((i) => i.kind === "free_time" && i.dayIndex === 2).length;
    expect(dayTwoFree).toBe(1);
    expect(r.data.itinerary_items_skipped).toBe(1);

    // Everything that was there is still there, byte for byte; only new rows were added.
    const after = JSON.parse(await snapshot(c));
    const was = JSON.parse(before);
    expect(after.expenses).toEqual(was.expenses);
    expect(after.proposals).toEqual(was.proposals);
    expect(after.votes).toEqual(was.votes);
    for (const key of ["items", "budget"] as const) {
      for (const row of was[key]) expect(after[key]).toContainEqual(row);
    }
    expect(after.items.length).toBe(was.items.length + r.data.itinerary_items_added);
    expect(after.budget.length).toBe(was.budget.length + r.data.budget_items_added);
  });

  it("is atomic: a cap hit part-way through applies nothing at all", async () => {
    const c = await setup({ lock: true });
    const plan = plansFor()[1];
    expect((await c.org.rpc("set_trip_budget", { p_trip: c.tripId, p_amount: null, p_mode: "total" })).error).toBeNull();
    // Fill May 2 to the 40-item cap with the group's own items. Day 1 inserts, then day 2 hits the cap.
    for (let i = 0; i < 40; i++) {
      const r = await c.friend.rpc("add_itinerary_item", { p_trip: c.tripId, p_day: "2027-05-02", p_title: `Filler ${i}`, p_start_time: null, p_note: null, p_url: null });
      expect(r.error).toBeNull();
    }
    const id = await saveOne(c, c.org, plan);
    const before = await snapshot(c);
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id, p_budget_minor: 400000, p_budget_mode: "total" });
    expect(r.error?.message).toContain("this day is full");
    expect(await snapshot(c)).toBe(before);
    expect((await c.org.from("budget_items").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
    expect((await c.org.from("trips").select("budget_minor").eq("id", c.tripId).single()).data?.budget_minor).toBeNull();
    const { data } = await c.org.from("plan_proposals").select("status, applied_at").eq("id", id).single();
    expect(data).toEqual({ status: "proposed", applied_at: null });
  });

  it("stops at the 60-per-member planned cost cap without adding anything", async () => {
    const c = await setup({ lock: true });
    for (let i = 0; i < 57; i++) {
      const r = await c.org.rpc("add_budget_item", { p_trip: c.tripId, p_category: "other", p_title: `Extra ${i}`, p_amount_minor: 100, p_pricing_unit: "per_group", p_member_id: null });
      expect(r.error).toBeNull();
    }
    const plan = plansFor()[1];
    const id = await saveOne(c, c.org, plan);
    const before = await snapshot(c);
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id });
    expect(r.error?.message).toContain("most planned costs you can");
    expect(await snapshot(c)).toBe(before);
  });

  it.skipIf(!dockerAvailable)("re-validates the stored plan when applying", async () => {
    const c = await setup({ lock: true });
    const id = await saveOne(c);
    // Tamper with the stored plan as the database owner: the numbers no longer add up.
    psql(`update public.plan_proposals set payload = jsonb_set(payload, '{totalMinor}', '1'::jsonb) where id = '${id}';`);
    const before = await snapshot(c);
    const r = await c.org.rpc("apply_plan_proposal", { p_proposal: id, p_budget_minor: 400000, p_budget_mode: "total" });
    expect(r.error?.message).toContain("that plan is not valid");
    expect(await snapshot(c)).toBe(before);
    expect((await c.org.from("plan_proposals").select("status").eq("id", id).single()).data?.status).toBe("proposed");
  });

  it("refuses on a cancelled trip", async () => {
    const c = await setup({ lock: true });
    const id = await saveOne(c);
    expect((await c.org.from("trips").update({ status: "cancelled" }).eq("id", c.tripId)).error).toBeNull();
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: id })).error?.message).toContain("this trip is closed");
    expect((await c.org.rpc("dismiss_plan_proposal", { p_proposal: id })).error?.message).toContain("this trip is closed");
  });
});

describe.skipIf(!dockerAvailable)("realtime guard parity", () => {
  it("publishes plan_proposals exactly once, with an opaque id, a trip_id column and an index", () => {
    expect(psql(`select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'plan_proposals';`)).toBe("1");
    expect(psql(`select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'trip_preferences';`)).toBe("0");
    for (const table of ["plan_proposals", "trip_preferences"]) {
      expect(psql(`
        select string_agg(a.attname, ',' order by a.attnum)
        from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
        where c.contype = 'p' and c.conrelid = 'public.${table}'::regclass;`)).toBe("id");
      expect(psql(`select is_nullable from information_schema.columns where table_schema = 'public' and table_name = '${table}' and column_name = 'trip_id';`)).toBe("NO");
      expect(psql(`select relrowsecurity from pg_class where oid = 'public.${table}'::regclass;`)).toBe("t");
      expect(psql(`
        select count(*) from information_schema.role_table_grants
        where table_schema = 'public' and table_name = '${table}' and grantee in ('anon', 'authenticated', 'PUBLIC') and privilege_type <> 'SELECT';`)).toBe("0");
    }
    expect(psql(`select count(*) from pg_indexes where schemaname = 'public' and tablename = 'plan_proposals' and indexdef ~ '\\(trip_id\\)';`)).toBe("1");
  });

  it("only lets the database functions, not clients or anon, run the internal check", () => {
    expect(psql(`select has_function_privilege('authenticated', 'public.build_plan_payload(jsonb)', 'execute'), has_function_privilege('anon', 'public.build_plan_payload(jsonb)', 'execute');`)).toBe("f|f");
    expect(psql(`select has_function_privilege('authenticated', 'public.build_preferences_payload(jsonb)', 'execute'), has_function_privilege('authenticated', 'public.plan_int(jsonb, text, bigint, bigint)', 'execute');`)).toBe("f|f");
    expect(psql(`select has_function_privilege('anon', 'public.purge_dismissed_plans(uuid)', 'execute'), has_function_privilege('authenticated', 'public.purge_dismissed_plans(uuid)', 'execute');`)).toBe("f|t");
    expect(psql(`select has_function_privilege('anon', 'public.apply_plan_proposal(uuid, bigint, text)', 'execute'), has_function_privilege('authenticated', 'public.apply_plan_proposal(uuid, bigint, text)', 'execute');`)).toBe("f|t");
  });
});

describe("AI estimate plans", () => {
  const aiPlan = (): TripPlan => ({ ...clone(plansFor()[1]), priceConfidence: "ai", destinationId: "ai-porto", destination: "Porto, Portugal" });

  it("keeps the label when saved, and writes AI titles, source and note when applied", async () => {
    const c = await setup({ lock: true });
    const id = await saveOne(c, c.org, aiPlan());
    const stored = (await c.org.from("plan_proposals").select("payload").eq("id", id).single()).data!.payload;
    expect(stored.priceConfidence).toBe("ai");
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: id })).error).toBeNull();
    const budget = (await c.org.from("budget_items").select("title, source").eq("trip_id", c.tripId)).data!;
    expect(budget.length).toBeGreaterThan(0);
    expect(budget.every((b) => b.source === "ai_estimate" && b.title.startsWith("AI estimate: "))).toBe(true);
    const items = (await c.org.from("itinerary_items").select("note").eq("trip_id", c.tripId)).data!;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.note.endsWith("(AI estimate, not checked)"))).toBe(true);
  });

  it("still refuses any other label", async () => {
    const c = await setup();
    expect((await save(c.org, c.tripId, [{ ...aiPlan(), priceConfidence: "verified" }])).error?.message).toMatch(/must be labelled/);
    expect((await save(c.org, c.tripId, [{ ...aiPlan(), priceConfidence: null }])).error?.message).toMatch(/must be labelled/);
  });
});
