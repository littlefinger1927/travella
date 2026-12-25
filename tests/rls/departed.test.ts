// tests/rls/departed.test.ts
import { describe, expect, it } from "vitest";
import { account, createTrip, guest, join, ok, psql, uidOf } from "./helpers";

async function setup() {
  const org = await guest();
  const leo = await guest();
  const trip = await createTrip(org, "Departures", "Maya");
  await join(leo, trip.invite_code, "Leo");
  const rows = await ok(org.from("members").select("id").eq("trip_id", trip.id).order("created_at"));
  const [mayaId, leoId] = [rows[0].id, rows[1].id];
  const depart = () => psql(`update public.members set left_at = now() where id = '${leoId}'`);
  return { org, leo, trip, mayaId, leoId, depart };
}

const expense = (trip: string, payer: string, who: string[]) => ({
  p_trip: trip,
  p_title: "Dinner",
  p_amount_minor: 900,
  p_paid_by: payer,
  p_participants: who,
  p_spent_on: null,
});

describe("departed members", () => {
  it("loses all access but stays readable to the group", async () => {
    const { org, leo, trip, leoId, depart } = await setup();
    depart();
    expect(await ok(leo.from("trips").select("id").eq("id", trip.id))).toEqual([]);
    expect(await ok(leo.from("members").select("id").eq("trip_id", trip.id))).toEqual([]);
    const write = await leo.rpc("propose_place", { p_trip: trip.id, p_kind: "activity", p_title: "Boat", p_url: "", p_note: "" });
    expect(write.error?.message).toContain("not a member");
    const [preview] = await ok(leo.rpc("trip_preview", { p_code: trip.invite_code }));
    expect(preview.joined_trip_id).toBeNull();
    const seen = await ok(org.from("members").select("id, left_at").eq("id", leoId).single());
    expect(seen.left_at).not.toBeNull();
  });

  it("gets the same entry back on rejoining", async () => {
    const { leo, trip, leoId, depart } = await setup();
    depart();
    await join(leo, trip.invite_code, "Leo again");
    const mine = await ok(leo.from("members").select("id, display_name, left_at").eq("trip_id", trip.id).eq("user_id", await uidOf(leo)));
    expect(mine).toEqual([{ id: leoId, display_name: "Leo again", left_at: null }]);
  });

  it("stays on old expenses and settlements but joins no new split", async () => {
    const { org, trip, mayaId, leoId, depart } = await setup();
    const id = await ok(org.rpc("add_expense", expense(trip.id, mayaId, [mayaId, leoId])));
    depart();
    const added = await org.rpc("add_expense", expense(trip.id, mayaId, [mayaId, leoId]));
    expect(added.error?.message).toContain("has left the trip");
    const edited = await org.rpc("update_expense", {
      p_expense: id,
      p_title: "Dinner for two",
      p_amount_minor: 1000,
      p_paid_by: mayaId,
      p_participants: [mayaId, leoId],
      p_spent_on: null,
    });
    expect(edited.error).toBeNull();
    const paid = await org.rpc("add_settlement", { p_trip: trip.id, p_from: leoId, p_to: mayaId, p_amount_minor: 500 });
    expect(paid.error).toBeNull();
  });

  it("cannot read its old spending limit", async () => {
    const { leo, trip, depart } = await setup();
    await ok(leo.rpc("set_my_spend_limit", { p_trip: trip.id, p_amount: 10000, p_share: false }));
    depart();
    expect(await ok(leo.from("member_spend_limits").select("comfortable_minor").eq("trip_id", trip.id))).toEqual([]);
  });

  it("is given no new vote or limit, even by a writer that got past the membership check", async () => {
    const { trip, leoId, depart } = await setup();
    depart();
    expect(() =>
      psql(`insert into public.member_spend_limits (trip_id, member_id, comfortable_minor) values ('${trip.id}', '${leoId}', 1)`),
    ).toThrow(/not a member of this trip/);
  });

  it("is marked departed if its user is deleted outside the app", async () => {
    const { org, leo, leoId } = await setup();
    psql(`delete from auth.users where id = '${await uidOf(leo)}'`);
    const row = await ok(org.from("members").select("user_id, left_at").eq("id", leoId).single());
    expect(row.user_id).toBeNull();
    expect(row.left_at).not.toBeNull();
  });

  it("loses votes, free days and limit if its user is deleted outside the app", async () => {
    const { org, leo, trip, leoId } = await setup();
    const poll = await ok(org.rpc("open_date_poll", { p_trip: trip.id, p_start: "2027-05-01", p_end: "2027-05-10", p_nights: 1 }));
    await ok(leo.rpc("set_availability", { p_poll: poll, p_days: ["2027-05-03"], p_free: true }));
    await ok(leo.rpc("propose_date_option", { p_trip: trip.id, p_start: "2027-05-03", p_end: "2027-05-04" }));
    const option = await ok(org.from("date_options").select("id").eq("trip_id", trip.id).single());
    await ok(leo.rpc("vote_date_option", { p_option: option.id, p_vote: "up" }));
    await ok(leo.rpc("propose_place", { p_trip: trip.id, p_kind: "activity", p_title: "Boat", p_url: "", p_note: "" }));
    const proposal = await ok(org.from("proposals").select("id").eq("trip_id", trip.id).single());
    await ok(leo.rpc("vote_proposal", { p_proposal: proposal.id, p_vote: "up", p_note: "" }));
    await ok(leo.rpc("set_my_spend_limit", { p_trip: trip.id, p_amount: 10000, p_share: true }));
    const rows = (table: string) => psql(`select count(*) from public.${table} where member_id = '${leoId}'`);
    const tables = ["date_availability", "date_option_votes", "proposal_votes", "member_spend_limits"];
    for (const table of tables) expect(rows(table), table).not.toBe("0");
    psql(`delete from auth.users where id = '${await uidOf(leo)}'`);
    for (const table of tables) expect(rows(table), table).toBe("0");
    const guidance = await ok(org.rpc("budget_guidance", { p_trip: trip.id }));
    expect(JSON.stringify(guidance)).toContain('"responders":0');
    expect(psql(`select count(*) from public.proposals where trip_id = '${trip.id}'`)).toBe("1");
  });

  it("can be the organizer whose user is deleted outside the app: the trip goes with them", async () => {
    const { org, trip } = await setup();
    psql(`delete from auth.users where id = '${await uidOf(org)}'`);
    expect(psql(`select count(*) from public.trips where id = '${trip.id}'`)).toBe("0");
  });
});

describe("claiming into a trip the account is also in", () => {
  it.each([
    ["the account had left and the guest is current", "account", false],
    ["the guest had left and the account is current", "guest", false],
    ["both had left", "both", true],
  ])("%s", async (_name, who, stillGone) => {
    const org = await guest();
    const g = await guest();
    const a = await account();
    const trip = await createTrip(org, "Merge", "Maya");
    await join(a, trip.invite_code, "Account me");
    await join(g, trip.invite_code, "Guest me");
    const rows = await ok(org.from("members").select("id").eq("trip_id", trip.id).order("created_at"));
    const [mayaId, accountId, guestId] = rows.map((r) => r.id);
    await ok(org.rpc("add_expense", expense(trip.id, mayaId, [mayaId, guestId])));
    const secret = await ok(g.rpc("create_guest_transfer"));
    if (who !== "guest") psql(`update public.members set left_at = now() where id = '${accountId}'`);
    if (who !== "account") psql(`update public.members set left_at = now() where id = '${guestId}'`);
    expect((await a.rpc("claim_guest_transfer", { p_secret: secret })).error).toBeNull();
    const merged = await ok(org.from("members").select("left_at").eq("id", accountId).single());
    expect(merged.left_at !== null).toBe(stillGone);
    const [x] = await ok(org.from("expenses").select("participants").eq("trip_id", trip.id));
    expect(x.participants).toEqual([mayaId, accountId]);
  });
});
