import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { createTrip, guest, visitor } from "./helpers";

type Ctx = {
  org: SupabaseClient;
  friend: SupabaseClient;
  stranger: SupabaseClient;
  tripId: string;
  orgMember: string;
  friendMember: string;
};

const WINDOW = { p_start: "2027-05-01", p_end: "2027-05-31", p_nights: 3 };

async function setup(): Promise<Ctx> {
  const org = await guest();
  const trip = await createTrip(org, "Poll trip", "Organizer");
  const friend = await guest();
  const joined = await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" });
  expect(joined.error).toBeNull();
  const stranger = await guest();
  const { data: members } = await org.from("members").select("id, display_name").eq("trip_id", trip.id);
  const idOf = (name: string) => members!.find((m) => m.display_name === name)!.id as string;
  return {
    org,
    friend,
    stranger,
    tripId: trip.id,
    orgMember: idOf("Organizer"),
    friendMember: idOf("Leo"),
  };
}

async function openPoll(c: Ctx): Promise<string> {
  const { data, error } = await c.org.rpc("open_date_poll", { p_trip: c.tripId, ...WINDOW });
  expect(error).toBeNull();
  return data as string;
}

describe("date polls", () => {
  it("lets only the organizer open a poll, and only one at a time", async () => {
    const c = await setup();
    const byFriend = await c.friend.rpc("open_date_poll", { p_trip: c.tripId, ...WINDOW });
    expect(byFriend.error?.message).toContain("only the organizer");
    await openPoll(c);
    const again = await c.org.rpc("open_date_poll", { p_trip: c.tripId, ...WINDOW });
    expect(again.error?.message).toContain("already open");
  });

  it("lets members share availability and shows outsiders nothing", async () => {
    const c = await setup();
    const pollId = await openPoll(c);
    const a = await c.org.rpc("set_availability", {
      p_poll: pollId,
      p_days: ["2027-05-03", "2027-05-04"],
      p_free: true,
    });
    expect(a.error).toBeNull();
    const b = await c.friend.rpc("set_availability", { p_poll: pollId, p_days: ["2027-05-04"], p_free: true });
    expect(b.error).toBeNull();

    const { data } = await c.friend.from("date_availability").select("member_id, day").eq("poll_id", pollId);
    expect(data).toHaveLength(3);

    for (const outsider of [c.stranger, visitor()]) {
      const rows = await outsider.from("date_availability").select("*");
      expect(rows.data ?? []).toEqual([]);
      const poll = await outsider.from("date_polls").select("*").eq("id", pollId);
      expect(poll.data ?? []).toEqual([]);
    }
  });

  it("validates availability input and scopes changes to the caller", async () => {
    const c = await setup();
    const pollId = await openPoll(c);

    const outside = await c.org.rpc("set_availability", {
      p_poll: pollId,
      p_days: ["2027-06-15"],
      p_free: true,
    });
    expect(outside.error?.message).toContain("outside the poll window");
    const empty = await c.org.rpc("set_availability", { p_poll: pollId, p_days: [], p_free: true });
    expect(empty.error?.message).toContain("between 1 and 366");
    const byStranger = await c.stranger.rpc("set_availability", {
      p_poll: pollId,
      p_days: ["2027-05-03"],
      p_free: true,
    });
    expect(byStranger.error?.message).toContain("not a member");

    await c.org.rpc("set_availability", { p_poll: pollId, p_days: ["2027-05-03"], p_free: true });
    await c.friend.rpc("set_availability", { p_poll: pollId, p_days: ["2027-05-03"], p_free: true });
    await c.friend.rpc("set_availability", { p_poll: pollId, p_days: ["2027-05-03"], p_free: false });
    const { data } = await c.org.from("date_availability").select("member_id").eq("poll_id", pollId);
    expect(data).toEqual([{ member_id: c.orgMember }]);
  });

  it("closes a poll for the organizer only and refuses availability on a closed poll", async () => {
    const c = await setup();
    const pollId = await openPoll(c);
    const byFriend = await c.friend.rpc("close_date_poll", { p_poll: pollId });
    expect(byFriend.error?.message).toContain("only the organizer");
    expect((await c.org.rpc("close_date_poll", { p_poll: pollId })).error).toBeNull();
    const late = await c.friend.rpc("set_availability", {
      p_poll: pollId,
      p_days: ["2027-05-03"],
      p_free: true,
    });
    expect(late.error?.message).toContain("closed");
  });

  it("does not allow direct writes or internal helpers to clients", async () => {
    const c = await setup();
    const pollId = await openPoll(c);

    const insert = await c.friend
      .from("date_availability")
      .insert({ poll_id: pollId, member_id: c.orgMember, day: "2027-05-03" });
    expect(insert.error).not.toBeNull();
    const update = await c.org.from("date_polls").update({ status: "closed" }).eq("id", pollId);
    expect(update.error).not.toBeNull();
    const remove = await c.org.from("date_polls").delete().eq("id", pollId);
    expect(remove.error).not.toBeNull();
    const proposal = await c.org
      .from("proposals")
      .insert({ trip_id: c.tripId, proposed_by: c.orgMember, kind: "place", title: "Sneaky" });
    expect(proposal.error).not.toBeNull();

    const helper = await c.org.rpc("member_of", { p_trip: c.tripId });
    expect(helper.error).not.toBeNull();
    const helper2 = await c.org.rpc("require_open_trip", { p_trip: c.tripId });
    expect(helper2.error).not.toBeNull();

    const visitorCall = await visitor().rpc("set_availability", {
      p_poll: pollId,
      p_days: ["2027-05-03"],
      p_free: true,
    });
    expect(visitorCall.error?.code).toBe("42501");
  });
});

describe("date options and locking", () => {
  const range = { p_start: "2027-05-04", p_end: "2027-05-07" };

  it("lets members propose a range once and change their vote", async () => {
    const c = await setup();
    const first = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, ...range });
    expect(first.error).toBeNull();
    const second = await c.org.rpc("propose_date_option", { p_trip: c.tripId, ...range });
    expect(second.data).toBe(first.data);

    const up = await c.friend.rpc("vote_date_option", { p_option: first.data, p_vote: "up" });
    expect(up.error).toBeNull();
    await c.friend.rpc("vote_date_option", { p_option: first.data, p_vote: "down" });
    const { data } = await c.org.from("date_option_votes").select("member_id, vote").eq("option_id", first.data);
    expect(data).toEqual([{ member_id: c.friendMember, vote: "down" }]);

    const bad = await c.friend.rpc("vote_date_option", { p_option: first.data, p_vote: "sideways" });
    expect(bad.error).not.toBeNull();
    const byStranger = await c.stranger.rpc("vote_date_option", { p_option: first.data, p_vote: "up" });
    expect(byStranger.error?.message).toContain("not a member");
    const invalid = await c.org.rpc("propose_date_option", {
      p_trip: c.tripId,
      p_start: "2027-05-07",
      p_end: "2027-05-04",
    });
    expect(invalid.error).not.toBeNull();
  });

  it("lets only the organizer lock dates, which also closes the open poll", async () => {
    const c = await setup();
    const pollId = await openPoll(c);
    const byFriend = await c.friend.rpc("lock_dates", { p_trip: c.tripId, ...range });
    expect(byFriend.error?.message).toContain("only the organizer");

    const locked = await c.org.rpc("lock_dates", { p_trip: c.tripId, ...range });
    expect(locked.error).toBeNull();
    const trip = await c.friend.from("trips").select("start_date, end_date, status").eq("id", c.tripId).single();
    expect(trip.data).toEqual({ start_date: "2027-05-04", end_date: "2027-05-07", status: "locked" });
    const poll = await c.org.from("date_polls").select("status").eq("id", pollId).single();
    expect(poll.data?.status).toBe("closed");

    const reversed = await c.org.rpc("lock_dates", {
      p_trip: c.tripId,
      p_start: "2027-05-07",
      p_end: "2027-05-04",
    });
    expect(reversed.error).not.toBeNull();

    // A locked trip still takes proposals.
    const place = await c.friend.rpc("propose_place", {
      p_trip: c.tripId,
      p_kind: "place",
      p_title: "Alfama",
      p_url: null,
      p_note: null,
    });
    expect(place.error).toBeNull();
  });

  it("refuses all poll writes once the trip is completed", async () => {
    const c = await setup();
    const done = await c.org.from("trips").update({ status: "completed" }).eq("id", c.tripId).select();
    expect(done.data).toHaveLength(1);
    const option = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, ...range });
    expect(option.error?.message).toContain("closed");
    const place = await c.friend.rpc("propose_place", {
      p_trip: c.tripId,
      p_kind: "place",
      p_title: "Too late",
      p_url: null,
      p_note: null,
    });
    expect(place.error?.message).toContain("closed");
  });
});

describe("proposals", () => {
  async function propose(c: Ctx, title = "Alfama walking tour") {
    const { data, error } = await c.friend.rpc("propose_place", {
      p_trip: c.tripId,
      p_kind: "activity",
      p_title: title,
      p_url: "https://example.com/tour",
      p_note: "Two hours, easy",
    });
    expect(error).toBeNull();
    return data as string;
  }

  it("lets a member propose, and everyone in the trip (only) read it", async () => {
    const c = await setup();
    const id = await propose(c);
    const seen = await c.org.from("proposals").select("title, kind, status, proposed_by").eq("id", id).single();
    expect(seen.data).toEqual({
      title: "Alfama walking tour",
      kind: "activity",
      status: "proposed",
      proposed_by: c.friendMember,
    });
    for (const outsider of [c.stranger, visitor()]) {
      const rows = await outsider.from("proposals").select("*").eq("id", id);
      expect(rows.data ?? []).toEqual([]);
    }
  });

  it("rejects blank titles and links that are not http(s)", async () => {
    const c = await setup();
    const blank = await c.friend.rpc("propose_place", {
      p_trip: c.tripId,
      p_kind: "place",
      p_title: "   ",
      p_url: null,
      p_note: null,
    });
    expect(blank.error?.code).toBe("23514");
    const script = await c.friend.rpc("propose_place", {
      p_trip: c.tripId,
      p_kind: "place",
      p_title: "Evil",
      p_url: "javascript:alert(1)",
      p_note: null,
    });
    expect(script.error?.code).toBe("23514");
    const byStranger = await c.stranger.rpc("propose_place", {
      p_trip: c.tripId,
      p_kind: "place",
      p_title: "Nope",
      p_url: null,
      p_note: null,
    });
    expect(byStranger.error?.message).toContain("not a member");
  });

  it("keeps one vote per member, with a note, and hides votes from outsiders", async () => {
    const c = await setup();
    const id = await propose(c);
    await c.org.rpc("vote_proposal", { p_proposal: id, p_vote: "up", p_note: "  Looks great  " });
    await c.org.rpc("vote_proposal", { p_proposal: id, p_vote: "maybe", p_note: null });
    const { data } = await c.friend.from("proposal_votes").select("member_id, vote, note").eq("proposal_id", id);
    expect(data).toEqual([{ member_id: c.orgMember, vote: "maybe", note: null }]);

    await c.friend.rpc("vote_proposal", { p_proposal: id, p_vote: "up", p_note: "  Looks great  " });
    const mine = await c.friend
      .from("proposal_votes")
      .select("note")
      .eq("proposal_id", id)
      .eq("member_id", c.friendMember)
      .single();
    expect(mine.data?.note).toBe("Looks great");

    const byStranger = await c.stranger.rpc("vote_proposal", { p_proposal: id, p_vote: "up", p_note: null });
    expect(byStranger.error?.message).toContain("not a member");
    const rows = await c.stranger.from("proposal_votes").select("*").eq("proposal_id", id);
    expect(rows.data ?? []).toEqual([]);
  });

  it("lets only the organizer decide a proposal", async () => {
    const c = await setup();
    const id = await propose(c);
    const byFriend = await c.friend.rpc("decide_proposal", { p_proposal: id, p_status: "confirmed" });
    expect(byFriend.error?.message).toContain("only the organizer");

    expect((await c.org.rpc("decide_proposal", { p_proposal: id, p_status: "confirmed" })).error).toBeNull();
    const row = await c.friend.from("proposals").select("status").eq("id", id).single();
    expect(row.data?.status).toBe("confirmed");
    expect((await c.org.rpc("decide_proposal", { p_proposal: id, p_status: "proposed" })).error).toBeNull();

    const bad = await c.org.rpc("decide_proposal", { p_proposal: id, p_status: "banana" });
    expect(bad.error).not.toBeNull();
  });
});
