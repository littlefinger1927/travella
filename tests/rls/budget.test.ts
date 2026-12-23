import { execFileSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { createTrip, guest, visitor } from "./helpers";

const container = process.env.TRAVELLA_DB_CONTAINER ?? "supabase_db_travella";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

/** Runs SQL that is expected to fail and returns psql's error text. */
function psqlError(sql: string): string {
  try {
    execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
      input: sql,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (e) {
    return String((e as { stderr?: unknown }).stderr ?? e);
  }
  return "";
}

function containerAvailable(): boolean {
  try {
    return (
      execFileSync("docker", ["inspect", "-f", "{{.State.Running}}", container], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() === "true"
    );
  } catch {
    return false;
  }
}
const dockerAvailable = containerAvailable();
if (!dockerAvailable) console.warn(`Skipping direct SQL checks: Docker container "${container}" is not running.`);

type Ctx = {
  org: SupabaseClient;
  friend: SupabaseClient;
  third: SupabaseClient;
  stranger: SupabaseClient;
  trip: { id: string; invite_code: string };
  tripId: string;
  orgMember: string;
  friendMember: string;
  thirdMember: string;
  orgUser: string;
  friendUser: string;
  thirdUser: string;
};

async function setup(): Promise<Ctx> {
  const org = await guest();
  const trip = await createTrip(org, "Budget trip", "Organizer", 8);
  const friend = await guest();
  expect((await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" })).error).toBeNull();
  const third = await guest();
  expect((await third.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Mia" })).error).toBeNull();
  const stranger = await guest();
  const { data: members } = await org.from("members").select("id, user_id, display_name").eq("trip_id", trip.id);
  const row = (name: string) => members!.find((m) => m.display_name === name)!;
  return {
    org, friend, third, stranger, trip, tripId: trip.id,
    orgMember: row("Organizer").id, friendMember: row("Leo").id, thirdMember: row("Mia").id,
    orgUser: row("Organizer").user_id, friendUser: row("Leo").user_id, thirdUser: row("Mia").user_id,
  };
}

async function joinAs(c: Ctx, name: string) {
  const g = await guest();
  expect((await g.rpc("join_trip", { p_code: c.trip.invite_code, p_display_name: name })).error).toBeNull();
  const { data } = await g.from("members").select("id, user_id").eq("trip_id", c.tripId).eq("display_name", name).single();
  return { client: g, member: data!.id as string, user: data!.user_id as string };
}

type ItemOver = Partial<{ category: string; title: string; amount: number; unit: string; member: string | null }>;

function addItem(client: SupabaseClient, c: Ctx, over: ItemOver = {}) {
  return client.rpc("add_budget_item", {
    p_trip: c.tripId,
    p_category: over.category ?? "flights",
    p_title: over.title ?? "Flights",
    p_amount_minor: over.amount ?? 30000,
    p_pricing_unit: over.unit ?? "per_person",
    p_member_id: over.member === undefined ? null : over.member,
  });
}

function updateItem(client: SupabaseClient, item: string, over: ItemOver = {}) {
  return client.rpc("update_budget_item", {
    p_item: item,
    p_category: over.category ?? "food",
    p_title: over.title ?? "Changed",
    p_amount_minor: over.amount ?? 1234,
    p_pricing_unit: over.unit ?? "per_group",
    p_member_id: over.member === undefined ? null : over.member,
  });
}

function addExpense(client: SupabaseClient, c: Ctx, over: { category?: string; amount?: number } = {}) {
  return client.rpc("add_expense", {
    p_trip: c.tripId,
    p_title: "Dinner",
    p_amount_minor: over.amount ?? 9000,
    p_paid_by: c.orgMember,
    p_participants: [c.orgMember, c.friendMember],
    p_spent_on: "2027-06-04",
    ...(over.category === undefined ? {} : { p_category: over.category }),
  });
}

const NIL = "00000000-0000-0000-0000-000000000000";
const guidance = async (client: SupabaseClient, c: Ctx) => {
  const r = await client.rpc("budget_guidance", { p_trip: c.tripId });
  expect(r.error).toBeNull();
  return r.data as { responders: number; typical_minor: number | null; shared: { member_id: string; amount_minor: number }[] };
};

describe("reading budget data", () => {
  it("lets members read items and the budget, and hides them from non-members and anon", async () => {
    const c = await setup();
    expect((await c.org.rpc("set_trip_budget", { p_trip: c.tripId, p_amount: 200000, p_mode: "total" })).error).toBeNull();
    const a = await addItem(c.friend, c, { title: "Flights to Lisbon" });
    expect(a.error).toBeNull();

    for (const who of [c.org, c.friend, c.third]) {
      const rows = await who.from("budget_items").select("id, trip_id, title").eq("trip_id", c.tripId);
      expect(rows.error).toBeNull();
      expect(rows.data).toEqual([{ id: a.data, trip_id: c.tripId, title: "Flights to Lisbon" }]);
      const trip = await who.from("trips").select("budget_minor, budget_mode").eq("id", c.tripId).single();
      expect(trip.data).toEqual({ budget_minor: 200000, budget_mode: "total" });
    }
    expect((await c.stranger.from("budget_items").select("id")).data ?? []).toEqual([]);
    expect((await visitor().from("budget_items").select("id")).data ?? []).toEqual([]);
    expect((await c.stranger.from("trips").select("budget_minor").eq("id", c.tripId)).data ?? []).toEqual([]);
  });

  it("has no client write access to items or to the trip's budget columns", async () => {
    const c = await setup();
    const a = await addItem(c.friend, c);
    const ins = await c.org.from("budget_items").insert({
      trip_id: c.tripId, category: "food", title: "Direct", amount_minor: 1, pricing_unit: "per_group", created_by: c.orgMember,
    });
    expect(ins.error).not.toBeNull();
    expect((await c.friend.from("budget_items").update({ amount_minor: 1 }).eq("id", a.data).select()).error).not.toBeNull();
    expect((await c.friend.from("budget_items").delete().eq("id", a.data).select()).error).not.toBeNull();
    expect((await c.org.from("trips").update({ budget_minor: 5 }).eq("id", c.tripId).select()).error).not.toBeNull();
    expect((await c.org.from("trips").update({ budget_mode: "per_person" }).eq("id", c.tripId).select()).error).not.toBeNull();
    const still = await c.org.from("budget_items").select("amount_minor").eq("id", a.data).single();
    expect(still.data?.amount_minor).toBe(30000);
    const trip = await c.org.from("trips").select("budget_minor, budget_mode").eq("id", c.tripId).single();
    expect(trip.data).toEqual({ budget_minor: null, budget_mode: "total" });
  });

  it("rejects anon and non-members calling every budget function", async () => {
    const c = await setup();
    const a = await addItem(c.friend, c);
    const calls: [string, Record<string, unknown>][] = [
      ["set_trip_budget", { p_trip: c.tripId, p_amount: 1, p_mode: "total" }],
      ["add_budget_item", { p_trip: c.tripId, p_category: "food", p_title: "x", p_amount_minor: 1, p_pricing_unit: "per_group", p_member_id: null }],
      ["update_budget_item", { p_item: a.data, p_category: "food", p_title: "x", p_amount_minor: 1, p_pricing_unit: "per_group", p_member_id: null }],
      ["delete_budget_item", { p_item: a.data }],
      ["settle_budget_item", { p_item: a.data, p_expense: NIL }],
      ["unsettle_budget_item", { p_item: a.data }],
      ["set_my_spend_limit", { p_trip: c.tripId, p_amount: 100, p_share: false }],
      ["clear_my_spend_limit", { p_trip: c.tripId }],
      ["budget_guidance", { p_trip: c.tripId }],
    ];
    for (const [fn, args] of calls) {
      expect((await visitor().rpc(fn, args)).error?.code, `anon ${fn}`).toBe("42501");
      expect((await c.stranger.rpc(fn, args)).error, `stranger ${fn}`).not.toBeNull();
    }
    expect((await c.org.from("budget_items").select("title").eq("id", a.data).single()).data?.title).toBe("Flights");
  });
});

describe("the trip budget", () => {
  it("is organizer-only, range checked, clearable and mode checked", async () => {
    const c = await setup();
    const set = (client: SupabaseClient, amount: number | null, mode = "total") =>
      client.rpc("set_trip_budget", { p_trip: c.tripId, p_amount: amount, p_mode: mode });
    expect((await set(c.friend, 100)).error?.message).toContain("only the organizer");
    expect((await set(c.stranger, 100)).error?.message).toContain("only the organizer");
    expect((await set(visitor(), 100)).error?.code).toBe("42501");
    for (const bad of [-1, 1_000_000_000_001]) expect((await set(c.org, bad)).error?.code, String(bad)).toBe("23514");
    expect((await set(c.org, 100, "weekly")).error?.code).toBe("23514");
    expect((await c.org.rpc("set_trip_budget", { p_trip: c.tripId, p_amount: 100, p_mode: null })).error).not.toBeNull();

    expect((await set(c.org, 0)).error).toBeNull();
    expect((await set(c.org, 1_000_000_000_000, "per_person")).error).toBeNull();
    let row = await c.friend.from("trips").select("budget_minor, budget_mode").eq("id", c.tripId).single();
    expect(row.data).toEqual({ budget_minor: 1_000_000_000_000, budget_mode: "per_person" });
    expect((await set(c.org, null, "total")).error).toBeNull();
    row = await c.friend.from("trips").select("budget_minor, budget_mode").eq("id", c.tripId).single();
    expect(row.data).toEqual({ budget_minor: null, budget_mode: "total" });
  });

  it("keeps working on a completed trip and refuses a cancelled one", async () => {
    const c = await setup();
    await c.org.from("trips").update({ status: "completed" }).eq("id", c.tripId).select();
    expect((await c.org.rpc("set_trip_budget", { p_trip: c.tripId, p_amount: 5, p_mode: "total" })).error).toBeNull();
    expect((await addItem(c.friend, c)).error).toBeNull();
    await c.org.from("trips").update({ status: "cancelled" }).eq("id", c.tripId).select();
    expect((await c.org.rpc("set_trip_budget", { p_trip: c.tripId, p_amount: 6, p_mode: "total" })).error?.message).toContain("closed");
    expect((await addItem(c.friend, c)).error?.message).toContain("closed");
    expect((await c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 100, p_share: false })).error?.message).toContain("closed");
    expect((await c.friend.rpc("clear_my_spend_limit", { p_trip: c.tripId })).error?.message).toContain("closed");
    const item = await c.friend.from("budget_items").select("id").eq("trip_id", c.tripId).single();
    expect((await updateItem(c.friend, item.data!.id)).error?.message).toContain("closed");
    expect((await c.friend.rpc("delete_budget_item", { p_item: item.data!.id })).error?.message).toContain("closed");
    expect((await c.friend.rpc("unsettle_budget_item", { p_item: item.data!.id })).error?.message).toContain("closed");
    // Still readable.
    expect((await c.friend.from("budget_items").select("id").eq("trip_id", c.tripId)).data).toHaveLength(1);
  });
});

describe("planned costs", () => {
  it("lets any member add one, cleans the title and defaults the source", async () => {
    const c = await setup();
    const r = await addItem(c.third, c, { title: "\u200b Hotel \u00a0", category: "accommodation", amount: 45000, unit: "per_group" });
    expect(r.error).toBeNull();
    const row = await c.org
      .from("budget_items")
      .select("title, category, amount_minor, pricing_unit, member_id, source, confidence, settled_by_expense_id, created_by")
      .eq("id", r.data).single();
    expect(row.data).toEqual({
      title: "Hotel", category: "accommodation", amount_minor: 45000, pricing_unit: "per_group", member_id: null,
      source: "manual", confidence: "estimate", settled_by_expense_id: null, created_by: c.thirdMember,
    });
  });

  it("accepts all seven categories, including reserve (expenses do not take reserve)", async () => {
    const c = await setup();
    for (const category of ["flights", "accommodation", "food", "activities", "transport", "other", "reserve"]) {
      expect((await addItem(c.org, c, { category })).error, category).toBeNull();
    }
    expect((await addItem(c.org, c, { category: "shopping" })).error?.code).toBe("23514");
    expect((await addItem(c.org, c, { category: "" })).error?.code).toBe("23514");
    expect((await addExpense(c.org, c, { category: "reserve" })).error?.code).toBe("23514");
  });

  it("validates title, amount and unit", async () => {
    const c = await setup();
    for (const title of ["", "\t", " \u200b\u00a0\ufeff\u3000 ", "x".repeat(121)]) {
      expect((await addItem(c.friend, c, { title })).error?.code, JSON.stringify(title)).toBe("23514");
    }
    expect((await addItem(c.friend, c, { title: "x".repeat(120) })).error).toBeNull();
    for (const amount of [0, -5, 100_000_000_001]) {
      expect((await addItem(c.friend, c, { amount })).error?.code, String(amount)).toBe("23514");
    }
    expect((await addItem(c.friend, c, { amount: 1 })).error).toBeNull();
    expect((await addItem(c.friend, c, { amount: 100_000_000_000 })).error).toBeNull();
    expect((await addItem(c.friend, c, { unit: "per_night" })).error?.code).toBe("23514");
    expect((await c.friend.rpc("add_budget_item", { p_trip: c.tripId, p_category: "food", p_title: "x", p_amount_minor: 1, p_pricing_unit: null, p_member_id: null })).error).not.toBeNull();
  });

  it("only lets an individual cost belong to a member of this trip", async () => {
    const c = await setup();
    const other = await guest();
    const otherTrip = await createTrip(other, "Other", "Zed", 4);
    const { data: otherMembers } = await other.from("members").select("id").eq("trip_id", otherTrip.id);
    const foreign = otherMembers![0].id as string;

    expect((await addItem(c.org, c, { member: foreign })).error?.code).toBe("23514");
    expect((await addItem(c.org, c, { member: NIL })).error?.code).toBe("23514");
    const mine = await addItem(c.org, c, { member: c.friendMember, unit: "per_person", amount: 8000 });
    expect(mine.error).toBeNull();
    expect((await c.org.from("budget_items").select("member_id").eq("id", mine.data).single()).data?.member_id).toBe(c.friendMember);
    // The same rule on edit.
    expect((await updateItem(c.org, mine.data, { member: foreign })).error?.code).toBe("23514");
    expect((await updateItem(c.org, mine.data, { member: null })).error).toBeNull();
    expect((await c.org.from("budget_items").select("member_id").eq("id", mine.data).single()).data?.member_id).toBeNull();
    expect((await c.org.from("budget_items").select("id").eq("trip_id", otherTrip.id)).data).toEqual([]);
  });

  it("removes a member's individual costs when the member row goes away (cascade)", async () => {
    const c = await setup();
    const extra = await joinAs(c, "Zoe");
    expect((await addItem(c.org, c, { member: extra.member })).error).toBeNull();
    expect((await addItem(c.org, c, { title: "Shared" })).error).toBeNull();
    if (dockerAvailable) {
      psql(`delete from public.members where id = '${extra.member}';`);
      const titles = (await c.org.from("budget_items").select("title").eq("trip_id", c.tripId)).data!.map((r) => r.title);
      expect(titles).toEqual(["Shared"]);
    }
  });

  it("lets the creator and the organizer change or remove one, nobody else", async () => {
    const c = await setup();
    const a = await addItem(c.friend, c, { title: "Boat" });
    expect((await updateItem(c.third, a.data)).error?.message).toContain("only the organizer");
    expect((await updateItem(c.stranger, a.data)).error?.message).toContain("not a member");
    expect((await updateItem(visitor(), a.data)).error?.code).toBe("42501");
    expect((await updateItem(c.org, NIL)).error).not.toBeNull();
    expect((await c.third.rpc("delete_budget_item", { p_item: a.data })).error?.message).toContain("only the organizer");
    expect((await c.stranger.rpc("delete_budget_item", { p_item: a.data })).error?.message).toContain("not a member");
    expect((await c.org.rpc("delete_budget_item", { p_item: NIL })).error).not.toBeNull();

    expect((await updateItem(c.friend, a.data, { title: "Boat trip", amount: 5001, category: "activities", unit: "per_person" })).error).toBeNull();
    let row = await c.org.from("budget_items").select("title, amount_minor, category, pricing_unit, created_by").eq("id", a.data).single();
    expect(row.data).toMatchObject({ title: "Boat trip", amount_minor: 5001, category: "activities", pricing_unit: "per_person", created_by: c.friendMember });
    expect((await updateItem(c.org, a.data, { title: "Organizer edit" })).error).toBeNull();
    row = await c.org.from("budget_items").select("title, created_by").eq("id", a.data).single();
    expect(row.data).toMatchObject({ title: "Organizer edit", created_by: c.friendMember });
    expect((await updateItem(c.friend, a.data, { amount: 0 })).error?.code).toBe("23514");
    expect((await updateItem(c.friend, a.data, { title: " \u200b " })).error?.code).toBe("23514");

    expect((await c.friend.rpc("delete_budget_item", { p_item: a.data })).error).toBeNull();
    const b = await addItem(c.friend, c);
    expect((await c.org.rpc("delete_budget_item", { p_item: b.data })).error).toBeNull();
    expect((await c.org.from("budget_items").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });
});

describe.skipIf(!dockerAvailable)("caps", () => {
  it("enforces 200 planned costs per trip", async () => {
    const c = await setup();
    const fourth = await joinAs(c, "Ana");
    psql(`
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, created_by)
      select '${c.tripId}', 'food', 'Org ' || g, 100, 'per_group', '${c.orgMember}' from generate_series(1, 60) g;
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, created_by)
      select '${c.tripId}', 'food', 'Leo ' || g, 100, 'per_group', '${c.friendMember}' from generate_series(1, 60) g;
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, created_by)
      select '${c.tripId}', 'food', 'Mia ' || g, 100, 'per_group', '${c.thirdMember}' from generate_series(1, 59) g;
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, created_by)
      select '${c.tripId}', 'food', 'Ana ' || g, 100, 'per_group', '${fourth.member}' from generate_series(1, 20) g;
    `);
    // 199 now: one more fits, then the trip is full.
    expect((await addItem(fourth.client, c)).error).toBeNull();
    expect((await addItem(fourth.client, c)).error?.message).toContain("most planned costs it can hold");
  });

  it("enforces 60 planned costs per member by itself", async () => {
    const c = await setup();
    psql(`
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, created_by)
      select '${c.tripId}', 'food', 'Leo ' || g, 100, 'per_group', '${c.friendMember}' from generate_series(1, 60) g;
    `);
    expect((await addItem(c.friend, c)).error?.message).toContain("most planned costs you can");
    expect((await addItem(c.third, c)).error).toBeNull();
  });

  it("does not exceed a cap under concurrent adds", async () => {
    const c = await setup();
    psql(`
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, created_by)
      select '${c.tripId}', 'food', 'Leo ' || g, 100, 'per_group', '${c.friendMember}' from generate_series(1, 58) g;
    `);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => addItem(c.friend, c, { title: `Race ${i}` })));
    expect(results.filter((r) => !r.error)).toHaveLength(2);
    const count = await c.org.from("budget_items").select("id", { count: "exact", head: true }).eq("trip_id", c.tripId).eq("created_by", c.friendMember);
    expect(count.count).toBe(60);
  });
});

describe("settling an estimate with an expense", () => {
  it("links an estimate to an expense of the same trip and unlinks it again", async () => {
    const c = await setup();
    const item = await addItem(c.friend, c, { category: "food", title: "Dinners", amount: 9000 });
    const exp = await addExpense(c.org, c, { category: "food" });
    expect(exp.error).toBeNull();
    expect((await c.friend.rpc("settle_budget_item", { p_item: item.data, p_expense: exp.data })).error).toBeNull();
    let row = await c.org.from("budget_items").select("settled_by_expense_id").eq("id", item.data).single();
    expect(row.data?.settled_by_expense_id).toBe(exp.data);
    expect((await c.friend.rpc("unsettle_budget_item", { p_item: item.data })).error).toBeNull();
    row = await c.org.from("budget_items").select("settled_by_expense_id").eq("id", item.data).single();
    expect(row.data?.settled_by_expense_id).toBeNull();
  });

  it("is limited to the creator and the organizer", async () => {
    const c = await setup();
    const item = await addItem(c.friend, c);
    const exp = await addExpense(c.org, c);
    expect((await c.third.rpc("settle_budget_item", { p_item: item.data, p_expense: exp.data })).error?.message).toContain("only the organizer");
    expect((await c.stranger.rpc("settle_budget_item", { p_item: item.data, p_expense: exp.data })).error?.message).toContain("not a member");
    expect((await c.third.rpc("unsettle_budget_item", { p_item: item.data })).error?.message).toContain("only the organizer");
    expect((await c.org.rpc("settle_budget_item", { p_item: item.data, p_expense: exp.data })).error).toBeNull();
    expect((await c.third.rpc("unsettle_budget_item", { p_item: item.data })).error?.message).toContain("only the organizer");
    expect((await c.org.rpc("unsettle_budget_item", { p_item: item.data })).error).toBeNull();
  });

  it("rejects an expense from another trip, a missing one, or one already used by another estimate", async () => {
    const c = await setup();
    const other = await guest();
    const otherTrip = await createTrip(other, "Other", "Zed", 4);
    const { data: om } = await other.from("members").select("id").eq("trip_id", otherTrip.id);
    const foreignExpense = await other.rpc("add_expense", {
      p_trip: otherTrip.id, p_title: "Foreign", p_amount_minor: 100, p_paid_by: om![0].id,
      p_participants: [om![0].id], p_spent_on: "2027-06-04",
    });
    expect(foreignExpense.error).toBeNull();

    const a = await addItem(c.org, c, { title: "A" });
    const b = await addItem(c.org, c, { title: "B" });
    const exp = await addExpense(c.org, c);
    expect((await c.org.rpc("settle_budget_item", { p_item: a.data, p_expense: foreignExpense.data })).error?.code).toBe("23514");
    expect((await c.org.rpc("settle_budget_item", { p_item: a.data, p_expense: NIL })).error?.code).toBe("23514");
    expect((await c.org.rpc("settle_budget_item", { p_item: a.data, p_expense: null })).error).not.toBeNull();

    expect((await c.org.rpc("settle_budget_item", { p_item: a.data, p_expense: exp.data })).error).toBeNull();
    // One expense settles one estimate.
    expect((await c.org.rpc("settle_budget_item", { p_item: b.data, p_expense: exp.data })).error?.message).toContain("already settles another");
    // An estimate that is already settled must be undone first.
    const exp2 = await addExpense(c.org, c);
    expect((await c.org.rpc("settle_budget_item", { p_item: a.data, p_expense: exp2.data })).error?.message).toContain("already settled");
  });

  it("clears the link when the expense is deleted, so the estimate counts again", async () => {
    const c = await setup();
    const item = await addItem(c.org, c);
    const exp = await addExpense(c.org, c);
    expect((await c.org.rpc("settle_budget_item", { p_item: item.data, p_expense: exp.data })).error).toBeNull();
    expect((await c.org.rpc("delete_expense", { p_expense: exp.data })).error).toBeNull();
    const row = await c.org.from("budget_items").select("settled_by_expense_id").eq("id", item.data).single();
    expect(row.error).toBeNull();
    expect(row.data?.settled_by_expense_id).toBeNull();
  });
});

describe("expense categories", () => {
  it("defaults to other, so the old six-argument call still works", async () => {
    const c = await setup();
    const exp = await addExpense(c.org, c);
    expect(exp.error).toBeNull();
    expect((await c.org.from("expenses").select("category").eq("id", exp.data).single()).data?.category).toBe("other");
  });

  it("stores a valid category and rejects an unknown one", async () => {
    const c = await setup();
    const exp = await addExpense(c.org, c, { category: "flights" });
    expect((await c.org.from("expenses").select("category").eq("id", exp.data).single()).data?.category).toBe("flights");
    for (const bad of ["reserve", "shopping", ""]) expect((await addExpense(c.org, c, { category: bad })).error?.code, bad).toBe("23514");
    const nul = await c.org.rpc("add_expense", {
      p_trip: c.tripId, p_title: "x", p_amount_minor: 100, p_paid_by: c.orgMember, p_participants: [c.orgMember],
      p_spent_on: "2027-06-04", p_category: null,
    });
    expect(nul.error).toBeNull();
  });

  it("changes on update, and an update that omits it keeps the category", async () => {
    const c = await setup();
    const exp = await addExpense(c.org, c, { category: "food" });
    const base = { p_expense: exp.data, p_title: "Dinner", p_amount_minor: 9000, p_paid_by: c.orgMember, p_participants: [c.orgMember], p_spent_on: "2027-06-04" };
    expect((await c.org.rpc("update_expense", base)).error).toBeNull();
    expect((await c.org.from("expenses").select("category").eq("id", exp.data).single()).data?.category).toBe("food");
    expect((await c.org.rpc("update_expense", { ...base, p_category: "transport" })).error).toBeNull();
    expect((await c.org.from("expenses").select("category").eq("id", exp.data).single()).data?.category).toBe("transport");
    expect((await c.org.rpc("update_expense", { ...base, p_category: "reserve" })).error?.code).toBe("23514");
  });
});

describe("currency", () => {
  it("cannot change once the trip has a budget amount or planned costs", async () => {
    const c = await setup();
    const cur = (code: string) => c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: code });
    expect((await cur("EUR")).error).toBeNull();

    await c.org.rpc("set_trip_budget", { p_trip: c.tripId, p_amount: 1000, p_mode: "total" });
    expect((await cur("GBP")).error?.message).toContain("cannot change");
    await c.org.rpc("set_trip_budget", { p_trip: c.tripId, p_amount: null, p_mode: "total" });
    expect((await cur("GBP")).error).toBeNull();

    const item = await addItem(c.friend, c);
    expect((await cur("JPY")).error?.message).toContain("cannot change");
    await c.friend.rpc("delete_budget_item", { p_item: item.data });
    expect((await cur("JPY")).error).toBeNull();
  });
});

describe("private comfortable limits", () => {
  it("lets a member read only their own row, never another member's", async () => {
    const c = await setup();
    expect((await c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 123456, p_share: false })).error).toBeNull();
    expect((await c.org.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 654321, p_share: false })).error).toBeNull();

    const own = await c.friend.from("member_spend_limits").select("member_id, comfortable_minor, share");
    expect(own.error).toBeNull();
    expect(own.data).toEqual([{ member_id: c.friendMember, comfortable_minor: 123456, share: false }]);

    // Asking for another member's row, by every route a client has, returns nothing.
    const byMember = await c.org.from("member_spend_limits").select("*").eq("member_id", c.friendMember);
    expect(byMember.error).toBeNull();
    expect(byMember.data).toEqual([]);
    const byTrip = await c.third.from("member_spend_limits").select("*").eq("trip_id", c.tripId);
    expect(byTrip.error).toBeNull();
    expect(byTrip.data).toEqual([]);
    const viaTrip = await c.third.from("trips").select("id, member_spend_limits(comfortable_minor)").eq("id", c.tripId);
    expect(JSON.stringify(viaTrip.data ?? viaTrip.error)).not.toContain("123456");
    expect(JSON.stringify(viaTrip.data ?? viaTrip.error)).not.toContain("654321");
    expect((await c.stranger.from("member_spend_limits").select("*")).data ?? []).toEqual([]);
    expect((await visitor().from("member_spend_limits").select("*")).data ?? []).toEqual([]);
  });

  it("has no client write access", async () => {
    const c = await setup();
    await c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 5000, p_share: false });
    const ins = await c.org.from("member_spend_limits").insert({ trip_id: c.tripId, member_id: c.orgMember, comfortable_minor: 1 });
    expect(ins.error).not.toBeNull();
    expect((await c.friend.from("member_spend_limits").update({ share: true }).eq("member_id", c.friendMember).select()).error).not.toBeNull();
    expect((await c.friend.from("member_spend_limits").delete().eq("member_id", c.friendMember).select()).error).not.toBeNull();
    // Writing as someone else is impossible: the function derives the caller.
    const mine = await c.friend.from("member_spend_limits").select("comfortable_minor, share").single();
    expect(mine.data).toEqual({ comfortable_minor: 5000, share: false });
  });

  it.skipIf(!dockerAvailable)("fails for direct SQL as another member, and for anon, on the table", async () => {
    const c = await setup();
    await c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 777777, p_share: true });
    const as = (user: string) => `
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true);
      select set_config('request.jwt.claim.sub', '${user}', true);
    `;
    // Another member: RLS hides the row (zero rows), and no write is possible.
    const other = psql(`${as(c.thirdUser)} select count(*) from public.member_spend_limits; rollback;`).split("\n").filter((l) => /^\d+$/.test(l));
    expect(other).toEqual(["0"]);
    const otherAmount = psql(`${as(c.thirdUser)} select comfortable_minor from public.member_spend_limits where member_id = '${c.friendMember}'; rollback;`);
    expect(otherAmount).not.toContain("777777");
    expect(psqlError(`${as(c.thirdUser)} update public.member_spend_limits set share = false;`)).toMatch(/permission denied/);
    expect(psqlError(`${as(c.thirdUser)} delete from public.member_spend_limits;`)).toMatch(/permission denied/);
    expect(psqlError(`${as(c.thirdUser)} insert into public.member_spend_limits (trip_id, member_id, comfortable_minor) values ('${c.tripId}', '${c.thirdMember}', 5);`)).toMatch(/permission denied/);
    // The owner sees exactly their row.
    const mine = psql(`${as(c.friendUser)} select comfortable_minor from public.member_spend_limits; rollback;`).split("\n").filter((l) => /^\d+$/.test(l));
    expect(mine).toEqual(["777777"]);
    // anon has no access at all.
    expect(psqlError(`begin; set local role anon; select * from public.member_spend_limits;`)).toMatch(/permission denied/);
    expect(psqlError(`begin; set local role anon; select * from public.budget_items;`)).toMatch(/permission denied/);
  });

  it("sets, updates and clears your own limit, with range checks", async () => {
    const c = await setup();
    const set = (amount: number | null, share = false) => c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: amount, p_share: share });
    for (const bad of [0, -1, 1_000_000_000_001]) expect((await set(bad)).error?.code, String(bad)).toBe("23514");
    expect((await set(null)).error).not.toBeNull();
    expect((await set(1)).error).toBeNull();
    expect((await set(1_000_000_000_000, true)).error).toBeNull();
    expect((await c.friend.from("member_spend_limits").select("comfortable_minor, share")).data).toEqual([{ comfortable_minor: 1_000_000_000_000, share: true }]);
    expect((await set(2500, false)).error).toBeNull();
    expect((await c.friend.from("member_spend_limits").select("comfortable_minor, share")).data).toEqual([{ comfortable_minor: 2500, share: false }]);
    expect((await c.friend.rpc("clear_my_spend_limit", { p_trip: c.tripId })).error).toBeNull();
    expect((await c.friend.from("member_spend_limits").select("*")).data).toEqual([]);
    // Clearing when there is nothing is fine, and never touches anyone else's row.
    await c.org.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 900, p_share: false });
    expect((await c.friend.rpc("clear_my_spend_limit", { p_trip: c.tripId })).error).toBeNull();
    expect((await c.org.from("member_spend_limits").select("comfortable_minor")).data).toEqual([{ comfortable_minor: 900 }]);
  });
});

/** Everyone who is a plain number with one significant figure: 7, 40, 600000. */
const ONE_SIG_FIG = /^[1-9]0*$/;

describe("budget guidance", () => {
  const setLimit = (client: SupabaseClient, c: Ctx, amount: number, share = false) =>
    client.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: amount, p_share: share });

  /** Five members (organizer, Leo, Mia and two more) with the given amounts, in that order. */
  async function fiveResponders(c: Ctx, amounts: number[], shares: boolean[] = [false, false, false, false, false]) {
    const four = await joinAs(c, "Ana");
    const five = await joinAs(c, "Ben");
    const who = [c.org, c.friend, c.third, four.client, five.client];
    for (let i = 0; i < 5; i++) expect((await setLimit(who[i], c, amounts[i], shares[i])).error).toBeNull();
    return who;
  }

  it("is members-only", async () => {
    const c = await setup();
    expect((await c.stranger.rpc("budget_guidance", { p_trip: c.tripId })).error?.message).toContain("not a member");
    expect((await visitor().rpc("budget_guidance", { p_trip: c.tripId })).error?.code).toBe("42501");
    expect((await c.org.rpc("budget_guidance", { p_trip: NIL })).error?.message).toContain("not a member");
  });

  it("is empty with nobody responding, and has no lowest value at all", async () => {
    const c = await setup();
    const g = await guidance(c.org, c);
    expect(g).toEqual({ responders: 0, typical_minor: null, shared: [] });
    expect(Object.keys(g).sort()).toEqual(["responders", "shared", "typical_minor"]);
  });

  it("returns no aggregate below 5 responders, whoever asks", async () => {
    const c = await setup();
    const four = await joinAs(c, "Ana");
    await setLimit(c.friend, c, 31111);
    await setLimit(c.third, c, 42222);
    await setLimit(c.org, c, 50505);
    await setLimit(four.client, c, 60606);
    for (const who of [c.org, c.friend, c.third, four.client]) {
      const g = await guidance(who, c);
      expect(g).toEqual({ responders: 4, typical_minor: null, shared: [] });
      expect(JSON.stringify(g)).not.toMatch(/31111|42222|50505|60606/);
    }
  });

  it("returns no aggregate unless at least 3 responders are not sharing", async () => {
    const c = await setup();
    // 5 responders, but only 2 keep theirs private.
    await fiveResponders(c, [11111, 22222, 33333, 44444, 55555], [true, true, true, false, false]);
    const g = await guidance(c.org, c);
    expect(g.responders).toBe(5);
    expect(g.typical_minor).toBeNull();
    expect(g.shared).toHaveLength(3);
    expect(JSON.stringify(g)).not.toMatch(/44444|55555/);
  });

  it("two of three members sharing with one private: nothing aggregate, and the private amount stays hidden", async () => {
    const c = await setup();
    await setLimit(c.friend, c, 31111, true);
    await setLimit(c.third, c, 42222, true);
    await setLimit(c.org, c, 53333, false);
    for (const who of [c.org, c.friend, c.third]) {
      const g = await guidance(who, c);
      expect(g.responders).toBe(3);
      expect(g.typical_minor).toBeNull();
      expect(g.shared).toEqual([
        { member_id: c.friendMember, amount_minor: 31111 },
        { member_id: c.thirdMember, amount_minor: 42222 },
      ]);
      expect(JSON.stringify(g)).not.toContain("53333");
    }
  });

  it("gives the median rounded to one significant figure from 5 responders (3 private)", async () => {
    const c = await setup();
    // Sorted: 12000, 38000, 438000, 520000, 910000 -> median 438000 -> 400000.
    await fiveResponders(c, [520000, 12000, 910000, 438000, 38000]);
    for (const who of [c.org, c.friend]) {
      const g = await guidance(who, c);
      expect(g).toEqual({ responders: 5, typical_minor: 400000, shared: [] });
      expect(JSON.stringify(g)).not.toContain("438000");
    }
  });

  it("rounds half up, uses the lower middle value for an even count, and keeps single digits", async () => {
    // Median 450000 -> 500000 (half up).
    let c = await setup();
    await fiveResponders(c, [1000, 2000, 450000, 800000, 900000]);
    expect((await guidance(c.org, c)).typical_minor).toBe(500000);
    // 6 responders: lower middle (third) value 43800 -> 40000.
    c = await setup();
    const six = await fiveResponders(c, [10000, 20000, 43800, 51000, 60000]);
    const sixth = await joinAs(c, "Cy");
    await setLimit(sixth.client, c, 70000);
    const g = await guidance(six[0], c);
    expect(g).toEqual({ responders: 6, typical_minor: 40000, shared: [] });
    // Single digit amounts are already one significant figure.
    c = await setup();
    await fiveResponders(c, [7, 7, 7, 7, 7]);
    expect((await guidance(c.org, c)).typical_minor).toBe(7);
    // 95 rounds up to 100; 949999 stays 900000.
    c = await setup();
    await fiveResponders(c, [1, 2, 95, 96, 97]);
    expect((await guidance(c.org, c)).typical_minor).toBe(100);
  });

  it("is not moved off its band by one extreme responder", async () => {
    const c = await setup();
    const who = await fiveResponders(c, [520000, 12000, 910000, 438000, 38000]);
    expect((await guidance(c.org, c)).typical_minor).toBe(400000);
    await setLimit(who[2], c, 1_000_000_000_000);
    expect((await guidance(c.org, c)).typical_minor).toBe(400000);
    await setLimit(who[2], c, 1);
    const g = await guidance(c.org, c);
    expect(ONE_SIG_FIG.test(String(g.typical_minor))).toBe(true);
  });

  it("only ever returns a one-significant-figure number or null, however many guest accounts join", async () => {
    const c = await setup();
    const victim = 31111;
    await setLimit(c.friend, c, victim);
    const seen: (number | null)[] = [];
    // An attacker adds guest accounts one at a time, each setting a limit; after every join the
    // output is read by the attacker (the organizer here) and by the victim.
    for (let i = 0; i < 7; i++) {
      const g = await joinAs(c, `Guest ${i}`);
      await setLimit(g.client, c, 20000 + i * 7919);
      for (const who of [c.org, c.friend]) {
        const out = await guidance(who, c);
        expect(JSON.stringify(out)).not.toContain(String(victim));
        expect(out.shared).toEqual([]);
        if (out.typical_minor !== null) expect(String(out.typical_minor)).toMatch(ONE_SIG_FIG);
        if (who === c.org) seen.push(out.typical_minor);
      }
    }
    // Early on there were too few responders; later a value appears, but only ever coarse.
    expect(seen[0]).toBeNull();
    expect(seen.some((v) => v !== null)).toBe(true);
    // Even a limit equal to a round number never returns anyone's exact non-round value.
    expect(seen.every((v) => v === null || v !== victim)).toBe(true);
  });

  it("lists only opted-in amounts in `shared` and nothing else", async () => {
    const c = await setup();
    await setLimit(c.friend, c, 31111, true);
    await setLimit(c.third, c, 42222, false);
    let g = await guidance(c.org, c);
    expect(g.responders).toBe(2);
    expect(g.typical_minor).toBeNull();
    expect(g.shared).toEqual([{ member_id: c.friendMember, amount_minor: 31111 }]);
    expect(JSON.stringify(g)).not.toContain("42222");
    await setLimit(c.friend, c, 31111, false);
    expect((await guidance(c.third, c)).shared).toEqual([]);
    await setLimit(c.third, c, 42222, true);
    g = await guidance(c.org, c);
    expect(g.shared).toEqual([{ member_id: c.thirdMember, amount_minor: 42222 }]);
    expect(JSON.stringify(g)).not.toContain("31111");
  });

  it("keeps each trip's guidance separate", async () => {
    const c = await setup();
    await setLimit(c.friend, c, 5555, true);
    const other = await guest();
    const otherTrip = await createTrip(other, "Other", "Zed", 4);
    const r = await other.rpc("budget_guidance", { p_trip: otherTrip.id });
    expect(r.data).toEqual({ responders: 0, typical_minor: null, shared: [] });
  });
});

describe("limit change rate limit", () => {
  it("allows 5 changes (sets or clears) per trip per 24 hours, per member", async () => {
    const c = await setup();
    const set = (client: SupabaseClient, n: number) => client.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 1000 + n, p_share: false });
    for (let i = 0; i < 3; i++) expect((await set(c.friend, i)).error, `set ${i}`).toBeNull();
    expect((await c.friend.rpc("clear_my_spend_limit", { p_trip: c.tripId })).error).toBeNull();
    expect((await set(c.friend, 4)).error).toBeNull();
    // The sixth change in a day is refused, whether it sets or clears.
    expect((await set(c.friend, 5)).error?.message).toContain("up to 5 times");
    // The value from the fifth change stands.
    expect((await c.friend.from("member_spend_limits").select("comfortable_minor")).data).toEqual([{ comfortable_minor: 1004 }]);
    // Other members are unaffected, and so is another trip for the same person.
    expect((await set(c.third, 0)).error).toBeNull();
    const otherTrip = await createTrip(c.friend, "Mine", "Leo", 4);
    expect((await c.friend.rpc("set_my_spend_limit", { p_trip: otherTrip.id, p_amount: 5, p_share: false })).error).toBeNull();
  });

  it("never blocks changes that only reduce exposure, but still counts them", async () => {
    const c = await setup();
    const set = (amount: number, share: boolean) => c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: amount, p_share: share });
    expect((await set(5000, true)).error).toBeNull(); // 1
    for (let i = 2; i <= 5; i++) expect((await set(5000 + i, true)).error).toBeNull(); // 2..5, now at 5000 + 5, shared
    // Allowance exhausted: raising exposure is refused.
    expect((await set(7000, true)).error?.message).toContain("up to 5 times");
    expect((await set(5005, true)).error?.message).toContain("up to 5 times");
    // Unsharing with an unchanged amount still works (and a changed amount does not).
    expect((await set(6000, false)).error?.message).toContain("up to 5 times");
    expect((await set(5005, false)).error).toBeNull();
    expect((await c.friend.from("member_spend_limits").select("comfortable_minor, share")).data).toEqual([{ comfortable_minor: 5005, share: false }]);
    // Flipping share back on is exposure: refused.
    expect((await set(5005, true)).error?.message).toContain("up to 5 times");
    // Clearing always works...
    expect((await c.friend.rpc("clear_my_spend_limit", { p_trip: c.tripId })).error).toBeNull();
    expect((await c.friend.from("member_spend_limits").select("*")).data).toEqual([]);
    // ...but a clear then set cycle is refused while over the allowance.
    expect((await set(5005, false)).error?.message).toContain("up to 5 times");
    // Clearing again with nothing there is still fine.
    expect((await c.friend.rpc("clear_my_spend_limit", { p_trip: c.tripId })).error).toBeNull();
  });

  it.skipIf(!dockerAvailable)("cannot grow the change log by spamming clear, and clearing nothing records nothing", async () => {
    const c = await setup();
    const changes = () => Number(psql(`select count(*) from public.member_spend_limit_changes where trip_id = '${c.tripId}' and member_id = '${c.friendMember}';`));
    // Clear on an empty state records nothing.
    for (let i = 0; i < 3; i++) expect((await c.friend.rpc("clear_my_spend_limit", { p_trip: c.tripId })).error).toBeNull();
    expect(changes()).toBe(0);
    // Use up the allowance with 4 sets and a clear (5 changes).
    for (let i = 0; i < 4; i++) expect((await c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 100 + i, p_share: false })).error).toBeNull();
    expect((await c.friend.rpc("clear_my_spend_limit", { p_trip: c.tripId })).error).toBeNull();
    expect(changes()).toBe(5);
    // Spamming clear 50 times never errors and never grows the log past 5.
    for (let i = 0; i < 50; i++) expect((await c.friend.rpc("clear_my_spend_limit", { p_trip: c.tripId })).error).toBeNull();
    expect(changes()).toBeLessThanOrEqual(5);
    // Sets stay refused while over the allowance.
    expect((await c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 100, p_share: false })).error?.message).toContain("up to 5 times");
    expect(changes()).toBe(5);
    // Another member's allowance and log are untouched.
    expect(Number(psql(`select count(*) from public.member_spend_limit_changes where member_id = '${c.thirdMember}';`))).toBe(0);
    expect((await c.third.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 100, p_share: false })).error).toBeNull();
  });

  it.skipIf(!dockerAvailable)("frees up again after 24 hours, and the counter table is closed to clients", async () => {
    const c = await setup();
    for (let i = 0; i < 5; i++) await c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 100 + i, p_share: false });
    expect((await c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 1, p_share: false })).error).not.toBeNull();
    psql(`update public.member_spend_limit_changes set changed_at = now() - interval '25 hours' where member_id = '${c.friendMember}';`);
    expect((await c.friend.rpc("set_my_spend_limit", { p_trip: c.tripId, p_amount: 1, p_share: false })).error).toBeNull();
    expect((await c.friend.from("member_spend_limit_changes").select("*")).error).not.toBeNull();
    expect((await visitor().from("member_spend_limit_changes").select("*")).error).not.toBeNull();
    expect(psql(`select count(*) from pg_publication_tables where tablename = 'member_spend_limit_changes';`)).toBe("0");
  });
});

describe.skipIf(!dockerAvailable)("realtime guard parity", () => {
  it("publishes budget_items exactly once and never member_spend_limits", () => {
    const out = psql(`
      select tablename from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('budget_items', 'member_spend_limits')
      order by 1;
    `);
    expect(out).toBe("budget_items");
    const count = psql(`select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'budget_items';`);
    expect(count).toBe("1");
  });

  it("gives budget_items an opaque id key, a trip_id column and an index", () => {
    expect(psql(`
      select string_agg(a.attname, ',' order by a.attnum)
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'p' and c.conrelid = 'public.budget_items'::regclass;
    `)).toBe("id");
    expect(psql(`
      select is_nullable from information_schema.columns
      where table_schema = 'public' and table_name = 'budget_items' and column_name = 'trip_id';
    `)).toBe("NO");
    expect(psql(`select count(*) from pg_indexes where schemaname = 'public' and tablename = 'budget_items' and indexdef ~ '\\(trip_id\\)';`)).toBe("1");
  });

  it("selects only through row-level security", () => {
    expect(psql(`select relrowsecurity from pg_class where oid = 'public.budget_items'::regclass;`)).toBe("t");
    expect(psql(`select relrowsecurity from pg_class where oid = 'public.member_spend_limits'::regclass;`)).toBe("t");
    // No client role holds any write privilege on either table.
    expect(psql(`
      select count(*) from information_schema.role_table_grants
      where table_schema = 'public' and table_name in ('budget_items', 'member_spend_limits')
        and grantee in ('anon', 'authenticated', 'PUBLIC') and privilege_type <> 'SELECT';
    `)).toBe("0");
    expect(psql(`
      select count(*) from information_schema.role_table_grants
      where table_schema = 'public' and table_name in ('budget_items', 'member_spend_limits') and grantee = 'anon';
    `)).toBe("0");
  });
});

describe.skipIf(!dockerAvailable)("function privileges", () => {
  it("lets only authenticated execute the client functions and no one the helpers", () => {
    const fns = [
      "set_trip_budget(uuid,bigint,text)",
      "add_budget_item(uuid,text,text,bigint,text,uuid)",
      "update_budget_item(uuid,text,text,bigint,text,uuid)",
      "delete_budget_item(uuid)",
      "settle_budget_item(uuid,uuid)",
      "unsettle_budget_item(uuid)",
      "set_my_spend_limit(uuid,bigint,boolean)",
      "clear_my_spend_limit(uuid)",
      "budget_guidance(uuid)",
    ];
    const helpers = ["check_budget_item_fields(text,text,bigint,text)", "check_budget_item_member(uuid,uuid)", "note_spend_limit_change(uuid,uuid,boolean)"];
    const q = (role: string, f: string) => `has_function_privilege('${role}', 'public.${f}', 'execute')`;
    const out = psql(`select ${[
      ...fns.map((f) => q("anon", f)),
      ...fns.map((f) => q("authenticated", f)),
      ...helpers.map((f) => q("anon", f)),
      ...helpers.map((f) => q("authenticated", f)),
    ].join(", ")};`);
    const expected = [...fns.map(() => "f"), ...fns.map(() => "t"), ...helpers.map(() => "f"), ...helpers.map(() => "f")].join("|");
    expect(out).toBe(expected);
  });

  it("has exactly one add_expense and one update_expense (no ambiguous old overloads)", () => {
    expect(psql(`select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('add_expense', 'update_expense');`)).toBe("2");
  });
});
