# Accounts Part 1: Sign-in and Trip Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can sign in with an email and a 6-digit code, keep their guest trips, and get them back on another browser.

**Architecture:** Supabase Auth upgrades the anonymous user in place (same user id). Signing into an existing account first takes a one-time "transfer ticket" from the guest session, then the account claims it through a `security definer` function that moves or merges the guest's member rows. UI logic lives in `src/lib/account.ts`.

**Tech Stack:** Next.js 16.5 (App Router), React 19, `@supabase/supabase-js`, Postgres 17 (local Supabase CLI 3.8), Vitest, Playwright, Mailpit (local inbox on port 55324).

**Spec:** `docs/superpowers/specs/2026-12-25-accounts-recovery-design.md`. Part 2 (departed members, settings, deletion, privacy) has its own plan, written after this lands.

## Global Constraints

- Branch: `accounts-recovery`. Commit after every task, ending messages with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`. Never commit `.claude-flow/` or `.env.local`.
- Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (`AGENTS.md`).
- Clients only read tables; every write is a `security definer` function taking the caller from `auth.uid()`. Internal functions are revoked from `public, anon, authenticated` by name.
- Guests keep working exactly as today. No new npm dependencies.
- Codes are 6 digits. A transfer ticket lasts 1 hour and works once.
- Touch targets at least 44px; no sideways scroll at 390px; no serious or critical axe findings.
- Checks: `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`, `npx playwright test`.

## File structure

| File | Responsibility |
| --- | --- |
| `supabase/config.jsonc` (modify) | Email confirmation on, code templates, local rate limits |
| `supabase/templates/sign_in_code.html`, `change_email_code.html` | Emails that show the code |
| `supabase/migrations/20261225000000_guest_transfer.sql` | Ticket table, `create_guest_transfer`, `claim_guest_transfer`, `merge_member` |
| `tests/helpers/mail.ts` | Read codes from Mailpit (Vitest and Playwright) |
| `tests/rls/account-auth.test.ts`, `guest-transfer.test.ts` | Auth behaviour and transfer rules |
| `src/lib/account.ts` (+ test) | Request code, confirm code, claim, sign out, messages |
| `src/components/useAccountEmail.ts` | Signed-in email, live |
| `src/app/account/page.tsx` | The sign-in screen |
| `src/components/PrimaryNav.tsx`, `src/app/layout.tsx`, `src/app/trips/page.tsx` (modify) | Header link, My Trips copy and retry |
| `e2e/account.spec.ts` | Browser flows |

---

### Task 1: Email codes on the local stack

**Files:**
- Modify: `supabase/config.jsonc` (`auth.email`, `auth.rate_limit`)
- Create: `supabase/templates/sign_in_code.html`, `supabase/templates/change_email_code.html`, `tests/helpers/mail.ts`, `tests/rls/account-auth.test.ts`

**Interfaces:**
- Produces: `clearMail(email: string): Promise<void>`, `waitForCode(email: string): Promise<string>`, `uniqueEmail(tag: string): string`.

- [ ] **Step 1: Write the mail helper**

```ts
// tests/helpers/mail.ts
// Reads sign-in codes from the local Supabase test inbox (Mailpit).
const BASE = process.env.TRAVELLA_MAIL_URL ?? "http://127.0.0.1:55324";

const query = (email: string) => `query=${encodeURIComponent(`to:${email}`)}`;

export const uniqueEmail = (tag: string) => `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;

/** Delete earlier mail to this address, so the next code read is the new one. */
export async function clearMail(email: string): Promise<void> {
  await fetch(`${BASE}/api/v1/search?${query(email)}`, { method: "DELETE" });
}

/** The 6-digit code in the newest mail to this address. Polls for up to 10 seconds. */
export async function waitForCode(email: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const found = (await (await fetch(`${BASE}/api/v1/search?${query(email)}`)).json()) as { messages?: { ID: string }[] };
    const id = found.messages?.[0]?.ID;
    if (id) {
      const mail = (await (await fetch(`${BASE}/api/v1/message/${id}`)).json()) as { HTML: string };
      const code = mail.HTML.match(/<strong>(\d{6})<\/strong>/)?.[1];
      if (code) return code;
      throw new Error(`Mail to ${email} holds no code: ${mail.HTML.slice(0, 200)}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`No mail arrived for ${email}`);
}
```

- [ ] **Step 2: Write the failing test**

```ts
// tests/rls/account-auth.test.ts
import { describe, expect, it } from "vitest";
import { guest, visitor } from "./helpers";
import { clearMail, uniqueEmail, waitForCode } from "../helpers/mail";

describe("email sign-in on the local stack", () => {
  it("upgrades a guest in place, only after the code", async () => {
    const c = await guest();
    const id = (await c.auth.getUser()).data.user!.id;
    const email = uniqueEmail("upgrade");
    expect((await c.auth.updateUser({ email })).error).toBeNull();
    // Nothing changes until the code proves the address is theirs.
    expect((await c.auth.getUser()).data.user!.is_anonymous).toBe(true);
    const { data, error } = await c.auth.verifyOtp({ email, token: await waitForCode(email), type: "email_change" });
    expect(error).toBeNull();
    expect(data.user!.id).toBe(id);
    expect(data.user!.is_anonymous).toBe(false);
    expect(data.user!.email).toBe(email);
  });

  it("says email_exists for a taken address, and signs that account in by code", async () => {
    const first = await guest();
    const email = uniqueEmail("existing");
    await first.auth.updateUser({ email });
    const { data: made } = await first.auth.verifyOtp({ email, token: await waitForCode(email), type: "email_change" });

    const other = await guest();
    const taken = await other.auth.updateUser({ email });
    expect(taken.error?.code).toBe("email_exists");

    await clearMail(email);
    await new Promise((r) => setTimeout(r, 1100)); // auth.email.max_frequency
    const again = visitor();
    expect((await again.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })).error).toBeNull();
    const { data, error } = await again.auth.verifyOtp({ email, token: await waitForCode(email), type: "email" });
    expect(error).toBeNull();
    expect(data.user!.id).toBe(made.user!.id);
  });

  it("rejects a wrong code", async () => {
    const c = await guest();
    const email = uniqueEmail("wrong");
    await c.auth.updateUser({ email });
    const real = await waitForCode(email);
    const wrong = real === "000000" ? "111111" : "000000";
    const { error } = await c.auth.verifyOtp({ email, token: wrong, type: "email_change" });
    expect(error?.code).toBe("otp_expired");
  });
});
```

- [ ] **Step 3: Run it and see it fail**

Run: `npx vitest run tests/rls/account-auth.test.ts`
Expected: FAIL (the first test finds the guest already permanent, or the mail holds no code).

- [ ] **Step 4: Add the templates**

`supabase/templates/sign_in_code.html`:

```html
<p>Your Travella sign-in code is <strong>{{ .Token }}</strong>.</p>
<p>It expires in one hour. If you did not ask for it, ignore this email.</p>
```

`supabase/templates/change_email_code.html`:

```html
<p>Your Travella code to confirm this email address is <strong>{{ .Token }}</strong>.</p>
<p>It expires in one hour. If you did not ask for it, ignore this email.</p>
```

- [ ] **Step 5: Edit `supabase/config.jsonc`**

In `auth.email` set `"enable_confirmations": true` and replace the commented `template` block with:

```jsonc
      "template": {
        "magic_link": {
          "subject": "Your Travella sign-in code",
          "content_path": "./supabase/templates/sign_in_code.html"
        },
        "email_change": {
          "subject": "Confirm your Travella email",
          "content_path": "./supabase/templates/change_email_code.html"
        }
      },
```

In `auth.rate_limit` set `"email_sent": 1000`, `"sign_in_sign_ups": 1000`, `"token_verifications": 1000`. Add the comment `// Raised for local tests only. Hosted limits are set in the Supabase dashboard.`

- [ ] **Step 6: Restart the stack and run the test**

Run: `npx supabase stop && npx supabase start`
Then: `npx vitest run tests/rls/account-auth.test.ts`
Expected: 3 passed. If the error codes differ from `email_exists` or `otp_expired`, record the real codes and use them here and in Task 3.

- [ ] **Step 7: Commit**

```bash
git add supabase/config.jsonc supabase/templates tests/helpers/mail.ts tests/rls/account-auth.test.ts
git commit -m "Send sign-in codes by email on the local stack"
```

---

### Task 2: Guest transfer in the database

**Files:**
- Create: `supabase/migrations/20261225000000_guest_transfer.sql`, `tests/rls/guest-transfer.test.ts`
- Modify: `tests/rls/helpers.ts`

**Interfaces:**
- Consumes: `uniqueEmail`, `waitForCode` (Task 1).
- Produces: RPC `create_guest_transfer() returns text`; RPC `claim_guest_transfer(p_secret text) returns int` (trips moved). Errors: `only a guest can do this`, `sign in to your account first`, `this transfer has expired`. Test helper `account(): Promise<SupabaseClient>`.

- [ ] **Step 1: Add the `account` helper**

Append to `tests/rls/helpers.ts` (and import at the top):

```ts
import { uniqueEmail, waitForCode } from "../helpers/mail";

/** A client signed in as a permanent account: a guest upgraded with an emailed code. */
export async function account(): Promise<SupabaseClient> {
  const c = await guest();
  const email = uniqueEmail("account");
  const sent = await c.auth.updateUser({ email });
  if (sent.error) throw sent.error;
  const { error } = await c.auth.verifyOtp({ email, token: await waitForCode(email), type: "email_change" });
  if (error) throw error;
  return c;
}
```

- [ ] **Step 2: Write the failing tests**

```ts
// tests/rls/guest-transfer.test.ts
import { execFileSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { account, createTrip, guest, visitor } from "./helpers";

const container = process.env.TRAVELLA_DB_CONTAINER ?? "supabase_db_travella";
const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: sql,
    encoding: "utf8",
  }).trim();

const uidOf = async (c: SupabaseClient) => (await c.auth.getSession()).data.session!.user.id;

async function ticket(c: SupabaseClient) {
  const { data, error } = await c.rpc("create_guest_transfer");
  if (error) throw error;
  return data as string;
}
const claim = (c: SupabaseClient, secret: string) => c.rpc("claim_guest_transfer", { p_secret: secret });

async function join(c: SupabaseClient, code: string, name: string) {
  const { error } = await c.rpc("join_trip", { p_code: code, p_display_name: name });
  if (error) throw error;
}
async function membersOf(c: SupabaseClient, trip: string) {
  const { data, error } = await c.from("members").select("id, user_id, display_name, role").eq("trip_id", trip).order("created_at");
  if (error) throw error;
  return data;
}
async function ok<T>(p: PromiseLike<{ data: T; error: unknown }>) {
  const { data, error } = await p;
  if (error) throw error;
  return data;
}

describe("guest transfer", () => {
  it("moves a guest's trip, including the organizer role, and removes the guest", async () => {
    const g = await guest();
    const trip = await createTrip(g, "Mine", "Maya");
    const guestId = await uidOf(g);
    const a = await account();
    const { data, error } = await claim(a, await ticket(g));
    expect(error).toBeNull();
    expect(data).toBe(1);
    const [m] = await membersOf(a, trip.id);
    expect(m).toMatchObject({ user_id: await uidOf(a), display_name: "Maya", role: "organizer" });
    const t = await ok(a.from("trips").select("organizer_id").eq("id", trip.id).single());
    expect(t.organizer_id).toBe(await uidOf(a));
    expect(psql(`select count(*) from auth.users where id = '${guestId}'`)).toBe("0");
  });

  it("merges two entries in one trip without losing history", async () => {
    const a = await account();
    const g = await guest();
    const friend = await guest();
    const trip = await createTrip(g, "Shared", "Phone me"); // the guest organizes
    await join(a, trip.invite_code, "Laptop me");
    await join(friend, trip.invite_code, "Leo");

    const rows = await membersOf(g, trip.id);
    const [gm, am, fm] = [rows[0].id, rows[1].id, rows[2].id];

    await ok(g.rpc("propose_place", { p_trip: trip.id, p_kind: "activity", p_title: "Boat", p_url: "", p_note: "" }));
    const p = await ok(g.from("proposals").select("id").eq("trip_id", trip.id).single());
    await ok(g.rpc("vote_proposal", { p_proposal: p.id, p_vote: "down", p_note: "" }));
    await ok(a.rpc("vote_proposal", { p_proposal: p.id, p_vote: "up", p_note: "" }));
    await ok(g.rpc("set_my_spend_limit", { p_trip: trip.id, p_amount: 10000, p_share: false }));
    await ok(a.rpc("set_my_spend_limit", { p_trip: trip.id, p_amount: 20000, p_share: false }));
    const both = await ok(
      g.rpc("add_expense", { p_trip: trip.id, p_title: "Dinner", p_amount_minor: 9000, p_paid_by: gm, p_participants: [gm, am, fm], p_spent_on: null }),
    );
    await ok(g.rpc("add_settlement", { p_trip: trip.id, p_from: am, p_to: gm, p_amount_minor: 100 }));
    await ok(friend.rpc("add_settlement", { p_trip: trip.id, p_from: fm, p_to: gm, p_amount_minor: 200 }));

    expect((await claim(a, await ticket(g))).error).toBeNull();

    const after = await membersOf(a, trip.id);
    expect(after.map((m) => [m.id, m.display_name, m.role])).toEqual([
      [am, "Laptop me", "organizer"],
      [fm, "Leo", "member"],
    ]);
    const votes = await ok(a.from("proposal_votes").select("member_id, vote").eq("proposal_id", p.id));
    expect(votes).toEqual([{ member_id: am, vote: "up" }]);
    expect(psql(`select amount_minor from public.member_spend_limits where trip_id = '${trip.id}'`)).toBe("20000");
    const expense = await ok(a.from("expenses").select("paid_by, created_by, participants").eq("id", both as string).single());
    expect(expense).toEqual({ paid_by: am, created_by: am, participants: [am, fm] });
    const settlements = await ok(a.from("settlements").select("from_member, to_member, amount_minor").eq("trip_id", trip.id));
    expect(settlements).toEqual([{ from_member: fm, to_member: am, amount_minor: 200 }]);
    const t = await ok(a.from("trips").select("organizer_id").eq("id", trip.id).single());
    expect(t.organizer_id).toBe(await uidOf(a));
  });

  it("works once, only with a real secret, and only for a permanent account", async () => {
    const g = await guest();
    const trip = await createTrip(g);
    const secret = await ticket(g);
    const stranger = await guest();
    expect((await claim(stranger, secret)).error?.message).toContain("sign in to your account first");
    expect((await claim(visitor(), secret)).error).not.toBeNull();
    const a = await account();
    expect((await claim(a, "nope")).error?.message).toContain("this transfer has expired");
    expect((await claim(a, secret)).error).toBeNull();
    expect((await claim(await account(), secret)).error?.message).toContain("this transfer has expired");
    expect((await membersOf(a, trip.id)).length).toBe(1);
  });

  it("refuses an expired ticket and one whose guest became an account", async () => {
    const g = await guest();
    await createTrip(g);
    const old = await ticket(g);
    psql(`update public.guest_transfers set expires_at = now() - interval '1 minute' where guest_user_id = '${await uidOf(g)}'`);
    expect((await claim(await account(), old)).error?.message).toContain("this transfer has expired");

    const fresh = await ticket(g);
    psql(`update auth.users set is_anonymous = false where id = '${await uidOf(g)}'`);
    expect((await claim(await account(), fresh)).error?.message).toContain("this transfer has expired");
  });

  it("is only offered to guests, and the table is closed to clients", async () => {
    const a = await account();
    expect((await a.rpc("create_guest_transfer")).error?.message).toContain("only a guest can do this");
    expect((await a.from("guest_transfers").select("*")).error).not.toBeNull();
    expect((await a.rpc("merge_member", { p_from: crypto.randomUUID(), p_into: crypto.randomUUID() })).error).not.toBeNull();
  });

  it("handles every column that points at a member", () => {
    // If this fails, a new reference was added: teach merge_member about it, then update the list.
    const found = psql(`
      select conrelid::regclass || '.' || a.attname
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = 'public.members'::regclass
      order by 1`).split("\n");
    expect(found).toEqual([
      "budget_items.created_by",
      "budget_items.member_id",
      "date_availability.member_id",
      "date_option_votes.member_id",
      "date_options.created_by",
      "expenses.created_by",
      "expenses.paid_by",
      "itinerary_items.added_by",
      "member_spend_limit_changes.member_id",
      "member_spend_limits.member_id",
      "plan_proposal_votes.member_id",
      "plan_proposals.created_by",
      "proposal_votes.member_id",
      "proposals.proposed_by",
      "settlements.created_by",
      "settlements.from_member",
      "settlements.to_member",
      "trip_preferences.updated_by",
    ]);
  });
});
```

- [ ] **Step 3: Run them and see them fail**

Run: `npx vitest run tests/rls/guest-transfer.test.ts`
Expected: FAIL with "Could not find the function public.create_guest_transfer". The column-list test passes already.

- [ ] **Step 4: Write the migration**

```sql
-- supabase/migrations/20261225000000_guest_transfer.sql
-- Moving a guest's trips into an account. The guest takes a one-time secret, signs in to the account,
-- and the account claims it. Possession of the secret is the proof that both sides are this browser.

create table public.guest_transfers (
  guest_user_id uuid primary key references auth.users(id) on delete cascade,
  secret_hash text not null unique,
  expires_at timestamptz not null
);
alter table public.guest_transfers enable row level security;
revoke all on public.guest_transfers from anon, authenticated;

create function public.create_guest_transfer() returns text
language plpgsql security definer set search_path = public as $$
declare v_secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from auth.users where id = auth.uid() and is_anonymous) then
    raise exception 'only a guest can do this';
  end if;
  insert into public.guest_transfers (guest_user_id, secret_hash, expires_at)
    values (auth.uid(), encode(sha256(convert_to(v_secret, 'UTF8')), 'hex'), now() + interval '1 hour')
    on conflict (guest_user_id) do update
      set secret_hash = excluded.secret_hash, expires_at = excluded.expires_at;
  return v_secret;
end $$;

-- Internal: fold one member row of a trip into another. The surviving row keeps its name; where both
-- have a vote, a free day or a spending limit, the survivor's wins.
create function public.merge_member(p_from uuid, p_into uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.date_availability f using public.date_availability t
    where f.member_id = p_from and t.member_id = p_into and f.poll_id = t.poll_id and f.day = t.day;
  update public.date_availability set member_id = p_into where member_id = p_from;

  delete from public.date_option_votes f using public.date_option_votes t
    where f.member_id = p_from and t.member_id = p_into and f.option_id = t.option_id;
  update public.date_option_votes set member_id = p_into where member_id = p_from;

  delete from public.proposal_votes f using public.proposal_votes t
    where f.member_id = p_from and t.member_id = p_into and f.proposal_id = t.proposal_id;
  update public.proposal_votes set member_id = p_into where member_id = p_from;

  delete from public.plan_proposal_votes f using public.plan_proposal_votes t
    where f.member_id = p_from and t.member_id = p_into and f.plan_proposal_id = t.plan_proposal_id;
  update public.plan_proposal_votes set member_id = p_into where member_id = p_from;

  delete from public.member_spend_limits f using public.member_spend_limits t
    where f.member_id = p_from and t.member_id = p_into and f.trip_id = t.trip_id;
  update public.member_spend_limits set member_id = p_into where member_id = p_from;
  update public.member_spend_limit_changes set member_id = p_into where member_id = p_from;

  update public.date_options set created_by = p_into where created_by = p_from;
  update public.proposals set proposed_by = p_into where proposed_by = p_from;
  update public.itinerary_items set added_by = p_into where added_by = p_from;
  update public.budget_items set member_id = p_into where member_id = p_from;
  update public.budget_items set created_by = p_into where created_by = p_from;
  update public.trip_preferences set updated_by = p_into where updated_by = p_from;
  update public.plan_proposals set created_by = p_into where created_by = p_from;

  -- Participants stay in member order; matching on members.id also removes the double entry.
  update public.expenses e set participants = (
      select array_agg(m.id order by m.created_at, m.id) from public.members m
      where m.id = any (array_replace(e.participants, p_from, p_into)))
    where p_from = any (e.participants);
  update public.expenses set paid_by = p_into where paid_by = p_from;
  update public.expenses set created_by = p_into where created_by = p_from;

  -- A payment between the two entries is now a payment to yourself.
  delete from public.settlements
    where (from_member = p_from and to_member = p_into) or (from_member = p_into and to_member = p_from);
  update public.settlements set from_member = p_into where from_member = p_from;
  update public.settlements set to_member = p_into where to_member = p_from;
  update public.settlements set created_by = p_into where created_by = p_from;

  update public.members set role = 'organizer'
    where id = p_into and exists (select 1 from public.members where id = p_from and role = 'organizer');
  delete from public.members where id = p_from;
end $$;

create function public.claim_guest_transfer(p_secret text) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_guest uuid;
  g public.members;
  v_mine uuid;
  v_moved int := 0;
begin
  if not exists (select 1 from auth.users where id = v_uid and not is_anonymous) then
    raise exception 'sign in to your account first';
  end if;
  delete from public.guest_transfers
    where secret_hash = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex') and expires_at > now()
    returning guest_user_id into v_guest;
  if v_guest is null or not exists (select 1 from auth.users where id = v_guest and is_anonymous) then
    raise exception 'this transfer has expired';
  end if;
  -- Block other writers on these trips while rows move.
  perform 1 from public.trips
    where id in (select trip_id from public.members where user_id = v_guest) order by id for update;
  for g in select * from public.members where user_id = v_guest order by trip_id loop
    select id into v_mine from public.members where trip_id = g.trip_id and user_id = v_uid;
    if v_mine is null then
      update public.members set user_id = v_uid where id = g.id;
    else
      perform public.merge_member(g.id, v_mine);
    end if;
    -- Before the guest user goes: trips.organizer_id cascades on delete.
    update public.trips set organizer_id = v_uid where id = g.trip_id and organizer_id = v_guest;
    v_moved := v_moved + 1;
  end loop;
  delete from auth.users where id = v_guest;
  return v_moved;
end $$;

revoke execute on function public.merge_member(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.create_guest_transfer(), public.claim_guest_transfer(text) from public, anon;
grant execute on function public.create_guest_transfer(), public.claim_guest_transfer(text) to authenticated;
```

- [ ] **Step 5: Apply and run**

Run: `npx supabase db reset`
Then: `npx vitest run tests/rls`
Expected: all pass, including the 6 new tests. `db reset` wipes local data.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261225000000_guest_transfer.sql tests/rls/guest-transfer.test.ts tests/rls/helpers.ts
git commit -m "Move a guest's trips into an account"
```

---

### Task 3: Account logic

**Files:**
- Create: `src/lib/account.ts`, `src/lib/account.test.ts`

**Interfaces:**
- Consumes: `ensureGuestSession()`, `getCaptchaToken(siteKey)`, `CaptchaError`, the two RPCs.
- Produces:
  - `type CodeFlow = "upgrade" | "existing"`
  - `type TransferResult = "none" | "moved" | "expired" | "failed"`
  - `TRANSFER_KEY = "travella:guest-transfer"`
  - `isEmail(value: string): boolean`
  - `requestCode(email: string): Promise<CodeFlow>`
  - `confirmCode(flow: CodeFlow, email: string, code: string): Promise<TransferResult>`
  - `claimPendingTransfer(): Promise<TransferResult>`
  - `signOut(): Promise<void>`
  - `accountMessage(err: unknown): string`

- [ ] **Step 1: Write the failing tests**

```ts
// src/lib/account.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth, rpc, from, ensureGuestSession } = vi.hoisted(() => ({
  auth: { getSession: vi.fn(), updateUser: vi.fn(), signInWithOtp: vi.fn(), verifyOtp: vi.fn(), refreshSession: vi.fn(), signOut: vi.fn() },
  rpc: vi.fn(),
  from: vi.fn(),
  ensureGuestSession: vi.fn(),
}));
vi.mock("./supabase", () => ({ supabase: { auth, rpc, from } }));
vi.mock("./session", () => ({ ensureGuestSession }));

import { accountMessage, claimPendingTransfer, confirmCode, isEmail, requestCode, signOut, TRANSFER_KEY } from "./account";
import { CaptchaError } from "./captcha";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const memberCount = (count: number) => from.mockReturnValue({ select: () => ({ eq: () => Promise.resolve({ count, error: null }) }) });
const session = (isAnonymous: boolean) =>
  auth.getSession.mockResolvedValue({ data: { session: { user: { id: "u", email: "a@b.co", is_anonymous: isAnonymous } } } });

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  ensureGuestSession.mockResolvedValue("u");
  auth.updateUser.mockResolvedValue({ error: null });
  auth.signInWithOtp.mockResolvedValue({ error: null });
  auth.verifyOtp.mockResolvedValue({ error: null });
  auth.signOut.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ data: "secret", error: null });
  memberCount(1);
  session(true);
});

describe("requestCode", () => {
  it("upgrades the guest for a new address, tidying case and spaces", async () => {
    await expect(requestCode("  New@Example.com ")).resolves.toBe("upgrade");
    expect(auth.updateUser).toHaveBeenCalledWith({ email: "new@example.com" });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("takes a transfer ticket before signing in to an existing account", async () => {
    auth.updateUser.mockResolvedValue({ error: { code: "email_exists" } });
    await expect(requestCode("a@b.co")).resolves.toBe("existing");
    expect(rpc).toHaveBeenCalledWith("create_guest_transfer");
    expect(store.get(TRANSFER_KEY)).toBe("secret");
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: "a@b.co", options: { shouldCreateUser: false } });
  });

  it("takes no ticket when the guest has no trips", async () => {
    auth.updateUser.mockResolvedValue({ error: { code: "email_exists" } });
    memberCount(0);
    await requestCode("a@b.co");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("throws other errors", async () => {
    auth.updateUser.mockResolvedValue({ error: { code: "over_email_send_rate_limit" } });
    await expect(requestCode("a@b.co")).rejects.toMatchObject({ code: "over_email_send_rate_limit" });
  });
});

describe("confirmCode and claiming", () => {
  it("verifies an upgrade and drops any stale ticket", async () => {
    store.set(TRANSFER_KEY, "old");
    await expect(confirmCode("upgrade", "a@b.co", " 123456 ")).resolves.toBe("none");
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: "a@b.co", token: "123456", type: "email_change" });
    expect(store.has(TRANSFER_KEY)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("claims the ticket after signing in to an existing account", async () => {
    store.set(TRANSFER_KEY, "s");
    session(false);
    await expect(confirmCode("existing", "a@b.co", "123456")).resolves.toBe("moved");
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: "a@b.co", token: "123456", type: "email" });
    expect(rpc).toHaveBeenCalledWith("claim_guest_transfer", { p_secret: "s" });
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("does nothing while still a guest", async () => {
    store.set(TRANSFER_KEY, "s");
    await expect(claimPendingTransfer()).resolves.toBe("none");
    expect(store.get(TRANSFER_KEY)).toBe("s");
  });

  it("forgets an expired ticket but keeps one that failed for another reason", async () => {
    session(false);
    store.set(TRANSFER_KEY, "s");
    rpc.mockResolvedValue({ error: { message: "fetch failed" } });
    await expect(claimPendingTransfer()).resolves.toBe("failed");
    expect(store.get(TRANSFER_KEY)).toBe("s");
    rpc.mockResolvedValue({ error: { message: "this transfer has expired" } });
    await expect(claimPendingTransfer()).resolves.toBe("expired");
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("signs out this browser only and drops the ticket", async () => {
    store.set(TRANSFER_KEY, "s");
    await signOut();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });
});

describe("messages", () => {
  it("speaks plainly", () => {
    expect(accountMessage({ code: "otp_expired" })).toContain("wrong or has expired");
    expect(accountMessage({ code: "over_email_send_rate_limit" })).toContain("Too many attempts");
    expect(accountMessage({ code: "email_address_invalid" })).toContain("valid email");
    expect(accountMessage({ message: "Error sending magic link email" })).toContain("couldn't send");
    expect(accountMessage(new CaptchaError())).toContain("robot");
    expect(accountMessage(new Error("boom"))).toContain("Check your connection");
  });

  it("checks the shape of an address", () => {
    expect(isEmail(" a@b.co ")).toBe(true);
    expect(isEmail("a@b")).toBe(false);
    expect(isEmail("ab.co")).toBe(false);
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lib/account.test.ts`
Expected: FAIL, cannot resolve `./account`.

- [ ] **Step 3: Write the module**

```ts
// src/lib/account.ts
import { supabase } from "./supabase";
import { ensureGuestSession } from "./session";
import { CaptchaError, getCaptchaToken } from "./captcha";

/** "upgrade": the guest becomes the account. "existing": sign in to an account that already exists. */
export type CodeFlow = "upgrade" | "existing";
export type TransferResult = "none" | "moved" | "expired" | "failed";

export const TRANSFER_KEY = "travella:guest-transfer";

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

const normalize = (email: string) => email.trim().toLowerCase();

/** Before leaving a guest session that has trips, keep a one-time ticket to bring them along. */
async function prepareTransfer(userId: string): Promise<void> {
  const { count, error } = await supabase.from("members").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (error) throw error;
  if (!count) return;
  const { data, error: rpcError } = await supabase.rpc("create_guest_transfer");
  if (rpcError) throw rpcError;
  localStorage.setItem(TRANSFER_KEY, data as string);
}

export async function requestCode(email: string): Promise<CodeFlow> {
  const address = normalize(email);
  const userId = await ensureGuestSession();
  const { error } = await supabase.auth.updateUser({ email: address });
  if (!error) return "upgrade";
  if (error.code !== "email_exists") throw error;
  await prepareTransfer(userId);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const captchaToken = siteKey ? await getCaptchaToken(siteKey) : undefined;
  const { error: otpError } = await supabase.auth.signInWithOtp({
    email: address,
    options: { shouldCreateUser: false, ...(captchaToken ? { captchaToken } : {}) },
  });
  if (otpError) throw otpError;
  return "existing";
}

export async function confirmCode(flow: CodeFlow, email: string, code: string): Promise<TransferResult> {
  const { error } = await supabase.auth.verifyOtp({
    email: normalize(email),
    token: code.trim(),
    type: flow === "upgrade" ? "email_change" : "email",
  });
  if (error) throw error;
  if (flow === "upgrade") {
    // Same user, nothing to move. A ticket from an abandoned attempt would now be useless.
    localStorage.removeItem(TRANSFER_KEY);
    await supabase.auth.refreshSession();
    return "none";
  }
  return claimPendingTransfer();
}

/** Bring a guest's trips into the signed-in account, if a ticket is waiting. Safe to call any time. */
export async function claimPendingTransfer(): Promise<TransferResult> {
  const secret = localStorage.getItem(TRANSFER_KEY);
  if (!secret) return "none";
  const { data } = await supabase.auth.getSession();
  if (!data.session || data.session.user.is_anonymous) return "none";
  const { error } = await supabase.rpc("claim_guest_transfer", { p_secret: secret });
  if (error && !/transfer has expired/.test(error.message)) return "failed";
  localStorage.removeItem(TRANSFER_KEY);
  return error ? "expired" : "moved";
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) throw error;
  localStorage.removeItem(TRANSFER_KEY);
}

export function accountMessage(err: unknown): string {
  if (err instanceof CaptchaError) return err.message;
  const { code = "", message = "" } = (err ?? {}) as { code?: string; message?: string };
  if (code === "otp_expired") return "That code is wrong or has expired. Check it, or ask for a new one.";
  if (code.startsWith("over_")) return "Too many attempts. Wait a few minutes and try again.";
  if (code === "email_address_invalid" || code === "validation_failed") return "Enter a valid email address.";
  if (/error sending/i.test(message)) return "We couldn't send the email. Try again in a moment.";
  return "Something went wrong. Check your connection and try again.";
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lib/account.test.ts && npx tsc --noEmit`
Expected: all pass, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/account.ts src/lib/account.test.ts
git commit -m "Add sign-in and transfer logic"
```

---

### Task 4: The account page and header link

**Files:**
- Create: `src/components/useAccountEmail.ts`, `src/app/account/page.tsx`, `e2e/account.spec.ts`
- Modify: `src/components/PrimaryNav.tsx`, `src/app/layout.tsx` (wordmark breakpoint), `e2e/mobile-a11y.spec.ts`

**Interfaces:**
- Consumes: Task 3's exports.
- Produces: `useAccountEmail(): string | null | undefined` (`undefined` while loading, `null` for guests). Labels used by tests: "Email", "Send code", "6-digit code", "Sign in", "Sign out", `data-testid="account-email"`.

- [ ] **Step 1: Write the failing browser test**

```ts
// e2e/account.spec.ts
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createTripAs } from "./helpers";
import { clearMail, uniqueEmail, waitForCode } from "../tests/helpers/mail";

async function signIn(page: Page, email: string) {
  await clearMail(email);
  await page.goto("/account");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(await waitForCode(email));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("account-email")).toHaveText(email);
}

test("a guest keeps their trip, signs out, and gets it back", async ({ browser }) => {
  const email = uniqueEmail("e2e");
  const { ctx, page } = await createTripAs(browser, "Kept trip", "Maya");
  await signIn(page, email);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Account" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  await page.goto("/trips");
  await expect(page.getByTestId("my-trips-empty")).toBeVisible();
  await page.waitForTimeout(1100); // one email per address per second
  await signIn(page, email);
  await page.goto("/trips");
  await expect(page.getByTestId("my-trips-list")).toContainText("Kept trip");
  await ctx.close();
});

test("guest trips on a second device move into the account", async ({ browser }) => {
  const email = uniqueEmail("e2e-two");
  const laptop = await createTripAs(browser, "Laptop trip", "Maya");
  await signIn(laptop.page, email);
  const phone = await createTripAs(browser, "Phone trip", "Maya");
  await phone.page.waitForTimeout(1100);
  await signIn(phone.page, email);
  await phone.page.goto("/trips");
  for (const p of [phone.page, laptop.page]) {
    await p.goto("/trips");
    await expect(p.getByTestId("my-trips-list")).toContainText("Laptop trip");
    await expect(p.getByTestId("my-trips-list")).toContainText("Phone trip");
  }
  await laptop.ctx.close();
  await phone.ctx.close();
});

test("a wrong code shows a plain message", async ({ page }) => {
  const email = uniqueEmail("e2e-wrong");
  await page.goto("/account");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  const real = await waitForCode(email);
  await page.getByLabel("6-digit code").fill(real === "000000" ? "111111" : "000000");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "wrong or has expired" })).toBeVisible();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx playwright test account.spec.ts`
Expected: FAIL, no "Email" field on `/account`.

- [ ] **Step 3: Write the hook**

```ts
// src/components/useAccountEmail.ts
"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/** The signed-in account's email. `undefined` while loading, `null` for guests and visitors. */
export function useAccountEmail(): string | null | undefined {
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    // Fires once with the current session, then on every change. No Supabase calls inside it.
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      setEmail(user && !user.is_anonymous ? (user.email ?? null) : null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return email;
}
```

- [ ] **Step 4: Write the page**

```tsx
// src/app/account/page.tsx
"use client";

import Link from "next/link";
import { useState } from "react";
import { useAccountEmail } from "@/components/useAccountEmail";
import { accountMessage, claimPendingTransfer, confirmCode, isEmail, requestCode, signOut, type CodeFlow, type TransferResult } from "@/lib/account";

const TRANSFER_NOTE: Record<TransferResult, string | null> = {
  none: null,
  moved: "The trips from this browser are now in your account.",
  expired: "We couldn't bring over this browser's earlier trips. Open their invite links to join them again.",
  failed: "Your earlier trips haven't moved over yet.",
};

export default function AccountPage() {
  const account = useAccountEmail();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [flow, setFlow] = useState<CodeFlow | null>(null);
  const [transfer, setTransfer] = useState<TransferResult>("none");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (err) {
      console.error("Account action failed", err);
      setError(accountMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function send(e: React.FormEvent) {
    e.preventDefault();
    if (!isEmail(email)) return setError("Enter a valid email address.");
    void run(async () => {
      setFlow(await requestCode(email));
      setCode("");
    });
  }

  function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code from the email.");
    void run(async () => {
      setTransfer(await confirmCode(flow!, email, code));
      setFlow(null);
      setCode("");
    });
  }

  const note = TRANSFER_NOTE[transfer];

  return (
    <main className="page flex-1 pb-20">
      <div className="mx-auto mt-4 max-w-xl">
        <h1 className="display text-4xl">{account ? "Your account" : "Sign in"}</h1>

        {error && (
          <p role="alert" className="alert mt-4">
            {error}
          </p>
        )}

        {account === undefined ? (
          <p role="status" className="mt-6 text-ink-soft">
            Loading...
          </p>
        ) : account ? (
          <div className="panel mt-6">
            <p className="text-ink-soft">Signed in as</p>
            <p className="break-all text-lg font-semibold" data-testid="account-email">
              {account}
            </p>
            {note && (
              <p role="status" className="note mt-3">
                {note}
              </p>
            )}
            {transfer === "failed" && (
              <button type="button" disabled={busy} onClick={() => void run(async () => setTransfer(await claimPendingTransfer()))} className="btn btn-quiet mt-3">
                Try again
              </button>
            )}
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/trips" className="btn btn-primary">
                My Trips
              </Link>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await signOut();
                    setTransfer("none");
                  })
                }
                className="btn btn-quiet"
              >
                Sign out
              </button>
            </div>
          </div>
        ) : flow === null ? (
          <form onSubmit={send} noValidate className="panel mt-6">
            <p className="text-ink-soft">
              Signing in is optional. It keeps your trips if you clear this browser or switch devices. We email you a code; there is no password.
            </p>
            <label className="mt-4 block font-semibold" htmlFor="email">
              Email
            </label>
            <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="field mt-1 w-full" />
            <button type="submit" disabled={busy} className="btn btn-primary mt-4">
              Send code
            </button>
          </form>
        ) : (
          <form onSubmit={confirm} noValidate className="panel mt-6">
            <p className="break-words text-ink-soft">We sent a code to {email.trim()}.</p>
            <label className="mt-4 block font-semibold" htmlFor="code">
              6-digit code
            </label>
            <input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} className="field mt-1 w-full" />
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="submit" disabled={busy} className="btn btn-primary">
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setFlow(null);
                  setError(null);
                }}
                className="btn btn-quiet"
              >
                Use another email or resend
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
```

- [ ] **Step 5: Add the header link**

In `src/components/PrimaryNav.tsx`: import `useAccountEmail` from `./useAccountEmail`; add to `activeNavHref` before `return null`:

```ts
  if (is("/account")) return "/account";
```

Replace `NavLinks`'s list source so the fourth link follows the sign-in state:

```tsx
function NavLinks({ current }: { current: string | null }) {
  const account = useAccountEmail();
  const links = [...LINKS, { href: "/account", label: account ? "Account" : "Sign in" }];
  return (
    <ul className="flex items-center sm:gap-3">
      {links.map((l) => {
```

In `src/app/layout.tsx` change the wordmark's `max-[380px]:hidden` to `max-[440px]:hidden`.

In `e2e/mobile-a11y.spec.ts` add `"/account"` to `STATIC_ROUTES` and change the nav names to `["My Trips", "Plan a trip", "Explore", "Sign in"]`.

- [ ] **Step 6: Run**

Run: `npx tsc --noEmit && npx eslint . && npx playwright test account.spec.ts mobile-a11y.spec.ts`
Expected: all pass. The two-device test relies on the claim inside `confirmCode`.

- [ ] **Step 7: Commit**

```bash
git add src e2e
git commit -m "Add the sign-in page and header link"
```

---

### Task 5: My Trips, deploy notes, full check

**Files:**
- Modify: `src/app/trips/page.tsx`, `docs/DEPLOY-NOTES.md`

**Interfaces:**
- Consumes: `claimPendingTransfer`, `useAccountEmail`.

- [ ] **Step 1: Retry a waiting transfer before listing trips**

In `src/app/trips/page.tsx` add imports:

```ts
import { claimPendingTransfer } from "@/lib/account";
import { useAccountEmail } from "@/components/useAccountEmail";
```

Add state and the account inside the component:

```ts
  const [pending, setPending] = useState(false);
  const account = useAccountEmail();
```

Replace `loadMyTrips()` in the effect with:

```ts
    claimPendingTransfer()
      .then((transfer) => {
        if (active) setPending(transfer === "failed");
        return loadMyTrips();
      })
```

Under the intro paragraph add:

```tsx
      {pending && (
        <p className="note mt-4 max-w-[34rem]" role="status">
          Some earlier trips haven&apos;t moved into your account yet.{" "}
          <button type="button" onClick={retry} className="underline">
            Try again
          </button>
        </p>
      )}
```

- [ ] **Step 2: Replace the outdated copy**

The intro becomes `{account ? "The trips in your account." : "The trips you are part of on this browser."}`. In the empty state, "They are saved in this browser only." renders only when `!account`. The closing paragraph becomes:

```tsx
      {account === null && (
        <p className="mt-10 max-w-[34rem] text-sm text-ink-soft">
          Your trips are tied to this browser. <Link href="/account" className="underline">Sign in</Link> to keep
          them if you clear it or switch devices.
        </p>
      )}
```

- [ ] **Step 3: Add the hosted steps to `docs/DEPLOY-NOTES.md`**

```markdown
## Email sign-in

On the hosted Supabase project:

1. **Authentication > Providers > Email**: enabled, with **Confirm email** on. Without it someone could claim another person's address.
2. **Authentication > Email Templates**: put `supabase/templates/sign_in_code.html` in "Magic Link" and `change_email_code.html` in "Change Email Address", so the mail shows the code.
3. **Project Settings > Authentication > SMTP**: add your own email sender. The built-in one only suits testing and will not reach most people.
4. **Authentication > Rate Limits**: check the email limit suits your traffic. The raised values in `supabase/config.jsonc` are for local tests only.
```

- [ ] **Step 4: Run everything**

Run: `npx supabase db reset`
Then: `npx tsc --noEmit && npx eslint . && npx vitest run && npm run build && npx playwright test`
Expected: everything passes. Compare counts with `docs/HANDOFF.md` (740 unit/RLS, 46 browser) plus the new tests.

- [ ] **Step 5: Look at it**

With `npm run dev`, view `/account` (empty, code, signed in) and the header at 390px and 1280px wide. Read a real message at `http://127.0.0.1:55324`.

- [ ] **Step 6: Commit**

```bash
git add src/app/trips/page.tsx docs/DEPLOY-NOTES.md
git commit -m "Show account-aware My Trips and hosted email steps"
```
