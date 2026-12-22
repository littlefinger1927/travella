# TRAVELLA Plan 1: Foundation, Trips and Guest Join

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An organizer can create a trip and share an invite link, and friends can join with just a display name; all data access is enforced by row-level security.

**Architecture:** Next.js (App Router) PWA-ready front end talking directly to a local Supabase (Postgres + auth). Guests are Supabase *anonymous-auth* users, so every device has a real `auth.uid()` that row-level security can key on, and a guest can later be upgraded to a full account without losing history. Joining, trip creation and invite rotation go through `security definer` SQL functions; tables allow reads only to members.

**Tech Stack:** Next.js 15, TypeScript, Tailwind, Supabase (local, via CLI), `@supabase/supabase-js`, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-travella-phase1-design.md`

**Spec refinement:** the spec's "secret device token" for guests is implemented as Supabase anonymous auth (same behavior, standard mechanism).

**Where this fits in phase 1** (each its own plan, written after this one ships):
1. **This plan:** foundation, trips, members, invite and join.
2. Polls: date availability and place/activity voting.
3. Itinerary and Mapbox map.
4. Money: expenses, splitting, settle-up.
5. Documents and offline (PWA, service worker, map tile cache).
6. Deposits via Stripe Connect.

---

## File structure

```
TRAVELLA/
  .env.local                         # local Supabase URL + anon key (not committed)
  vitest.config.ts
  playwright.config.ts
  supabase/
    config.toml                      # anonymous sign-ins enabled
    migrations/20261222000000_trips_members.sql
  src/
    lib/
      supabase.ts                    # browser client singleton
      session.ts                     # ensureGuestSession()
      tripInput.ts                   # pure validation for the create-trip form
      tripInput.test.ts
    app/
      page.tsx                       # landing
      trips/new/page.tsx             # create trip
      trips/[id]/page.tsx            # trip home (members, invite link, rotate)
      join/[code]/page.tsx           # guest join
  tests/rls/
    helpers.ts
    trips.test.ts                    # row-level-security integration tests
  e2e/
    group-join.spec.ts
```

---

### Task 1: Scaffold the app and tooling

**Files:**
- Create: whole Next.js app in `/Users/ctxdigital/TRAVELLA/`
- Create: `vitest.config.ts`, `.env.local`, `supabase/` (via CLI)
- Modify: `package.json` (scripts)

- [ ] **Step 1: Scaffold Next.js into the existing repo**

Run from `/Users/ctxdigital/TRAVELLA`:

```bash
npx create-next-app@latest . --ts --app --eslint --tailwind --src-dir --import-alias "@/*" --use-npm --yes
```

Expected: `package.json`, `src/app/page.tsx` exist; `docs/` is untouched.

- [ ] **Step 2: Install dependencies**

```bash
npm i @supabase/supabase-js
npm i -D vitest @playwright/test
npx playwright install chromium
```

Expected: no errors.

- [ ] **Step 3: Add test scripts to `package.json`**

In `"scripts"`, add:

```json
"test": "vitest run",
"test:e2e": "playwright test"
```

- [ ] **Step 4: Create `vitest.config.ts`**

```ts
import { defineConfig, loadEnv } from "vitest/config";
import path from "node:path";

export default defineConfig(({ mode }) => ({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    env: loadEnv(mode, process.cwd(), ""),
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    testTimeout: 20000,
  },
}));
```

- [ ] **Step 5: Initialise Supabase and enable anonymous sign-ins**

Requires Docker running.

```bash
npx supabase init
```

Edit `supabase/config.toml`, in the `[auth]` section set:

```toml
enable_anonymous_sign_ins = true
```

Start it:

```bash
npx supabase start
```

Expected: prints `API URL` and `anon key`.

- [ ] **Step 6: Create `.env.local`**

```bash
npx supabase status -o env | grep -E "^(API_URL|ANON_KEY)=" 
```

Write `.env.local` using those values:

```
NEXT_PUBLIC_SUPABASE_URL=<API_URL value>
NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY value>
```

Confirm `.env.local` is ignored: `git check-ignore .env.local` prints `.env.local`.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "chore: scaffold Next.js app, Vitest, Playwright, local Supabase"
```

---

### Task 2: Pure validation for the create-trip form (TDD)

**Files:**
- Create: `src/lib/tripInput.ts`
- Test: `src/lib/tripInput.test.ts`

- [ ] **Step 1: Write the failing test**

`src/lib/tripInput.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { validateTripInput, type TripInput } from "./tripInput";

const base: TripInput = {
  name: "Lisbon weekend",
  destination: "Lisbon",
  startDate: "2027-05-01",
  endDate: "2027-05-04",
  groupSize: "6",
  displayName: "Maya",
};

describe("validateTripInput", () => {
  it("accepts a valid trip and normalises it", () => {
    const r = validateTripInput({ ...base, name: "  Lisbon weekend  " });
    expect(r).toEqual({
      ok: true,
      value: {
        name: "Lisbon weekend",
        destination: "Lisbon",
        startDate: "2027-05-01",
        endDate: "2027-05-04",
        groupSize: 6,
        displayName: "Maya",
      },
    });
  });

  it("turns blank optional fields into null", () => {
    const r = validateTripInput({ ...base, startDate: "", endDate: "", groupSize: "" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.startDate).toBeNull();
      expect(r.value.endDate).toBeNull();
      expect(r.value.groupSize).toBeNull();
    }
  });

  it("requires a trip name and a display name", () => {
    const r = validateTripInput({ ...base, name: "  ", displayName: "" });
    expect(r).toEqual({
      ok: false,
      errors: ["Trip name is required.", "Your name is required."],
    });
  });

  it("rejects an end date before the start date", () => {
    const r = validateTripInput({ ...base, startDate: "2027-05-04", endDate: "2027-05-01" });
    expect(r).toEqual({ ok: false, errors: ["End date must be on or after the start date."] });
  });

  it("rejects group sizes that are not whole numbers from 1 to 200", () => {
    for (const bad of ["0", "201", "2.5", "abc"]) {
      const r = validateTripInput({ ...base, groupSize: bad });
      expect(r).toEqual({ ok: false, errors: ["Group size must be a whole number from 1 to 200."] });
    }
  });

  it("rejects over-long names", () => {
    const r = validateTripInput({ ...base, name: "x".repeat(81) });
    expect(r).toEqual({ ok: false, errors: ["Trip name must be 80 characters or fewer."] });
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/lib/tripInput.test.ts`
Expected: FAIL, cannot resolve `./tripInput`.

- [ ] **Step 3: Write the implementation**

`src/lib/tripInput.ts`:

```ts
export type TripInput = {
  name: string;
  destination: string;
  startDate: string;
  endDate: string;
  groupSize: string;
  displayName: string;
};

export type TripValue = {
  name: string;
  destination: string;
  startDate: string | null;
  endDate: string | null;
  groupSize: number | null;
  displayName: string;
};

export type TripInputResult =
  | { ok: true; value: TripValue }
  | { ok: false; errors: string[] };

export function validateTripInput(input: TripInput): TripInputResult {
  const errors: string[] = [];
  const name = input.name.trim();
  const destination = input.destination.trim();
  const displayName = input.displayName.trim();
  const startDate = input.startDate.trim() || null;
  const endDate = input.endDate.trim() || null;

  if (!name) errors.push("Trip name is required.");
  else if (name.length > 80) errors.push("Trip name must be 80 characters or fewer.");

  if (destination.length > 120) errors.push("Destination must be 120 characters or fewer.");

  if (!displayName) errors.push("Your name is required.");
  else if (displayName.length > 40) errors.push("Your name must be 40 characters or fewer.");

  if (startDate && endDate && endDate < startDate) {
    errors.push("End date must be on or after the start date.");
  }

  let groupSize: number | null = null;
  const rawSize = input.groupSize.trim();
  if (rawSize) {
    const n = Number(rawSize);
    if (!Number.isInteger(n) || n < 1 || n > 200) {
      errors.push("Group size must be a whole number from 1 to 200.");
    } else {
      groupSize = n;
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { name, destination, startDate, endDate, groupSize, displayName } };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npx vitest run src/lib/tripInput.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/tripInput.ts src/lib/tripInput.test.ts
git commit -m "feat: validate create-trip form input"
```

---

### Task 3: Database schema, row-level security and RPCs (TDD with integration tests)

**Files:**
- Create: `tests/rls/helpers.ts`, `tests/rls/trips.test.ts`
- Create: `supabase/migrations/20261222000000_trips_members.sql`

- [ ] **Step 1: Write the test helpers**

`tests/rls/helpers.ts`:

```ts
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const options = { auth: { persistSession: false, autoRefreshToken: false } };

/** A client signed in as a brand-new anonymous guest. */
export async function guest(): Promise<SupabaseClient> {
  const c = createClient(url, key, options);
  const { error } = await c.auth.signInAnonymously();
  if (error) throw error;
  return c;
}

/** A client with no session at all (the `anon` role). */
export function visitor(): SupabaseClient {
  return createClient(url, key, options);
}

export async function createTrip(c: SupabaseClient, name = "Test trip", displayName = "Organizer") {
  const { data, error } = await c.rpc("create_trip", {
    p_name: name,
    p_destination: "Lisbon",
    p_start: "2027-05-01",
    p_end: "2027-05-04",
    p_size: 6,
    p_display_name: displayName,
  });
  if (error) throw error;
  return data as { id: string; invite_code: string; organizer_id: string; name: string };
}
```

- [ ] **Step 2: Write the failing integration tests**

`tests/rls/trips.test.ts`:

```ts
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
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npx vitest run tests/rls`
Expected: FAIL (functions and tables do not exist yet).

- [ ] **Step 4: Write the migration**

`supabase/migrations/20261222000000_trips_members.sql`:

```sql
-- Trips and members, with row-level security keyed on membership.

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  destination text not null default '' check (char_length(destination) <= 120),
  start_date date,
  end_date date,
  group_size int check (group_size is null or group_size between 1 and 200),
  visibility text not null default 'private' check (visibility in ('private', 'published')),
  status text not null default 'planning' check (status in ('planning', 'locked', 'completed', 'cancelled')),
  invite_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  created_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  role text not null default 'member' check (role in ('organizer', 'member')),
  created_at timestamptz not null default now(),
  unique (trip_id, user_id)
);

create index members_user_id_idx on public.members (user_id);

-- Membership helpers. security definer so policies can call them without recursion.
create function public.is_trip_member(p_trip uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.members where trip_id = p_trip and user_id = auth.uid()
  );
$$;

create function public.is_trip_organizer(p_trip uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.members
    where trip_id = p_trip and user_id = auth.uid() and role = 'organizer'
  );
$$;

alter table public.trips enable row level security;
alter table public.members enable row level security;

create policy trips_select on public.trips
  for select using (public.is_trip_member(id));

create policy trips_update on public.trips
  for update using (public.is_trip_organizer(id)) with check (public.is_trip_organizer(id));

create policy members_select on public.members
  for select using (public.is_trip_member(trip_id));

-- No direct inserts or deletes: everything goes through the functions below.
revoke insert, delete on public.trips, public.members from anon, authenticated;
-- Updates only on safe trip columns; invite_code, organizer_id, visibility stay protected.
revoke update on public.trips from anon, authenticated;
grant update (name, destination, start_date, end_date, group_size, status)
  on public.trips to authenticated;
revoke update on public.members from anon, authenticated;

-- Create a trip and make the caller its organizer, atomically.
create function public.create_trip(
  p_name text, p_destination text, p_start date, p_end date, p_size int, p_display_name text
) returns public.trips
language plpgsql security definer set search_path = public as $$
declare v_trip public.trips;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into public.trips (organizer_id, name, destination, start_date, end_date, group_size)
    values (auth.uid(), p_name, coalesce(p_destination, ''), p_start, p_end, p_size)
    returning * into v_trip;
  insert into public.members (trip_id, user_id, display_name, role)
    values (v_trip.id, auth.uid(), p_display_name, 'organizer');
  return v_trip;
end $$;

-- Join (or rename yourself in) a trip using its invite code. Returns the trip id.
create function public.join_trip(p_code text, p_display_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_trip_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into v_trip_id from public.trips
    where invite_code = p_code and status <> 'cancelled';
  if v_trip_id is null then raise exception 'invalid invite code'; end if;
  insert into public.members (trip_id, user_id, display_name)
    values (v_trip_id, auth.uid(), p_display_name)
    on conflict (trip_id, user_id) do update set display_name = excluded.display_name;
  return v_trip_id;
end $$;

-- Replace the invite code. Organizer only.
create function public.rotate_invite_code(p_trip uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text;
begin
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can rotate the invite code';
  end if;
  v_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  update public.trips set invite_code = v_code where id = p_trip;
  return v_code;
end $$;

-- What a visitor with an invite link may see before joining.
create function public.trip_preview(p_code text)
returns table (name text, destination text, start_date date, end_date date)
language sql security definer stable set search_path = public as $$
  select t.name, t.destination, t.start_date, t.end_date
  from public.trips t
  where t.invite_code = p_code and t.status <> 'cancelled';
$$;

revoke execute on function
  public.create_trip(text, text, date, date, int, text),
  public.join_trip(text, text),
  public.rotate_invite_code(uuid),
  public.trip_preview(text)
from public;
grant execute on function public.create_trip(text, text, date, date, int, text) to authenticated;
grant execute on function public.join_trip(text, text) to authenticated;
grant execute on function public.rotate_invite_code(uuid) to authenticated;
grant execute on function public.trip_preview(text) to anon, authenticated;
```

- [ ] **Step 5: Apply the migration and run the tests**

```bash
npx supabase db reset
npx vitest run tests/rls
```

Expected: PASS, 9 tests.

- [ ] **Step 6: Commit**

```bash
git add supabase tests
git commit -m "feat: trips and members schema with row-level security and invite RPCs"
```

---

### Task 4: Supabase client and guest session helpers

**Files:**
- Create: `src/lib/supabase.ts`, `src/lib/session.ts`

- [ ] **Step 1: Create the browser client**

`src/lib/supabase.ts`:

```ts
import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
);
```

- [ ] **Step 2: Create the guest-session helper**

`src/lib/session.ts`:

```ts
import { supabase } from "./supabase";

/** Returns the current user id, signing in as an anonymous guest if there is no session. */
export async function ensureGuestSession(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session.user.id;
  const { data: signedIn, error } = await supabase.auth.signInAnonymously();
  if (error || !signedIn.user) throw error ?? new Error("Could not start a guest session");
  return signedIn.user.id;
}

export function messageOf(err: unknown, fallback: string): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return fallback;
}
```

- [ ] **Step 3: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add src/lib
git commit -m "feat: supabase client and guest session helpers"
```

---

### Task 5: Create-trip page

**Files:**
- Modify: `src/app/page.tsx`
- Create: `src/app/trips/new/page.tsx`

- [ ] **Step 1: Replace the landing page**

`src/app/page.tsx`:

```tsx
import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 p-6">
      <h1 className="text-4xl font-semibold">TRAVELLA</h1>
      <p className="text-lg text-neutral-600">
        Plan a group trip together: pick dates, vote on places, split the costs.
      </p>
      <Link
        href="/trips/new"
        className="w-fit rounded-md bg-black px-5 py-3 text-white"
      >
        Start a trip
      </Link>
    </main>
  );
}
```

- [ ] **Step 2: Create the new-trip form**

`src/app/trips/new/page.tsx`:

```tsx
"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { ensureGuestSession, messageOf } from "@/lib/session";
import { validateTripInput } from "@/lib/tripInput";

const field = "w-full rounded-md border border-neutral-300 px-3 py-2";

export default function NewTripPage() {
  const router = useRouter();
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? "");
    const result = validateTripInput({
      name: get("name"),
      destination: get("destination"),
      startDate: get("startDate"),
      endDate: get("endDate"),
      groupSize: get("groupSize"),
      displayName: get("displayName"),
    });
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors([]);
    setBusy(true);
    try {
      await ensureGuestSession();
      const v = result.value;
      const { data, error } = await supabase.rpc("create_trip", {
        p_name: v.name,
        p_destination: v.destination,
        p_start: v.startDate,
        p_end: v.endDate,
        p_size: v.groupSize,
        p_display_name: v.displayName,
      });
      if (error) throw error;
      router.push(`/trips/${data.id}`);
    } catch (err) {
      setErrors([messageOf(err, "Could not create the trip.")]);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-xl p-6">
      <h1 className="mb-6 text-2xl font-semibold">New trip</h1>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          Trip name
          <input name="name" className={field} placeholder="Lisbon weekend" />
        </label>
        <label className="flex flex-col gap-1">
          Where to (rough idea is fine)
          <input name="destination" className={field} placeholder="Lisbon" />
        </label>
        <div className="flex gap-4">
          <label className="flex flex-1 flex-col gap-1">
            From
            <input name="startDate" type="date" className={field} />
          </label>
          <label className="flex flex-1 flex-col gap-1">
            To
            <input name="endDate" type="date" className={field} />
          </label>
        </div>
        <label className="flex flex-col gap-1">
          How many people?
          <input name="groupSize" inputMode="numeric" className={field} placeholder="6" />
        </label>
        <label className="flex flex-col gap-1">
          Your name
          <input name="displayName" className={field} placeholder="Maya" />
        </label>
        {errors.length > 0 && (
          <ul role="alert" className="list-disc pl-5 text-red-700">
            {errors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-black px-5 py-3 text-white disabled:opacity-50"
        >
          {busy ? "Creating..." : "Create trip"}
        </button>
      </form>
    </main>
  );
}
```

- [ ] **Step 3: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add src/app
git commit -m "feat: landing page and create-trip form"
```

---

### Task 6: Trip home page (members, invite link, rotate)

**Files:**
- Create: `src/app/trips/[id]/page.tsx`

- [ ] **Step 1: Write the page**

`src/app/trips/[id]/page.tsx`:

```tsx
"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ensureGuestSession, messageOf } from "@/lib/session";

type Trip = {
  id: string;
  name: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  invite_code: string;
  organizer_id: string;
};
type Member = { id: string; display_name: string; role: "organizer" | "member" };

export default function TripHome() {
  const { id } = useParams<{ id: string }>();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "denied">("loading");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const uid = await ensureGuestSession();
    setUserId(uid);
    const { data: t } = await supabase.from("trips").select("*").eq("id", id).maybeSingle();
    if (!t) {
      setState("denied");
      return;
    }
    const { data: m } = await supabase
      .from("members")
      .select("id, display_name, role")
      .eq("trip_id", id)
      .order("created_at");
    setTrip(t as Trip);
    setMembers((m ?? []) as Member[]);
    setState("ready");
  }, [id]);

  useEffect(() => {
    load().catch((err) => {
      setError(messageOf(err, "Could not load the trip."));
      setState("denied");
    });
  }, [load]);

  async function rotate() {
    setError(null);
    const { error: rpcError } = await supabase.rpc("rotate_invite_code", { p_trip: id });
    if (rpcError) setError(rpcError.message);
    else await load();
  }

  if (state === "loading") return <main className="p-6">Loading...</main>;
  if (state === "denied" || !trip) {
    return (
      <main className="p-6">
        <p>You are not a member of this trip. Ask the organizer for an invite link.</p>
        {error && <p role="alert" className="text-red-700">{error}</p>}
      </main>
    );
  }

  const isOrganizer = trip.organizer_id === userId;
  const inviteUrl = `${window.location.origin}/join/${trip.invite_code}`;
  const dates = [trip.start_date, trip.end_date].filter(Boolean).join(" to ");

  return (
    <main className="mx-auto max-w-xl p-6">
      <h1 className="text-2xl font-semibold" data-testid="trip-name">{trip.name}</h1>
      <p className="text-neutral-600">
        {[trip.destination, dates].filter(Boolean).join(" · ")}
      </p>

      <section className="mt-6">
        <h2 className="mb-2 font-medium">Invite friends</h2>
        <input
          readOnly
          value={inviteUrl}
          data-testid="invite-link"
          className="w-full rounded-md border border-neutral-300 px-3 py-2"
          onFocus={(e) => e.currentTarget.select()}
        />
        {isOrganizer && (
          <button onClick={rotate} className="mt-2 text-sm underline">
            Reset invite link
          </button>
        )}
      </section>

      <section className="mt-6">
        <h2 className="mb-2 font-medium">Who is in ({members.length})</h2>
        <ul data-testid="members">
          {members.map((m) => (
            <li key={m.id}>
              {m.display_name}
              {m.role === "organizer" && <span className="text-neutral-500"> (organizer)</span>}
            </li>
          ))}
        </ul>
      </section>

      {error && <p role="alert" className="mt-4 text-red-700">{error}</p>}
    </main>
  );
}
```

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/app
git commit -m "feat: trip home with members, invite link and reset"
```

---

### Task 7: Guest join page

**Files:**
- Create: `src/app/join/[code]/page.tsx`

- [ ] **Step 1: Write the page**

`src/app/join/[code]/page.tsx`:

```tsx
"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ensureGuestSession, messageOf } from "@/lib/session";

type Preview = { name: string; destination: string; start_date: string | null; end_date: string | null };

export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid">("loading");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.rpc("trip_preview", { p_code: code }).then(({ data }) => {
      const row = (data as Preview[] | null)?.[0];
      if (row) {
        setPreview(row);
        setState("ready");
      } else {
        setState("invalid");
      }
    });
  }, [code]);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    const displayName = name.trim();
    if (!displayName) return setError("Your name is required.");
    if (displayName.length > 40) return setError("Your name must be 40 characters or fewer.");
    setError(null);
    setBusy(true);
    try {
      await ensureGuestSession();
      const { data, error: rpcError } = await supabase.rpc("join_trip", {
        p_code: code,
        p_display_name: displayName,
      });
      if (rpcError) throw rpcError;
      router.push(`/trips/${data}`);
    } catch (err) {
      setError(messageOf(err, "Could not join the trip."));
      setBusy(false);
    }
  }

  if (state === "loading") return <main className="p-6">Loading...</main>;
  if (state === "invalid" || !preview) {
    return (
      <main className="p-6">
        <p>This invite link is not valid any more. Ask the organizer for a new one.</p>
      </main>
    );
  }

  const dates = [preview.start_date, preview.end_date].filter(Boolean).join(" to ");

  return (
    <main className="mx-auto max-w-xl p-6">
      <p className="text-neutral-600">You are invited to</p>
      <h1 className="text-2xl font-semibold">{preview.name}</h1>
      <p className="mb-6 text-neutral-600">
        {[preview.destination, dates].filter(Boolean).join(" · ")}
      </p>
      <form onSubmit={join} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          Your name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-md border border-neutral-300 px-3 py-2"
            placeholder="Leo"
          />
        </label>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-black px-5 py-3 text-white disabled:opacity-50"
        >
          {busy ? "Joining..." : "Join trip"}
        </button>
      </form>
    </main>
  );
}
```

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/app
git commit -m "feat: guest join page"
```

---

### Task 8: End-to-end test: create a trip, a friend joins by link

**Files:**
- Create: `playwright.config.ts`, `e2e/group-join.spec.ts`

- [ ] **Step 1: Playwright config**

`playwright.config.ts`:

```ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  use: { baseURL: "http://localhost:3000" },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: true,
    timeout: 120000,
  },
});
```

- [ ] **Step 2: Write the end-to-end test**

`e2e/group-join.spec.ts`:

```ts
import { expect, test } from "@playwright/test";

test("organizer creates a trip and a friend joins with the invite link", async ({ browser }) => {
  // Organizer
  const orgCtx = await browser.newContext();
  const org = await orgCtx.newPage();
  await org.goto("/trips/new");
  await org.getByLabel("Trip name").fill("Lisbon weekend");
  await org.getByLabel("Where to (rough idea is fine)").fill("Lisbon");
  await org.getByLabel("From").fill("2027-05-01");
  await org.getByLabel("To").fill("2027-05-04");
  await org.getByLabel("How many people?").fill("6");
  await org.getByLabel("Your name").fill("Maya");
  await org.getByRole("button", { name: "Create trip" }).click();

  await expect(org.getByTestId("trip-name")).toHaveText("Lisbon weekend");
  const inviteUrl = await org.getByTestId("invite-link").inputValue();
  expect(inviteUrl).toContain("/join/");

  // Friend, in a separate browser context (a different device)
  const friendCtx = await browser.newContext();
  const friend = await friendCtx.newPage();
  await friend.goto(inviteUrl);
  await expect(friend.getByRole("heading", { name: "Lisbon weekend" })).toBeVisible();
  await friend.getByLabel("Your name").fill("Leo");
  await friend.getByRole("button", { name: "Join trip" }).click();

  await expect(friend.getByTestId("trip-name")).toHaveText("Lisbon weekend");
  await expect(friend.getByTestId("members")).toContainText("Maya");
  await expect(friend.getByTestId("members")).toContainText("Leo");
  // Friends cannot reset the invite link
  await expect(friend.getByRole("button", { name: "Reset invite link" })).toHaveCount(0);

  // Organizer resets the link; the old one stops working
  await org.getByRole("button", { name: "Reset invite link" }).click();
  await expect(org.getByTestId("invite-link")).not.toHaveValue(inviteUrl);
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(inviteUrl);
  await expect(stranger.getByText("This invite link is not valid any more")).toBeVisible();

  await orgCtx.close();
  await friendCtx.close();
});
```

- [ ] **Step 3: Run it**

Make sure Supabase is running (`npx supabase status`), then:

```bash
npm run test:e2e
```

Expected: 1 passed.

- [ ] **Step 4: Run the whole suite and a production build**

```bash
npm test && npm run build
```

Expected: unit and RLS tests pass (15 tests); build succeeds.

- [ ] **Step 5: Commit**

```bash
git add playwright.config.ts e2e
git commit -m "test: end-to-end create trip and join by invite link"
```

---

## Self-review against the spec

- **Trip, Member** (spec 4): Tasks 3, 5, 6, 7. Guests are anonymous-auth users (noted refinement).
- **Create trip, Join, Trip home screens** (spec 5.1 to 5.3): Tasks 5, 7, 6. Trip home here shows members and the invite link only; the timeline of decisions arrives with plans 2 to 4.
- **Organizer controls: rotate invite link** (spec 5): Tasks 3 and 6. Lock dates, confirm items, set deposits and remove members belong to later plans (they need polls, itinerary and deposits first).
- **Row-level security and the "guest cannot act outside its trip" test** (spec 4, 7): Task 3 tests cover non-member reads, join, protected columns, direct inserts, rotation.
- **Lost guest token** (spec 6): not in this plan. Re-attaching a guest needs the organizer's resend flow; tracked for the plan that adds member management.
- **Not covered here, by design:** polls, itinerary and map, money, documents, offline and PWA install, deposits (plans 2 to 6).
