import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { createTrip, guest, visitor } from "./helpers";

// Runs SQL inside the local TRAVELLA Postgres container as postgres (see default-privileges.test.ts).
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

const available = containerAvailable();
if (!available) console.warn(`Skipping purge-stale-guests test: Docker container "${container}" is not running.`);

const OLD_MEMBERLESS = "aaaaaaaa-0000-4000-8000-000000000001";
const RECENT_MEMBERLESS = "aaaaaaaa-0000-4000-8000-000000000002";
const OLD_MEMBER = "aaaaaaaa-0000-4000-8000-000000000003";
const OLD_REAL_USER = "aaaaaaaa-0000-4000-8000-000000000004";

describe.skipIf(!available)("purge_stale_anonymous_users", () => {
  it("deletes only old, anonymous users that have no membership", () => {
    // Everything runs in one transaction that is rolled back, so no data is left behind
    // (and other old guests in a dev database are never really deleted).
    const out = psql(`
      begin;
      insert into auth.users (id, aud, role, is_anonymous, created_at) values
        ('${OLD_MEMBERLESS}', 'authenticated', 'authenticated', true, now() - interval '5 days'),
        ('${RECENT_MEMBERLESS}', 'authenticated', 'authenticated', true, now() - interval '1 hour'),
        ('${OLD_MEMBER}', 'authenticated', 'authenticated', true, now() - interval '5 days'),
        ('${OLD_REAL_USER}', 'authenticated', 'authenticated', false, now() - interval '5 days');
      insert into public.trips (id, organizer_id, name) values ('bbbbbbbb-0000-4000-8000-000000000001', '${OLD_MEMBER}', 'Kept');
      insert into public.members (trip_id, user_id, display_name, role)
        values ('bbbbbbbb-0000-4000-8000-000000000001', '${OLD_MEMBER}', 'Old but joined', 'organizer');
      create temp table result as select public.purge_stale_anonymous_users() as n;
      select 'deleted', (select n from result) >= 1;
      select 'left:' || id::text from auth.users
        where id in ('${OLD_MEMBERLESS}', '${RECENT_MEMBERLESS}', '${OLD_MEMBER}', '${OLD_REAL_USER}') order by id;
      select 'trip_kept', count(*) from public.trips where id = 'bbbbbbbb-0000-4000-8000-000000000001';
      rollback;
    `);
    const lines = out.split("\n");
    expect(lines).toContain("deleted|t");
    expect(lines).not.toContain(`left:${OLD_MEMBERLESS}`); // old and memberless: purged
    expect(lines).toContain(`left:${RECENT_MEMBERLESS}`); // too recent
    expect(lines).toContain(`left:${OLD_MEMBER}`); // is a member
    expect(lines).toContain(`left:${OLD_REAL_USER}`); // not anonymous
    expect(lines).toContain("trip_kept|1");
  });

  it("returns the number of deleted users and honours the interval", () => {
    const out = psql(`
      begin;
      -- A departed member has no user, which must not stop other old guests being cleared.
      insert into auth.users (id, aud, role, is_anonymous, created_at) values
        ('${OLD_MEMBER}', 'authenticated', 'authenticated', true, now() - interval '5 days'),
        ('${OLD_REAL_USER}', 'authenticated', 'authenticated', false, now());
      insert into public.trips (id, organizer_id, name) values ('bbbbbbbb-0000-4000-8000-000000000002', '${OLD_REAL_USER}', 'Departed');
      insert into public.members (trip_id, user_id, display_name) values ('bbbbbbbb-0000-4000-8000-000000000002', null, 'Gone');
      delete from auth.users u
        where u.is_anonymous and not exists (select 1 from public.members m where m.user_id = u.id);
      insert into auth.users (id, aud, role, is_anonymous, created_at) values
        ('${OLD_MEMBERLESS}', 'authenticated', 'authenticated', true, now() - interval '5 days'),
        ('${RECENT_MEMBERLESS}', 'authenticated', 'authenticated', true, now() - interval '3 hours');
      select 'none', public.purge_stale_anonymous_users(interval '30 days');
      select 'one', public.purge_stale_anonymous_users(interval '2 days');
      select 'two', public.purge_stale_anonymous_users(interval '1 hour');
      rollback;
    `);
    const lines = out.split("\n");
    expect(lines).toContain("none|0");
    expect(lines).toContain("one|1");
    expect(lines).toContain("two|1");
  });

  it("is not executable by anon, authenticated or public (only postgres and the service role)", () => {
    const out = psql(`
      select
        has_function_privilege('anon', 'public.purge_stale_anonymous_users(interval)', 'execute'),
        has_function_privilege('authenticated', 'public.purge_stale_anonymous_users(interval)', 'execute'),
        has_function_privilege('public', 'public.purge_stale_anonymous_users(interval)', 'execute'),
        has_function_privilege('service_role', 'public.purge_stale_anonymous_users(interval)', 'execute'),
        has_function_privilege('postgres', 'public.purge_stale_anonymous_users(interval)', 'execute');
    `);
    expect(out).toBe("f|f|f|t|t");
  });

  it("is refused over the API for guests and visitors, and leaves their accounts alone", async () => {
    const g = await guest();
    await createTrip(g); // the guest is now a member, so this also proves the API path is closed
    for (const client of [g, visitor()]) {
      const { error } = await client.rpc("purge_stale_anonymous_users", { p_older_than: "0 seconds" });
      expect(error).not.toBeNull();
      expect(error?.message ?? "").toMatch(/permission denied|not found|could not find/i);
    }
    // Still signed in and a member afterwards.
    const { data } = await g.from("members").select("id");
    expect(data?.length).toBe(1);
  });
});
