// tests/rls/guest-transfer.test.ts
import { execFileSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { account, createTrip, guest, visitor } from "./helpers";

const container = process.env.TRAVELLA_DB_CONTAINER ?? "supabase_db_travella";
const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: sql,
    encoding: "utf8",
  }).trim();

const uidOf = async (c: SupabaseClient) => (await c.auth.getSession()).data.session!.user.id;

async function ticket(c: SupabaseClient) {
  const { data, error } = await c.rpc("create_guest_transfer");
  if (error) throw error;
  return data as string;
}
const claim = (c: SupabaseClient, secret: string) => c.rpc("claim_guest_transfer", { p_secret: secret });

async function join(c: SupabaseClient, code: string, name: string) {
  const { error } = await c.rpc("join_trip", { p_code: code, p_display_name: name });
  if (error) throw error;
}
async function membersOf(c: SupabaseClient, trip: string) {
  const { data, error } = await c.from("members").select("id, user_id, display_name, role").eq("trip_id", trip).order("created_at");
  if (error) throw error;
  return data;
}
async function ok<T>(p: PromiseLike<{ data: T; error: unknown }>) {
  const { data, error } = await p;
  if (error) throw error;
  return data as NonNullable<T>;
}

describe("guest transfer", () => {
  it("gives a ticket to a guest whose only trips are ones they left, and none with no trips", async () => {
    expect(await ticket(await guest())).toBeNull();
    const host = await guest();
    const g = await guest();
    const trip = await createTrip(host, "Left", "Priya");
    await join(g, trip.invite_code, "Leo");
    await ok(g.rpc("leave_trip", { p_trip: trip.id }));
    const a = await account();
    expect((await claim(a, await ticket(g))).error).toBeNull();
    const rows = await membersOf(host, trip.id);
    expect(rows.map((m) => [m.display_name, m.user_id])).toContainEqual(["Leo", await uidOf(a)]);
  });

  it("moves a guest's trip, including the organizer role, and removes the guest", async () => {
    const g = await guest();
    const trip = await createTrip(g, "Mine", "Maya");
    const guestId = await uidOf(g);
    const a = await account();
    const { data, error } = await claim(a, await ticket(g));
    expect(error).toBeNull();
    expect(data).toBe(1);
    const [m] = await membersOf(a, trip.id);
    expect(m).toMatchObject({ user_id: await uidOf(a), display_name: "Maya", role: "organizer" });
    const t = await ok(a.from("trips").select("organizer_id").eq("id", trip.id).single());
    expect(t.organizer_id).toBe(await uidOf(a));
    expect(psql(`select count(*) from auth.users where id = '${guestId}'`)).toBe("0");
  });

  it("merges two entries in one trip without losing history", async () => {
    const a = await account();
    const g = await guest();
    const friend = await guest();
    const trip = await createTrip(g, "Shared", "Phone me"); // the guest organizes
    await join(a, trip.invite_code, "Laptop me");
    await join(friend, trip.invite_code, "Leo");

    const rows = await membersOf(g, trip.id);
    const [gm, am, fm] = [rows[0].id, rows[1].id, rows[2].id];

    await ok(g.rpc("propose_place", { p_trip: trip.id, p_kind: "activity", p_title: "Boat", p_url: "", p_note: "" }));
    const p = await ok(g.from("proposals").select("id").eq("trip_id", trip.id).single());
    await ok(g.rpc("vote_proposal", { p_proposal: p.id, p_vote: "down", p_note: "" }));
    await ok(a.rpc("vote_proposal", { p_proposal: p.id, p_vote: "up", p_note: "" }));
    await ok(g.rpc("set_my_spend_limit", { p_trip: trip.id, p_amount: 10000, p_share: false }));
    await ok(a.rpc("set_my_spend_limit", { p_trip: trip.id, p_amount: 20000, p_share: false }));
    const both = await ok(
      g.rpc("add_expense", { p_trip: trip.id, p_title: "Dinner", p_amount_minor: 9000, p_paid_by: gm, p_participants: [gm, am, fm], p_spent_on: null }),
    );
    await ok(g.rpc("add_settlement", { p_trip: trip.id, p_from: am, p_to: gm, p_amount_minor: 100 }));
    await ok(friend.rpc("add_settlement", { p_trip: trip.id, p_from: fm, p_to: gm, p_amount_minor: 200 }));

    expect((await claim(a, await ticket(g))).error).toBeNull();

    const after = await membersOf(a, trip.id);
    expect(after.map((m) => [m.id, m.display_name, m.role])).toEqual([
      [am, "Laptop me", "organizer"],
      [fm, "Leo", "member"],
    ]);
    const votes = await ok(a.from("proposal_votes").select("member_id, vote").eq("proposal_id", p.id));
    expect(votes).toEqual([{ member_id: am, vote: "up" }]);
    expect(psql(`select comfortable_minor from public.member_spend_limits where trip_id = '${trip.id}'`)).toBe("20000");
    const expense = await ok(a.from("expenses").select("paid_by, created_by, participants").eq("id", both as string).single());
    expect(expense).toEqual({ paid_by: am, created_by: am, participants: [am, fm] });
    const settlements = await ok(a.from("settlements").select("from_member, to_member, amount_minor").eq("trip_id", trip.id));
    expect(settlements).toEqual([{ from_member: fm, to_member: am, amount_minor: 200 }]);
    const t = await ok(a.from("trips").select("organizer_id").eq("id", trip.id).single());
    expect(t.organizer_id).toBe(await uidOf(a));
  });

  it("carries every kind of history across, and only drops what the account already had", async () => {
    const a = await account();
    const g = await guest();
    const friend = await guest();
    const trip = await createTrip(a, "Everything", "Laptop me"); // the account organizes this one
    await join(friend, trip.invite_code, "Leo");
    await join(g, trip.invite_code, "Phone me");
    const solo = await createTrip(g, "Only the guest", "Phone me");
    const [am, fm, gm] = (await membersOf(a, trip.id)).map((m) => m.id);

    // Seeded directly so that every column that names a member holds the guest's row.
    const t = `'${trip.id}'`;
    const [poll, shared, own, place, other, plan, plan2] = Array.from({ length: 7 }, () => `'${crypto.randomUUID()}'`);
    psql(`
      insert into public.date_polls (id, trip_id, window_start, window_end, nights) values (${poll}, ${t}, '2027-05-01', '2027-05-09', 3);
      insert into public.date_availability (poll_id, trip_id, member_id, day) values
        (${poll}, ${t}, '${am}', '2027-05-01'), (${poll}, ${t}, '${gm}', '2027-05-01'), (${poll}, ${t}, '${gm}', '2027-05-02');
      insert into public.date_options (id, trip_id, start_date, end_date, created_by) values
        (${shared}, ${t}, '2027-05-01', '2027-05-04', '${gm}'), (${own}, ${t}, '2027-05-02', '2027-05-05', '${am}');
      insert into public.date_option_votes (option_id, trip_id, member_id, vote) values
        (${shared}, ${t}, '${am}', 'up'), (${shared}, ${t}, '${gm}', 'down'), (${own}, ${t}, '${gm}', 'maybe');
      insert into public.proposals (id, trip_id, proposed_by, kind, title) values
        (${place}, ${t}, '${gm}', 'place', 'Boat'), (${other}, ${t}, '${am}', 'place', 'Hike');
      insert into public.proposal_votes (proposal_id, trip_id, member_id, vote) values (${other}, ${t}, '${gm}', 'down');
      insert into public.plan_proposals (id, trip_id, title, destination, payload, total_minor, created_by) values
        (${plan}, ${t}, 'A', 'Lisbon', '{}', 0, '${gm}'), (${plan2}, ${t}, 'B', 'Lisbon', '{}', 0, '${am}');
      insert into public.plan_proposal_votes (plan_proposal_id, trip_id, member_id, vote) values
        (${plan}, ${t}, '${am}', 'up'), (${plan}, ${t}, '${gm}', 'down'), (${plan2}, ${t}, '${gm}', 'maybe');
      insert into public.trip_preferences (trip_id, payload, updated_by) values (${t}, '{}', '${gm}');
      insert into public.itinerary_items (trip_id, day, title, added_by) values (${t}, '2027-05-02', 'Walk', '${gm}');
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, member_id, created_by)
        values (${t}, 'food', 'Snacks', 500, 'per_group', '${gm}', '${gm}');
      insert into public.member_spend_limits (trip_id, member_id, comfortable_minor) values (${t}, '${gm}', 700);
      insert into public.member_spend_limit_changes (trip_id, member_id) values (${t}, '${am}'), (${t}, '${gm}');
      insert into public.expenses (trip_id, title, amount_minor, paid_by, participants, spent_on, created_by) values
        (${t}, 'Guest only', 100, '${gm}', array['${gm}']::uuid[], '2027-05-02', '${gm}'),
        (${t}, 'With Leo', 300, '${fm}', array['${fm}', '${gm}']::uuid[], '2027-05-02', '${fm}');
      insert into public.settlements (trip_id, from_member, to_member, amount_minor, created_by) values
        (${t}, '${gm}', '${am}', 1, '${gm}'), (${t}, '${am}', '${gm}', 2, '${am}'), (${t}, '${gm}', '${fm}', 3, '${gm}');
    `);

    const { data, error } = await claim(a, await ticket(g));
    expect(error).toBeNull();
    expect(data).toBe(2);

    const who = (col: string) =>
      `case ${col} when '${am}' then 'account' when '${fm}' then 'leo' when '${gm}' then 'guest' else 'other' end`;
    const rows = (sql: string) => psql(sql).split("\n");
    const all = (table: string, cols: string[]) =>
      rows(`select concat_ws(' ', ${cols.join(", ")}) from public.${table} where trip_id = ${t} order by 1`);

    expect(all("date_availability", [who("member_id"), "day"])).toEqual(["account 2027-05-01", "account 2027-05-02"]);
    expect(all("date_options", [who("created_by"), "start_date"])).toEqual(["account 2027-05-01", "account 2027-05-02"]);
    expect(all("date_option_votes", [who("member_id"), "vote"])).toEqual(["account maybe", "account up"]);
    expect(all("proposals", [who("proposed_by"), "title"])).toEqual(["account Boat", "account Hike"]);
    expect(all("proposal_votes", [who("member_id"), "vote"])).toEqual(["account down"]);
    expect(all("plan_proposals", [who("created_by"), "title"])).toEqual(["account A", "account B"]);
    expect(all("plan_proposal_votes", [who("member_id"), "vote"])).toEqual(["account maybe", "account up"]);
    expect(all("trip_preferences", [who("updated_by")])).toEqual(["account"]);
    expect(all("itinerary_items", [who("added_by"), "title"])).toEqual(["account Walk"]);
    expect(all("budget_items", [who("member_id"), who("created_by")])).toEqual(["account account"]);
    expect(all("member_spend_limits", [who("member_id"), "comfortable_minor"])).toEqual(["account 700"]);
    expect(all("member_spend_limit_changes", [who("member_id")])).toEqual(["account", "account"]);
    expect(
      all("expenses", ["title", who("paid_by"), who("created_by"), who("participants[1]"), `case when cardinality(participants) > 1 then ${who("participants[2]")} end`]),
    ).toEqual(["Guest only account account account", "With Leo leo leo account leo"]);
    expect(all("settlements", [who("from_member"), who("to_member"), who("created_by"), "amount_minor"])).toEqual([
      "account leo account 3",
    ]);
    expect((await membersOf(a, trip.id)).map((m) => [m.id, m.role])).toEqual([
      [am, "organizer"],
      [fm, "member"],
    ]);
    expect((await membersOf(a, solo.id)).map((m) => [m.user_id, m.role])).toEqual([[await uidOf(a), "organizer"]]);
  });

  it("keeps only the newest ticket for a guest", async () => {
    const g = await guest();
    await createTrip(g);
    const first = await ticket(g);
    const second = await ticket(g);
    const a = await account();
    expect((await claim(a, first)).error?.message).toContain("this transfer has expired");
    expect((await claim(a, second)).error).toBeNull();
  });

  it("works once, only with a real secret, and only for a permanent account", async () => {
    const g = await guest();
    const trip = await createTrip(g);
    const secret = await ticket(g);
    const stranger = await guest();
    expect((await claim(stranger, secret)).error?.message).toContain("sign in to your account first");
    expect((await claim(visitor(), secret)).error).not.toBeNull();
    const a = await account();
    expect((await claim(a, "nope")).error?.message).toContain("this transfer has expired");
    expect((await claim(a, secret)).error).toBeNull();
    expect((await claim(await account(), secret)).error?.message).toContain("this transfer has expired");
    expect((await membersOf(a, trip.id)).length).toBe(1);
  });

  it("refuses an expired ticket and one whose guest became an account", async () => {
    const g = await guest();
    await createTrip(g);
    const old = await ticket(g);
    psql(`update public.guest_transfers set expires_at = now() - interval '1 minute' where guest_user_id = '${await uidOf(g)}'`);
    expect((await claim(await account(), old)).error?.message).toContain("this transfer has expired");

    const fresh = await ticket(g);
    psql(`update auth.users set is_anonymous = false where id = '${await uidOf(g)}'`);
    expect((await claim(await account(), fresh)).error?.message).toContain("this transfer has expired");
  });

  it("is only offered to guests, and the table is closed to clients", async () => {
    const a = await account();
    expect((await a.rpc("create_guest_transfer")).error?.message).toContain("only a guest can do this");
    expect((await a.from("guest_transfers").select("*")).error).not.toBeNull();
    expect((await a.rpc("merge_member", { p_from: crypto.randomUUID(), p_into: crypto.randomUUID() })).error).not.toBeNull();
  });

  it("handles every column that points at a member or a user", () => {
    // If this fails, a new reference was added: teach merge_member about it, then update the list.
    const found = psql(`
      select conrelid::regclass || '.' || a.attname
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = 'public.members'::regclass
      order by 1`).split("\n");
    expect(found).toEqual([
      "bookings.created_by",
      "bookings.responsible_id",
      "budget_items.created_by",
      "budget_items.member_id",
      "date_availability.member_id",
      "date_option_votes.member_id",
      "date_options.created_by",
      "expenses.created_by",
      "expenses.paid_by",
      "itinerary_items.added_by",
      "member_spend_limit_changes.member_id",
      "member_spend_limits.member_id",
      "plan_proposal_votes.member_id",
      "plan_proposals.created_by",
      "proposal_votes.member_id",
      "proposals.proposed_by",
      "settlements.created_by",
      "settlements.from_member",
      "settlements.to_member",
      "trip_preferences.updated_by",
    ]);
    // Arrays of member ids have no foreign key, so list them too.
    const arrays = psql(`
      select table_name || '.' || column_name from information_schema.columns
      where table_schema = 'public' and udt_name = '_uuid'
      order by 1`).split("\n");
    expect(arrays).toEqual(["expenses.participants"]);
    // A new reference to a user: teach claim_guest_transfer about it.
    const users = psql(`
      select t.relname || '.' || a.attname
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = 'auth.users'::regclass and t.relnamespace = 'public'::regnamespace
      order by 1`).split("\n");
    expect(users).toEqual(["guest_transfers.guest_user_id", "members.user_id", "trips.organizer_id"]);
  });
});
