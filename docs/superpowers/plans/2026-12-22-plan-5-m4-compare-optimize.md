# Plan 5, M4: Destination finder, plan comparison, budget optimizer

Branch: `plan-5-m4-compare-optimize` (from `main` at da835cf, which contains M1 to M3B).
Parent plan: `2026-12-22-plan-5-smart-planner.md`. Same style, privacy and verification rules as earlier milestones.

## Goal

Help a group that has not decided yet: find destinations that suit a flexible trip, compare up to three plans side by side, and, when plans are over budget, suggest concrete cuts the user can choose from. All of it is pure, deterministic TypeScript over the labelled sample data. No new tables, no network, no model calls. Every number stays a "Sample estimate, not a quote" in US dollars.

## What exists (reuse)

`src/lib/planner/`: `generatePlans`, `computeCosts`, `evaluateBudget`, `budgetTotalMinor`, `buildItinerary`, `DESTINATIONS` (6, each with `costTier`, `bestMonths`, `interests` scores, `region`), `activitiesFor`, `TripPlan`, `PlannerInput`, `parsePlan`, `dayEdit`. `/plan` page with `PlannerForm`, `PlanResults` (three plan cards, compare-before-apply patterns from M2B), `PlanParts`. Flights use `FlightBand` by departure region. Dietary and accessibility answers are never stored; filters needed again are asked at action time.

## Design

### 1. Destination finder (`src/lib/planner/finder.ts`, pure)
`findDestinations(input: FinderInput): FinderResult`. Input: budget (mode and amount), people, nights, departure region, interests, style, optional month 1..12, optional accessibility filters. For every destination return a row with:
- `fit`: "strong" | "possible" | "stretch" | "out of reach", from the cost of a default plan versus the budget. Show the words, never color alone.
- `travelMinor` (flights) and `onSiteMinor` (lodging, food, activities, transport, other, reserve) as two separate numbers, plus total and per person.
- `interestMatch`: which of the asked interests the destination covers, from `interests` scores.
- `season`: "good time", "off-peak", or `null` when no month was given. Only from `bestMonths`; the UI says "General guidance, not a forecast" and never invents weather or crowd data.
- `preliminary: true` on every row, and the UI labels results "Preliminary, based on sample data".
Sorting: fit, then interest match, then total. Ties broken by destination id so output is stable. Destinations with no eligible activities for the asked filters are listed last with the reason. Never invent a destination beyond the six, and say plainly that the sample set is small.

UI: a `/destinations` page (and links from the home page and `/plan` for "Pick for us" users). Form reuses the planner form field components where possible; results are a comparison list with the two cost numbers and a "Plan this destination" action that opens `/plan` prefilled (query string only carrying non-sensitive fields: destination id, nights, people, budget amount and mode, interests, style; never dietary or accessibility). Works with no account.

### 2. Plan comparison (`src/lib/planner/compare.ts`, pure)
`comparePlans(plans: TripPlan[]): Comparison` for 2 or 3 plans (refuse 0, 1 or more than 3 with a clear error value, never throw). Output rows: per-person and total cost; each of the seven categories; fits budget and the amount over or under; nights; number of paid activities; free-time days; number of free activities; destination and style. For each numeric row mark the lowest value (text marker like "Lowest", not only color) and the spread. A short plain-language "main differences" list (at most four lines, generated from templates, no model text). Currency mismatch is impossible (USD only), but assert it.
UI: `PlanCompare` component, a real table with row headers, usable at 390px (horizontal scroll inside the table region only, no page overflow), keyboard accessible. Entry points:
- `/plan` results: a "Compare" checkbox on each plan card, a sticky "Compare 2 or 3 plans" action once two are selected, max three with a friendly limit message.
- Trip page `PlansCard`: select up to three proposed plans (parsed with `parsePlan`; unreadable ones are not selectable) and open the same table. Votes tally per plan shown as a row when comparing inside a trip.
Comparison never applies anything; Apply stays in the existing flow.

### 3. Budget optimizer (`src/lib/planner/optimizer.ts`, pure)
`suggestSavings(input: PlannerInput, plan: TripPlan): Suggestion[]`. Only suggestions that really change the cost, each recomputed through `generatePlans`/`computeCosts` (never estimated by hand), each with: stable `id`, a plain title, what changes, `savingsMinor`, `newTotalMinor`, `newPerPersonMinor`, `fitsBudget` after, and what the group gives up. Candidate levers: step the style down; one fewer night (min 1); swap accommodation to a cheaper kind where allowed; drop the priciest paid activity; replace paid activities by free ones of the same interest where they exist; a leaner pacing variant. Never silently remove flights (`includeFlights` is the user's choice; offer "price this without flights" only as a clearly labelled suggestion that says flights are then on the group). Never touch the reserve category. Rank by savings, drop zero or negative ones, cap at 6, deterministic.
Rules from the brief: the user must select; nothing is applied automatically; show the effect (before and after totals and the budget gap) before applying. Selecting one or more suggestions combines them (recompute once from the combined input, do not add savings, because levers overlap) and shows a before/after panel; "Use this plan" replaces that plan card's content in the results (client state only) and the user can undo back to the original.
When every plan is over budget (for example 4 people with a 3,000 dollar total), show the optimizer prominently with a message that names the cheapest reachable total; if even the best combination cannot fit, say so honestly with the gap and suggest raising the budget or shortening the trip. Accessibility and dietary filters are not stored: the optimizer works only from the live form state on `/plan`; on a trip, optimizer is out of scope for this milestone (M6 integrates it).

### 4. Copy and labels
Sentence case, no all-caps labels, no lemon (lemon only means confirmed/locked). Every price area carries "Sample estimate, not a quote". "Preliminary" label on finder results. No provider names, no booking links, no fabricated availability, ratings or weather.

## Tests

- Pure (Vitest, thorough): finder (fit levels, travel vs on-site split sums to total, season only when month given and data exists, stable order, filters, tiny budget, one person, 50 people), compare (2 and 3 plans, refusals, lowest markers, category rows sum to total, differences text), optimizer (each lever recomputes through the real cost code, combined suggestions are not additive, never touches reserve, never removes flights silently, deterministic, all-over-budget case returns cheapest reachable total, impossible case reports the gap). Property-style checks that `savingsMinor === originalTotal - newTotal` always.
- Component/e2e (`e2e/compare-optimize.spec.ts`): finder to prefilled `/plan`; select two and then three plans and see the table; fourth refused; over-budget scenario shows optimizer, selecting a suggestion shows before/after, applying updates the card, undo restores; trip PlansCard compare with two proposed plans. Mobile viewport has no page-level horizontal overflow. Existing specs must keep passing.

## Verification (agent must run, all clean, real output)

`npx --no-install supabase db reset` from `/Users/ctxdigital/TRAVELLA` only (no new migration is expected; if you add one, justify it), `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`, Playwright e2e twice. Never touch the `howdya` Supabase stack. Look at finder, compare table and optimizer panel at 1280 and 390 widths and say plainly which views you could not look at. Commit only on this branch, small commits, trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; no push, no main.

## Out of scope

Provider links and booking (M5), My Trips, primary nav and trip tabs (M6), optimizer inside a trip, real prices or weather, more than the six sample destinations, saving finder results.
