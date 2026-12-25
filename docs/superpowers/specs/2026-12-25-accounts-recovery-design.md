# Accounts and trip recovery: design

Date: 2026-12-25. Status: design approved in conversation; this written spec awaits review.

## Goal

A trip survives a cleared browser or a new device. Accounts are optional: guests keep working exactly as today.

## Decisions

- Sign-in is an email address plus a 6-digit code. No passwords, no social sign-in.
- Signing in on a device with guest trips moves those trips into the account.
- The milestone also includes trip settings, delete trip, leave trip, delete account and a privacy page.
- When an organizer deletes their account, the trip passes to another member.

## Out of scope

Google or Apple sign-in, passwords, changing the account's email, notifications, a terms page, manual organizer transfer, removing another member, choosing an email sending service (a deploy step).

## Approach

Use Supabase Auth and upgrade the guest in place: adding an email keeps the same user id, so no data moves. Data moves only when the email already has an account. Rejected: linking several auth users to one account (every access rule changes) and a custom login system.

## Parts

1. **Sign-in and trip recovery.** `/account`, the two sign-in paths, the transfer, sign out, local auth config.
2. **Settings, leaving, deletion, privacy.** Departed members, trip settings, delete trip, leave trip, delete account, `/privacy`.

Each part gets its own implementation plan and is usable on its own.

## Sign-in

`/account` is linked from the header ("Sign in", or "Account" once signed in). Signed in, it shows the email and a Sign out button.

**New email** (the person is a guest, or has no session):

1. Start a guest session if there is none (`ensureGuestSession`).
2. `updateUser({ email })` sends a code.
3. `verifyOtp({ type: "email_change" })`. The same user is now permanent.

**Existing email** (step 2 fails with `email_exists`):

1. If the guest has trips, call `create_guest_transfer()` and keep the returned secret in `localStorage`.
2. `signInWithOtp({ email, options: { shouldCreateUser: false } })`, then `verifyOtp({ type: "email" })`.
3. Call `claim_guest_transfer(secret)`, then drop the secret.

The screen is the same for both paths. If the claim fails, the secret stays stored and `/account` and My Trips retry it, with a visible note. Both auth calls pass the Turnstile token when a site key is configured.

Sign out clears the session. The next action that needs one starts a new guest.

The sign-in logic lives in `src/lib/account.ts`; the page only renders its states (enter email, enter code, signed in, errors). Errors shown in plain words: wrong or expired code, too many attempts, email could not be sent, offline.

## Transfer

New table `guest_transfers` (hash of the secret, guest user id, expiry one hour). No client access.

- `create_guest_transfer()`: anonymous callers only. Replaces any earlier ticket for that guest and returns a random secret.
- `claim_guest_transfer(secret)`: permanent (non-anonymous) callers only. Single use. Runs in one transaction, then deletes the guest user.

For each trip the guest is in:

- **Account not in the trip:** the member row's `user_id` becomes the account.
- **Account already in the trip:** the account's row survives. Every reference to the guest row moves to it: date options, availability and votes, proposals and votes, plan votes, itinerary items, expenses (payer, creator, participants), settlements, budget items, trip preferences, plan proposals, spend limit and its change history. Where both rows have a vote, availability entry or spending limit, the account's wins. A participant list that held both holds the account once. A settlement between the two is deleted. The survivor is organizer if either row was, and stays or becomes current if either was current.

`trips.organizer_id` follows the member who holds the organizer role.

## Departed members

Member rows with shared history are never deleted.

- `members.left_at` (nullable timestamp) marks someone who left or deleted their account.
- `members.user_id` becomes nullable, with `on delete set null`.
- `is_trip_member`, `is_trip_organizer`, `member_of` and `trip_preview` count only rows with `left_at` empty, so a departed person loses access.
- Departed members stay readable to the group, shown with "(left)". They are left out of member counts, new expense splits and budget guidance. Existing expenses and settlements that include them keep working, and a settlement with them can still be recorded.
- My Trips, the home link and Explore ignore departed rows.
- `join_trip` by someone with a departed row restores that row.

## Trip settings

Organizer only, on Overview: name, destination, start date, end date, group size. Uses the existing column update grant and its policy; the database checks stay as they are.

## Leaving and deleting

- `leave_trip(trip)`: members only. The organizer deletes the trip instead. Sets `left_at` and removes that person's votes, availability and spending limit. Expenses, settlements, itinerary items and suggestions stay. The confirmation says so, and shows any unsettled balance without blocking.
- `delete_trip(trip)`: organizer only, any status. Confirmation requires typing the trip name.
- `delete_my_account()`: works for accounts and guests. For each organized trip, hand the organizer role to the longest-standing current member that has a user; if there is none, delete the trip. Then for every remaining membership: do what leaving does, rename the member to "Former member" and clear `user_id`. Finally delete the auth user. The browser then signs out. Confirmation requires typing "delete".

All three are `security definer` functions that take the caller from `auth.uid()`, like every other write.

## Privacy page

`/privacy`, plain language: what is stored (email, names typed into trips, trip content, private spending limits), what is not (passwords, payment details, dietary and accessibility answers), who processes it (the database host, Cloudflare for the captcha, the email sender), and how to delete it. Linked from `/account` and the landing page. The owner should check it before going public; it is not legal advice.

## Configuration

Local (`supabase/config.jsonc`):

- `auth.email.enable_confirmations: true`. Without it an address could be claimed with no proof of ownership.
- Code-showing templates (`{{ .Token }}`) for the sign-in and email-change emails.
- A higher `email_sent` rate limit for tests.

Hosted, added to `docs/DEPLOY-NOTES.md`: the same confirmation setting and templates, and an SMTP provider (the built-in sender is only suitable for testing).

## Testing

- **Database (Vitest, `tests/rls/`):** transfer in both shapes, including every conflict rule; a ticket that is expired, reused, or claimed by a guest or a third account; a departed member's lost access; rejoin; leave, delete trip and account deletion with handover; other users cannot call any of these on trips that are not theirs.
- **Unit (Vitest):** the sign-in state machine and its error messages.
- **Browser (Playwright):** new-email sign-up reading the code from the local test inbox; guest on a second browser context signs in and sees both sets of trips; sign out; settings; leave; delete trip; delete account; axe and 390px checks for the new screens.

## Risks

- `/account` reveals whether an email has an account, because the two paths differ on the server. Accepted; rate limits and the captcha apply.
- On a shared device, signing in takes that browser's guest trips into your account. Chosen over an extra prompt.
- Merging an expense that was split between both entries raises the other participants' shares.
- A merge can also move a one-unit rounding remainder between other people on an expense the guest shared, because the remainder follows member order.
