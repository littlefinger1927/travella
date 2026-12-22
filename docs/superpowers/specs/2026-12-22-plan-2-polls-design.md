# TRAVELLA Plan 2: Polls (Design)

Date: 2026-12-22
Status: Approved in conversation; refines section 4 and 5.4 of the phase 1 spec
(`2026-12-22-travella-phase1-design.md`).

## Purpose

Let a group decide together: when to go (dates) and what to do (places, activities, stays).
Solves the competitor gap "tools organize but do not help a group decide".

## Decisions

| Topic | Decision |
|---|---|
| Date decision | Both: a free-days grid first, then formal date options the group votes on |
| Grid window | The organizer sets a window (start day, end day) and a trip length in nights; the grid shows only that window |
| Free-day model | A day is free or not free. No "maybe" for days (YAGNI) |
| Who proposes | Any member can propose a date option or a place, activity or stay |
| Voting | Every member votes up, maybe or down, once per item, changeable until the trip is completed or cancelled |
| Confirming a place or activity | The organizer confirms or rejects (and may reopen). No automatic thresholds |
| Locking dates | The organizer locks a range chosen from the best overlaps or from a date option. This sets the trip's dates, marks it `locked` and closes the poll |
| Live updates | Supabase realtime refreshes the Decide area when anything changes |

## Data model (all reads through row-level security on trip membership)

- `date_polls`: one open poll per trip (`window_start`, `window_end` at most 366 days apart, `nights` 1 to 60, `status` open or closed).
- `date_availability`: `(poll_id, member_id, day)`; a row means "free".
- `date_options`: `(trip_id, start_date, end_date, created_by)`, unique per range, at most 12 per trip.
- `date_option_votes`: `(option_id, member_id, vote)`.
- `proposals`: `(trip_id, proposed_by, kind place|activity|stay, title 1-120, url http(s) only, note, status proposed|confirmed|rejected)`, at most 100 per trip.
- `proposal_votes`: `(proposal_id, member_id, vote, note)`.

All writes go through `security definer` functions, never direct table writes. Clients have `select` only. The caller's member row is derived from `auth.uid()`, so nobody can act as another member. Writes are refused when the trip is `completed` or `cancelled` ("this trip is closed"). Organizer-only: open and close poll, lock dates, decide proposals.

## Overlap logic

`bestFits` is a pure function. A trip of N nights occupies N+1 calendar days (arrive day to leave day). A member counts as free for a stretch only if free on every day of it. Stretches must lie fully inside the window. Ranking: most members free, then earliest start. Returns who is missing for each stretch.

## Screens

Trip home gains a **Decide** area with two cards.

- **Dates:** no poll: organizer sees the window form ("Find dates"); others see that the organizer has not started it. Open poll: month grid of tap-to-toggle days with a live count per day, a "best fits" list (each can become an option, organizer can lock it), date options with up/maybe/down voting and tally, organizer "Close poll". Locked: "Dates locked: ..." summary.
- **Places and activities:** propose form (type, what, optional link, optional note), list with tally, voters, optional reason with each vote, status badge; organizer Confirm, Reject, Reopen.

## Errors and edge cases

- A failed tap or vote reverts visibly and shows an error; no silent failures.
- Completed and cancelled trips are read-only (database-enforced, UI hides write controls).
- Members who joined after the poll opened simply have no free days yet.
- Links render only when they start with http or https (database also enforces it), with `rel="noopener noreferrer"`.

## Out of scope

Map and place search (plan 3 attaches confirmed proposals to itinerary days), push notifications, per-person budgets (plan 4), "maybe" days, organizer-configurable vote thresholds.
