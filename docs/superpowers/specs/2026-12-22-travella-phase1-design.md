# TRAVELLA Phase 1: Group Planning Core (Design)

Date: 2026-12-22
Status: Draft for review

## 1. Purpose

TRAVELLA is a website and app focused only on curating, planning and organising group trips. The long-term product has three phases:

1. **Group planning core** (this spec): an organizer invites a group, and the group decides, plans, budgets and pays together.
2. **Host marketplace** (later): hosts publish curated trips and travelers reserve seats.
3. **Booking and operations** (later): booking help, partner inventory, support.

Phase 1 is built marketplace-ready: every trip has a `visibility` field (`private` now, `published` in phase 2).

## 2. Problems solved (from the competitor review)

| Weakness in existing tools | Phase 1 answer |
|---|---|
| Collaboration or sharing paywalled or an afterthought | Group features are free and are the core |
| Offline maps and itinerary behind a paid plan | Offline itinerary, documents and map tiles for the trip area |
| Tools organize but do not help a group decide | Date availability polls and place/activity voting |
| No budgets, documents or day-by-day schedule | Shared budget, expense splitting, document vault, day-by-day itinerary |
| Picks lean toward popular places | The group (and later the host) curates; no review-volume ranking |
| Unclear mobile support | Responsive PWA, installable on iOS and Android |

Not solved in phase 1 (by design): booking, host-published trips, AI itinerary drafting, chat.

## 3. Decisions

| Topic | Decision |
|---|---|
| Platform | Responsive web app and PWA (native app is a later phase) |
| Invitee access | Join by link with just a display name; optional account later |
| Money | Track and split expenses, plus collect deposits through Stripe |
| Places and maps | Mapbox with OpenStreetMap-based search; users add their own notes |
| Stack | Next.js (App Router), Supabase (Postgres, realtime, storage, auth), Stripe Connect, Mapbox GL |

## 4. Architecture and data model

Everything lives in `/Users/ctxdigital/TRAVELLA/`.

Core units:

- **Trip**: organizer, `visibility` (`private` | `published`), dates, destination, status.
- **Member**: guest (display name plus secret device token) or linked account. A guest can later claim the trip into an account without losing history.
- **Poll**: date availability and place/activity voting. One vote per member per option (up, down, maybe, with optional note).
- **Itinerary**: days containing items (place, time, notes, proposer). Items are `proposed` until the organizer locks them or a vote passes the trip's threshold, then `confirmed`.
- **Ledger**: expenses with payer and split rule (even, by share, custom). Produces live settle-up ("Maya pays Leo $42").
- **Deposit**: a payment request per member, paid through Stripe. TRAVELLA stores state only: `requested`, `paid`, `refunded`.
- **Document**: per-trip uploaded file with a visibility setting. No document is required.

Access control: Postgres row-level security keyed on trip membership. A guest token can only touch its own trip. Invite links carry a revocable code the organizer can rotate.

Offline: a service worker caches the itinerary, documents and map tiles for the trip area. Edits made offline queue and sync on reconnect: last-write-wins on notes, merge-by-item on the itinerary.

## 5. Screens (mobile-first)

1. **Create trip**: name, rough destination, date range, group size. Produces an invite link and share sheet.
2. **Join**: open link, pick display name, land in the trip. No sign-up step.
3. **Trip home**: one timeline of what needs deciding, what is confirmed, what you owe, what is next.
4. **Polls**: date grid with best overlap highlighted; place voting with a "why" note.
5. **Itinerary**: day-by-day list beside a Mapbox map, drag to reorder, routes and travel times between stops.
6. **Money**: expenses, split rules, settle-up, deposit status per person.
7. **Documents**: per-trip file list with offline access.

Organizer controls: lock dates, confirm items, set deposit amounts, remove members, rotate the invite link.

## 6. Error handling

- **Offline**: visible "offline, changes will sync" badge; queued edits shown as pending.
- **Concurrent edits**: later edit wins; the other person sees a short "updated by <name>" notice, never a silent overwrite.
- **Payments**: Stripe is the source of truth. Webhooks update deposit state; the UI never shows "paid" until the webhook confirms it. Refunds follow the same path.
- **Lost guest token**: the organizer resends a join link that re-attaches the person to their existing name.

## 7. Testing

- Unit tests: expense split and settle-up math, vote and threshold logic.
- Integration tests: row-level security (a member cannot read another trip; a guest cannot act outside its trip).
- End-to-end (Playwright): create trip, join as guest, vote, pay a deposit in Stripe test mode, use the app offline.

## 8. Out of scope for phase 1

Host-published trips and seat sales, booking flights or hotels, native apps, in-app chat, AI itinerary drafting.

## 9. Risks

- **Deposits add payments scope early.** Stripe Connect onboarding for organizers, refunds and dispute handling must be designed before build. Mitigation: deposits ship as the last milestone of phase 1, behind the money tracking that works without them.
- **Offline sync conflicts.** Kept simple by the merge rules above; no CRDTs.
- **Map tile caching limits.** Cache only the trip's area at set zoom levels, within Mapbox terms.
