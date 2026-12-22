import { describe, expect, it } from "vitest";
import { createTrip, guest, visitor } from "./helpers";

describe("trips and members row-level security", () => {
  it("lets the organizer create and read their trip, as a member", async () => {
    const org = await guest();
    const trip = await createTrip(org);

    const { data: trips } = await org.from("trips").select("*").eq("id", trip.id);
    expect(trips).toHaveLength(1);

    const { data: members } = await org.from("members").select("display_name, role").eq("trip_id", trip.id);
    expect(members).toEqual([{ display_name: "Organizer", role: "organizer" }]);
  });

  it("hides a trip and its members from non-members", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const stranger = await guest();

    const { data: trips } = await stranger.from("trips").select("*").eq("id", trip.id);
    expect(trips).toEqual([]);
    const { data: members } = await stranger.from("members").select("*").eq("trip_id", trip.id);
    expect(members).toEqual([]);
  });

  it("lets someone join with the invite code, then see the trip and both members", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const friend = await guest();

    const { data: joinedId, error } = await friend.rpc("join_trip", {
      p_code: trip.invite_code,
      p_display_name: "Leo",
    });
    expect(error).toBeNull();
    expect(joinedId).toBe(trip.id);

    const { data: members } = await friend
      .from("members")
      .select("display_name, role")
      .eq("trip_id", trip.id)
      .order("created_at");
    expect(members).toEqual([
      { display_name: "Organizer", role: "organizer" },
      { display_name: "Leo", role: "member" },
    ]);
  });

  it("joining twice updates the name instead of duplicating the member", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const friend = await guest();
    await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });
    await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leonardo" });

    const { data: members } = await org.from("members").select("display_name").eq("trip_id", trip.id);
    expect(members).toHaveLength(2);
    expect(members!.map((m) => m.display_name)).toContain("Leonardo");
  });

  it("rejects an unknown invite code", async () => {
    const friend = await guest();
    const { error } = await friend.rpc("join_trip", { p_code: "nope", p_display_name: "Leo" });
    expect(error?.message).toContain("invalid invite code");
  });

  it("lets only the organizer update a trip, and never the protected columns", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const friend = await guest();
    await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });

    const byFriend = await friend.from("trips").update({ name: "Hijacked" }).eq("id", trip.id).select();
    expect(byFriend.data).toEqual([]);

    const byOrganizer = await org.from("trips").update({ name: "Renamed" }).eq("id", trip.id).select();
    expect(byOrganizer.data?.[0]?.name).toBe("Renamed");

    const protectedWrite = await org.from("trips").update({ invite_code: "forced" }).eq("id", trip.id);
    expect(protectedWrite.error?.code).toBe("42501");
    const takeover = await org.from("trips").update({ organizer_id: crypto.randomUUID() }).eq("id", trip.id);
    expect(takeover.error?.code).toBe("42501");
  });

  it("does not allow direct inserts into trips or members", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const userId = (await org.auth.getUser()).data.user!.id;

    const t = await org.from("trips").insert({ organizer_id: userId, name: "Sneaky" });
    expect(t.error).not.toBeNull();
    const m = await org.from("members").insert({ trip_id: trip.id, user_id: userId, display_name: "Dup" });
    expect(m.error).not.toBeNull();
  });

  it("rotates the invite code: old code stops working, only organizer may rotate", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const friend = await guest();
    await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });

    const denied = await friend.rpc("rotate_invite_code", { p_trip: trip.id });
    expect(denied.error?.message).toContain("only the organizer");

    const { data: newCode, error } = await org.rpc("rotate_invite_code", { p_trip: trip.id });
    expect(error).toBeNull();
    expect(newCode).not.toBe(trip.invite_code);

    const late = await guest();
    const old = await late.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Late" });
    expect(old.error?.message).toContain("invalid invite code");
    const fresh = await late.rpc("join_trip", { p_code: newCode, p_display_name: "Late" });
    expect(fresh.error).toBeNull();
  });

  it("shows a safe preview of a trip to someone with no session", async () => {
    const org = await guest();
    const trip = await createTrip(org, "Preview me");
    const { data, error } = await visitor().rpc("trip_preview", { p_code: trip.invite_code });
    expect(error).toBeNull();
    expect(data).toEqual([
      { name: "Preview me", destination: "Lisbon", start_date: "2027-05-01", end_date: "2027-05-04" },
    ]);
  });
});
