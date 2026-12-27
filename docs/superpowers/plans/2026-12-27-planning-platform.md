# Planning platform brief: gap analysis and plan (2026-12-27)

Source: the owner's "Travella, AI Travel Planning Platform" brief (33 sections). This compares it with
the code on `main` at `e884c03` and orders what is left. Rules that still apply: no commit, push,
deploy or hosted database change without the owner's yes.

## What already exists

| Brief | State | Where |
| --- | --- | --- |
| §7 guided planner | Partial: 4 steps, USD, one departure place, fixed night count | `/plan`, `src/lib/planner` |
| §8 destination discovery | Partial: six sample destinations, explainable scoring | `/destinations`, `planner/finder.ts` |
| §11 activity explorer | Mostly there: sample catalog, save, suggest, add | `/explore` |
| §12 three proposals | Deterministic only, no AI | `planner/generate.ts` |
| §13 budget engine | There: minor units, estimates against expenses without double counting. No bookings | `lib/budget.ts` |
| §14 optimizer | Before a trip exists only | `planner/optimizer.ts` |
| §15 daily itinerary | Partial: day controls with preview. No time zones or opening hours | `planner/dayEdit.ts` |
| §18 decision room | There, including private limits. No flight or hotel votes | `DecisionRoom` |
| §20 comparison | There | `PlanCompare` |
| §21 interface | There: nav, six trip tabs, responsive | |
| §5.4, 5.5 Viator, GetYourGuide | Adapters written, never run against a live key | `lib/providers` |
| §26 reliability | Timeouts, retry, cache, rate limit for activity providers | `lib/providers` |

## Missing

§5.1 Gemini and §17 assistant; §5.2 and §9 flights (Travelpayouts); §5.3 and §10 hotels (Hotelbeds);
§5.6 Google Places; §5.7 weather; §16 visitor tips; §19 booking tracker; §14 optimizer inside a trip;
§23 one price status model; §25 the seven named demo scenarios; natural-language trip requests;
multiple departure cities, rooms, currencies other than USD in the planner.

## Order of work

The brief's milestones assume an empty repository. Here the order is by what completes the §29
journey without waiting on anyone, then by what needs a key.

1. **Booking tracker** (§19, journey step 18). No outside access.
2. **AI planning layer** (§5.1, §12, §27): provider interface, Gemini adapter, validation,
   deterministic fallback, off unless `AI_PLANNING_ENABLED=true` and a key is set.
3. **Price status model and provider registry** (§23, §5.8), then **flights** (Travelpayouts, historical
   prices only) and **hotels** (Hotelbeds evaluation), each demo first.
4. **Planner inputs** (§7): flexible dates, rooms, several departure cities; demo scenarios (§25).
5. **Optimizer inside a trip** (§14), **tips** (§16), **assistant** (§17), Places and weather.

## Needs the owner

| Thing | Why |
| --- | --- |
| Gemini API key | Live AI. Read the free-tier data terms first; free-tier requests can be used to improve Google's products. |
| Travelpayouts token | Flight price history. |
| Hotelbeds evaluation key and secret | Hotel testing. Production needs approval. |
| Viator affiliate key | Live activities. |
| Yes to a hosted database migration | Before any of the new tables reach the live site. |

## Booking tracker rules (milestone 1)

- Fields: category, provider, reference, link, date, amount (the whole booking, in the trip's one
  currency), status (`planned`, `selected`, `pending`, `booked`, `cancelled`), free-cancellation
  date, notes, person responsible.
- Any member adds; the person who added it or the organizer changes or removes it.
- Only `booked` counts towards the budget, as confirmed money.
- A booking may replace one planned cost, and may name the expense that paid for it. One amount
  counts, in this order: **expense, then booking, then estimate**.
- Opening a provider link never marks anything booked. No payment card details are asked for.

## Status

- [x] 1 Booking tracker (migration `20261227000000_bookings`, applied to the local database only)
- [ ] 2 AI planning layer. Done: "Describe your trip" on `/plan` (built-in reader, optional Gemini adapter, fixtures only). Not done: AI-written proposals, explanations, regeneration
- [ ] 3 Price model, flights, hotels
- [ ] 4 Planner inputs and demo scenarios
- [ ] 5 Optimizer in trip, tips, assistant, places, weather
  Done so far: an over-budget trip lists the optional planned costs that could be skipped (`src/lib/savings.ts`). It does not reprice flights, stays or food.

## Before this reaches the live site

1. Apply `20261227000000_bookings.sql` to the hosted database **first**. Pushing `main` deploys the code
   at once, and the trip page cannot load without the new table.
2. Then push.
3. If AI is ever turned on, say so on `/privacy` and read the Gemini terms notes in `docs/PROVIDERS.md`.
