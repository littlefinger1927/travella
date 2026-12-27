# Travella: handoff report (end of Plan 5, milestone 6)

**Update, 2026-12-26: the site is hosted** at https://travella-self.vercel.app (Vercel Hobby, Supabase project `travella`), for friends to try for free. Where this report says there is no hosted deployment, that is out of date. Email sign-in is off (`NEXT_PUBLIC_EMAIL_SIGN_IN=off`) until there is a domain to send mail from. Plan: `docs/superpowers/plans/2026-12-25-deploy-free-trial.md`.

Confirmed on the live site: pages load; the privacy page shows a contact address; Turnstile is required by Supabase; a guest in a normal browser can start a trip and open it; a second guest can join from the invite link; votes can be added. The owner also reported that expenses, leaving and deleting worked, and the database showed the deleted trips and a deleted guest gone.

**Not yet confirmed on the live site:** the Supabase security advisor.

Two things learned while deploying:

- A hosted project may not grant reads on new tables automatically. Every new table needs an explicit `grant` in its migration; `auto_expose_new_tables` is off in `supabase/config.jsonc` so tests catch a missing one (`20261226000000_grant_trip_reads.sql` fixed `trips` and `members`).
- The browser inside the Claude desktop app fails Turnstile (error 600010). Test in Safari, Chrome or on a phone. `NEXT_PUBLIC_SITE_URL` must include `https://`, or the build fails.

**Update, 2026-12-25:** optional email-code accounts and trip recovery were added after this report (branch `accounts-recovery`; see `docs/superpowers/specs/2026-12-25-accounts-recovery-design.md`). Where this report says there are no accounts, that is out of date. Trip settings, leaving and deleting trips, account deletion and `/privacy` were added next.

Written for the owner. It describes the repo as it is at the end of M6 (branch `plan-5-m6-integration`, built on `main` at `66f02bd`). Where something was not verified, it says so.

Travella is a group-trip planner. A person starts a trip, shares an invite link, and friends join with just a name. Nobody needs an account: each browser gets an anonymous guest session.

## How to run it locally

```bash
npm ci
npx supabase start                 # local stack on ports 55321 to 55329 (its own, next to other projects)
cp .env.example .env.local         # then fill the two Supabase values from `npx supabase status -o env`
npm run dev                        # http://localhost:3000
```

Checks: `npx tsc --noEmit`, `npx eslint .`, `npx vitest run` (needs the Supabase stack), `npm run build`, `npx playwright test` (starts the dev server itself). `npx supabase db reset` rebuilds the database from the migrations.

## Map of the routes

| Route | What it is |
| --- | --- |
| `/` | Landing page. Shows a "My Trips" link when this browser already has trips. |
| `/trips` | **My Trips**: the trips this browser session belongs to. |
| `/trips/new` | Start a trip by hand. |
| `/trips/[id]` | The trip, in six tabs: Overview, Itinerary, Activities, Votes, Budget, Bookings (`?tab=...`). |
| `/join/[code]` | Open an invite link and join with a name. |
| `/plan` | Smart trip builder: four questions, up to three plans, optimizer, compare, start a trip from a plan. |
| `/destinations` | Destination finder for flexible trips. |
| `/explore` | Activity explorer (sample catalog, optional booking partners). Inside a trip it can suggest or add. |
| `/credits` | Photo credits. |
| `/api/providers/status`, `/api/providers/search` | Server routes for booking partners. |
| `/manifest.webmanifest` | Install manifest. |

## 1. Features implemented, and where to find them

The brief's nine features, and where each one lives:

1. **Smart Trip Builder** (M2A). `/plan`. Budget, group, departure, destination (known or pick for us), nights, interests, style, accommodation, flights, plus optional dietary and accessibility answers that are used on screen and never saved. Up to three plans, start a trip from one.
2. **Budget Intelligence** (M1). Trip > **Budget** tab. Total or per-person budget, seven categories (flights, accommodation, food, activities, transport, other, reserve), estimated versus confirmed with no double counting, remaining, per person, daily average, over-budget banner. Each member can keep a comfortable spending limit private; the group only sees aggregate guidance once at least 5 members answered and at least 3 of them are not sharing.
3. **Activity Explorer** (M3A). `/explore`. Search, filters, sort, save on this device, suggest to the group, organizer adds to budget and itinerary. Trip > **Activities** tab links to it.
4. **Itinerary Generation** (M2A, M2B). Trip > **Itinerary** tab. Plans become itinerary proposals; the organizer applies one. Per-day controls (regenerate the day, replace, cheaper, more free time) always show Now beside Suggested with the cost difference before anything is applied.
5. **Destination Finder** (M4). `/destinations`. Sample destinations with separate travel and on-site costs and seasonality, labelled preliminary.
6. **Group Decision Room** (M3B). Trip > **Votes** tab. Destinations, activities, places, stays and plans with Interested, Maybe, Skip; only the organizer confirms or rejects.
7. **Trip Comparison** (M4). `/plan` results and Trip > Itinerary: tick two or three plans to compare side by side.
8. **Budget Optimizer** (M4). `/plan` results, when plans are over budget: suggested cuts with savings and the resulting total; nothing changes until the user picks. Not available inside a trip yet.
9. **Provider Integrations** (M5). Explore's "From booking partners" section and Trip > **Bookings** tab. GetYourGuide and Viator adapters; off unless a partner key is configured; not verified against the live APIs. See section 5.

Navigation and structure (M6): header nav (My Trips, Plan a trip, Explore), `/trips`, the six trip tabs, not-found and error pages, an installable manifest.

Also from earlier plans: date polls and locking (Trip > Overview), shared expenses and settle-up (Trip > Budget), invite links with reset (Overview).

### What M6 added, specifically

- **Navigation**: the current page is bold and underlined and has `aria-current="page"`. `/destinations` highlights Plan a trip. At 360px the word "Travella" next to the logo is hidden so the nav fits.
- **My Trips**: reads `members` for the current session and embeds the trip and its member count (no new table, no migration; the existing select policies are enough). It never creates a guest session. Sorted planning and locked first, then start date (undated last), then name. Capped at 100 with a note. Loading, empty, error with Retry, and a plain note that trips are tied to this browser.
- **Trip tabs**: the address holds the tab (`?tab=itinerary`); unknown values fall back to Overview; back and forward work. Accessible tab list (arrow keys, Home, End, one tab stop, bold plus underline for the active tab). On a phone the strip scrolls inside itself and the active tab is scrolled into view. Counts as text on Votes (open items) and Itinerary (items).
- **All tabs stay mounted**: data loads and realtime run once at page level, and a tab only hides the others (`hidden`). Chosen over unmounting so a half-typed form, an open plan comparison or a pending suggestion survives a tab switch, and nothing refetches.
- **Install shell**: `src/app/manifest.ts` (start `/trips`, standalone), icons 192, 512, maskable 512 and an Apple touch icon, generated offline by `scripts/generate-icons.mjs`, theme color, Open Graph and Twitter basics using an existing photo.

## 2. Main files and database changes

Main files:

- `src/app/` pages; `src/app/trips/page.tsx` (My Trips), `src/app/trips/[id]/page.tsx` (trip header, Overview side column), `src/app/manifest.ts`, `src/app/not-found.tsx`, `src/app/error.tsx`.
- `src/components/DecideSection.tsx` (loads all trip data once, renders the six tab panels), `TripTabs.tsx`, `PrimaryNav.tsx`, and one card per area (`DatesCard`, `PlacesCard`, `ItineraryCard`, `PlansCard`, `DecisionRoom`, `BudgetCard`, `ExpensesCard`, `BookingLinks`).
- `src/lib/` pure logic with tests: `planner/`, `budget.ts`, `decisionRoom.ts`, `itinerary.ts`, `providers/`, `myTrips.ts`, `tripTabs.ts`.
- `scripts/generate-icons.mjs`: regenerates the PNG icons.

Database: all changes are in `supabase/migrations/`. Clients can only read (row-level security on trip membership); every write is a `security definer` function that takes the caller from `auth.uid()`. M6 added **no migration**.

| Migration | What it does |
| --- | --- |
| `20261222000000_trips_members` | `trips`, `members`, membership helpers, read policies, `create_trip`, `join_trip`, `rotate_invite_code`, `trip_preview`. |
| `20261222000100_harden_access` | Tighter grants, stronger invite codes, trimmed names. |
| `20261222000200_default_function_privileges` | Removes the implicit "anyone can execute new functions" default. |
| `20261222000300_trip_preview_joined` | The preview tells an existing member they are already in. |
| `20261222000400_join_rules` | Completed or cancelled trips no longer accept joins; group size is an estimate, not a cap. |
| `20261222000500_polls` | Date polls, availability, date options and votes, proposals and votes, with their RPCs. |
| `20261222000600_polls_hardening` | Opaque keys, `trip_id` on vote tables, date limits, removal functions, input cleaning. |
| `20261222000700_itinerary` | `itinerary_items` and add, update, delete functions. |
| `20261222000800_expenses` | `expenses`, `settlements`, equal split, settle-up, trip currency. |
| `20261222000900_purge_stale_guests` | `purge_stale_anonymous_users()` for guests who never joined a trip. |
| `20261222001000_budget` | Trip budget, expense categories, `budget_items`, private `member_spend_limits` and the aggregate guidance. |
| `20261222001100_plan_proposals` | `trip_preferences`, `plan_proposals`, `save_plan_proposals`, dismiss. |
| `20261222001200_itinerary_controls` | Confirm items, `apply_plan_proposal`, `apply_itinerary_day_change`. |
| `20261222001300_activity_explorer` | Read-only `activity_catalog`, `suggest_activity`, `add_activity_to_trip`. |
| `20261222001400_decision_room` | `plan_proposal_votes`, read-only `destination_catalog`, `suggest_destination`, `vote_plan_proposal`, `vote_proposal`. |

RLS and RPC tests live in `tests/rls/` (13 files, run by Vitest against the local stack). `tests/fixtures/providers/` holds hand-written partner responses.

## 3. Tests run and results

Final run on this branch:

- `npx supabase db reset`: all 15 migrations applied cleanly.
- `npx tsc --noEmit`: no errors.
- `npx eslint .`: no errors or warnings.
- `npx vitest run`: **740 tests in 53 files, all passed** (730 in 51 files before M6; M6 added 10 unit tests for tab parsing, tab keys and My Trips sorting). This includes the RLS tests.
- `npm run build`: succeeded; 16 pages generated.
- Playwright: **46 tests in 13 files** (run twice in a row after a fresh `supabase db reset`: 46 passed in 53.0s, then 46 passed in 48.9s, with 2 workers, Chromium only).

New in M6: `e2e/full-flow.spec.ts` (guest planning from `/plan` with an over-budget plan and the optimizer, compare two plans, start a trip, second guest joins, My Trips for both, all six tabs with back and forward, suggest and vote and confirm an activity, add an Explore activity to the budget, Budget tab updates live, Bookings tab and its honest empty line) and `e2e/mobile-a11y.spec.ts` (390px: every route and every tab has no sideways page scroll, nav links are at least 44px tall, tabs and arrow keys work; axe scan of every route and every tab as organizer and as member).

Existing e2e specs changed only where tabs require it: they call a new `openTab(page, "Budget")` helper (in `e2e/helpers.ts`) before touching a card, `lockMay3to4` now opens Overview first, and one planner-cost helper reads the (hidden) Budget tab without switching.

What I looked at myself (screenshots at 1280 and 390): organizer and member on every tab of a fresh trip, My Trips empty and with a trip, the not-found page at both widths, and the manifest and icons being served. I looked at a sample of those images closely (organizer Overview and Budget at 1280, member Overview and Votes at 390, My Trips at 1280 and 390, not-found at 390) and did not open every image. I did **not** look at: tabs of a busy trip (many proposals, a locked itinerary, an applied plan) by eye (axe and the overflow test do cover those states, but they cannot judge looks), the error states by eye (the Retry paths are not exercised by a test), My Trips with several trips or a truncated list, the install prompt in a real browser or on a phone, and Safari or Firefox (only Chromium was used).

## 4. Environment configuration

Copy `.env.example` to `.env.local` (git-ignored). Never commit real values.

| Variable | Does | Required |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | The Supabase API address. Local: `http://127.0.0.1:55321`. | Yes |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The public (anon) key from `npx supabase status -o env`. For a hosted project, its anon key. | Yes |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare Turnstile site key for guest sign-ins. Empty means no captcha (local dev and e2e). | Optional, recommended when hosted |
| `GETYOURGUIDE_API_TOKEN` | Server-side partner token. | Optional |
| `VIATOR_API_KEY` | Server-side partner key. | Optional |
| `VIATOR_USE_SANDBOX` | `true` calls Viator's sandbox. | Optional |
| `TRUSTED_PROXY_HOPS` | Number of trusted proxies in front of the app, for the rate limiter. 0 or empty ignores `X-Forwarded-For`. Never set it above the real number. | Optional, set when hosted |
| `NEXT_PUBLIC_SITE_URL` | Public site address, only used to build the full address of the social preview image. Added in M6. Falls back to `http://localhost:3000`. | Optional, set when hosted |

Local versus hosted Supabase: locally everything comes from `npx supabase start`. For a hosted project you must run the migrations on it (for example `supabase db push`), enable anonymous sign-ins in Authentication, and use its URL and anon key. I have **not** tried a hosted project.

Turnstile: set a Turnstile widget, add its secret under Supabase Authentication > Attack Protection, then set the site key variable and redeploy. Order matters; see `docs/DEPLOY-NOTES.md`. The captcha block in `supabase/config.jsonc` stays commented out on purpose.

`pg_cron` purge: guests who never joined a trip pile up in `auth.users`. On a hosted project enable the `pg_cron` extension and schedule `purge_stale_anonymous_users` as described in `docs/DEPLOY-NOTES.md`. Not scheduled locally.

`TRUSTED_PROXY_HOPS` and the in-memory limiter: see section 6.

## 5. Provider access requirements

Details in `docs/PROVIDERS.md`. Short version: with no keys, Explore shows the sample catalog and says so. To turn partners on you must apply to each: GetYourGuide through its Partner Programme (token in `GETYOURGUIDE_API_TOKEN`), Viator as an Affiliate partner (key in `VIATOR_API_KEY`, start with `VIATOR_USE_SANDBOX=true`). Approval times, requirements and the partners' rules on caching, images and price display are not stated in the public docs I could read, so they are unknown. The adapters were written from public documentation and tested only against hand-written fixtures; **they have never been run against a live API**.

## 6. Known limitations

- **Sample data only, USD only.** Every activity, destination and plan price is a labelled sample estimate. Plans can only be applied to a USD trip; nothing is converted.
- **Partner adapters unverified** against the live APIs (no credentials). Location matching is by place name, so results can be near or merely mention the place.
- **Provider items cannot be added to trips** or suggested to the group. Only sample catalog activities can. No provider links are stored, so the Bookings tab only ever shows "Booking links appear here when a booking partner is connected."
- **The optimizer works only before a trip exists**, on `/plan`. Inside a trip, plans can be compared but not optimized.
- **No offline support.** The manifest makes the app installable and that is all: there is no service worker, no caching and no offline sync, so an installed app needs a connection.
- **No accounts.** Trips are tied to a browser's guest session. Clearing site data, switching browser or device loses access, and nothing can recover it. An invite link joins again as a new member, not as the old one; an organizer who loses the session loses organizer rights. My Trips says this in plain words.
- **The rate limiter and cache are in memory**, per server instance. With several instances or serverless they are per instance; a shared limiter or firewall rule is needed in production.
- **Dietary and accessibility answers are never stored**, by design. They only shape what you see on `/plan`, and an optional "reminders" box can put a general food note in a saved plan. Private spending limits are only ever shown as aggregate guidance (residual risk written up in `docs/DEPLOY-NOTES.md`).
- **No hosted deployment yet**, so hosted Supabase, Turnstile, `pg_cron`, the proxy setting and `NEXT_PUBLIC_SITE_URL` are all untested.
- **Out of scope and not built**: sign-in or accounts, trip settings and deleting a trip, privacy and terms pages, notifications, adding provider activities to trips, payments or automated booking, a redesigned landing page.
- **Found during M6**:
  - A load failure shows the error in the open tab with Retry, but the data for all tabs is loaded in one request, so on a first-load failure every tab shows that error (the Overview side column with who is in and the invite link still shows). Refresh failures after a first load keep the page and show a "may be out of date" note.
  - Opening the Next.js dev server under heavy machine load made one e2e run time out; the test itself passes in about 8 seconds when the machine is idle.
  - Next 16 with `cacheComponents` keeps earlier pages mounted but hidden while you navigate, so a page-wide `getByLabel` in a test can match a field on a previous page. The new specs use anchored label patterns.
  - Two buttons had an accessible name that did not contain their visible text (a real finding from axe). I changed the visible words "Lock these dates" to "Lock dates" and "Add item" to "Add an item" so they match.

## 7. Recommended next milestone

**Accounts and trip recovery** (optional sign-in that adopts the current guest session, so a trip survives clearing the browser or changing device), with trip settings and deletion alongside. It is the biggest gap a real user will hit first: today a lost browser session means a lost trip and a lost organizer. Hosted deployment (Supabase project, Turnstile, `pg_cron`, proxy setting) is the close second and is needed before anyone but you can use it, so decide whether to do it first.
