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
      {
        name: "Preview me",
        destination: "Lisbon",
        start_date: "2027-05-01",
        end_date: "2027-05-04",
        joined_trip_id: null,
      },
    ]);
  });

  it("tells a member their own trip id in the preview, and nobody else", async () => {
    const org = await guest();
    const trip = await createTrip(org, "Already in");
    const friend = await guest();
    await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });

    const asOrganizer = await org.rpc("trip_preview", { p_code: trip.invite_code });
    expect(asOrganizer.error).toBeNull();
    expect(asOrganizer.data[0].joined_trip_id).toBe(trip.id);

    const asFriend = await friend.rpc("trip_preview", { p_code: trip.invite_code });
    expect(asFriend.data[0].joined_trip_id).toBe(trip.id);

    const stranger = await guest();
    const asStranger = await stranger.rpc("trip_preview", { p_code: trip.invite_code });
    expect(asStranger.error).toBeNull();
    expect(asStranger.data[0].joined_trip_id).toBeNull();

    const asVisitor = await visitor().rpc("trip_preview", { p_code: trip.invite_code });
    expect(asVisitor.error).toBeNull();
    expect(asVisitor.data[0].joined_trip_id).toBeNull();
  });

  it("shows nothing to a visitor with no session", async () => {
    const org = await guest();
    await createTrip(org);
    const v = visitor();
    const t = await v.from("trips").select();
    expect(t.error?.code).toBe("42501");
    const m = await v.from("members").select();
    expect(m.error?.code).toBe("42501");
  });

  it("denies a visitor the trip functions with a permission error", async () => {
    const v = visitor();
    const c = await v.rpc("create_trip", {
      p_name: "x", p_destination: "y", p_start: null, p_end: null, p_size: null, p_display_name: "z",
    });
    expect(c.error?.code).toBe("42501");
    const j = await v.rpc("join_trip", { p_code: "whatever", p_display_name: "z" });
    expect(j.error?.code).toBe("42501");
    const r = await v.rpc("rotate_invite_code", { p_trip: crypto.randomUUID() });
    expect(r.error?.code).toBe("42501");
  });

  it("denies deleting trips and members", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const friend = await guest();
    await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });
    for (const c of [org, friend]) {
      const t = await c.from("trips").delete().eq("id", trip.id);
      expect(t.error?.code).toBe("42501");
      const m = await c.from("members").delete().eq("trip_id", trip.id);
      expect(m.error?.code).toBe("42501");
    }
  });

  it("does not let the organizer update visibility", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const r = await org.from("trips").update({ visibility: "published" }).eq("id", trip.id);
    expect(r.error?.code).toBe("42501");
  });

  it("does not let a non-organizer change status", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const friend = await guest();
    await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });
    await friend.from("trips").update({ status: "cancelled" }).eq("id", trip.id);
    const { data } = await org.from("trips").select("status").eq("id", trip.id);
    expect(data).toEqual([{ status: "planning" }]);
  });

  it("keeps the organizer role when the organizer re-joins with their own code", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const { error } = await org.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Boss" });
    expect(error).toBeNull();
    const { data } = await org.from("members").select("display_name, role").eq("trip_id", trip.id);
    expect(data).toEqual([{ display_name: "Boss", role: "organizer" }]);
  });

  it("rejects the code of a cancelled trip in join_trip and trip_preview", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const upd = await org.from("trips").update({ status: "cancelled" }).eq("id", trip.id).select();
    expect(upd.data?.[0]?.status).toBe("cancelled");
    const friend = await guest();
    const j = await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });
    expect(j.error?.message).toContain("invalid invite code");
    const p = await visitor().rpc("trip_preview", { p_code: trip.invite_code });
    expect(p.error).toBeNull();
    expect(p.data).toEqual([]);
  });

  it("rejects the code of a completed trip in join_trip and trip_preview", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const upd = await org.from("trips").update({ status: "completed" }).eq("id", trip.id).select();
    expect(upd.data?.[0]?.status).toBe("completed");
    const friend = await guest();
    const j = await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });
    expect(j.error?.message).toContain("invalid invite code");
    const p = await visitor().rpc("trip_preview", { p_code: trip.invite_code });
    expect(p.error).toBeNull();
    expect(p.data).toEqual([]);
  });

  it("still accepts joins and previews once a trip is locked", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    const upd = await org.from("trips").update({ status: "locked" }).eq("id", trip.id).select();
    expect(upd.data?.[0]?.status).toBe("locked");
    const friend = await guest();
    const j = await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });
    expect(j.error).toBeNull();
    expect(j.data).toBe(trip.id);
    const p = await visitor().rpc("trip_preview", { p_code: trip.invite_code });
    expect(p.error).toBeNull();
    expect(p.data).toHaveLength(1);
  });

  it("treats group_size as an estimate, not a cap", async () => {
    const org = await guest();
    const trip = await createTrip(org, "Tiny", "Organizer", 2);
    for (const name of ["Leo", "Ana", "Bo"]) {
      const c = await guest();
      const j = await c.rpc("join_trip", { p_code: trip.invite_code, p_display_name: name });
      expect(j.error).toBeNull();
    }
    const { data } = await org.from("members").select("id").eq("trip_id", trip.id);
    expect(data).toHaveLength(4);
  });

  it("returns an empty preview for an unknown code", async () => {
    const { data, error } = await visitor().rpc("trip_preview", { p_code: "does-not-exist" });
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("generates 24-character hex invite codes, on create and on rotate", async () => {
    const org = await guest();
    const trip = await createTrip(org);
    expect(trip.invite_code).toMatch(/^[0-9a-f]{24}$/);
    const { data } = await org.rpc("rotate_invite_code", { p_trip: trip.id });
    expect(data).toMatch(/^[0-9a-f]{24}$/);
  });

  it("rejects whitespace-only display names and trims valid ones", async () => {
    const org = await guest();
    await expect(createTrip(org, "Trip", "   ")).rejects.toBeTruthy();
    const trip = await createTrip(org, "  Padded  ", "  Boss  ");
    expect(trip.name).toBe("Padded");
    const friend = await guest();
    const bad = await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "   " });
    expect(bad.error).not.toBeNull();
    await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "  Leo " });
    const { data } = await org.from("members").select("display_name").eq("trip_id", trip.id);
    expect(data!.map((m) => m.display_name).sort()).toEqual(["Boss", "Leo"]);
  });
});
