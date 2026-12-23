# Plan 4: Expenses and settle-up (spec and plan)

> For agentic workers: use superpowers:subagent-driven-development. Follow the patterns of plans 2 and 3 exactly: read `supabase/migrations/20261222000500_polls.sql`, `..._000600_polls_hardening.sql`, `..._000700_itinerary.sql`, `src/lib/itinerary.ts`, `src/lib/itineraryApi.ts`, `src/lib/realtime.ts`, `src/components/DecideSection.tsx`, `ItineraryCard.tsx`, `tests/rls/itinerary.test.ts`, `e2e/itinerary.spec.ts`, `e2e/helpers.ts`.

**Goal:** members record who paid for what, choose who shares each cost, and see who owes whom with the fewest transfers. Members record repayments. Money is only tracked, never moved (Stripe is a later plan).

**Out of scope:** collecting money, multiple currencies per trip, unequal splits, receipts upload, categories, exports.

## Behaviour

- New section "Expenses" below the itinerary, visible to every member at any trip status except it is read-only when the trip is `cancelled`. Not tied to locked dates.
- One currency per trip: `trips.currency` (3 uppercase letters, default `USD`). The organizer can change it only while the trip has no expenses and no settlements (a section control labelled "Currency", a select of USD EUR GBP CAD AUD JPY CHF MXN BRL INR). Amounts are stored as integer minor units (cents; for JPY the minor unit is 1, so use `Intl.NumberFormat(..., {style:"currency", currency})` and the currency's own fraction digits for parsing and display).
- An expense has: `title` (1-120), `amount_minor` (integer 1 to 100000000), `paid_by` (a member of the trip), `participants` (non-empty set of members who share it equally), `spent_on` (date, defaults to today, 2000-01-01..2100-12-31). Any member can add an expense with any member as payer (groups trust each other). The creator or the organizer can edit or delete it. Add form labels: "What was it for?", "Amount", "Paid by" (select), "Split between" (one checkbox per member, all checked by default), "Date"; button "Add expense".
- Equal split with deterministic remainder: share = floor(amount / n); the remainder minor units go one each to the first `remainder` participants ordered by member `created_at` then id. The client and the database tests must agree on this rule.
- Balances: for each member, paid minus owed (their shares), plus settlements they sent, minus settlements they received (a settlement from A to B of x means A paid B x: A's balance rises by x, B's falls by x).
- "Who owes whom": a minimal-transfer greedy settle-up over non-zero balances (largest creditor with largest debtor, repeat; ties broken by member order). Show as rows "Priya pays Maya $23.50" with a "Record payment" button that prefills a settlement. When everything is settled show "All settled up."
- Settlements: `from_member` pays `to_member` an amount (positive, 1..100000000, must be different members). Any member can record a settlement where they are the payer or the receiver; the organizer can record any. The creator or organizer can delete one.
- Each expense row: title, amount, "Paid by NAME", participant avatars (decorative) with sr-only names, date, Edit/Remove for allowed users with the same two-step remove confirm as the other cards. Show each person's current balance in a "Balances" list with colored avatar, positive in plain ink with the text "is owed", negative with "owes" (never colour alone).
- Caps: 300 expenses and 200 settlements per trip, 100 expenses per member.
- Live updates through the existing realtime hook, with the same DELETE leak guard (opaque `id` primary key and `trip_id` column on both new tables; add both to `DELETE_TABLES` and the filters in `src/lib/realtime.ts`; update `tests/rls/polls-hardening.test.ts` and `src/lib/realtime.test.ts` to expect them like plan 3 did).

## Data (migration `20261222000800_expenses.sql`)

- `alter table trips add column currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$')`.
- `expenses`: `id uuid pk default gen_random_uuid()`, `trip_id` fk cascade, `title`, `amount_minor bigint check (between 1 and 100000000)`, `paid_by uuid fk members cascade`, `participants uuid[] not null check (cardinality(participants) between 1 and 50)`, `spent_on date` with range check, `created_by uuid fk members cascade`, `created_at timestamptz default now()`. Index `(trip_id)`.
- `settlements`: `id`, `trip_id`, `from_member`, `to_member` (both fk members cascade, check different), `amount_minor` check range, `created_by`, `created_at`.
- RLS: members of the trip SELECT only; no client writes; both tables in the realtime publication like itinerary.
- Security definer functions (same hardening as itinerary: `search_path`, derive caller from `auth.uid()`, `authenticated` only, lock the trip row for cap checks, reject cancelled trips, reuse `clean_text`): `add_expense(p_trip, p_title, p_amount_minor, p_paid_by, p_participants uuid[], p_spent_on)` returns uuid (all participants and payer must be members of that trip, de-duplicate participants), `update_expense(p_expense, ...same fields)`, `delete_expense(p_expense)`, `add_settlement(p_trip, p_from, p_to, p_amount_minor)`, `delete_settlement(p_settlement)`, `set_trip_currency(p_trip, p_currency)` organizer only and only with no expenses or settlements.
- Trip reads: make sure the client can read `currency` (check how the trip row is loaded on the trip page and whether `trip_preview` needs it; it does not).

## Client

- `src/lib/money.ts` (pure, unit-tested first): `splitEqual(amountMinor, participantIdsOrdered)` returns a map id->share; `computeBalances(members, expenses, settlements)`; `settleUp(balances)` returns minimal transfers `{from,to,amountMinor}[]`; `parseAmount(text, currency)` returns minor units or null (accept "12", "12.5", "12.50", "1,234.50" with the locale of en-US, reject negatives, zero, more fraction digits than the currency allows, anything over the cap); `formatMoney(minor, currency)`. Property-style tests: balances always sum to zero; settleUp transfers zero out every balance; remainder distribution sums to the total; JPY has no fraction digits; participant order is deterministic.
- `src/lib/expensesApi.ts`: loaders and RPC wrappers like itineraryApi.
- `src/components/ExpensesCard.tsx`: as described, using the existing classes (`.panel .field .lbl .btn .btn-primary .btn-quiet .btn-small .btn-ghost .alert .chip`), `Avatar`, `travelerColor` by member index, display font for amounts and headings, tabular numerals for money (`.tnum`), no cards nested in cards, expense rows divided with rules. Wire into `DecideSection` after the itinerary (load with the other data, same realtime subscription and `knowsRow` coverage for the new ids). Accessibility names tests rely on: form labels above; each expense `data-testid="expense"`; buttons `Edit {title}`, `Remove {title}`, `Confirm removing {title}`, `Cancel removing {title}`; settle rows `data-testid="transfer"`; button `Record payment {from} to {to}`; text "All settled up."
- Friendly errors for the new database messages in `src/lib/friendlyError.ts`.

## Tests

1. `src/lib/money.test.ts` (unit, written first).
2. `tests/rls/expenses.test.ts`: non-member cannot read or write; anon cannot execute; participants must be trip members; add by any member; edit/delete only creator or organizer; caps; cancelled trip rejected; currency changes only by the organizer and only when empty; settlement rules (self-pay rejected, member can record only their own side); realtime guard parity (opaque id, trip_id, single publication entry); concurrent-add cap race.
3. `e2e/expenses.spec.ts`: organizer Maya and friend Leo; Maya adds "Dinner" 90.00 paid by Maya split between both; the balances list says Leo owes Maya and a transfer row "Leo pays Maya $45.00" appears; Leo sees it live; Leo records the payment and "All settled up." appears for both; Leo cannot remove Maya's expense but Maya can; a non-member sees no expense data; the currency select is organizer-only and disabled once an expense exists.

## Verification (all must pass before reporting done)

`npx supabase db reset` (only from `/Users/ctxdigital/TRAVELLA`; never touch the `howdya` stack), `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`, `npm run test:e2e` (nothing of yours may be listening on port 3000). Small commits on branch `plan-4-expenses`, each ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Do not merge. Never print or commit secrets.
