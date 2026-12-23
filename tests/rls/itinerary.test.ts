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

const START = "2027-06-04";
const END = "2027-06-06";

type Ctx = {
  org: SupabaseClient;
  friend: SupabaseClient;
  third: SupabaseClient;
  stranger: SupabaseClient;
  tripId: string;
  orgMember: string;
  friendMember: string;
};

async function setup(lock = true): Promise<Ctx> {
  const org = await guest();
  const trip = await createTrip(org, "Itinerary trip", "Organizer", 8);
  const friend = await guest();
  expect((await friend.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Leo" })).error).toBeNull();
  const third = await guest();
  expect((await third.rpc("join_trip", { p_code: trip.invite_code, p_display_name: "Mia" })).error).toBeNull();
  const stranger = await guest();
  if (lock) {
    expect((await org.rpc("lock_dates", { p_trip: trip.id, p_start: START, p_end: END })).error).toBeNull();
  }
  const { data: members } = await org.from("members").select("id, display_name").eq("trip_id", trip.id);
  const idOf = (name: string) => members!.find((m) => m.display_name === name)!.id as string;
  return { org, friend, third, stranger, tripId: trip.id, orgMember: idOf("Organizer"), friendMember: idOf("Leo") };
}

function add(
  client: SupabaseClient,
  c: Ctx,
  over: Partial<{ day: string; title: string; time: string | null; note: string | null; url: string | null }> = {},
) {
  return client.rpc("add_itinerary_item", {
    p_trip: c.tripId,
    p_day: over.day ?? START,
    p_title: over.title ?? "Dinner",
    p_start_time: over.time === undefined ? null : over.time,
    p_note: over.note ?? null,
    p_url: over.url ?? null,
  });
}

function update(
  client: SupabaseClient,
  item: string,
  over: Partial<{ day: string; title: string; time: string | null; note: string | null; url: string | null }> = {},
) {
  return client.rpc("update_itinerary_item", {
    p_item: item,
    p_title: over.title ?? "Changed",
    p_start_time: over.time === undefined ? null : over.time,
    p_note: over.note ?? null,
    p_url: over.url ?? null,
    p_day: over.day ?? START,
  });
}

const NIL = "00000000-0000-0000-0000-000000000000";

describe("reading", () => {
  it("lets members read the items and hides them from non-members and anon", async () => {
    const c = await setup();
    const a = await add(c.friend, c, { title: "Tapas", time: "20:00" });
    expect(a.error).toBeNull();

    for (const who of [c.org, c.friend, c.third]) {
      const rows = await who.from("itinerary_items").select("id, trip_id, title").eq("trip_id", c.tripId);
      expect(rows.error).toBeNull();
      expect(rows.data).toEqual([{ id: a.data, trip_id: c.tripId, title: "Tapas" }]);
    }
    expect((await c.stranger.from("itinerary_items").select("id")).data ?? []).toEqual([]);
    const anon = await visitor().from("itinerary_items").select("id");
    expect(anon.data ?? []).toEqual([]);
  });

  it("has no client write access", async () => {
    const c = await setup();
    const a = await add(c.friend, c);
    const ins = await c.org.from("itinerary_items").insert({
      trip_id: c.tripId, day: START, title: "Direct", added_by: c.orgMember,
    });
    expect(ins.error).not.toBeNull();
    const upd = await c.friend.from("itinerary_items").update({ title: "Hacked" }).eq("id", a.data).select();
    expect(upd.error).not.toBeNull();
    const del = await c.friend.from("itinerary_items").delete().eq("id", a.data).select();
    expect(del.error).not.toBeNull();
    const still = await c.org.from("itinerary_items").select("title").eq("id", a.data).single();
    expect(still.data?.title).toBe("Dinner");
  });
});

describe("adding", () => {
  it("rejects non-members, anon and an unlocked trip", async () => {
    const c = await setup();
    expect((await add(c.stranger, c)).error?.message).toContain("not a member");
    expect((await add(visitor(), c)).error?.code).toBe("42501");

    const early = await setup(false);
    const r = await add(early.org, early);
    expect(r.error?.message).toContain("opens once the dates are locked");
    expect((await early.org.from("itinerary_items").select("id").eq("trip_id", early.tripId)).data).toEqual([]);
  });

  it("rejects days outside the locked range and null days", async () => {
    const c = await setup();
    for (const day of ["2027-06-03", "2027-06-07", "2026-01-01"]) {
      const r = await add(c.friend, c, { day });
      expect(r.error?.message, day).toContain("outside the trip dates");
    }
    const nullDay = await c.friend.rpc("add_itinerary_item", {
      p_trip: c.tripId, p_day: null, p_title: "x", p_start_time: null, p_note: null, p_url: null,
    });
    expect(nullDay.error).not.toBeNull();
    // Both ends of the range are fine.
    expect((await add(c.friend, c, { day: START })).error).toBeNull();
    expect((await add(c.friend, c, { day: END })).error).toBeNull();
  });

  it("refuses a completed or cancelled trip", async () => {
    const c = await setup();
    await c.org.from("trips").update({ status: "completed" }).eq("id", c.tripId).select();
    expect((await add(c.friend, c)).error?.message).toContain("closed");
  });

  it("cleans and validates title, time, note and link", async () => {
    const c = await setup();
    for (const title of ["", "\t", "\u00a0", "\u200b", " \u200b\u00a0\ufeff\u3000 "]) {
      expect((await add(c.friend, c, { title })).error?.code, JSON.stringify(title)).toBe("23514");
    }
    expect((await add(c.friend, c, { title: "x".repeat(121) })).error?.code).toBe("23514");
    expect((await add(c.friend, c, { title: "x".repeat(120) })).error).toBeNull();
    expect((await add(c.friend, c, { note: "n".repeat(501) })).error?.code).toBe("23514");
    for (const url of ["http://", "ftp://example.com", "javascript:alert(1)", "https://exa mple.com", "https:///path"]) {
      expect((await add(c.friend, c, { url })).error?.code, url).toBe("23514");
    }
    expect((await add(c.friend, c, { time: "25:00" })).error).not.toBeNull();

    const r = await add(c.friend, c, {
      title: "\u200b Walk \u00a0", note: "\u200b a note ", url: " HTTPS://example.com/x?y=1 ", time: "08:30:45",
    });
    expect(r.error).toBeNull();
    const row = await c.friend.from("itinerary_items").select("title, note, url, start_time").eq("id", r.data).single();
    expect(row.data).toEqual({ title: "Walk", note: "a note", url: "HTTPS://example.com/x?y=1", start_time: "08:30:00" });
    const blank = await add(c.friend, c, { note: "\u200b\u00a0", url: "  " });
    const row2 = await c.friend.from("itinerary_items").select("note, url, start_time").eq("id", blank.data).single();
    expect(row2.data).toEqual({ note: null, url: null, start_time: null });
  });
});

describe("editing and removing", () => {
  it("lets the author and the organizer change an item, nobody else", async () => {
    const c = await setup();
    const a = await add(c.friend, c, { title: "Boat", time: "10:00" });

    expect((await update(c.third, a.data)).error?.message).toContain("only the organizer");
    expect((await update(c.stranger, a.data)).error?.message).toContain("not a member");
    expect((await update(visitor(), a.data)).error?.code).toBe("42501");
    expect((await update(c.org, NIL)).error).not.toBeNull();

    expect((await update(c.friend, a.data, { title: "Boat trip", time: "11:15", day: "2027-06-05", note: "bring hats" })).error).toBeNull();
    let row = await c.org.from("itinerary_items").select("title, day, start_time, note").eq("id", a.data).single();
    expect(row.data).toEqual({ title: "Boat trip", day: "2027-06-05", start_time: "11:15:00", note: "bring hats" });

    expect((await update(c.org, a.data, { title: "Organizer edit", day: "2027-06-06" })).error).toBeNull();
    row = await c.org.from("itinerary_items").select("title, day, added_by").eq("id", a.data).single();
    expect(row.data).toMatchObject({ title: "Organizer edit", day: "2027-06-06", added_by: c.friendMember });
  });

  it("keeps edits inside the locked range and validates input", async () => {
    const c = await setup();
    const a = await add(c.friend, c);
    expect((await update(c.friend, a.data, { day: "2027-06-07" })).error?.message).toContain("outside the trip dates");
    expect((await update(c.friend, a.data, { title: " \u200b " })).error?.code).toBe("23514");
    expect((await update(c.friend, a.data, { url: "ftp://x.example" })).error?.code).toBe("23514");
  });

  it("lets the author and the organizer remove an item, nobody else", async () => {
    const c = await setup();
    const a = await add(c.friend, c);
    expect((await c.third.rpc("delete_itinerary_item", { p_item: a.data })).error?.message).toContain("only the organizer");
    expect((await c.stranger.rpc("delete_itinerary_item", { p_item: a.data })).error?.message).toContain("not a member");
    expect((await visitor().rpc("delete_itinerary_item", { p_item: a.data })).error?.code).toBe("42501");
    expect((await c.org.rpc("delete_itinerary_item", { p_item: NIL })).error).not.toBeNull();
    expect((await c.friend.rpc("delete_itinerary_item", { p_item: a.data })).error).toBeNull();

    const b = await add(c.friend, c);
    expect((await c.org.rpc("delete_itinerary_item", { p_item: b.data })).error).toBeNull();
    expect((await c.org.from("itinerary_items").select("id").eq("trip_id", c.tripId)).data).toEqual([]);
  });

  it("refuses changes on a completed trip", async () => {
    const c = await setup();
    const a = await add(c.friend, c);
    await c.org.from("trips").update({ status: "completed" }).eq("id", c.tripId).select();
    expect((await update(c.friend, a.data)).error?.message).toContain("closed");
    expect((await c.friend.rpc("delete_itinerary_item", { p_item: a.data })).error?.message).toContain("closed");
  });

  it("keeps items outside re-locked dates in the database", async () => {
    const c = await setup();
    const a = await add(c.friend, c, { day: END });
    expect((await c.org.rpc("lock_dates", { p_trip: c.tripId, p_start: "2027-07-01", p_end: "2027-07-03" })).error).toBeNull();
    const rows = await c.org.from("itinerary_items").select("id, day").eq("trip_id", c.tripId);
    expect(rows.data).toEqual([{ id: a.data, day: END }]);
    // It can no longer be moved onto an out-of-range day, but can be removed.
    expect((await update(c.friend, a.data, { day: END })).error?.message).toContain("outside the trip dates");
    expect((await c.friend.rpc("delete_itinerary_item", { p_item: a.data })).error).toBeNull();
  });
});

describe("caps", () => {
  it("allows 40 items per day and a removal frees a slot", async () => {
    const c = await setup();
    // Seed 39 directly for speed, then use the function for the 40th and 41st.
    psql(`
      insert into public.itinerary_items (trip_id, day, title, added_by)
      select '${c.tripId}', date '${START}', 'Filler ' || g, '${c.orgMember}'
      from generate_series(1, 39) g;
    `);
    const fortieth = await add(c.friend, c);
    expect(fortieth.error).toBeNull();
    const over = await add(c.third, c);
    expect(over.error?.message).toContain("up to 40 items");
    // Other days are unaffected.
    expect((await add(c.third, c, { day: "2027-06-05" })).error).toBeNull();
    // Moving into a full day is refused too.
    const other = await add(c.third, c, { day: "2027-06-06" });
    expect((await update(c.third, other.data, { day: START })).error?.message).toContain("up to 40 items");
    expect((await c.friend.rpc("delete_itinerary_item", { p_item: fortieth.data })).error).toBeNull();
    expect((await add(c.third, c)).error).toBeNull();
  });

  it("enforces the per-member cap by itself", async () => {
    const c = await setup();
    // 150 items do not fit in 3 days (3 x 40), so widen the trip first.
    expect((await c.org.rpc("lock_dates", { p_trip: c.tripId, p_start: "2027-06-01", p_end: "2027-06-10" })).error).toBeNull();
    psql(`
      insert into public.itinerary_items (trip_id, day, title, added_by)
      select '${c.tripId}', date '2027-06-01' + (g % 10), 'Friend ' || g, '${c.friendMember}'
      from generate_series(1, 150) g;
    `);
    const mine = await add(c.friend, c, { day: "2027-06-02" });
    expect(mine.error?.message).toContain("most itinerary items you can");
    expect((await add(c.third, c, { day: "2027-06-02" })).error).toBeNull();
  });

  it("enforces the 300 per trip cap", async () => {
    const c = await setup();
    expect((await c.org.rpc("lock_dates", { p_trip: c.tripId, p_start: "2027-06-01", p_end: "2027-06-10" })).error).toBeNull();
    psql(`
      insert into public.itinerary_items (trip_id, day, title, added_by)
      select '${c.tripId}', date '2027-06-01' + (g % 10), 'Org ' || g, '${c.orgMember}'
      from generate_series(1, 150) g;
      insert into public.itinerary_items (trip_id, day, title, added_by)
      select '${c.tripId}', date '2027-06-01' + (g % 10), 'Friend ' || g, '${c.friendMember}'
      from generate_series(1, 150) g;
    `);
    const r = await add(c.third, c, { day: "2027-06-02" });
    expect(r.error?.message).toContain("up to 300 items");
  });

  it("does not exceed a cap under concurrent adds", async () => {
    const c = await setup();
    psql(`
      insert into public.itinerary_items (trip_id, day, title, added_by)
      select '${c.tripId}', date '${START}', 'Filler ' || g, '${c.orgMember}'
      from generate_series(1, 38) g;
    `);
    const results = await Promise.all(
      [c.org, c.friend, c.third, c.org, c.friend, c.third].map((cl, i) => add(cl, c, { title: `Race ${i}` })),
    );
    expect(results.filter((r) => !r.error)).toHaveLength(2);
    const count = await c.org.from("itinerary_items").select("id", { count: "exact", head: true }).eq("trip_id", c.tripId).eq("day", START);
    expect(count.count).toBe(40);
  });
});

describe.skipIf(!dockerAvailable)("catalog", () => {
  it("has opaque id primary key, trip_id, and the day/author indexes", () => {
    const pk = psql(`
      select string_agg(a.attname, ',') from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'p' and c.conrelid = 'public.itinerary_items'::regclass;
    `);
    expect(pk).toBe("id");
    const notNull = psql(`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'itinerary_items' and column_name = 'trip_id' and is_nullable = 'NO';
    `);
    expect(notNull).toBe("trip_id");
    const idx = psql(`select indexname from pg_indexes where tablename = 'itinerary_items' order by 1;`);
    expect(idx.split("\n")).toEqual(["itinerary_items_author_idx", "itinerary_items_pkey", "itinerary_items_trip_day_idx"]);
  });

  it("is published to realtime exactly once and is select-only for clients", () => {
    const n = psql(`
      select count(*) from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'itinerary_items';
    `);
    expect(n).toBe("1");
    const grants = psql(`
      select grantee || ':' || privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and table_name = 'itinerary_items' and grantee in ('anon', 'authenticated')
      order by 1;
    `);
    expect(grants).toBe("authenticated:SELECT");
  });

  it("lets only authenticated execute the client functions and no one the helper", () => {
    const out = psql(`
      select
        has_function_privilege('anon', 'public.add_itinerary_item(uuid,date,text,time,text,text)', 'execute'),
        has_function_privilege('anon', 'public.update_itinerary_item(uuid,text,time,text,text,date)', 'execute'),
        has_function_privilege('anon', 'public.delete_itinerary_item(uuid)', 'execute'),
        has_function_privilege('authenticated', 'public.add_itinerary_item(uuid,date,text,time,text,text)', 'execute'),
        has_function_privilege('authenticated', 'public.update_itinerary_item(uuid,text,time,text,text,date)', 'execute'),
        has_function_privilege('authenticated', 'public.delete_itinerary_item(uuid)', 'execute'),
        has_function_privilege('authenticated', 'public.clean_itinerary_link(text)', 'execute'),
        has_function_privilege('anon', 'public.clean_itinerary_link(text)', 'execute');
    `);
    expect(out).toBe("f|f|f|t|t|t|f|f");
  });

  it("the delete event carries only the opaque id and trip_id (replica identity is the key)", () => {
    const out = psql(`select relreplident from pg_class where oid = 'public.itinerary_items'::regclass;`);
    expect(out).toBe("d");
  });
});
