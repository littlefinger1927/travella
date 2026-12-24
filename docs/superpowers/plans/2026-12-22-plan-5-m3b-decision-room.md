# Plan 5, M3B: Group decision room

Branch: `plan-5-m3b-decision-room` (from `main` at 216b512, which contains M1, M2A, M2B, M3A).
Parent plan: `2026-12-22-plan-5-smart-planner.md`. Style, RLS model and verification rules are the same as M1 to M3A.

## Goal

One place on the trip page where the group decides: activities, destinations and itinerary plans can be voted Interested / Maybe / Skip by every member, and the organizer finalizes. Nothing is final until the organizer says so.

## What exists (reuse, do not rebuild)

- `proposals` (kind place|activity|stay; status proposed|confirmed|rejected), `proposal_votes` (up|maybe|down), RPCs `propose_place`, `vote_proposal`, `decide_proposal(p_proposal, p_status)` (organizer only), `delete_proposal`. Tally helpers in `src/lib/tally.ts`; UI in `VoteButtons.tsx`, `VoteSummary.tsx`, `PlacesCard.tsx`, `DecideSection.tsx`; data in `src/lib/decide.ts`.
- `plan_proposals` (status proposed|applied|dismissed) with `apply_plan_proposal` (organizer only) from M2A, shown in `PlansCard.tsx`.
- M3A: `suggest_activity` creates a `proposals` row of kind activity with `activity_id`.
- Realtime: every new table goes into the publication, `DELETE_TABLES` and the filters in `src/lib/realtime.ts`.

## Design

### 1. Labels (UI only)
Storage stays `up | maybe | down`. On every voting surface, including the existing places/activities card, show **Interested / Maybe / Skip**. `VoteButtons` and `VoteSummary` take the new labels (single source of truth, e.g. `VOTE_LABEL` in `tally.ts`). Update existing tests and e2e text that assert "Up"/"Down". Accessible names: "Vote interested on <subject>". Status never by color alone (keep the icons). No lemon.

### 2. Votes on itinerary plans
New table `plan_proposal_votes (id, trip_id, plan_proposal_id, member_id, vote, updated_at)`, unique (plan_proposal_id, member_id), opaque `id` plus `trip_id` for the realtime delete guard, RLS select for members, no direct writes. RPC `vote_plan_proposal(p_plan uuid, p_vote text)`: member only, trip must be open, plan must be `proposed` (not applied or dismissed), upsert. Dismissing or purging a plan removes its votes (cascade). Show the tally and voter discs under each plan in `PlansCard`, and let every member vote on it. The organizer's existing "Apply" stays the finalization; show the tally next to it so they can see the room's view first. Applied plans show their final tally read-only.

### 3. Destination votes
Add `'destination'` to `proposals.kind` and a nullable `destination_id text` (one of the six sample destinations; check constraint against a small `destination_catalog` list or an in-SQL array, same parity-test approach as `activity_catalog`). RPC `suggest_destination(p_trip uuid, p_destination_id text)`: member only, open trip, title taken from the server (never from the client), unique per trip, counts toward the existing 30-open cap. Destinations use the existing `vote_proposal` and `decide_proposal`. On `/explore` or in the Votes panel, a "Suggest as a destination" action for members. No flights or prices here; destination cards show the catalog name and the "Sample estimate, not a quote" wording only where a price appears.

### 4. Finalize
Organizer finalizes with the existing `decide_proposal` (confirmed or rejected) for activities, places, stays and destinations, and with `apply_plan_proposal` for plans. After a destination is confirmed, other destination proposals stay votable but the confirmed one is marked "Chosen" (text, not only color). Members cannot finalize. A confirmed activity that came from Explore keeps its existing "Add to trip" path (M3A); do not auto-add anything or touch the budget in this milestone.

### 5. The Votes panel
A `DecisionRoom` component on the trip page (new section near Places and Plans; the tabbed layout comes in M6, so build it as a self-contained section that can become a tab). It shows, grouped by kind, open items sorted by Interested count then recency, with: title, who suggested it, the vote buttons (current member's vote pressed), `VoteSummary`, and for organizers Confirm and Reject buttons. Empty state explains how to suggest something with a link to `/explore` and `/plan`. Confirmed and rejected items collapse into a "Decided" list. It must work for a guest who only entered a name. No private data: never show anyone's spend limits or preferences here.

### 6. Rules
- Votes are visible to members (existing behavior). Changing a vote is allowed until the item is decided; after that the RPC refuses with a friendly message (add to `friendlyError.ts`). Verify what `vote_proposal` does today for decided proposals and keep or tighten consistently, with a test either way.
- Closed or archived trips refuse votes (`require_open_trip`).
- Non-members and anonymous callers without membership are refused everywhere.
- Caps: reuse the 30 open proposals per trip; plan votes are bounded by members times plans.

## Tests

- Pure: vote labels, any new sort/group helper (`src/lib/decisionRoom.ts` with tests).
- RLS/DB (`tests/rls/decision-room.test.ts`): `vote_plan_proposal` member vs non-member, applied/dismissed plan refused, upsert changes vote, cascade on dismiss; `suggest_destination` member only, server-derived title, duplicate refused, unknown destination refused, cap; finalize permissions for member vs organizer; decided items refuse vote changes; closed trip refuses; add the new table to the catalog tests in `tests/rls/polls-hardening.test.ts` and `src/lib/realtime.test.ts`; destination catalog parity test.
- e2e (`e2e/decision-room.spec.ts`): organizer and a second member (separate context) both vote on an activity suggested from Explore and on a plan; the organizer confirms; the member sees the decided state and cannot finalize. Update any existing specs that assert the old labels.

## Verification (agent must run, all clean)

`supabase db reset` from `/Users/ctxdigital/TRAVELLA` only, `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`, e2e twice. Never touch the `howdya` Supabase stack. View the Votes panel at desktop and mobile widths as organizer and as a member, and report anything you could not view. No commits to `main`, no push.

## Out of scope

Destination finder and comparison (M4), budget optimizer (M4), provider links (M5), tabs and My Trips (M6), notifications, vote deadlines, weighted votes.
