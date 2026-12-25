# Accounts Part 2: Settings, Leaving, Deletion and Privacy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An organizer can edit or delete a trip, a member can leave it, anyone can delete their account, and a privacy page says what is stored.

**Architecture:** Member rows are never deleted while the trip lives: `members.left_at` marks a departure and the three membership helpers ignore such rows, so access ends everywhere at once. Two triggers stop new votes, limits and expense splits from reaching a departed row, so the existing write functions stay unchanged. Leaving and deletion are new `security definer` functions.

**Tech Stack:** Next.js 16.5 (App Router), React 19, `@supabase/supabase-js`, Postgres 17 (local Supabase CLI), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-accounts-recovery-design.md`, Part 2.

## Global Constraints

- Branch: `accounts-part-2`. Commit after every task, ending messages with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`. Never commit `.claude-flow/` or `.env.local`.
- Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (`AGENTS.md`).
- Clients only read tables, except the organizer's existing column update on `trips`. Every other write is a `security definer` function taking the caller from `auth.uid()`. Internal functions are revoked from `public, anon, authenticated` by name.
- Every function that writes member rows locks the trip row (`for update`) first.
- Applied migrations are never edited; add new ones. Apply them with `npx supabase db reset` (wipes local data; local stack only), then wait 30 seconds before mail tests.
- No new npm dependencies. Touch targets at least 44px; no sideways scroll at 390px; no serious or critical axe findings.
- Checks: `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`, `npx playwright test`.

## File structure

| File | Responsibility |
| --- | --- |
| `supabase/migrations/20261225000200_departed_members.sql` | `left_at`, access rules, rejoin, merge, write guards |
| `supabase/migrations/20261225000300_leave_and_delete.sql` | `leave_trip`, `delete_trip`, `delete_my_account` |
| `tests/rls/departed.test.ts`, `leave-delete.test.ts`, `tests/rls/helpers.ts` | Database rules |
| `src/lib/members.ts` (+ test) | "(left)" label and who may still be picked |
| `src/components/TripSettings.tsx` | Organizer's edit form |
| `src/components/TripExit.tsx`, `src/lib/leaveNote.ts` (+ test) | Leave or delete a trip |
| `src/components/DeleteAccount.tsx` | Delete-my-account panel |
| `src/app/privacy/page.tsx` | Privacy page |
| `e2e/trip-management.spec.ts` | Browser flows |

---

### Task 1: Departed members in the database

**Files:**
- Create: `supabase/migrations/20261225000200_departed_members.sql`, `tests/rls/departed.test.ts`
- Modify: `tests/rls/helpers.ts`

**Interfaces:**
- Produces: `members.left_at timestamptz` (null = current), `members.user_id` nullable. Test helpers `psql(sql)`, `uidOf(client)`, `ok(promise)`, `join(client, code, name)`.

- [ ] **Step 1: Add test helpers** (append to `tests/rls/helpers.ts`, with `import { execFileSync } from "node:child_process";` at the top)

```ts
const container = process.env.TRAVELLA_DB_CONTAINER ?? "supabase_db_travella";

/** SQL as the database owner, for setting up states no client can reach. */
export const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: sql,
    encoding: "utf8",
  }).trim();

export const uidOf = async (c: SupabaseClient) => (await c.auth.getSession()).data.session!.user.id;

export async function ok<T>(p: PromiseLike<{ data: T; error: unknown }>) {
  const { data, error } = await p;
  if (error) throw error;
  return data as NonNullable<T>;
}

export async function join(c: SupabaseClient, code: string, name: string) {
  const { error } = await c.rpc("join_trip", { p_code: code, p_display_name: name });
  if (error) throw error;
}
```

- [ ] **Step 2: Write the failing tests**

```ts
// tests/rls/departed.test.ts
import { describe, expect, it } from "vitest";
import { createTrip, guest, join, ok, psql, uidOf } from "./helpers";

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

  it("is marked departed if its user is deleted outside the app", async () => {
    const { org, leo, leoId } = await setup();
    psql(`delete from auth.users where id = '${await uidOf(leo)}'`);
    const row = await ok(org.from("members").select("user_id, left_at").eq("id", leoId).single());
    expect(row.user_id).toBeNull();
    expect(row.left_at).not.toBeNull();
  });
});
```

- [ ] **Step 3: Run them and see them fail**

Run: `npx vitest run tests/rls/departed.test.ts`
Expected: FAIL (`column "left_at" of relation "members" does not exist`).

- [ ] **Step 4: Write the migration**

```sql
-- supabase/migrations/20261225000200_departed_members.sql
-- Someone who leaves keeps their member row, so shared history stays correct. left_at ends their access.

alter table public.members add column left_at timestamptz;
alter table public.members alter column user_id drop not null;
alter table public.members drop constraint members_user_id_fkey;
alter table public.members add constraint members_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete set null;

create function public.mark_member_without_user() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.user_id is null then new.left_at := coalesce(new.left_at, now()); end if;
  return new;
end $$;
create trigger members_without_user before update of user_id on public.members
  for each row execute function public.mark_member_without_user();

create or replace function public.is_trip_member(p_trip uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.members where trip_id = p_trip and user_id = auth.uid() and left_at is null
  );
$$;

create or replace function public.is_trip_organizer(p_trip uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.members
    where trip_id = p_trip and user_id = auth.uid() and role = 'organizer' and left_at is null
  );
$$;

create or replace function public.member_of(p_trip uuid) returns uuid
language plpgsql security definer stable set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.members where trip_id = p_trip and user_id = auth.uid() and left_at is null;
  if v_id is null then raise exception 'not a member of this trip'; end if;
  return v_id;
end $$;

create or replace function public.join_trip(p_code text, p_display_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_trip_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into v_trip_id from public.trips
    where invite_code = p_code and status not in ('completed', 'cancelled');
  if v_trip_id is null then raise exception 'invalid invite code'; end if;
  insert into public.members (trip_id, user_id, display_name)
    values (v_trip_id, auth.uid(), btrim(p_display_name))
    on conflict (trip_id, user_id) do update set display_name = excluded.display_name, left_at = null;
  return v_trip_id;
end $$;

-- A vote, free day or limit for someone who has left is refused. The write functions hold the trip
-- lock by the time this runs, so it sees a departure that committed just before.
create function public.refuse_departed_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.members where id = new.member_id and left_at is not null) then
    raise exception 'not a member of this trip';
  end if;
  return new;
end $$;

create trigger refuse_departed before insert or update on public.date_availability
  for each row execute function public.refuse_departed_member();
create trigger refuse_departed before insert or update on public.date_option_votes
  for each row execute function public.refuse_departed_member();
create trigger refuse_departed before insert or update on public.proposal_votes
  for each row execute function public.refuse_departed_member();
create trigger refuse_departed before insert or update on public.plan_proposal_votes
  for each row execute function public.refuse_departed_member();
create trigger refuse_departed before insert or update on public.member_spend_limits
  for each row execute function public.refuse_departed_member();

-- Someone already on an expense stays on it; nobody who has left is added to one.
create function public.refuse_departed_split() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_before uuid[] := '{}';
begin
  if tg_op = 'UPDATE' then v_before := old.participants; end if;
  if exists (
    select 1 from public.members
    where id = any (new.participants) and not (id = any (v_before)) and left_at is not null
  ) then
    raise exception 'someone in this split has left the trip' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger refuse_departed before insert or update of participants on public.expenses
  for each row execute function public.refuse_departed_split();

revoke execute on function
  public.mark_member_without_user(), public.refuse_departed_member(), public.refuse_departed_split()
from public, anon, authenticated;
```

Then recreate `merge_member` in the same file: copy the whole function from `20261225000000_guest_transfer.sql` as `create or replace function`, and make exactly these three additions (the guards above would otherwise refuse rows moving into a departed entry):

```sql
-- 1. before "begin":
declare v_left timestamptz;
-- 2. first statements after "begin": the survivor is current if either entry was.
  select case when bool_and(left_at is not null) then max(left_at) end into v_left
    from public.members where id in (p_from, p_into);
  update public.members set left_at = null where id = p_into;
-- 3. last statement before "end":
  update public.members set left_at = v_left where id = p_into;
```

- [ ] **Step 5: Add merge tests** to `tests/rls/departed.test.ts` (add `account` to the import)

```ts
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
```

- [ ] **Step 6: Apply and run**

Run: `npx supabase db reset`, wait 30 seconds, `npx vitest run`
Expected: all pass, including the existing suites.

- [ ] **Step 7: Commit** `git add supabase/migrations tests/rls && git commit -m "Keep departed members and end their access"`

---

### Task 2: Leave, delete trip, delete account

**Files:**
- Create: `supabase/migrations/20261225000300_leave_and_delete.sql`, `tests/rls/leave-delete.test.ts`

**Interfaces:**
- Produces RPCs: `leave_trip(p_trip uuid)`, `delete_trip(p_trip uuid)`, `delete_my_account()`, all `returns void`.

- [ ] **Step 1: Write the failing tests**

```ts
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
```

- [ ] **Step 2: Run and see them fail** — `npx vitest run tests/rls/leave-delete.test.ts`, expected FAIL (`Could not find the function public.leave_trip`).

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261225000300_leave_and_delete.sql

-- Internal: what leaving does to one member row. Callers hold the trip lock.
create function public.depart_member(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.date_availability where member_id = p_member;
  delete from public.date_option_votes where member_id = p_member;
  delete from public.proposal_votes where member_id = p_member;
  delete from public.plan_proposal_votes where member_id = p_member;
  delete from public.member_spend_limits where member_id = p_member;
  update public.members set left_at = coalesce(left_at, now()), role = 'member' where id = p_member;
end $$;

create function public.leave_trip(p_trip uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_member uuid;
begin
  perform public.member_of(p_trip);
  perform 1 from public.trips where id = p_trip for update;
  v_member := public.member_of(p_trip);
  if public.is_trip_organizer(p_trip) then
    raise exception 'the organizer deletes the trip instead';
  end if;
  perform public.depart_member(v_member);
end $$;

create function public.delete_trip(p_trip uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.trips where id = p_trip for update;
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can delete this trip';
  end if;
  delete from public.trips where id = p_trip;
end $$;

create function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  m public.members;
  v_next public.members;
begin
  -- Held until the user is gone, so they cannot join another trip in between.
  perform 1 from auth.users where id = v_uid for update;
  if not found then raise exception 'not authenticated'; end if;
  perform 1 from public.trips
    where id in (select trip_id from public.members where user_id = v_uid) order by id for update;
  for m in select * from public.members where user_id = v_uid order by trip_id loop
    if m.role = 'organizer' then
      select * into v_next from public.members
        where trip_id = m.trip_id and id <> m.id and left_at is null and user_id is not null
        order by created_at, id limit 1;
      if not found then
        delete from public.trips where id = m.trip_id;
        continue;
      end if;
      update public.members set role = 'organizer' where id = v_next.id;
      -- Before the user goes: trips.organizer_id cascades on delete.
      update public.trips set organizer_id = v_next.user_id where id = m.trip_id;
    end if;
    perform public.depart_member(m.id);
    update public.members set display_name = 'Former member', user_id = null where id = m.id;
  end loop;
  delete from auth.users where id = v_uid;
end $$;

revoke execute on function public.depart_member(uuid) from public, anon, authenticated;
revoke execute on function public.leave_trip(uuid), public.delete_trip(uuid), public.delete_my_account() from public, anon;
grant execute on function public.leave_trip(uuid), public.delete_trip(uuid), public.delete_my_account() to authenticated;
```

- [ ] **Step 4: Apply and run** — `npx supabase db reset`, wait 30 seconds, `npx vitest run`, expected all pass.
- [ ] **Step 5: Commit** `git commit -m "Add leave, delete trip and delete account"`

---

### Task 3: Show departed members correctly

**Files:**
- Create: `src/lib/members.ts`, `src/lib/members.test.ts`
- Modify: `src/components/types.ts`, `src/app/trips/[id]/page.tsx`, `src/components/{DatesCard,ExpensesCard,BudgetCard}.tsx`, `src/app/page.tsx`, `src/app/explore/page.tsx`, `src/lib/myTripsApi.ts`, `src/lib/realtime.ts` (+ test), `src/lib/friendlyError.ts`

**Interfaces:**
- Produces: `TripMember { user_id: string | null; left_at: string | null }`, `labelLeft(rows)`, `selectable(members, keep?)`.
- My Trips, the home link and the ticket check need no filter: row level security already hides a trip someone has left.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/members.test.ts
import { describe, expect, it } from "vitest";
import { labelLeft, selectable } from "./members";

const rows = [
  { id: "a", display_name: "Maya", left_at: null },
  { id: "b", display_name: "Leo", left_at: "2026-12-25T00:00:00Z" },
];

describe("departed members", () => {
  it("labels only those who left", () => {
    expect(labelLeft(rows).map((m) => m.display_name)).toEqual(["Maya", "Leo (left)"]);
  });
  it("offers current people, plus anyone already chosen", () => {
    expect(selectable(rows).map((m) => m.id)).toEqual(["a"]);
    expect(selectable(rows, ["b"]).map((m) => m.id)).toEqual(["a", "b"]);
  });
});
```

- [ ] **Step 2: Implement**

```ts
// src/lib/members.ts
type Departable = { id: string; display_name: string; left_at: string | null };

/** People who left stay in shared history under their name, marked so. */
export const labelLeft = <T extends Departable>(rows: readonly T[]): T[] =>
  rows.map((m) => (m.left_at ? { ...m, display_name: `${m.display_name} (left)` } : m));

/** Who can be picked for something new, plus anyone already part of what is being edited. */
export const selectable = <T extends Departable>(members: readonly T[], keep: readonly (string | null)[] = []): T[] =>
  members.filter((m) => !m.left_at || keep.includes(m.id));
```

- [ ] **Step 3: Types and trip page.** In `components/types.ts` set `user_id: string | null;` and add `left_at: string | null;`. Add `left_at: null` to the sample `MEMBERS` in `src/app/page.tsx`. In the trip page:
  - delete the local `Member` type and use `TripMember`;
  - select `"id, user_id, display_name, role, left_at"` and store `setMembers(labelLeft((m ?? []) as TripMember[]))`;
  - after `me`, add `const current = selectable(members);`;
  - use `current.length` for `overGroupSize`, the "Who's in" count and "going";
  - pass `current.map((m) => ({ name: m.display_name, index: members.indexOf(m) }))` to `AvatarStack`, so colors match the cards;
  - keep listing all `members` in "Who's in", adding `className={m.left_at ? "text-ink-soft" : "font-semibold"}` to the name;
  - keep passing all `members` to `DecideSection`.

- [ ] **Step 4: Cards.** Cards look names and colors up in the full list; only choices and counts change.
  - `DatesCard`: `const here = useMemo(() => selectable(members), [members]);`. Use `here` for `bestFits` `memberIds` (dependency too), for `everyone` (`here.length > 0 && who.length === here.length`), and for the best-fit avatars: `here.map((m) => <Avatar key={m.id} name={m.display_name} index={indexOf.get(m.id)!} size={26} muted={f.missing.includes(m.id)} />)`.
  - `ExpensesCard`, `ExpenseForm`: "Paid by" maps `selectable(members, [initial.paidBy])`; "Split between" maps `selectable(members, initial.sharing === "all" ? [] : initial.sharing)`, with `index={members.indexOf(m)}` on the avatar.
  - `ExpensesCard`, payment form: keeps everyone (a departed person can still be paid). Its default other person is `members.find((m) => m.id !== me.id && !m.left_at) ?? members.find((m) => m.id !== me.id)`.
  - `ExpensesCard`, balances: after `const v = ...`, add `if (m.left_at && v === 0) return null;`. `computeBalances` keeps receiving all members.
  - `BudgetCard`: `const headcount = headcountOf(selectable(members), trip.group_size);`; `ItemForm`'s "For" maps `selectable(members, [initial.memberId])`.
  - Run `grep -rn "members\.\(length\|map\|filter\)" src/components src/app` and confirm no other choice or count remains.

- [ ] **Step 5: Other readers.**
  - `explore/page.tsx`: add `.is("left_at", null)` to the members query.
  - `myTripsApi.ts`: add `.is("trips.members.left_at", null)` to the query so the member count skips departed rows.
  - `friendlyError.ts`: add `["has left the trip", "Someone you picked has left the trip."],`.
  - `realtime.ts`: a deleted trip must reach other people's open page. After the `DELETE_TABLES` loop add:

```ts
  // A deleted trip sends only its id, which is in the address: reload so the page says it is gone.
  channel.on("postgres_changes", { event: "DELETE", schema: "public", table: "trips" }, (payload) => {
    if ((payload.old as { id?: unknown } | undefined)?.id === tripId) fireTrip();
  });
```

  In `realtime.test.ts`, the DELETE-listener expectation becomes `[...DELETE_TABLES, "trips"].sort()`, and add:

```ts
  it("reloads the trip when this trip is deleted, not another", async () => {
    const f = fakeClient();
    const h = handlers();
    subscribeToTrip(f.client, trip, () => h);
    const del = f.listeners.find((l) => l.opts.event === "DELETE" && l.opts.table === "trips")!;
    del.cb({ old: { id: "22222222-2222-4222-8222-222222222222" } });
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS + 1);
    expect(h.onTripChanged).not.toHaveBeenCalled();
    del.cb({ old: { id: trip } });
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS + 1);
    expect(h.onTripChanged).toHaveBeenCalledTimes(1);
  });
```

- [ ] **Step 6: Check and commit** — `npx tsc --noEmit && npx eslint . && npx vitest run && npm run build && npx playwright test`; `git commit -m "Show people who left, and leave them out of new choices"`

---

### Task 4: Trip settings

**Files:**
- Create: `src/components/TripSettings.tsx`, `e2e/trip-management.spec.ts`
- Modify: `src/lib/tripInput.ts` (+ test), `src/app/trips/[id]/page.tsx`

**Interfaces:**
- Produces: `validateTripSettings(input)`; `<TripSettings trip onSaved />`.

- [ ] **Step 1: Failing unit test** (add to `tripInput.test.ts`)

```ts
describe("validateTripSettings", () => {
  it("applies the same rules as a new trip, without the person's name", () => {
    const base = { name: " Porto ", destination: "", startDate: "", endDate: "", groupSize: "" };
    expect(validateTripSettings(base)).toEqual({
      ok: true,
      value: { name: "Porto", destination: "", startDate: null, endDate: null, groupSize: null },
    });
    expect(validateTripSettings({ ...base, name: "" })).toEqual({ ok: false, errors: ["Trip name is required."] });
  });
});
```

- [ ] **Step 2: Implement** (append to `tripInput.ts`)

```ts
/** The organizer's edit form: a new trip's rules, minus the person's name. */
export function validateTripSettings(input: Omit<TripInput, "displayName">) {
  const result = validateTripInput({ ...input, displayName: "-" });
  if (!result.ok) return result;
  const { name, destination, startDate, endDate, groupSize } = result.value;
  return { ok: true as const, value: { name, destination, startDate, endDate, groupSize } };
}
```

- [ ] **Step 3: Failing browser test**

```ts
// e2e/trip-management.spec.ts
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createTripAs, joinAs, openTab } from "./helpers";

async function accessible(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
}

test("the organizer edits the trip and members see it", async ({ browser }) => {
  const org = await createTripAs(browser, "Old name", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  await expect(leo.page.getByRole("button", { name: "Edit trip" })).toHaveCount(0);
  await org.page.getByRole("button", { name: "Edit trip" }).click();
  const form = org.page.getByRole("form", { name: "Trip settings" });
  await form.getByLabel("Trip name").fill("New name");
  await form.getByLabel("Destination").fill("Porto");
  await accessible(org.page);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(org.page.getByTestId("trip-name")).toHaveText("New name");
  await expect(leo.page.getByTestId("trip-name")).toHaveText("New name", { timeout: 15_000 });
  await org.ctx.close();
  await leo.ctx.close();
});
```

- [ ] **Step 4: Implement the form**

```tsx
// src/components/TripSettings.tsx
"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { validateTripSettings } from "@/lib/tripInput";

type Props = {
  trip: {
    id: string;
    name: string;
    destination: string;
    start_date: string | null;
    end_date: string | null;
    group_size: number | null;
    status: string;
  };
  onSaved: () => void;
};

export function TripSettings({ trip, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (key: string) => String(f.get(key) ?? "");
    const result = validateTripSettings({
      name: text("name"),
      destination: text("destination"),
      startDate: text("start"),
      endDate: text("end"),
      groupSize: text("size"),
    });
    if (!result.ok) return setErrors(result.errors);
    setErrors([]);
    setBusy(true);
    const { name, destination, startDate, endDate, groupSize } = result.value;
    // Row level security turns a refused update into "no rows", not an error.
    const { data, error } = await supabase
      .from("trips")
      .update({ name, destination, start_date: startDate, end_date: endDate, group_size: groupSize })
      .eq("id", trip.id)
      .select("id");
    setBusy(false);
    if (error || !data?.length) {
      console.error("Could not save the trip", error);
      return setErrors(["Could not save the trip. Please try again."]);
    }
    setOpen(false);
    onSaved();
  }

  return (
    <section className="panel">
      <h2 className="display text-xl">Trip settings</h2>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="btn btn-quiet mt-3 w-full">
          Edit trip
        </button>
      ) : (
        <form aria-label="Trip settings" onSubmit={save} noValidate className="mt-3 flex flex-col gap-3">
          {errors.length > 0 && (
            <p role="alert" className="alert">
              {errors.join(" ")}
            </p>
          )}
          <label className="lbl">
            Trip name
            <input name="name" defaultValue={trip.name} maxLength={80} className="field" />
          </label>
          <label className="lbl">
            Destination
            <input name="destination" defaultValue={trip.destination} maxLength={120} className="field" />
          </label>
          <label className="lbl">
            Start date
            <input name="start" type="date" defaultValue={trip.start_date ?? ""} className="field" />
          </label>
          <label className="lbl">
            End date
            <input name="end" type="date" defaultValue={trip.end_date ?? ""} className="field" />
          </label>
          <label className="lbl">
            Group size
            <input name="size" inputMode="numeric" defaultValue={trip.group_size ?? ""} className="field" />
          </label>
          {trip.status === "locked" && (
            <p className="text-sm text-ink-soft">
              Itinerary items on days outside new dates are hidden until the dates cover them again.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="btn btn-primary">
              Save
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setErrors([]);
                setOpen(false);
              }}
              className="btn btn-quiet"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
```

In the trip page, inside `aside` after the invite section: `{isOrganizer && <TripSettings trip={trip} onSaved={refreshTrip} />}`.

- [ ] **Step 5: Run** `npm run build && npx playwright test trip-management`, expected PASS.
- [ ] **Step 6: Commit** `git commit -m "Let the organizer edit the trip"`

---

### Task 5: Leave or delete a trip

**Files:**
- Create: `src/lib/leaveNote.ts` (+ test), `src/components/TripExit.tsx`
- Modify: `src/app/trips/[id]/page.tsx`, `e2e/trip-management.spec.ts`

**Interfaces:**
- Produces: `leaveNote(balanceMinor: number, currency: string): string | null`; `<TripExit trip members meId isOrganizer />`.

- [ ] **Step 1: Failing unit test**

```ts
// src/lib/leaveNote.test.ts
import { describe, expect, it } from "vitest";
import { leaveNote } from "./leaveNote";

describe("leaveNote", () => {
  it("says what is unsettled, and nothing when square", () => {
    expect(leaveNote(0, "EUR")).toBeNull();
    expect(leaveNote(-500, "EUR")).toMatch(/^You still owe .*5\.00/);
    expect(leaveNote(500, "EUR")).toMatch(/^You are still owed .*5\.00/);
  });
});
```

- [ ] **Step 2: Implement**

```ts
// src/lib/leaveNote.ts
import { formatMoney } from "./money";

/** A reminder shown before leaving. It never blocks. */
export function leaveNote(balanceMinor: number, currency: string): string | null {
  if (balanceMinor === 0) return null;
  const amount = formatMoney(Math.abs(balanceMinor), currency);
  return balanceMinor < 0 ? `You still owe ${amount}.` : `You are still owed ${amount}.`;
}
```

- [ ] **Step 3: Failing browser tests** (append)

```ts
test("a member leaves, drops out of new splits, and can rejoin", async ({ browser }) => {
  const org = await createTripAs(browser, "Leaving", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  await leo.page.getByRole("button", { name: "Leave trip" }).click();
  await accessible(leo.page);
  await leo.page.getByRole("button", { name: "Yes, leave" }).click();
  await expect(leo.page).toHaveURL(/\/trips$/);
  await expect(leo.page.getByTestId("my-trips-empty")).toBeVisible();
  await expect(org.page.getByTestId("members")).toContainText("Leo (left)", { timeout: 15_000 });
  await openTab(org.page, "Budget");
  await expect(org.page.getByRole("form", { name: "Add expense" }).getByRole("checkbox", { name: /Leo/ })).toHaveCount(0);
  await leo.page.goto(org.inviteUrl);
  await leo.page.getByLabel("Your name").fill("Leo");
  await leo.page.getByRole("button", { name: "Join trip" }).click();
  await expect(leo.page.getByTestId("members")).not.toContainText("(left)");
  await org.ctx.close();
  await leo.ctx.close();
});

test("the organizer deletes the trip by typing its name", async ({ browser }) => {
  const org = await createTripAs(browser, "Doomed", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  await org.page.getByRole("button", { name: "Delete trip" }).click();
  const confirm = org.page.getByRole("button", { name: "Delete for everyone" });
  await expect(confirm).toBeDisabled();
  await org.page.getByLabel("Type the trip name to confirm").fill("Doomed");
  await accessible(org.page);
  await confirm.click();
  await expect(org.page).toHaveURL(/\/trips$/);
  await expect(org.page.getByTestId("my-trips-empty")).toBeVisible();
  await expect(leo.page.getByRole("heading", { name: "This trip is private" })).toBeVisible({ timeout: 15_000 });
  await org.ctx.close();
  await leo.ctx.close();
});
```

- [ ] **Step 4: Implement**

```tsx
// src/components/TripExit.tsx
"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { TripMember } from "@/components/types";
import { loadMoney } from "@/lib/expensesApi";
import { leaveNote } from "@/lib/leaveNote";
import { computeBalances } from "@/lib/money";
import { supabase } from "@/lib/supabase";

type Props = {
  trip: { id: string; name: string; currency: string };
  members: TripMember[];
  meId: string;
  isOrganizer: boolean;
};

export function TripExit({ trip, members, meId, isOrganizer }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [balance, setBalance] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setOpen(true);
    setError(null);
    setTyped("");
    setBalance(null);
    if (isOrganizer) return;
    try {
      const money = await loadMoney(trip.id);
      setBalance(leaveNote(computeBalances(members, money.expenses, money.settlements).get(meId) ?? 0, trip.currency));
    } catch (err) {
      console.error("Could not check the balance", err);
      setBalance("We couldn't check whether anything is still unsettled.");
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc(isOrganizer ? "delete_trip" : "leave_trip", { p_trip: trip.id });
    if (rpcError) {
      console.error("Could not leave or delete the trip", rpcError);
      setError("That didn't work. Please try again.");
      setBusy(false);
      return;
    }
    router.replace("/trips");
  }

  const label = isOrganizer ? "Delete trip" : "Leave trip";
  return (
    <section className="panel">
      <h2 className="display text-xl">{label}</h2>
      {!open ? (
        <button type="button" onClick={() => void start()} className="btn btn-quiet mt-3 w-full">
          {label}
        </button>
      ) : (
        <div className="mt-3">
          <p>
            {isOrganizer
              ? "This deletes the trip and everything in it for everyone. It cannot be undone."
              : "Your votes, free days and spending limit are removed. Expenses, payments, itinerary items and suggestions stay."}
          </p>
          {balance && (
            <p role="status" className="note mt-3">
              {balance}
            </p>
          )}
          {isOrganizer && (
            <label className="lbl mt-3">
              Type the trip name to confirm
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="field" />
            </label>
          )}
          {error && (
            <p role="alert" className="alert mt-3">
              {error}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || (isOrganizer && typed.trim() !== trip.name)}
              onClick={() => void confirm()}
              className="btn btn-danger"
            >
              {isOrganizer ? "Delete for everyone" : "Yes, leave"}
            </button>
            <button type="button" disabled={busy} onClick={() => setOpen(false)} className="btn btn-quiet">
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
```

In the trip page, at the end of `aside`: `{me && <TripExit trip={trip} members={members} meId={me.id} isOrganizer={isOrganizer} />}`.

- [ ] **Step 5: Run** `npx vitest run src/lib/leaveNote.test.ts && npm run build && npx playwright test trip-management`, expected PASS.
- [ ] **Step 6: Commit** `git commit -m "Add leaving and deleting a trip"`

---

### Task 6: Delete my account and the privacy page

**Files:**
- Create: `src/components/DeleteAccount.tsx`, `src/app/privacy/page.tsx`
- Modify: `src/lib/account.ts` (+ test), `src/app/account/page.tsx`, `src/app/page.tsx`, `e2e/trip-management.spec.ts`, `docs/DEPLOY-NOTES.md`, `docs/HANDOFF.md`

**Interfaces:**
- Produces: `deleteAccount(): Promise<void>` in `account.ts`; `<DeleteAccount onDeleted />`.

- [ ] **Step 1: Failing unit tests** (add to `account.test.ts`, importing `deleteAccount`)

```ts
describe("deleteAccount", () => {
  it("deletes, drops any ticket and signs this browser out", async () => {
    putTicket("s", "u");
    rpc.mockResolvedValue({ data: null, error: null });
    await deleteAccount();
    expect(rpc).toHaveBeenCalledWith("delete_my_account");
    expect(store.has(TRANSFER_KEY)).toBe(false);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("deletes nothing while trips are still waiting to move in", async () => {
    session(false);
    putTicket("s");
    rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    await expect(deleteAccount()).rejects.toThrow("trips are still waiting");
    expect(rpc).not.toHaveBeenCalledWith("delete_my_account");
    expect(auth.signOut).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Implement** (in `account.ts`, after `signOut`)

```ts
/** Delete this account, or this guest, for good. Trips still waiting to move in are brought in first, so they go too. */
export async function deleteAccount(): Promise<void> {
  if ((await claimPendingTransfer()) === "failed") throw new Error("Some trips are still waiting to move into this account.");
  const { error } = await supabase.rpc("delete_my_account");
  if (error) throw error;
  dropTicket();
  const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
  if (signOutError && !isAuthRetryableFetchError(signOutError)) throw signOutError;
}
```

- [ ] **Step 3: Failing browser test** (append)

```ts
test("deleting my data hands the trip over", async ({ browser }) => {
  const org = await createTripAs(browser, "Handed over", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  await org.page.goto("/account");
  await org.page.getByRole("button", { name: "Delete my data" }).click();
  const confirm = org.page.getByRole("button", { name: "Delete for good" });
  await expect(confirm).toBeDisabled();
  await org.page.getByLabel('Type "delete" to confirm').fill("delete");
  await accessible(org.page);
  await confirm.click();
  await expect(org.page.getByText("Your data has been deleted.")).toBeVisible();
  await org.page.goto("/trips");
  await expect(org.page.getByTestId("my-trips-empty")).toBeVisible();
  await leo.page.reload();
  await expect(leo.page.getByTestId("members")).toContainText("Former member (left)");
  await expect(leo.page.getByRole("button", { name: "Delete trip" })).toBeVisible();
  await org.ctx.close();
  await leo.ctx.close();
});

test("the privacy page is linked and readable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Privacy" }).click();
  await expect(page.getByRole("heading", { name: "Privacy", level: 1 })).toBeVisible();
  await accessible(page);
});
```

- [ ] **Step 4: Implement the panel**

```tsx
// src/components/DeleteAccount.tsx
"use client";

import Link from "next/link";
import { useState } from "react";
import { deleteAccount } from "@/lib/account";
import { useSessionUserId } from "@/lib/sessionUser";

export function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const userId = useSessionUserId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Nothing is stored for a browser with no session: only the link to the privacy page is needed.
  if (!userId)
    return (
      <p className="mt-4">
        <Link href="/privacy" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2">
          Privacy
        </Link>
      </p>
    );

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await deleteAccount();
      setOpen(false);
      setTyped("");
      onDeleted();
    } catch (err) {
      console.error("Could not delete the account", err);
      setError("Nothing was deleted. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt-6">
      <h2 className="display text-xl">Delete my data</h2>
      <p className="mt-1 text-ink-soft">
        Removes you from every trip. <Link href="/privacy" className="underline underline-offset-2">What we store</Link>
      </p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="btn btn-quiet mt-3">
          Delete my data
        </button>
      ) : (
        <div className="mt-3">
          <p>
            Trips you organize pass to the next person in them, or are deleted if nobody else is there. Expenses and ideas you added stay,
            under &quot;Former member&quot;. This cannot be undone.
          </p>
          <label className="lbl mt-3">
            Type &quot;delete&quot; to confirm
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="off" className="field" />
          </label>
          {error && (
            <p role="alert" className="alert mt-3">
              {error}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy || typed.trim().toLowerCase() !== "delete"} onClick={() => void confirm()} className="btn btn-danger">
              Delete for good
            </button>
            <button type="button" disabled={busy} onClick={() => setOpen(false)} className="btn btn-quiet">
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
```

In `account/page.tsx` add `const [deleted, setDeleted] = useState(false);`, render under the heading `{deleted && <p role="status" className="note mt-4">Your data has been deleted.</p>}`, and after the three-way panel:

```tsx
<DeleteAccount
  onDeleted={() => {
    setDeleted(true);
    setCodeStep(null);
    setTransfer("none");
    setEmail("");
  }}
/>
```

Call `setDeleted(false)` at the start of `send`.

- [ ] **Step 5: Privacy page.** Before writing it, confirm each claim: `grep -rn "localStorage\|sessionStorage" src` for what the browser keeps, and `docs/PROVIDERS.md` for what goes to activity partners. Correct the text if the code says otherwise.

```tsx
// src/app/privacy/page.tsx
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Privacy | TRAVELLA" };

const h2 = "display mt-8 text-2xl";

export default function PrivacyPage() {
  return (
    <main className="page flex-1 pb-20">
      <div className="mx-auto mt-4 max-w-2xl">
        <h1 className="display text-4xl">Privacy</h1>
        <h2 className={h2}>What is stored</h2>
        <ul className="mt-2 list-disc pl-5">
          <li>Your email address, only if you sign in.</li>
          <li>The names people type when they create or join a trip.</li>
          <li>What goes into a trip: dates, free days, votes, ideas, itinerary, expenses, payments, budgets and planner answers.</li>
          <li>Your spending limit. It is private unless you choose to share it.</li>
          <li>In your browser: your session, activities you saved, and a short-lived code used while signing in.</li>
        </ul>
        <h2 className={h2}>What is not stored</h2>
        <p className="mt-2">Passwords, payment details, and the planner&apos;s dietary and accessibility answers.</p>
        <h2 className={h2}>Who else handles it</h2>
        <ul className="mt-2 list-disc pl-5">
          <li>The companies that host the site and its database.</li>
          <li>Cloudflare, when its bot check is switched on.</li>
          <li>The email service that delivers sign-in codes.</li>
          <li>Activity partners, when switched on: they receive the destination searched for, not who you are.</li>
        </ul>
        <h2 className={h2}>Deleting it</h2>
        <p className="mt-2">
          Use <Link href="/account" className="underline underline-offset-2">Delete my data</Link>. You are removed from every trip. Things you
          added to shared trips, such as expenses and ideas, stay for the group without your name.
        </p>
      </div>
    </main>
  );
}
```

On the home page, add beside "Photo credits":

```tsx
<Link href="/privacy" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink">
  Privacy
</Link>
```

- [ ] **Step 6: Docs.** In `docs/DEPLOY-NOTES.md` add: "Before going public, read `/privacy`, add a contact address for privacy requests, and have it checked. It is not legal advice. Run the two 20261225 departed-member and deletion migrations with the others." In the update note at the top of `docs/HANDOFF.md`, replace the sentence saying settings, deletion and the privacy page are still to be built with "Trip settings, leaving and deleting trips, account deletion and `/privacy` were added next."

- [ ] **Step 7: Full checks** — `npx supabase db reset`, wait 30 seconds, then `npx tsc --noEmit && npx eslint . && npx vitest run && npm run build && npx playwright test`. Expected: all pass.
- [ ] **Step 8: Commit** `git commit -m "Add account deletion and the privacy page"`

---

## Choices this plan makes that the spec leaves open

- A departed person can still be the payer in the database; only new splits refuse them. The new-expense form does not offer them as payer.
- Planned costs assigned to someone who leaves stay in the budget; the organizer can remove them.
- "Who's in" lists departed people in muted text, outside the count.
- Editing dates on a locked trip hides itinerary items that fall outside them; the form says so.
- Delete my data is offered to guests as well as accounts, as the spec's function allows.

## Known limit

Another device still signed in to a deleted account keeps a token for up to an hour. It can read nothing; creating a trip there fails until it signs out.
