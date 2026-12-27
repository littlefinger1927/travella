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
if (!dockerAvailable) console.warn(`Skipping catalog checks: Docker container "${container}" is not running.`);

type Ctx = {
  org: SupabaseClient;
  friend: SupabaseClient;
  third: SupabaseClient;
  stranger: SupabaseClient;
  tripId: string;
  orgMember: string;
  friendMember: string;
};

async function setup(): Promise<Ctx> {
  const org = await guest();
  const trip = await createTrip(org, "Hardening trip", "Organizer", 8);
  const friend = await guest();
  expect((await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" })).error).toBeNull();
  const third = await guest();
  expect((await third.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Mia" })).error).toBeNull();
  const stranger = await guest();
  const { data: members } = await org.from("members").select("id, display_name").eq("trip_id", trip.id);
  const idOf = (name: string) => members!.find((m) => m.display_name === name)!.id as string;
  return {
    org,
    friend,
    third,
    stranger,
    tripId: trip.id,
    orgMember: idOf("Organizer"),
    friendMember: idOf("Leo"),
  };
}

const WINDOW = { p_start: "2027-05-01", p_end: "2027-05-31", p_nights: 3 };

async function openPoll(c: Ctx): Promise<string> {
  const { data, error } = await c.org.rpc("open_date_poll", { p_trip: c.tripId, ...WINDOW });
  expect(error).toBeNull();
  return data as string;
}

function propose(client: SupabaseClient, c: Ctx, title: string, url: string | null = null, note: string | null = null) {
  return client.rpc("propose_place", { p_trip: c.tripId, p_kind: "place", p_title: title, p_url: url, p_note: note });
}

function day(n: number): string {
  // 2027-06-01 plus n days, for generating many distinct ranges.
  return new Date(Date.UTC(2027, 5, 1 + n)).toISOString().slice(0, 10);
}

describe.skipIf(!dockerAvailable)("opaque primary keys and trip_id columns", () => {
  it("uses only `id` as the primary key of the three vote tables", () => {
    const out = psql(`
      select c.conrelid::regclass::text || ':' || string_agg(a.attname, ',' order by a.attnum)
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'p'
        and c.conrelid in ('public.date_availability'::regclass, 'public.date_option_votes'::regclass,
                           'public.proposal_votes'::regclass)
      group by c.conrelid, c.oid
      order by 1;
    `);
    expect(out.split("\n")).toEqual([
      "date_availability:id",
      "date_option_votes:id",
      "proposal_votes:id",
    ]);
  });

  it("keeps the old composite keys as unique constraints and has a trip_id column and index", () => {
    const uniques = psql(`
      select c.conrelid::regclass::text || ':' || string_agg(a.attname, ',' order by a.attnum)
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'u'
        and c.conrelid in ('public.date_availability'::regclass, 'public.date_option_votes'::regclass,
                           'public.proposal_votes'::regclass)
      group by c.conrelid, c.oid
      order by 1;
    `);
    expect(uniques.split("\n")).toEqual([
      "date_availability:poll_id,member_id,day",
      "date_option_votes:option_id,member_id",
      "proposal_votes:proposal_id,member_id",
    ]);
    const cols = psql(`
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'trip_id' and is_nullable = 'NO'
        and table_name in ('date_availability', 'date_option_votes', 'proposal_votes') order by 1;
    `);
    expect(cols.split("\n")).toEqual(["date_availability", "date_option_votes", "proposal_votes"]);
    const indexes = psql(`
      select tablename from pg_indexes where schemaname = 'public' and indexdef ~ '\\(trip_id\\)'
        and tablename in ('date_availability', 'date_option_votes', 'proposal_votes') order by 1;
    `);
    expect(indexes.split("\n")).toEqual(["date_availability", "date_option_votes", "proposal_votes"]);
  });

  it("still publishes every table to realtime exactly once", () => {
    const out = psql(`
      select tablename from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' order by 1;
    `);
    expect(out.split("\n")).toEqual([
      "bookings",
      "budget_items",
      "date_availability",
      "date_option_votes",
      "date_options",
      "date_polls",
      "expenses",
      "itinerary_items",
      "members",
      "plan_proposal_votes",
      "plan_proposals",
      "proposal_votes",
      "proposals",
      "settlements",
      "trips",
    ]);
  });

  it("gives clients a readable trip_id and select-only access", async () => {
    const c = await setup();
    const pollId = await openPoll(c);
    await c.org.rpc("set_availability", { p_poll: pollId, p_days: ["2027-05-03"], p_free: true });
    const opt = await c.org.rpc("propose_date_option", { p_trip: c.tripId, p_start: "2027-05-04", p_end: "2027-05-06" });
    await c.org.rpc("vote_date_option", { p_option: opt.data, p_vote: "up" });
    const prop = await propose(c.org, c, "Castle");
    await c.org.rpc("vote_proposal", { p_proposal: prop.data, p_vote: "up", p_note: null });

    for (const table of ["date_availability", "date_option_votes", "proposal_votes"]) {
      const mine = await c.friend.from(table).select("id, trip_id");
      expect(mine.error).toBeNull();
      expect(mine.data).toHaveLength(1);
      expect(mine.data![0].trip_id).toBe(c.tripId);
      const hidden = await c.stranger.from(table).select("id, trip_id");
      expect(hidden.data ?? []).toEqual([]);
    }
    const write = await c.org.from("date_availability").update({ day: "2027-05-09" }).eq("trip_id", c.tripId);
    expect(write.error).not.toBeNull();
  });
});

describe("date range validation", () => {
  const far = "12345-05-01";

  it("rejects poll windows outside 2000 to 2100 and nights longer than the window", async () => {
    const c = await setup();
    for (const [s, e] of [
      [far, "12345-05-10"],
      ["2027-05-01", "12345-05-10"],
      ["1999-12-30", "2000-01-05"],
      ["2100-12-25", "2101-01-05"],
    ]) {
      const r = await c.org.rpc("open_date_poll", { p_trip: c.tripId, p_start: s, p_end: e, p_nights: 1 });
      expect(r.error, `${s}..${e}`).not.toBeNull();
    }
    const nulls = await c.org.rpc("open_date_poll", { p_trip: c.tripId, p_start: null, p_end: null, p_nights: 1 });
    expect(nulls.error).not.toBeNull();
    const tooLong = await c.org.rpc("open_date_poll", {
      p_trip: c.tripId,
      p_start: "2027-05-01",
      p_end: "2027-05-04",
      p_nights: 5,
    });
    expect(tooLong.error?.message).toContain("longer than the window");
    const exact = await c.org.rpc("open_date_poll", {
      p_trip: c.tripId,
      p_start: "2027-05-01",
      p_end: "2027-05-04",
      p_nights: 3,
    });
    expect(exact.error).toBeNull();
  });

  it("rejects out-of-range and NULL dates in propose_date_option and lock_dates", async () => {
    const c = await setup();
    for (const [s, e] of [
      [far, "12345-05-10"],
      ["1999-01-01", "1999-01-03"],
      [null, "2027-05-05"],
      ["2027-05-05", null],
      ["2027-05-06", "2027-05-05"],
    ]) {
      const o = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, p_start: s, p_end: e });
      expect(o.error, `option ${s}..${e}`).not.toBeNull();
      const l = await c.org.rpc("lock_dates", { p_trip: c.tripId, p_start: s, p_end: e });
      expect(l.error, `lock ${s}..${e}`).not.toBeNull();
    }
    const trip = await c.org.from("trips").select("status").eq("id", c.tripId).single();
    expect(trip.data?.status).toBe("planning");
  });
});

describe("availability input", () => {
  it("rejects 2-D arrays, NULL elements and a NULL free flag", async () => {
    const c = await setup();
    const pollId = await openPoll(c);
    const twoD = await c.org.rpc("set_availability", {
      p_poll: pollId,
      p_days: [["2027-05-03", "2027-05-04"], ["2027-05-05", "2027-05-06"]],
      p_free: true,
    });
    expect(twoD.error).not.toBeNull();
    const withNull = await c.org.rpc("set_availability", {
      p_poll: pollId,
      p_days: ["2027-05-03", null],
      p_free: true,
    });
    expect(withNull.error).not.toBeNull();
    const nullFree = await c.org.rpc("set_availability", { p_poll: pollId, p_days: ["2027-05-03"], p_free: null });
    expect(nullFree.error).not.toBeNull();
    const nullDays = await c.org.rpc("set_availability", { p_poll: pollId, p_days: null, p_free: true });
    expect(nullDays.error).not.toBeNull();
    const rows = await c.org.from("date_availability").select("id").eq("poll_id", pollId);
    expect(rows.data).toEqual([]);

    const tooMany = Array.from({ length: 367 }, (_, i) => day(i));
    const big = await c.org.rpc("set_availability", { p_poll: pollId, p_days: tooMany, p_free: true });
    expect(big.error?.message).toContain("between 1 and 366");
  });
});

describe("title, link and note cleaning", () => {
  it("rejects titles with no visible character", async () => {
    const c = await setup();
    for (const title of ["\t", "\u00a0", "\u200b", " \u200b\u00a0\ufeff\u3000 \t", "\ufeff"]) {
      const r = await propose(c.friend, c, title);
      expect(r.error?.code, JSON.stringify(title)).toBe("23514");
    }
  });

  it("trims invisible characters from titles, links and notes", async () => {
    const c = await setup();
    const r = await propose(c.friend, c, "\u200b\u00a0 Alfama \u3000", " \u00a0https://example.com/a\u200b ", "\u200b a note \u00a0");
    expect(r.error).toBeNull();
    const row = await c.friend.from("proposals").select("title, url, note").eq("id", r.data).single();
    expect(row.data).toEqual({ title: "Alfama", url: "https://example.com/a", note: "a note" });
    const blankNote = await propose(c.friend, c, "Blank note", null, "\u200b\u00a0");
    const row2 = await c.friend.from("proposals").select("note").eq("id", blankNote.data).single();
    expect(row2.data?.note).toBeNull();
  });

  it("requires a host in links and rejects whitespace or control characters inside", async () => {
    const c = await setup();
    for (const url of [
      "http://",
      "https:// ",
      "https:///path",
      "http://?q=1",
      "https://exa mple.com",
      "https://example.com/a b",
      "https://example.com/\u0007x",
      "https://example.com/\u200bx",
      "ftp://example.com",
    ]) {
      const r = await propose(c.friend, c, "Linked", url);
      expect(r.error?.code, url).toBe("23514");
    }
    const ok = await propose(c.friend, c, "Linked", "HTTPS://example.com/ok?x=1#y");
    expect(ok.error).toBeNull();
  });

  it("trims vote notes", async () => {
    const c = await setup();
    const p = await propose(c.friend, c, "Voted");
    await c.org.rpc("vote_proposal", { p_proposal: p.data, p_vote: "up", p_note: "\u200b  nice \u00a0" });
    const mine = await c.org.from("proposal_votes").select("note").eq("proposal_id", p.data).single();
    expect(mine.data?.note).toBe("nice");
    await c.org.rpc("vote_proposal", { p_proposal: p.data, p_vote: "up", p_note: "\u200b\u00a0" });
    const cleared = await c.org.from("proposal_votes").select("note").eq("proposal_id", p.data).single();
    expect(cleared.data?.note).toBeNull();
  });
});

describe("removing date options and proposals", () => {
  const range = { p_start: "2027-05-04", p_end: "2027-05-07" };

  it("lets the organizer or the creator remove a date option, nobody else", async () => {
    const c = await setup();
    const a = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, ...range });
    await c.org.rpc("vote_date_option", { p_option: a.data, p_vote: "up" });

    const byOther = await c.third.rpc("delete_date_option", { p_option: a.data });
    expect(byOther.error?.message).toContain("only the organizer");
    const byStranger = await c.stranger.rpc("delete_date_option", { p_option: a.data });
    expect(byStranger.error?.message).toContain("not a member");
    expect((await visitor().rpc("delete_date_option", { p_option: a.data })).error?.code).toBe("42501");
    const missing = await c.org.rpc("delete_date_option", { p_option: "00000000-0000-0000-0000-000000000000" });
    expect(missing.error).not.toBeNull();

    expect((await c.friend.rpc("delete_date_option", { p_option: a.data })).error).toBeNull();
    const gone = await c.org.from("date_options").select("id").eq("trip_id", c.tripId);
    expect(gone.data).toEqual([]);
    const votes = await c.org.from("date_option_votes").select("id").eq("trip_id", c.tripId);
    expect(votes.data).toEqual([]);

    const b = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, ...range });
    expect((await c.org.rpc("delete_date_option", { p_option: b.data })).error).toBeNull();
  });

  it("lets the organizer or the proposer remove a proposal, nobody else", async () => {
    const c = await setup();
    const p = await propose(c.friend, c, "Castle");
    await c.org.rpc("vote_proposal", { p_proposal: p.data, p_vote: "up", p_note: null });

    const byOther = await c.third.rpc("delete_proposal", { p_proposal: p.data });
    expect(byOther.error?.message).toContain("only the organizer");
    const byStranger = await c.stranger.rpc("delete_proposal", { p_proposal: p.data });
    expect(byStranger.error?.message).toContain("not a member");
    expect((await visitor().rpc("delete_proposal", { p_proposal: p.data })).error?.code).toBe("42501");

    expect((await c.friend.rpc("delete_proposal", { p_proposal: p.data })).error).toBeNull();
    expect((await c.org.from("proposals").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
    expect((await c.org.from("proposal_votes").select("id").eq("trip_id", c.tripId)).data).toEqual([]);

    const q = await propose(c.friend, c, "Museum");
    expect((await c.org.rpc("delete_proposal", { p_proposal: q.data })).error).toBeNull();
  });

  it("refuses removal on a completed or cancelled trip", async () => {
    const c = await setup();
    const o = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, ...range });
    const p = await propose(c.friend, c, "Castle");
    const done = await c.org.from("trips").update({ status: "completed" }).eq("id", c.tripId).select();
    expect(done.data).toHaveLength(1);
    expect((await c.org.rpc("delete_date_option", { p_option: o.data })).error?.message).toContain("closed");
    expect((await c.friend.rpc("delete_proposal", { p_proposal: p.data })).error?.message).toContain("closed");

    const c2 = await setup();
    const p2 = await propose(c2.friend, c2, "Castle");
    await c2.org.from("trips").update({ status: "cancelled" }).eq("id", c2.tripId).select();
    expect((await c2.org.rpc("delete_proposal", { p_proposal: p2.data })).error?.message).toContain("closed");
  });
});

describe("caps", () => {
  it("returns the same id for a duplicate range, including concurrent duplicates", async () => {
    const c = await setup();
    const results = await Promise.all(
      [c.org, c.friend, c.third, c.org, c.friend].map((cl) =>
        cl.rpc("propose_date_option", { p_trip: c.tripId, p_start: "2027-07-01", p_end: "2027-07-04" }),
      ),
    );
    for (const r of results) expect(r.error).toBeNull();
    expect(new Set(results.map((r) => r.data)).size).toBe(1);
    const rows = await c.org.from("date_options").select("id").eq("trip_id", c.tripId);
    expect(rows.data).toHaveLength(1);
  });

  it("allows 4 date options per member and 12 per trip, and a deleted one frees a slot", async () => {
    const c = await setup();
    const mine: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, p_start: day(i * 3), p_end: day(i * 3 + 1) });
      expect(r.error).toBeNull();
      mine.push(r.data as string);
    }
    const fifth = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, p_start: day(20), p_end: day(21) });
    expect(fifth.error?.message).toContain("too many date options");
    // Another member is not blocked by the first member's cap.
    const other = await c.third.rpc("propose_date_option", { p_trip: c.tripId, p_start: day(20), p_end: day(21) });
    expect(other.error).toBeNull();
    // Re-proposing an existing range is still idempotent at the cap.
    const again = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, p_start: day(0), p_end: day(1) });
    expect(again.data).toBe(mine[0]);

    expect((await c.friend.rpc("delete_date_option", { p_option: mine[0] })).error).toBeNull();
    const refill = await c.friend.rpc("propose_date_option", { p_trip: c.tripId, p_start: day(40), p_end: day(41) });
    expect(refill.error).toBeNull();

    // Fill the trip to its 12-option cap with the organizer and a third member.
    for (let i = 0; i < 4; i++) {
      expect((await c.org.rpc("propose_date_option", { p_trip: c.tripId, p_start: day(50 + i * 3), p_end: day(51 + i * 3) })).error).toBeNull();
    }
    for (let i = 0; i < 3; i++) {
      expect((await c.third.rpc("propose_date_option", { p_trip: c.tripId, p_start: day(70 + i * 3), p_end: day(71 + i * 3) })).error).toBeNull();
    }
    const count = await c.org.from("date_options").select("id").eq("trip_id", c.tripId);
    expect(count.data).toHaveLength(12);
    const over = await c.third.rpc("propose_date_option", { p_trip: c.tripId, p_start: day(90), p_end: day(91) });
    expect(over.error?.message).toContain("too many date options");
  }, 60000);

  it("caps open proposals per member at 30, lets other members still propose, and ignores rejected ones", async () => {
    const c = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) {
      const r = await propose(c.friend, c, `Place ${i}`);
      expect(r.error, `place ${i}`).toBeNull();
      ids.push(r.data as string);
    }
    const over = await propose(c.friend, c, "One too many");
    expect(over.error?.message).toContain("too many proposals");
    const other = await propose(c.third, c, "Someone else can");
    expect(other.error).toBeNull();

    // Rejected proposals no longer count.
    expect((await c.org.rpc("decide_proposal", { p_proposal: ids[0], p_status: "rejected" })).error).toBeNull();
    const again = await propose(c.friend, c, "Fits now");
    expect(again.error).toBeNull();
    expect((await propose(c.friend, c, "Over again")).error?.message).toContain("too many proposals");

    // Deleting also frees a slot.
    expect((await c.friend.rpc("delete_proposal", { p_proposal: ids[1] })).error).toBeNull();
    expect((await propose(c.friend, c, "Fits after delete")).error).toBeNull();
  }, 120000);
});
