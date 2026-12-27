# Deploy: free trial for friends

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Tasks 2 to 6 need the owner at the keyboard, so work through them in order in one session. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Put Travella on a free `vercel.app` address so friends can use it as guests.

**Architecture:** Next.js on Vercel (Hobby), database and guest sign-in on Supabase (Free), code in a private GitHub repo that Vercel redeploys from `main`. There is no domain, so sign-in emails cannot reach other people: email sign-in is switched off with one setting until there is one.

**Tech stack:** Next.js 16.5.3, Supabase (Postgres 17), Cloudflare Turnstile, Node 24.

**Decided by the owner (2026-12-25):** friends first and free; no domain yet; private GitHub repo.

## Global constraints

- **[Owner]** steps are done by the owner: creating accounts, typing passwords and keys, clicking in dashboards. Nobody else types a secret, and no secret goes into the repo or the chat. The Supabase publishable (anon) key and the Turnstile site key are public and may be pasted.
- Pushing to GitHub, changing the hosted database and making the site live each need the owner's yes at that moment.
- **Never run `npx supabase config push`.** `supabase/config.jsonc` holds local test values (very high rate limits, a localhost site address).
- **Never run the test suites against the hosted project.** They expect the local stack.
- Never commit `.env.local` or `.claude-flow/`.

## What the trial does not have

- No email sign-in, so no recovery: a friend who clears the browser or changes phone loses access, and rejoins by the invite link as a new member.
- No booking partners.
- The free database pauses after about a week with little use. Restore it from the Supabase dashboard ([pausing](https://supabase.com/docs/guides/platform/free-project-pausing)).
- Vercel Hobby is for non-commercial use only ([fair use](https://vercel.com/docs/limits/fair-use-guidelines)). Charging money or running ads means moving to a paid plan first.

---

### Task 1: Switches for email sign-in and the contact address

**Files:**
- Create: `src/lib/features.ts`, `e2e/email-off.spec.ts`
- Modify: `src/app/account/page.tsx`, `src/components/PrimaryNav.tsx`, `src/app/trips/page.tsx`, `src/app/privacy/page.tsx`, `package.json`, `.env.example`

**Produces:** `emailSignIn: boolean` from `@/lib/features`; settings `NEXT_PUBLIC_EMAIL_SIGN_IN` (`off` hides sign-in) and `NEXT_PUBLIC_CONTACT_EMAIL`.

- [ ] **Step 1: Write the failing test** in `e2e/email-off.spec.ts`

```ts
import { expect, test } from "@playwright/test";
import { createTripAs } from "./helpers";

// Run with: NEXT_PUBLIC_EMAIL_SIGN_IN=off NEXT_PUBLIC_CONTACT_EMAIL=hello@example.test npx playwright test e2e/email-off.spec.ts
test.skip(process.env.NEXT_PUBLIC_EMAIL_SIGN_IN !== "off", "only with email sign-in switched off");

test("with email off, a guest is never asked to sign in and can still delete their data", async ({ browser }) => {
  const org = await createTripAs(browser, "Free trial", "Maya");
  const page = org.page;

  await page.goto("/trips");
  await expect(page.getByText("Your trips are tied to this browser.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Account" }).click();
  await expect(page.getByRole("heading", { name: "Your data" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Email" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete my data" })).toBeVisible();
});

test("the privacy page shows the contact address", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("link", { name: "hello@example.test" })).toHaveAttribute("href", "mailto:hello@example.test");
});
```

- [ ] **Step 2: Run it and see it fail.** Stop any running dev server first, or the settings are not picked up.

Run: `NEXT_PUBLIC_EMAIL_SIGN_IN=off NEXT_PUBLIC_CONTACT_EMAIL=hello@example.test npx playwright test e2e/email-off.spec.ts`
Expected: 2 failed (a "Sign in" link is there; no contact link).

- [ ] **Step 3: Create `src/lib/features.ts`**

```ts
/** Off where the site has no way to send mail yet. Anything but "off" means on. */
export const emailSignIn = process.env.NEXT_PUBLIC_EMAIL_SIGN_IN !== "off";
```

- [ ] **Step 4: Use it.**

`src/components/PrimaryNav.tsx`: add `import { emailSignIn } from "@/lib/features";` and replace the `links` line:

```tsx
  const links = [...LINKS, { href: "/account", label: account || !emailSignIn ? "Account" : "Sign in" }];
```

`src/app/trips/page.tsx`: add the same import and replace the footer paragraph:

```tsx
      {account === null && (
        <p className="mt-10 max-w-[34rem] text-sm text-ink-soft">
          Your trips are tied to this browser.
          {emailSignIn && (
            <>
              {" "}
              <Link href="/account" className="py-3.5 underline">
                Sign in
              </Link>{" "}
              to keep them if you clear it or switch devices.
            </>
          )}
        </p>
      )}
```

`src/app/account/page.tsx`: add the same import, replace the heading, and add one branch before the email form:

```tsx
        <h1 className="display text-4xl">{signedIn ? "Your account" : emailSignIn ? "Sign in" : "Your data"}</h1>
```

```tsx
        ) : !emailSignIn ? (
          <p className="panel mt-6 text-ink-soft">
            Signing in by email isn&apos;t available yet. Your trips are tied to this browser, so keep using this one.
          </p>
        ) : step === null ? (
```

`src/app/privacy/page.tsx`: add `const contact = process.env.NEXT_PUBLIC_CONTACT_EMAIL;` under `const h2`, and after the last `</ul>`:

```tsx
        {contact && (
          <>
            <h2 className={h2}>Contact</h2>
            <p className="mt-2">
              For a question or a deletion request, email{" "}
              <a href={`mailto:${contact}`} className="underline underline-offset-2">
                {contact}
              </a>
              .
            </p>
          </>
        )}
```

`package.json`, after `"private": true,`:

```json
  "engines": { "node": "24.x" },
```

`.env.example`, at the end:

```bash
# Set to off where the site cannot send email yet (no domain). Sign-in is then hidden.
NEXT_PUBLIC_EMAIL_SIGN_IN=
# Shown on /privacy for questions and deletion requests.
NEXT_PUBLIC_CONTACT_EMAIL=
```

- [ ] **Step 5: Run both ways.**

Run the Step 2 command. Expected: 2 passed.
Run: `npx tsc --noEmit && npx eslint . && npx vitest run && npm run build && npx playwright test`
Expected: all pass, with the 2 email-off tests skipped. ESLint shows one old warning under `.remember/tmp/`.

- [ ] **Step 6: Commit**

```bash
git add src e2e/email-off.spec.ts package.json package-lock.json .env.example
git commit -m "Add switches for email sign-in and the privacy contact"
```

- [ ] **Step 7: Merge to `main`** after the owner's yes.

---

### Task 2: Put the code on GitHub

- [ ] **Step 1: [Owner]** Sign in, choosing GitHub.com and the browser option:

```bash
gh auth login
```

- [ ] **Step 2: Check for secrets** in everything that would be pushed.

Run: `git log -p --all | grep -nE "sb_secret_|service_role.{0,20}eyJ|BEGIN [A-Z ]*PRIVATE KEY" | head` and `git ls-files | grep -E "^\.env" `
Expected: no key values from the first; only `.env.example` from the second. Stop if anything else appears.

- [ ] **Step 3: Create the private repo and push `main`** (needs the owner's yes):

```bash
gh repo create travella --private --source . --remote origin
```

```bash
git push -u origin main
```

---

### Task 3: Set up the database

- [ ] **Step 1: [Owner]** At supabase.com create a free account and a new project: name `travella`, a region near most of your friends, and a strong database password that you keep in your password manager. Tell me the project ref (the code in the project's address).

- [ ] **Step 2: [Owner]** Sign the command-line tool in, then link it. The second command asks for the database password; replace `PROJECT_REF`.

```bash
npx supabase login
```

```bash
npx supabase link --project-ref PROJECT_REF
```

If `link` reports a different Postgres major version from 17, stop: the migrations were tested on 17.

- [ ] **Step 3: Preview, then apply** (applying needs the owner's yes)

```bash
npx supabase db push --remote --dry-run
```

Expected: 20 migrations, `20261222000000` to `20261225000400`.

```bash
npx supabase db push --remote
```

- [ ] **Step 4: Check the access rules.** Run in the dashboard's SQL editor, **[Owner]** pasting the results back:

```sql
select 'anon' as who, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
union all
select 'authenticated count', count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
union all
select 'table without row security', tablename from pg_tables where schemaname = 'public' and not rowsecurity
union all
select 'realtime tables', count(*)::text from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'
order by 1, 2;
```

Expected, as on the local database: `anon` lists only `is_trip_member`, `is_trip_organizer`, `trip_preview`; `authenticated count` 51; `realtime tables` 14; no table without row security. Any difference stops the deploy until explained.

- [ ] **Step 5: [Owner] Sign-in settings** under Authentication:
  - Allow new users to sign up: **on**.
  - Allow anonymous sign-ins: **on**. Without it nobody can start or join a trip.
  - Email provider, **Confirm email**: **on**.
  - Leave Rate Limits at their defaults. Anonymous sign-ins are limited to 30 an hour from one network.

- [ ] **Step 6: [Owner] Daily cleanup of unused guests.** Under Database, Extensions, enable `pg_cron`, then run in the SQL editor:

```sql
select cron.schedule('purge-stale-guests', '17 3 * * *', $$ select public.purge_stale_anonymous_users(interval '2 days') $$);
select jobname, schedule, active from cron.job;
```

Expected: one row, `purge-stale-guests`, active.

---

### Task 4: Create the site

- [ ] **Step 1: [Owner]** At vercel.com sign up for Hobby with your GitHub account, choose **Add New, Project**, and import `travella`. Do not press Deploy yet.

- [ ] **Step 2: [Owner] Add these environment variables** for Production. The two Supabase values are under Project Settings, API (use the publishable key, or the legacy `anon` key; never the secret or `service_role` key). The project name decides the address: `https://<name>.vercel.app`.

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | the project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the publishable key |
| `NEXT_PUBLIC_SITE_URL` | `https://<name>.vercel.app` |
| `NEXT_PUBLIC_EMAIL_SIGN_IN` | `off` |
| `NEXT_PUBLIC_CONTACT_EMAIL` | an address you are happy to show publicly |

Leave the partner keys and `TRUSTED_PROXY_HOPS` unset.

- [ ] **Step 3: [Owner] Deploy.** Expected: a green build and the home page at the address. If the build is blocked because of the commit author, add the email on the commits to your GitHub account and redeploy.

- [ ] **Step 4: Confirm the address** matches `NEXT_PUBLIC_SITE_URL`. If Vercel chose another, correct the variable and redeploy.

---

### Task 5: Bot check on guest sign-ins

Do this before sharing the link. Order matters (`docs/DEPLOY-NOTES.md`).

- [ ] **Step 1: [Owner]** In Cloudflare, Turnstile, add a widget for the hostname `<name>.vercel.app`, mode **Managed**.
- [ ] **Step 2: [Owner]** In Vercel add `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (the site key). Do not redeploy yet.
- [ ] **Step 3: [Owner]** In Supabase, Authentication, Attack Protection, enable Captcha, choose Turnstile, paste the **secret** key, save.
- [ ] **Step 4: [Owner]** Redeploy in Vercel straight away. Between steps 3 and 4 new guests cannot sign in.

---

### Task 6: Try it before sharing

On the live address, with two different browsers (or one normal and one private window):

- [ ] Browser A starts a trip. Browser B joins by the invite link.
- [ ] A vote or expense added in one appears in the other without reloading (realtime).
- [ ] B leaves the trip; A sees "(left)".
- [ ] A deletes the trip.
- [ ] Both use Account, Delete my data.
- [ ] `/account` shows no email form, and `/privacy` shows the contact address.
- [ ] Open the link on a real phone.
- [ ] **[Owner]** Supabase dashboard, Advisors, Security: report any errors it lists.
- [ ] Update `docs/HANDOFF.md` with the address and what was checked; commit and, with the owner's yes, push.

**Undoing a bad release:** in Vercel, open the previous deployment and choose **Promote to Production**. Database migrations do not roll back: fix forward with a new migration.

---

## Later: email sign-in (needs a domain)

Buy a domain, point it at Vercel, verify it with an email sender such as Resend (its test address only mails you: [why](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain)), follow "Email sign-in" in `docs/DEPLOY-NOTES.md` (Supabase's built-in sender only reaches your own team: [change](https://supabase.com/changelog/29370-supabase-auth-changes-to-default-email-provider)), add the domain to the Turnstile widget, update `NEXT_PUBLIC_SITE_URL`, delete `NEXT_PUBLIC_EMAIL_SIGN_IN`, redeploy. A guest keeps their trips when the address changes only if they sign in on the old address first, because browser sessions do not move between addresses: keep the `vercel.app` address working and tell friends.
