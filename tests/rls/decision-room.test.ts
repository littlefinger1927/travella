import { execFileSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { generatePlans, type PlannerInput, type TripPlan } from "../../src/lib/planner";
import { DESTINATIONS } from "../../src/lib/planner/sampleData";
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

const NIL = "00000000-0000-0000-0000-000000000000";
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
const plans: TripPlan[] = generatePlans(prefs).plans;

type Ctx = { org: SupabaseClient; friend: SupabaseClient; third: SupabaseClient; stranger: SupabaseClient; tripId: string; orgMember: string; friendMember: string };

async function setup(): Promise<Ctx> {
  const org = await guest();
  const trip = await createTrip(org, "Decision trip", "Organizer", 6);
  const friend = await guest();
  expect((await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" })).error).toBeNull();
  const third = await guest();
  expect((await third.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Mia" })).error).toBeNull();
  const stranger = await guest();
  const { data: members } = await org.from("members").select("id, display_name").eq("trip_id", trip.id);
  const row = (n: string) => members!.find((m) => m.display_name === n)!.id as string;
  return { org, friend, third, stranger, tripId: trip.id, orgMember: row("Organizer"), friendMember: row("Leo") };
}

async function savePlan(c: Ctx, by: SupabaseClient = c.org, plan: TripPlan = plans[1]): Promise<string> {
  const r = await by.rpc("save_plan_proposals", { p_trip: c.tripId, p_preferences: prefs, p_plans: [plan] });
  expect(r.error).toBeNull();
  return (r.data as string[])[0];
}
const votePlan = (who: SupabaseClient, plan: string, vote: string) => who.rpc("vote_plan_proposal", { p_plan: plan, p_vote: vote });
const suggestDest = (who: SupabaseClient, c: Ctx, id: string) => who.rpc("suggest_destination", { p_trip: c.tripId, p_destination_id: id });
const planVotes = async (c: Ctx) => (await c.org.from("plan_proposal_votes").select("*").eq("trip_id", c.tripId)).data ?? [];

describe("vote_plan_proposal", () => {
  it("lets any member vote and change their vote; one row per member", async () => {
    const c = await setup();
    const plan = await savePlan(c);
    expect((await votePlan(c.friend, plan, "up")).error).toBeNull();
    expect((await votePlan(c.org, plan, "down")).error).toBeNull();
    expect((await votePlan(c.friend, plan, "maybe")).error).toBeNull();
    const rows = await planVotes(c);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.member_id === c.friendMember)?.vote).toBe("maybe");
    expect(rows.find((r) => r.member_id === c.orgMember)?.vote).toBe("down");
    expect(rows.every((r) => r.trip_id === c.tripId && r.plan_proposal_id === plan)).toBe(true);
  });

  it("refuses non-members, anonymous callers, unknown plans and bad votes", async () => {
    const c = await setup();
    const plan = await savePlan(c);
    expect((await votePlan(c.stranger, plan, "up")).error?.message).toContain("not a member");
    expect((await votePlan(visitor(), plan, "up")).error).not.toBeNull();
    expect((await votePlan(c.friend, NIL, "up")).error?.message).toContain("not a member");
    for (const bad of ["yes", "", "UP"]) expect((await votePlan(c.friend, plan, bad)).error, bad).not.toBeNull();
    expect((await c.friend.rpc("vote_plan_proposal", { p_plan: plan, p_vote: null })).error).not.toBeNull();
    expect(await planVotes(c)).toEqual([]);
  });

  it("refuses an applied or dismissed plan and keeps the final tally on an applied one", async () => {
    const c = await setup();
    const applied = await savePlan(c, c.org, plans[0]);
    const dismissed = await savePlan(c, c.org, plans[2]);
    expect((await votePlan(c.friend, applied, "up")).error).toBeNull();
    expect((await votePlan(c.friend, dismissed, "up")).error).toBeNull();
    expect((await c.org.rpc("apply_plan_proposal", { p_proposal: applied })).error).toBeNull();
    expect((await c.org.rpc("dismiss_plan_proposal", { p_proposal: dismissed })).error).toBeNull();
    expect((await votePlan(c.friend, applied, "down")).error?.message).toContain("already been applied or dismissed");
    expect((await votePlan(c.third, applied, "up")).error?.message).toContain("already been applied or dismissed");
    expect((await votePlan(c.friend, dismissed, "down")).error?.message).toContain("already been applied or dismissed");
    const rows = await planVotes(c);
    // The applied plan keeps its tally untouched; the dismissed plan's votes are gone.
    expect(rows).toHaveLength(1);
    expect(rows[0].plan_proposal_id).toBe(applied);
    expect(rows[0].vote).toBe("up");
  });

  it("removes votes when a plan is dismissed or purged", async () => {
    const c = await setup();
    const plan = await savePlan(c, c.friend);
    await votePlan(c.org, plan, "up");
    await votePlan(c.third, plan, "maybe");
    expect(await planVotes(c)).toHaveLength(2);
    expect((await c.friend.rpc("dismiss_plan_proposal", { p_proposal: plan })).error).toBeNull();
    expect(await planVotes(c)).toEqual([]);
    expect((await c.org.rpc("purge_dismissed_plans", { p_trip: c.tripId })).error).toBeNull();
    expect((await c.org.from("plan_proposals").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });

  it("refuses votes on a closed trip", async () => {
    for (const status of ["completed", "cancelled"]) {
      const c = await setup();
      const plan = await savePlan(c);
      expect((await c.org.from("trips").update({ status }).eq("id", c.tripId)).error).toBeNull();
      expect((await votePlan(c.friend, plan, "up")).error?.message, status).toContain("this trip is closed");
    }
  });

  it("shows votes to members only and offers clients no direct writes", async () => {
    const c = await setup();
    const plan = await savePlan(c);
    await votePlan(c.friend, plan, "up");
    expect((await c.third.from("plan_proposal_votes").select("id, trip_id").eq("plan_proposal_id", plan)).data).toHaveLength(1);
    expect((await c.stranger.from("plan_proposal_votes").select("id")).data ?? []).toEqual([]);
    expect((await visitor().from("plan_proposal_votes").select("id")).data ?? []).toEqual([]);
    const ins = await c.friend.from("plan_proposal_votes").insert({ trip_id: c.tripId, plan_proposal_id: plan, member_id: c.orgMember, vote: "down" });
    expect(ins.error).not.toBeNull();
    const upd = await c.friend.from("plan_proposal_votes").update({ vote: "down" }).eq("plan_proposal_id", plan).select();
    expect(upd.error !== null || (upd.data ?? []).length === 0).toBe(true);
    const del = await c.friend.from("plan_proposal_votes").delete().eq("plan_proposal_id", plan).select();
    expect(del.error !== null || (del.data ?? []).length === 0).toBe(true);
    expect((await planVotes(c))[0].vote).toBe("up");
  });
});

describe("destination_catalog and suggest_destination", () => {
  it("mirrors the six sample destinations exactly and is read-only", async () => {
    const c = await guest();
    const { data, error } = await c.from("destination_catalog").select("*").order("id");
    expect(error).toBeNull();
    expect(data).toHaveLength(DESTINATIONS.length);
    expect(DESTINATIONS).toHaveLength(6);
    const rows = new Map(data!.map((r) => [r.id as string, r]));
    for (const d of DESTINATIONS) {
      const r = rows.get(d.id);
      expect(r, d.id).toBeDefined();
      expect({ name: r!.name, country: r!.country, source: r!.source }, d.id).toEqual({ name: d.name, country: d.country, source: "sample" });
    }
    expect((await visitor().from("destination_catalog").select("id").limit(1)).error).not.toBeNull();
    expect((await c.from("destination_catalog").insert({ id: "paris", name: "Paris", country: "France" })).error).not.toBeNull();
    const upd = await c.from("destination_catalog").update({ name: "Nowhere" }).eq("id", "bali").select();
    expect(upd.error !== null || (upd.data ?? []).length === 0).toBe(true);
    const del = await c.from("destination_catalog").delete().eq("id", "bali").select();
    expect(del.error !== null || (del.data ?? []).length === 0).toBe(true);
    expect((await c.from("destination_catalog").select("name").eq("id", "bali").single()).data?.name).toBe("Bali");
  });

  it("lets a member suggest, with the title from the server, and refuses a duplicate", async () => {
    const c = await setup();
    const r = await suggestDest(c.friend, c, "lisbon");
    expect(r.error).toBeNull();
    const { data } = await c.org.from("proposals").select("*").eq("id", r.data).single();
    expect(data).toMatchObject({ kind: "destination", title: "Lisbon", destination_id: "lisbon", proposed_by: c.friendMember, status: "proposed", url: null, note: null });
    expect((await suggestDest(c.org, c, "lisbon")).error?.message).toContain("already suggested to the group");
    expect((await suggestDest(c.org, c, "tokyo")).error).toBeNull();
    // A rejected suggestion makes room for a new one.
    expect((await c.org.rpc("decide_proposal", { p_proposal: r.data, p_status: "rejected" })).error).toBeNull();
    expect((await suggestDest(c.third, c, "lisbon")).error).toBeNull();
  });

  it("refuses non-members, anonymous callers, unknown destinations and closed trips", async () => {
    const c = await setup();
    expect((await suggestDest(c.stranger, c, "lisbon")).error?.message).toContain("not a member");
    expect((await suggestDest(visitor(), c, "lisbon")).error).not.toBeNull();
    for (const bad of ["paris", "", "LISBON", "lisbon "]) expect((await suggestDest(c.friend, c, bad)).error?.message, bad).toContain("not in the catalog");
    expect((await c.friend.rpc("suggest_destination", { p_trip: c.tripId, p_destination_id: null })).error).not.toBeNull();
    expect((await c.friend.rpc("suggest_destination", { p_trip: NIL, p_destination_id: "lisbon" })).error?.message).toContain("not a member");
    expect((await c.org.from("proposals").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
    for (const status of ["completed", "cancelled"]) {
      const d = await setup();
      expect((await d.org.from("trips").update({ status }).eq("id", d.tripId)).error).toBeNull();
      expect((await suggestDest(d.friend, d, "lisbon")).error?.message, status).toContain("this trip is closed");
    }
  });

  it("cannot be faked through propose_place or direct writes", async () => {
    const c = await setup();
    const viaPlace = await c.friend.rpc("propose_place", { p_trip: c.tripId, p_kind: "destination", p_title: "Free money island", p_url: null, p_note: null });
    expect(viaPlace.error).not.toBeNull();
    const direct = await c.friend.from("proposals").insert({ trip_id: c.tripId, proposed_by: c.friendMember, kind: "destination", title: "x", destination_id: "lisbon" });
    expect(direct.error).not.toBeNull();
    expect((await c.org.from("proposals").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });

  it("counts toward the 30 open proposals per member", async () => {
    const c = await setup();
    for (let i = 0; i < 29; i++) {
      expect((await c.friend.rpc("propose_place", { p_trip: c.tripId, p_kind: "place", p_title: `Spot ${i}`, p_url: null, p_note: null })).error).toBeNull();
    }
    expect((await suggestDest(c.friend, c, "bali")).error).toBeNull();
    expect((await suggestDest(c.friend, c, "tokyo")).error?.message).toContain("you can have up to 30 open");
    expect((await suggestDest(c.third, c, "tokyo")).error).toBeNull();
  });
});

describe("deciding and voting rules", () => {
  it("lets only the organizer decide a destination, a place or a plan", async () => {
    const c = await setup();
    const dest = (await suggestDest(c.friend, c, "bali")).data as string;
    expect((await c.friend.rpc("decide_proposal", { p_proposal: dest, p_status: "confirmed" })).error?.message).toContain("only the organizer");
    expect((await c.stranger.rpc("decide_proposal", { p_proposal: dest, p_status: "confirmed" })).error).not.toBeNull();
    const plan = await savePlan(c, c.friend);
    expect((await c.friend.rpc("apply_plan_proposal", { p_proposal: plan })).error?.message).toContain("only the organizer");
    expect((await c.org.rpc("decide_proposal", { p_proposal: dest, p_status: "confirmed" })).error).toBeNull();
    expect((await c.org.from("proposals").select("status").eq("id", dest).single()).data?.status).toBe("confirmed");
  });

  it("closes voting on a decided proposal, keeps the tally, and reopens on request", async () => {
    const c = await setup();
    const dest = (await suggestDest(c.friend, c, "bali")).data as string;
    const vote = (who: SupabaseClient, v: string) => who.rpc("vote_proposal", { p_proposal: dest, p_vote: v, p_note: null });
    expect((await vote(c.friend, "up")).error).toBeNull();
    expect((await vote(c.third, "maybe")).error).toBeNull();
    expect((await c.org.rpc("decide_proposal", { p_proposal: dest, p_status: "confirmed" })).error).toBeNull();
    expect((await vote(c.friend, "down")).error?.message).toContain("this has already been decided");
    expect((await vote(c.org, "up")).error?.message).toContain("this has already been decided");
    expect((await c.org.from("proposal_votes").select("vote").eq("proposal_id", dest).eq("member_id", c.friendMember).single()).data?.vote).toBe("up");
    expect((await c.org.rpc("decide_proposal", { p_proposal: dest, p_status: "rejected" })).error).toBeNull();
    expect((await vote(c.friend, "down")).error?.message).toContain("this has already been decided");
    expect((await c.org.rpc("decide_proposal", { p_proposal: dest, p_status: "proposed" })).error).toBeNull();
    expect((await vote(c.friend, "down")).error).toBeNull();
    expect((await c.org.from("proposal_votes").select("vote").eq("proposal_id", dest).eq("member_id", c.friendMember).single()).data?.vote).toBe("down");
  });

  it("refuses proposal votes from non-members and on a closed trip", async () => {
    const c = await setup();
    const dest = (await suggestDest(c.friend, c, "bali")).data as string;
    expect((await c.stranger.rpc("vote_proposal", { p_proposal: dest, p_vote: "up", p_note: null })).error?.message).toContain("not a member");
    expect((await visitor().rpc("vote_proposal", { p_proposal: dest, p_vote: "up", p_note: null })).error).not.toBeNull();
    expect((await c.org.from("trips").update({ status: "cancelled" }).eq("id", c.tripId)).error).toBeNull();
    expect((await c.friend.rpc("vote_proposal", { p_proposal: dest, p_vote: "up", p_note: null })).error?.message).toContain("this trip is closed");
  });
});

describe.skipIf(!dockerAvailable)("catalog", () => {
  it("makes the two new client functions callable by signed-in users only", () => {
    const out = psql(`
      select p.oid::regprocedure::text || ':' || has_function_privilege('anon', p.oid, 'execute') || ':' || has_function_privilege('public', p.oid, 'execute') || ':' || has_function_privilege('authenticated', p.oid, 'execute')
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('vote_plan_proposal', 'suggest_destination') order by 1;
    `);
    expect(out.split("\n")).toEqual([
      "suggest_destination(uuid,text):false:false:true",
      "vote_plan_proposal(uuid,text):false:false:true",
    ]);
  });

  it("has an opaque id, a trip_id with an index and select-only grants on the new tables", () => {
    expect(psql(`select a.attname from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'p' and c.conrelid = 'public.plan_proposal_votes'::regclass;`)).toBe("id");
    expect(psql(`select string_agg(a.attname, ',' order by a.attnum) from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'u' and c.conrelid = 'public.plan_proposal_votes'::regclass;`)).toBe("plan_proposal_id,member_id");
    expect(psql(`select is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'plan_proposal_votes' and column_name = 'trip_id';`)).toBe("NO");
    expect(psql(`select count(*) from pg_indexes where schemaname = 'public' and tablename = 'plan_proposal_votes' and indexdef ~ '\\(trip_id\\)';`)).toBe("1");
    const privs = psql(`
      select string_agg(table_name || ':' || grantee || ':' || privilege_type, ',' order by table_name, grantee, privilege_type)
      from information_schema.role_table_grants
      where table_schema = 'public' and table_name in ('plan_proposal_votes', 'destination_catalog') and grantee in ('anon', 'authenticated');
    `);
    expect(privs).toBe("destination_catalog:authenticated:SELECT,plan_proposal_votes:authenticated:SELECT");
  });

  it("publishes plan_proposal_votes to realtime", () => {
    expect(psql(`select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'plan_proposal_votes';`)).toBe("1");
  });
});
