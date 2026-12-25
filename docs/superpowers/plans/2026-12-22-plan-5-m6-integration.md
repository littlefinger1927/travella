# Plan 5, M6: Final integration, My Trips, navigation, trip tabs, validation

Branch: `plan-5-m6-integration` (from `main` at 66f02bd, which contains M1 to M5).
Parent plan: `2026-12-22-plan-5-smart-planner.md`. This is the last milestone of the Smart Group Travel Planner brief. It adds structure, not new planning logic.

## Goal

Make the pieces feel like one product: primary navigation (My Trips, Plan a trip, Explore), a My Trips list, the trip page split into tabs (Overview, Itinerary, Activities, Votes, Budget, Bookings), consistent loading, empty and error states, an installable PWA shell, a full-flow validation, and the final handoff report. The core flow must work with no account (guest session, name only) exactly as today. Existing behavior, RPCs, RLS and tests must keep working.

## What exists

- `src/app/layout.tsx` has the wordmark and a single "Plan a trip" link.
- `src/app/trips/[id]/page.tsx` loads the trip and members, renders the header, `DecideSection` (which owns all trip data loading, realtime and renders the cards in one long column: `DatesCard`, `PlacesCard`, `ItineraryCard`, `BudgetCard`, `PlansCard`, `ExpensesCard`, `DecisionRoom`), and an aside with Who's in and Invite.
- Routes: `/`, `/plan`, `/destinations`, `/explore`, `/credits`, `/join/[code]`, `/trips/new`, `/trips/[id]`, `/api/providers/*`.
- Guests are Supabase anonymous-auth users; RLS is based on `members` membership; clients are SELECT-only.
- `BookingLinks` exists from M5 (self-contained).

## Design

### 1. Primary navigation
Header nav with three links: **My Trips** (`/trips`), **Plan a trip** (`/plan`), **Explore** (`/explore`). Wordmark links home. Current page gets `aria-current="page"` and a non-color indicator (weight or underline). At 390px the nav must fit without wrapping badly or overflowing: three short links in a row is fine; 44px minimum touch height. Keyboard focus visible. `/destinations` highlights Plan a trip. Keep existing e2e selectors working or update them deliberately (scope selectors to the main nav where "Plan a trip" now also appears elsewhere).

### 2. My Trips (`/trips`)
A client page listing the trips the current session belongs to: query `members` for the current user and join `trips` through RLS (no new table; verify the select policies allow it and add the minimum migration only if truly required, justify it). Never create a guest session just to look at this page: no session means the empty state. Each row: trip name, destination, dates (or "Dates not chosen yet"), member count, status as text, your role, link to `/trips/[id]`. Sort: planning and locked first, then by start date, then name, stable. States: loading (status role), empty (explains trips live in this browser, with actions "Plan a trip" and "Start a trip" to `/trips/new`), error with Retry, and a plain honest note that trips are tied to this browser session and clearing site data loses access unless the invite link is kept (no account system yet; do not promise recovery). Cap the list at a sensible number (for example 100) and say so if truncated. Home page links to My Trips when the session has trips (do not block rendering on it).

### 3. Trip tabs
Split the trip page into tabs: **Overview, Itinerary, Activities, Votes, Budget, Bookings**.
- Overview: the header (trip name, destination, dates, avatars), the date poll (`DatesCard`), Who's in, Invite.
- Itinerary: `ItineraryCard` and `PlansCard` (plans feed the itinerary).
- Activities: `PlacesCard` plus a clear "Find activities" link to `/explore` (existing).
- Votes: `DecisionRoom`.
- Budget: `BudgetCard` and `ExpensesCard`.
- Bookings: `BookingLinks` and the confirmed activities list; keeps the M5 honest empty sentence.
Rules:
- Active tab lives in the URL (`?tab=itinerary`), default Overview, invalid values fall back to Overview. Use `Suspense` where `useSearchParams` is used (cacheComponents). Back/forward works; switching tabs does not reload data or lose component state: `DecideSection` data loading and realtime stay mounted once at page level and the tabs only choose what to render (or hide with the `hidden` attribute where unmounting would lose local form state; pick one approach and justify).
- Accessible tabs: `role="tablist"`/`tab`/`tabpanel` with `aria-selected`, `aria-controls`, roving tabindex, Arrow/Home/End keys (WAI-ARIA tabs pattern), or a nav of links with `aria-current` if you find that simpler and equally accessible; either way each tab is reachable by keyboard and has a visible focus style and non-color active indicator. At 390px the tab strip scrolls horizontally inside its own container only (no page overflow) and the active tab scrolls into view.
- A small count badge per tab only where cheap and accurate (open votes, itinerary items), as text, never color alone. Skip if it adds fragile data plumbing.
- The aside (Who's in, Invite) moves to Overview. The over-group-size note stays on Overview.
- No behavior or copy changes inside the cards beyond what the move requires. Existing e2e specs must pass with minimal, deliberate selector updates (navigate to the right tab first; add a shared helper in `e2e/helpers.ts`).

### 4. Empty, loading, error, not-found
- Add `src/app/not-found.tsx` with a calm message and links to My Trips and Plan a trip. Add `src/app/error.tsx` (global error boundary) with Retry. Keep the existing `trips/[id]/error.tsx`.
- Audit every route (`/`, `/plan`, `/destinations`, `/explore`, `/credits`, `/join/[code]`, `/trips`, `/trips/new`, `/trips/[id]` and each tab) for a loading state, an empty state with a next action, and a plain-language error with a way forward. Fix gaps with the existing `.alert`, `.note` and `.panel` styles. No lemon outside confirmed or locked meaning; no all-caps labels.
- A tab whose data failed to load shows the error in that tab with Retry and does not blank the other tabs.

### 5. PWA shell (installable, no offline sync)
`src/app/manifest.ts` (name, short name, start_url `/trips`, display standalone, theme and background colors from the design tokens, icons), app icons generated from the wordmark colors (use Next's icon conventions, 192 and 512 PNG plus a maskable one and an Apple touch icon; generate files deterministically in the repo, no network), `viewport.themeColor`, `metadata.applicationName`, and Open Graph/Twitter basics (title, description; image from an existing photo in `public/photos` with its credit already on `/credits`). No service worker and no offline claims (offline sync is out of scope); say so in the handoff report. Verify the manifest is served and valid, and the icons exist at the declared sizes.

### 6. Whole-product validation
- New `e2e/full-flow.spec.ts` (guest, no account, two browser contexts): plan a trip on `/plan` with a small budget (the over-budget case), see the optimizer, start a trip from a plan, invite and join as a second guest by link with a name, land on My Trips and see the trip, open each of the six tabs, vote in Votes, organizer confirms, add an Explore activity to the budget from Activities or Explore, see the Budget tab update, see the Bookings tab's honest empty line, and compare two plans. Keep it robust (no sleeps; role and label selectors).
- Mobile pass: a Playwright test at 390px that visits every route and each tab and asserts no page-level horizontal overflow and that tabs and nav are operable.
- Accessibility: run an automated axe scan with `@axe-core/playwright` (add as a devDependency if it is not present; justify it in the report) on every route and each tab, in the main flow states, and fix serious or critical violations that are in our code. List any not fixed.
- Run the entire suite: `supabase db reset`, `tsc`, `eslint`, `vitest`, `build`, Playwright twice.

### 7. Handoff report (`docs/HANDOFF.md`)
Written for the owner, plain language, accurate to the repo as it is at the end of M6. Must contain, in order, the seven items from the original brief: (1) features implemented, per feature of the nine, with where to find it in the UI; (2) main files and database changes (all migrations in `supabase/migrations/` with one line each, new tables and RPCs, and where RLS tests live); (3) tests run and results, with real numbers from your final run; (4) environment configuration needed (every variable name from `.env.example`, what it does, whether required, local versus hosted Supabase, Turnstile, `pg_cron` purge, `TRUSTED_PROXY_HOPS`); (5) provider access requirements (point to `docs/PROVIDERS.md`, summarize); (6) known limitations, honestly (sample data only and USD only; adapters unverified against live APIs; provider items cannot be added to trips; optimizer works only before a trip exists; no offline; no accounts so trips are tied to a browser session; in-memory limiter; dietary and accessibility answers are never stored by design; no hosted deployment yet; anything you found); (7) the recommended next milestone, with a short reason. Also include a short "How to run it locally" block and a short map of the routes. Do not overclaim: if something was not verified, say so.

## Rules

- No Stripe, no payments, no automated booking, no host marketplace, no full flight or hotel booking, no offline sync, no advanced map routing (out of scope in the brief).
- Do not weaken any RLS, auth or privacy behavior. Dietary and accessibility answers still never stored. Private spend limits still only visible as aggregate guidance.
- Commit only on this branch, small commits, trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; no push, no main. Never touch the `howdya` Supabase stack. Run `npx --no-install supabase db reset` only from `/Users/ctxdigital/TRAVELLA`. Never read or print `.env.local`.
- Look at the result yourself: nav, My Trips (empty and with trips), each tab, not-found page and the install manifest, at 1280 and 390, as organizer and as a member. Say plainly which views you could not look at.

## Out of scope

Landing-page redesign, accounts or sign-in, trip settings and deletion, privacy and terms pages, notifications, optimizer inside a trip, adding provider activities to trips, deployment. List these under known limitations or next steps in the handoff report.
