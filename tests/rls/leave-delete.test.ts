// tests/rls/leave-delete.test.ts
import { describe, expect, it } from "vitest";
import { account, createTrip, guest, join, ok, psql, uidOf, visitor } from "./helpers";

async function setup() {
  const org = await guest();
  const leo = await guest();
  const trip = await createTrip(org, "Exit", "Maya");
  await join(leo, trip.invite_code, "Leo");
  const rows = await ok(org.from("members").select("id").eq("trip_id", trip.id).order("created_at"));
  return { org, leo, trip, mayaId: rows[0].id as string, leoId: rows[1].id as string };
}
const count = (table: string, column: string, id: string) => psql(`select count(*) from public.${table} where ${column} = '${id}'`);

async function fill(c: Awaited<ReturnType<typeof guest>>, trip: string, payer: string, who: string[]) {
  await ok(c.rpc("propose_place", { p_trip: trip, p_kind: "activity", p_title: "Boat", p_url: "", p_note: "" }));
  const p = await ok(c.from("proposals").select("id").eq("trip_id", trip).single());
  await ok(c.rpc("vote_proposal", { p_proposal: p.id, p_vote: "up", p_note: "" }));
  await ok(c.rpc("set_my_spend_limit", { p_trip: trip, p_amount: 10000, p_share: true }));
  await ok(c.rpc("add_expense", { p_trip: trip, p_title: "Dinner", p_amount_minor: 900, p_paid_by: payer, p_participants: who, p_spent_on: null }));
}

describe("leaving", () => {
  it("removes votes and the limit, keeps expenses and ideas", async () => {
    const { org, leo, trip, mayaId, leoId } = await setup();
    await fill(leo, trip.id, leoId, [leoId, mayaId]);
    expect((await leo.rpc("leave_trip", { p_trip: trip.id })).error).toBeNull();
    expect(count("proposal_votes", "member_id", leoId)).toBe("0");
    expect(count("member_spend_limits", "member_id", leoId)).toBe("0");
    expect(count("expenses", "trip_id", trip.id)).toBe("1");
    expect(count("proposals", "trip_id", trip.id)).toBe("1");
    expect((await ok(org.from("members").select("left_at").eq("id", leoId).single())).left_at).not.toBeNull();
  });

  it("is refused for the organizer, outsiders and visitors", async () => {
    const { org, trip } = await setup();
    expect((await org.rpc("leave_trip", { p_trip: trip.id })).error?.message).toContain("deletes the trip instead");
    expect((await (await guest()).rpc("leave_trip", { p_trip: trip.id })).error?.message).toContain("not a member");
    expect((await visitor().rpc("leave_trip", { p_trip: trip.id })).error).not.toBeNull();
  });
});

describe("deleting a trip", () => {
  it("is for the organizer only and removes everything", async () => {
    const { org, leo, trip, mayaId, leoId } = await setup();
    await fill(leo, trip.id, leoId, [leoId, mayaId]);
    expect((await leo.rpc("delete_trip", { p_trip: trip.id })).error?.message).toContain("only the organizer");
    expect((await (await guest()).rpc("delete_trip", { p_trip: trip.id })).error).not.toBeNull();
    expect((await org.rpc("delete_trip", { p_trip: trip.id })).error).toBeNull();
    for (const table of ["members", "expenses", "proposals"]) expect(count(table, "trip_id", trip.id)).toBe("0");
  });
});

describe("deleting an account", () => {
  it("hands an organized trip to the next person and leaves a nameless entry", async () => {
    const org = await account();
    const leo = await guest();
    const trip = await createTrip(org, "Handover", "Maya");
    await join(leo, trip.invite_code, "Leo");
    const uid = await uidOf(org);
    expect((await org.rpc("delete_my_account")).error).toBeNull();
    expect(psql(`select count(*) from auth.users where id = '${uid}'`)).toBe("0");
    const rows = await ok(leo.from("members").select("display_name, role, user_id, left_at").eq("trip_id", trip.id).order("created_at"));
    expect(rows[0]).toMatchObject({ display_name: "Former member", role: "member", user_id: null });
    expect(rows[0].left_at).not.toBeNull();
    expect(rows[1]).toMatchObject({ display_name: "Leo", role: "organizer" });
    const t = await ok(leo.from("trips").select("organizer_id").eq("id", trip.id).single());
    expect(t.organizer_id).toBe(await uidOf(leo));
  });

  it("deletes a trip nobody else is in, including one where the rest have left", async () => {
    const { org, leo, trip } = await setup();
    const alone = await createTrip(org, "Alone", "Maya");
    await ok(leo.rpc("leave_trip", { p_trip: trip.id }));
    expect((await org.rpc("delete_my_account")).error).toBeNull();
    for (const id of [trip.id, alone.id]) expect(count("trips", "id", id)).toBe("0");
  });

  it("needs a session", async () => {
    expect((await visitor().rpc("delete_my_account")).error).not.toBeNull();
  });
});
