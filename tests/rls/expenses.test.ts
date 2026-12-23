import { execFileSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { splitEqual } from "../../src/lib/money";
import { createTrip, guest, visitor } from "./helpers";

const container = process.env.TRAVELLA_DB_CONTAINER ?? "supabase_db_travella";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  ).trim();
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
};

async function setup(): Promise<Ctx> {
  const org = await guest();
  const trip = await createTrip(org, "Expense trip", "Organizer", 8);
  const friend = await guest();
  expect((await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" })).error).toBeNull();
  const third = await guest();
  expect((await third.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Mia" })).error).toBeNull();
  const stranger = await guest();
  const { data: members } = await org.from("members").select("id, display_name").eq("trip_id", trip.id);
  const idOf = (name: string) => members!.find((m) => m.display_name === name)!.id as string;
  return {
    org, friend, third, stranger, trip, tripId: trip.id,
    orgMember: idOf("Organizer"), friendMember: idOf("Leo"), thirdMember: idOf("Mia"),
  };
}

type ExpenseOver = Partial<{
  title: string; amount: number; paidBy: string; people: string[]; on: string | null;
}>;

function add(client: SupabaseClient, c: Ctx, over: ExpenseOver = {}) {
  return client.rpc("add_expense", {
    p_trip: c.tripId,
    p_title: over.title ?? "Dinner",
    p_amount_minor: over.amount ?? 9000,
    p_paid_by: over.paidBy ?? c.orgMember,
    p_participants: over.people ?? [c.orgMember, c.friendMember],
    p_spent_on: over.on === undefined ? "2027-06-04" : over.on,
  });
}

function update(client: SupabaseClient, c: Ctx, expense: string, over: ExpenseOver = {}) {
  return client.rpc("update_expense", {
    p_expense: expense,
    p_title: over.title ?? "Changed",
    p_amount_minor: over.amount ?? 1234,
    p_paid_by: over.paidBy ?? c.friendMember,
    p_participants: over.people ?? [c.friendMember],
    p_spent_on: over.on === undefined ? "2027-06-05" : over.on,
  });
}

function pay(client: SupabaseClient, c: Ctx, from: string, to: string, amount = 4500) {
  return client.rpc("add_settlement", { p_trip: c.tripId, p_from: from, p_to: to, p_amount_minor: amount });
}

const NIL = "00000000-0000-0000-0000-000000000000";

describe("reading", () => {
  it("lets members read expenses and settlements, and hides them from non-members and anon", async () => {
    const c = await setup();
    const e = await add(c.friend, c, { title: "Tapas", paidBy: c.friendMember });
    expect(e.error).toBeNull();
    const s = await pay(c.friend, c, c.friendMember, c.orgMember, 100);
    expect(s.error).toBeNull();

    for (const who of [c.org, c.friend, c.third]) {
      const ex = await who.from("expenses").select("id, trip_id, title").eq("trip_id", c.tripId);
      expect(ex.error).toBeNull();
      expect(ex.data).toEqual([{ id: e.data, trip_id: c.tripId, title: "Tapas" }]);
      const st = await who.from("settlements").select("id, trip_id").eq("trip_id", c.tripId);
      expect(st.data).toEqual([{ id: s.data, trip_id: c.tripId }]);
    }
    expect((await c.stranger.from("expenses").select("id")).data ?? []).toEqual([]);
    expect((await c.stranger.from("settlements").select("id")).data ?? []).toEqual([]);
    expect((await visitor().from("expenses").select("id")).data ?? []).toEqual([]);
    expect((await visitor().from("settlements").select("id")).data ?? []).toEqual([]);
  });

  it("has no client write access", async () => {
    const c = await setup();
    const e = await add(c.friend, c);
    const ins = await c.org.from("expenses").insert({
      trip_id: c.tripId, title: "Direct", amount_minor: 1, paid_by: c.orgMember,
      participants: [c.orgMember], spent_on: "2027-06-04", created_by: c.orgMember,
    });
    expect(ins.error).not.toBeNull();
    expect((await c.friend.from("expenses").update({ amount_minor: 1 }).eq("id", e.data).select()).error).not.toBeNull();
    expect((await c.friend.from("expenses").delete().eq("id", e.data).select()).error).not.toBeNull();
    const sIns = await c.org.from("settlements").insert({
      trip_id: c.tripId, from_member: c.orgMember, to_member: c.friendMember, amount_minor: 1, created_by: c.orgMember,
    });
    expect(sIns.error).not.toBeNull();
    const still = await c.org.from("expenses").select("amount_minor").eq("id", e.data).single();
    expect(still.data?.amount_minor).toBe(9000);
  });

  it("does not let clients write the currency column directly", async () => {
    const c = await setup();
    const r = await c.org.from("trips").update({ currency: "EUR" }).eq("id", c.tripId).select();
    expect(r.error).not.toBeNull();
    const row = await c.org.from("trips").select("currency").eq("id", c.tripId).single();
    expect(row.data?.currency).toBe("USD");
  });
});

describe("adding expenses", () => {
  it("lets any member add with any member as payer, and cleans input", async () => {
    const c = await setup();
    const r = await add(c.third, c, {
      title: "\u200b Boat \u00a0", paidBy: c.friendMember, amount: 12345,
      people: [c.friendMember, c.orgMember, c.friendMember], on: "2027-06-05",
    });
    expect(r.error).toBeNull();
    const row = await c.org.from("expenses").select("title, amount_minor, paid_by, participants, spent_on, created_by").eq("id", r.data).single();
    expect(row.data).toMatchObject({
      title: "Boat", amount_minor: 12345, paid_by: c.friendMember, spent_on: "2027-06-05", created_by: c.thirdMember,
    });
    // De-duplicated and stored in member order (organizer joined before Leo).
    expect(row.data?.participants).toEqual([c.orgMember, c.friendMember]);
  });

  it("defaults the date to today", async () => {
    const c = await setup();
    const r = await add(c.org, c, { on: null });
    expect(r.error).toBeNull();
    const row = await c.org.from("expenses").select("spent_on").eq("id", r.data).single();
    expect(row.data?.spent_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("rejects non-members and anon", async () => {
    const c = await setup();
    expect((await add(c.stranger, c)).error?.message).toContain("not a member");
    expect((await add(visitor(), c)).error?.code).toBe("42501");
    expect((await c.org.from("expenses").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });

  it("requires the payer and everyone splitting to be members of this trip", async () => {
    const c = await setup();
    const other = await guest();
    const otherTrip = await createTrip(other, "Other", "Zed", 4);
    const { data: otherMembers } = await other.from("members").select("id").eq("trip_id", otherTrip.id);
    const foreign = otherMembers![0].id as string;

    expect((await add(c.org, c, { paidBy: foreign })).error?.code).toBe("23514");
    expect((await add(c.org, c, { paidBy: NIL })).error?.code).toBe("23514");
    expect((await add(c.org, c, { people: [c.orgMember, foreign] })).error?.code).toBe("23514");
    expect((await add(c.org, c, { people: [] })).error?.code).toBe("23514");
    const nullPayer = await c.org.rpc("add_expense", {
      p_trip: c.tripId, p_title: "x", p_amount_minor: 100, p_paid_by: null,
      p_participants: [c.orgMember], p_spent_on: "2027-06-04",
    });
    expect(nullPayer.error).not.toBeNull();
    const nullPeople = await c.org.rpc("add_expense", {
      p_trip: c.tripId, p_title: "x", p_amount_minor: 100, p_paid_by: c.orgMember,
      p_participants: null, p_spent_on: "2027-06-04",
    });
    expect(nullPeople.error).not.toBeNull();
    expect((await c.org.from("expenses").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });

  it("validates title, amount and date", async () => {
    const c = await setup();
    for (const title of ["", "\t", "\u200b", " \u200b\u00a0\ufeff\u3000 ", "x".repeat(121)]) {
      expect((await add(c.friend, c, { title })).error?.code, JSON.stringify(title)).toBe("23514");
    }
    expect((await add(c.friend, c, { title: "x".repeat(120) })).error).toBeNull();
    for (const amount of [0, -5, 100000001]) {
      expect((await add(c.friend, c, { amount })).error?.code, String(amount)).toBe("23514");
    }
    expect((await add(c.friend, c, { amount: 1 })).error).toBeNull();
    expect((await add(c.friend, c, { amount: 100000000 })).error).toBeNull();
    for (const on of ["1999-12-31", "2101-01-01", "12345-01-01"]) {
      expect((await add(c.friend, c, { on })).error, on).not.toBeNull();
    }
    expect((await add(c.friend, c, { on: "2000-01-01" })).error).toBeNull();
  });

  it("keeps working on a completed trip but refuses a cancelled one", async () => {
    const c = await setup();
    await c.org.from("trips").update({ status: "completed" }).eq("id", c.tripId).select();
    const a = await add(c.friend, c);
    expect(a.error).toBeNull();
    expect((await pay(c.friend, c, c.friendMember, c.orgMember)).error).toBeNull();

    await c.org.from("trips").update({ status: "cancelled" }).eq("id", c.tripId).select();
    expect((await add(c.friend, c)).error?.message).toContain("closed");
    expect((await update(c.friend, c, a.data)).error?.message).toContain("closed");
    expect((await c.friend.rpc("delete_expense", { p_expense: a.data })).error?.message).toContain("closed");
    expect((await pay(c.friend, c, c.friendMember, c.orgMember)).error?.message).toContain("closed");
    expect((await c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "EUR" })).error?.message).toContain("closed");
    // Still readable.
    expect((await c.friend.from("expenses").select("id").eq("trip_id", c.tripId)).data).toHaveLength(1);
  });
});

describe("editing and removing expenses", () => {
  it("lets the creator and the organizer change one, nobody else", async () => {
    const c = await setup();
    const a = await add(c.friend, c, { title: "Boat" });

    expect((await update(c.third, c, a.data)).error?.message).toContain("only the organizer");
    expect((await update(c.stranger, c, a.data)).error?.message).toContain("not a member");
    expect((await update(visitor(), c, a.data)).error?.code).toBe("42501");
    expect((await update(c.org, c, NIL)).error).not.toBeNull();

    expect((await update(c.friend, c, a.data, { title: "Boat trip", amount: 5001, paidBy: c.thirdMember, people: [c.thirdMember, c.orgMember] })).error).toBeNull();
    let row = await c.org.from("expenses").select("title, amount_minor, paid_by, participants, spent_on, created_by").eq("id", a.data).single();
    expect(row.data).toMatchObject({
      title: "Boat trip", amount_minor: 5001, paid_by: c.thirdMember, spent_on: "2027-06-05", created_by: c.friendMember,
    });
    expect(row.data?.participants).toEqual([c.orgMember, c.thirdMember]);

    expect((await update(c.org, c, a.data, { title: "Organizer edit" })).error).toBeNull();
    row = await c.org.from("expenses").select("title, created_by").eq("id", a.data).single();
    expect(row.data).toMatchObject({ title: "Organizer edit", created_by: c.friendMember });
  });

  it("validates edits like adds", async () => {
    const c = await setup();
    const a = await add(c.friend, c);
    expect((await update(c.friend, c, a.data, { title: " \u200b " })).error?.code).toBe("23514");
    expect((await update(c.friend, c, a.data, { amount: 0 })).error?.code).toBe("23514");
    expect((await update(c.friend, c, a.data, { people: [] })).error?.code).toBe("23514");
    expect((await update(c.friend, c, a.data, { paidBy: NIL })).error?.code).toBe("23514");
  });

  it("lets the creator and the organizer remove one, nobody else", async () => {
    const c = await setup();
    const a = await add(c.friend, c);
    expect((await c.third.rpc("delete_expense", { p_expense: a.data })).error?.message).toContain("only the organizer");
    expect((await c.stranger.rpc("delete_expense", { p_expense: a.data })).error?.message).toContain("not a member");
    expect((await visitor().rpc("delete_expense", { p_expense: a.data })).error?.code).toBe("42501");
    expect((await c.org.rpc("delete_expense", { p_expense: NIL })).error).not.toBeNull();
    expect((await c.friend.rpc("delete_expense", { p_expense: a.data })).error).toBeNull();

    const b = await add(c.friend, c);
    expect((await c.org.rpc("delete_expense", { p_expense: b.data })).error).toBeNull();
    expect((await c.org.from("expenses").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });
});

describe("settlements", () => {
  it("rejects paying yourself, strangers, bad amounts and anon", async () => {
    const c = await setup();
    expect((await pay(c.friend, c, c.friendMember, c.friendMember)).error?.code).toBe("23514");
    expect((await pay(c.friend, c, c.friendMember, NIL)).error?.code).toBe("23514");
    expect((await pay(c.friend, c, NIL, c.friendMember)).error?.code).toBe("23514");
    for (const amount of [0, -1, 100000001]) {
      expect((await pay(c.friend, c, c.friendMember, c.orgMember, amount)).error?.code, String(amount)).toBe("23514");
    }
    expect((await pay(c.stranger, c, c.friendMember, c.orgMember)).error?.message).toContain("not a member");
    expect((await pay(visitor(), c, c.friendMember, c.orgMember)).error?.code).toBe("42501");
    const nulls = await c.friend.rpc("add_settlement", { p_trip: c.tripId, p_from: null, p_to: null, p_amount_minor: 100 });
    expect(nulls.error).not.toBeNull();
  });

  it("lets a member record only a payment they sent or received; the organizer any", async () => {
    const c = await setup();
    // Leo -> Organizer: Leo is the sender, Organizer the receiver.
    expect((await pay(c.friend, c, c.friendMember, c.orgMember)).error).toBeNull();
    expect((await pay(c.org, c, c.friendMember, c.orgMember)).error).toBeNull();
    // Mia is neither side of Leo -> Organizer.
    expect((await pay(c.third, c, c.friendMember, c.orgMember)).error?.message).toContain("you can only record");
    // Mia as the receiver is fine.
    expect((await pay(c.third, c, c.friendMember, c.thirdMember)).error).toBeNull();
    // The organizer can record a payment between two other members.
    expect((await pay(c.org, c, c.friendMember, c.thirdMember)).error).toBeNull();
    // Leo cannot record Mia -> Organizer.
    expect((await pay(c.friend, c, c.thirdMember, c.orgMember)).error?.message).toContain("you can only record");
  });

  it("lets the recorder and the organizer remove one, nobody else", async () => {
    const c = await setup();
    const s = await pay(c.friend, c, c.friendMember, c.thirdMember);
    expect((await c.third.rpc("delete_settlement", { p_settlement: s.data })).error?.message).toContain("only the organizer");
    expect((await c.stranger.rpc("delete_settlement", { p_settlement: s.data })).error?.message).toContain("not a member");
    expect((await visitor().rpc("delete_settlement", { p_settlement: s.data })).error?.code).toBe("42501");
    expect((await c.friend.rpc("delete_settlement", { p_settlement: s.data })).error).toBeNull();
    const t = await pay(c.friend, c, c.friendMember, c.thirdMember);
    expect((await c.org.rpc("delete_settlement", { p_settlement: t.data })).error).toBeNull();
    expect((await c.org.from("settlements").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });
});

describe("currency", () => {
  it("is organizer-only, three capital letters, and only while the trip has no money", async () => {
    const c = await setup();
    expect((await c.friend.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "EUR" })).error?.message).toContain("only the organizer");
    expect((await c.stranger.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "EUR" })).error).not.toBeNull();
    expect((await visitor().rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "EUR" })).error?.code).toBe("42501");
    for (const bad of ["eur", "EU", "EURO", "E1R", "", "  "]) {
      expect((await c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: bad })).error, bad).not.toBeNull();
    }
    expect((await c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: null })).error).not.toBeNull();

    expect((await c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "JPY" })).error).toBeNull();
    expect((await c.friend.from("trips").select("currency").eq("id", c.tripId).single()).data?.currency).toBe("JPY");

    const e = await add(c.friend, c);
    expect((await c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "EUR" })).error?.message).toContain("cannot change");
    await c.friend.rpc("delete_expense", { p_expense: e.data });
    expect((await c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "EUR" })).error).toBeNull();

    await pay(c.friend, c, c.friendMember, c.orgMember);
    expect((await c.org.rpc("set_trip_currency", { p_trip: c.tripId, p_currency: "GBP" })).error?.message).toContain("cannot change");
  });
});

describe("caps", () => {
  it("enforces 300 expenses per trip", async () => {
    const c = await setup();
    psql(`
      insert into public.expenses (trip_id, title, amount_minor, paid_by, participants, spent_on, created_by)
      select '${c.tripId}', 'Org ' || g, 100, '${c.orgMember}', array['${c.orgMember}']::uuid[], date '2027-06-04', '${c.orgMember}'
      from generate_series(1, 100) g;
      insert into public.expenses (trip_id, title, amount_minor, paid_by, participants, spent_on, created_by)
      select '${c.tripId}', 'Friend ' || g, 100, '${c.orgMember}', array['${c.orgMember}']::uuid[], date '2027-06-04', '${c.friendMember}'
      from generate_series(1, 100) g;
      insert into public.expenses (trip_id, title, amount_minor, paid_by, participants, spent_on, created_by)
      select '${c.tripId}', 'Mia ' || g, 100, '${c.orgMember}', array['${c.orgMember}']::uuid[], date '2027-06-04', '${c.thirdMember}'
      from generate_series(1, 99) g;
    `);
    // 299 now; one more fits, then the trip is full. Use a fourth member for the per-trip cap.
    const fourth = await guest();
    expect((await fourth.rpc("join_trip", { p_code: c.trip.invite_code, p_display_name: "Ana" })).error).toBeNull();
    expect((await add(fourth, c)).error).toBeNull();
    expect((await add(fourth, c)).error?.message).toContain("most expenses it can hold");
  });

  it("enforces 100 expenses per member by itself", async () => {
    const c = await setup();
    psql(`
      insert into public.expenses (trip_id, title, amount_minor, paid_by, participants, spent_on, created_by)
      select '${c.tripId}', 'Friend ' || g, 100, '${c.orgMember}', array['${c.orgMember}']::uuid[], date '2027-06-04', '${c.friendMember}'
      from generate_series(1, 100) g;
    `);
    expect((await add(c.friend, c)).error?.message).toContain("most expenses you can");
    expect((await add(c.third, c)).error).toBeNull();
  });

  it("enforces 200 settlements per trip", async () => {
    const c = await setup();
    psql(`
      insert into public.settlements (trip_id, from_member, to_member, amount_minor, created_by)
      select '${c.tripId}', '${c.friendMember}', '${c.orgMember}', 1, '${c.friendMember}'
      from generate_series(1, 200) g;
    `);
    expect((await pay(c.friend, c, c.friendMember, c.orgMember)).error?.message).toContain("most payments");
  });

  it("does not exceed a cap under concurrent adds", async () => {
    const c = await setup();
    psql(`
      insert into public.expenses (trip_id, title, amount_minor, paid_by, participants, spent_on, created_by)
      select '${c.tripId}', 'Friend ' || g, 100, '${c.orgMember}', array['${c.orgMember}']::uuid[], date '2027-06-04', '${c.friendMember}'
      from generate_series(1, 98) g;
    `);
    // Leo is at 98 of 100: of six simultaneous adds by Leo, exactly two may succeed.
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => add(c.friend, c, { title: `Race ${i}` })));
    expect(results.filter((r) => !r.error)).toHaveLength(2);
    const count = await c.org
      .from("expenses").select("id", { count: "exact", head: true }).eq("trip_id", c.tripId).eq("created_by", c.friendMember);
    expect(count.count).toBe(100);
  });
});

describe("split rule parity with the client", () => {
  it("split_equal in the database matches splitEqual in the app", async () => {
    const c = await setup();
    const order = [c.orgMember, c.friendMember, c.thirdMember];
    for (const amount of [1, 2, 100, 101, 9000, 12345, 99999999, 100000000]) {
      for (const n of [1, 2, 3]) {
        const ids = order.slice(0, n);
        const db = await c.org.rpc("split_equal", { p_amount: amount, p_members: ids });
        expect(db.error).toBeNull();
        const rows = db.data as { member_id: string; share: number }[];
        const client = splitEqual(amount, ids);
        expect(rows.map((r) => [r.member_id, Number(r.share)])).toEqual([...client]);
      }
    }
  });

  it("stores participants in the order the split rule uses", async () => {
    const c = await setup();
    const e = await add(c.org, c, { amount: 100, people: [c.thirdMember, c.friendMember, c.orgMember] });
    const row = await c.org.from("expenses").select("participants, amount_minor").eq("id", e.data).single();
    expect(row.data?.participants).toEqual([c.orgMember, c.friendMember, c.thirdMember]);
    const db = await c.org.rpc("split_equal", { p_amount: row.data!.amount_minor, p_members: row.data!.participants });
    expect((db.data as { member_id: string; share: number }[]).map((r) => Number(r.share))).toEqual([34, 33, 33]);
  });
});

describe.skipIf(!dockerAvailable)("catalog", () => {
  for (const table of ["expenses", "settlements"]) {
    it(`${table}: opaque id primary key, trip_id, realtime once, select-only`, () => {
      const pk = psql(`
        select string_agg(a.attname, ',') from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
        where c.contype = 'p' and c.conrelid = 'public.${table}'::regclass;
      `);
      expect(pk).toBe("id");
      const notNull = psql(`
        select column_name from information_schema.columns
        where table_schema = 'public' and table_name = '${table}' and column_name = 'trip_id' and is_nullable = 'NO';
      `);
      expect(notNull).toBe("trip_id");
      const n = psql(`
        select count(*) from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = '${table}';
      `);
      expect(n).toBe("1");
      const grants = psql(`
        select grantee || ':' || privilege_type from information_schema.role_table_grants
        where table_schema = 'public' and table_name = '${table}' and grantee in ('anon', 'authenticated') order by 1;
      `);
      expect(grants).toBe("authenticated:SELECT");
      expect(psql(`select relreplident from pg_class where oid = 'public.${table}'::regclass;`)).toBe("d");
      expect(psql(`select relrowsecurity from pg_class where oid = 'public.${table}'::regclass;`)).toBe("t");
    });
  }

  it("lets only authenticated execute the client functions and no one the helpers", () => {
    const fns = [
      "add_expense(uuid,text,bigint,uuid,uuid[],date,text)",
      "update_expense(uuid,text,bigint,uuid,uuid[],date,text)",
      "delete_expense(uuid)",
      "add_settlement(uuid,uuid,uuid,bigint)",
      "delete_settlement(uuid)",
      "set_trip_currency(uuid,text)",
      "split_equal(bigint,uuid[])",
    ];
    const helpers = ["clean_expense_people(uuid,uuid,uuid[])", "check_expense_fields(text,bigint,date)", "check_expense_category(text)"];
    const q = (role: string, f: string) => `has_function_privilege('${role}', 'public.${f}', 'execute')`;
    const out = psql(`select ${[
      ...fns.map((f) => q("anon", f)),
      ...fns.map((f) => q("authenticated", f)),
      ...helpers.map((f) => q("anon", f)),
      ...helpers.map((f) => q("authenticated", f)),
    ].join(", ")};`);
    const expected = [
      ...fns.map(() => "f"), ...fns.map(() => "t"), ...helpers.map(() => "f"), ...helpers.map(() => "f"),
    ].join("|");
    expect(out).toBe(expected);
  });
});
