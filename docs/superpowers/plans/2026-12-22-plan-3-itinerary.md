# Plan 3: Itinerary (spec and plan)

> For agentic workers: use superpowers:subagent-driven-development. Follow the patterns of plan 2 (polls) exactly: read `supabase/migrations/20261222000500_polls.sql`, `..._000600_polls_hardening.sql`, `src/lib/decide.ts`, `src/lib/realtime.ts`, `src/components/DecideSection.tsx`, `PlacesCard.tsx` and the e2e files first.

**Goal:** a day-by-day schedule on the trip page. Once dates are locked, each day of the trip holds a time-ordered list of items that members add, and everyone sees updates live.

**Out of scope:** map and coordinates (a later plan adds nullable lat/lng without breaking this), drag-and-drop, reminders, per-item costs (plan 4).

## Behaviour

- The itinerary section appears below Places. Before dates are locked (`trip.status` not `locked` or no start/end date) it shows only: "The itinerary opens once the dates are locked." No data is loaded or writable.
- When locked, one block per day from `start_date` to `end_date` inclusive, headed with the full day ("Sat, Jun 5") in the display font.
- An item has: `title` (1-120), optional `start_time` (HH:MM, 24h), optional `note` (<=500), optional `url` (http/https only, <=500), and the member who added it.
- Order inside a day: items with a time first, ascending by time, then untimed items by creation time.
- Any member can add an item to any day. A member can edit or delete their own items. The organizer can edit or delete any item.
- A confirmed proposal can be added to a day with one click ("Add to itinerary" opens the add form for that day prefilled with its title and link). This is a client convenience: it calls the same add function.
- Caps (enforced in the database): 40 items per day, 300 per trip, 150 per member per trip.
- Dates re-lock: if the organizer changes locked dates (already possible via `lock_dates`), items outside the new range stay in the database but are not shown; show nothing for them. Do not delete data.
- Live updates: members see changes without reloading, using the existing realtime hook the same way polls do, including the "knowsRow" leak guard on DELETE (opaque `id` primary key, `trip_id` column on the table).

## Data (migration `20261222000700_itinerary.sql`)

Table `public.itinerary_items`: `id uuid pk default gen_random_uuid()`, `trip_id uuid not null references trips on delete cascade`, `day date not null`, `start_time time`, `title text not null check (char_length(title) between 1 and 120)`, `note text check (null or <=500)`, `url text check (null or (<=500 and ~* '^https?://'))`, `added_by uuid not null references members on delete cascade`, `created_at timestamptz default now()`. Add `check (day between date '2000-01-01' and date '2100-12-31')`. Index on `(trip_id, day)`.

RLS enabled; members of the trip can SELECT (reuse the same `is_trip_member`-based policy style as the poll tables); no client INSERT/UPDATE/DELETE. Add the table to the realtime publication exactly as the poll tables are.

Security definer functions (set `search_path`, derive the member from `auth.uid()`, reject non-members, reuse `clean_text` and the poll hardening conventions; grant execute to `authenticated` only, never anon, matching the default-privilege migration):
- `add_itinerary_item(p_trip uuid, p_day date, p_title text, p_start_time time, p_note text, p_url text) returns uuid`: trip must be `locked` with dates; `p_day` must be within start/end; enforce caps (errors raised with the same style of messages that `friendlyError` can map).
- `update_itinerary_item(p_item uuid, p_title text, p_start_time time, p_note text, p_url text, p_day date) returns void`: only the author or the organizer; the day must stay within the locked range.
- `delete_itinerary_item(p_item uuid) returns void`: author or organizer.

## Client

- `src/lib/itinerary.ts` (pure, unit-tested): `itineraryDays(start, end)` returns the list of ISO days inclusive (reject ranges over 60 days by returning the first 60), `sortItems(items)` per the ordering rule, `isWebLink` reuse if one exists, `formatTime("14:30")` -> "2:30 pm" (en-US, no seconds). `src/lib/itinerary.test.ts` covers ordering, range generation, DST-safe day math (use UTC date parts), and time formatting.
- `src/lib/itineraryApi.ts`: thin wrappers around the three RPCs plus `loadItinerary(tripId)` selecting items for the trip, matching how `decide.ts` does it.
- `src/components/ItineraryCard.tsx`: section (h2 "Itinerary", same section header style as DatesCard: `border-b-2 border-ink`), day blocks, item rows (time in tabular figures, title in display font, note, "Open link", proposer `Avatar` decorative + "Added by NAME", edit and remove for allowed users with a two-step remove confirm like PlacesCard), an inline add form per day with labels "Title", "Time (optional)", "Note (optional)", "Link (optional)", button "Add to day". Use existing classes `.panel .field .lbl .btn .btn-primary .btn-quiet .btn-small .btn-ghost .alert`. Item rows are plain rows with a divider (not cards inside cards). Confirmed proposals offer an "Add to itinerary" button in `PlacesCard` that scrolls to and opens the add form for the first day prefilled (lift minimal state via `DecideSection`).
- Wire into `DecideSection` (loads itinerary with the other data, subscribes through the same realtime hook; add `itinerary_items` to the tables it listens on and extend `knowsRow` ids).
- Accessibility names the tests rely on: add form fields by label as above; each item is `data-testid="itinerary-item"`; buttons `aria-label` `Edit {title}`, `Remove {title}`, `Confirm removing {title}`, `Cancel removing {title}`; the locked-note text exactly as above.

## Tests (write first where pure)

1. `src/lib/itinerary.test.ts` (unit).
2. DB tests in the same style as the existing ones in `src/` or `supabase/` for polls (find them: grep for `pg` or `supabase_db_travella` in tests): non-member cannot read or write; add rejects unlocked trip, out-of-range day, over-cap; author can edit/delete, other member cannot, organizer can; anon cannot execute the functions; DELETE realtime leak guard parity (opaque id + trip_id present).
3. e2e `e2e/itinerary.spec.ts` using helpers in `e2e/helpers.ts`: organizer creates trip with dates, lets a friend join, opens date poll, locks dates (reuse the flow from `decide.spec.ts`), sees the itinerary, adds "Dinner" at 20:00 on day 1 and an untimed "Walk" (assert order timed-first), friend sees both live, friend cannot see Edit/Remove on the organizer's item but the organizer can remove the friend's, outsider sees no itinerary data. Before lock it shows the locked-note text.

## Verification (all must pass before reporting done)

`npx supabase db reset` (from `/Users/ctxdigital/TRAVELLA` only; never touch the `howdya` stack), `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`, `npm run test:e2e` (stop anything on port 3000 that you started first). Commit in small commits on branch `plan-3-itinerary`, each ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Do not merge. Never print or commit secrets.
