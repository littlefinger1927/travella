# Deploy notes

Things the project owner must do on the hosted services. Nothing here belongs in the repo: never commit keys or secrets.

## CAPTCHA on guest sign-ins (Cloudflare Turnstile)

Anyone can otherwise create unlimited anonymous accounts. The app supports an optional Turnstile challenge:

- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` **unset or empty**: no captcha, exactly as in local dev and e2e.
- **Set**: `ensureGuestSession` (`src/lib/session.ts`) loads Cloudflare's script lazily, renders an invisible/managed widget off screen, and sends the token to Supabase with `signInAnonymously({ options: { captchaToken } })`. If no token arrives within about 20 seconds, or Cloudflare cannot be reached, people see a friendly error instead of a hang.

What to do (in this order, so sign-ins never break in between):

1. In the Cloudflare dashboard go to **Turnstile > Add widget**. Add your production hostname(s), pick widget mode **Managed**, and create it. You get a **site key** (public) and a **secret key** (private).
2. In Supabase (hosted project) go to **Authentication > Attack Protection**, enable **Captcha protection**, choose **Cloudflare Turnstile**, and paste the **secret key**. Save.
3. In your host's environment settings (for example Vercel > Project > Settings > Environment Variables) set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` to the **site key**, then redeploy (it is inlined at build time).

Important: once step 2 is on, Supabase rejects guest sign-ins that carry no token, so deploy the site key (step 3) right after. Never put the secret key in the repo or in a `NEXT_PUBLIC_` variable.

### Why `supabase/config.jsonc` has the captcha block commented out

We tried enabling it with `"secret": "env(SUPABASE_AUTH_CAPTCHA_SECRET)"`. `npx supabase start` still works with that variable unset, but the local auth server then enforces captcha with no secret, and every guest sign-in fails with `captcha protection: request disallowed (no captcha_token found)`. That would break local dev, `tests/rls` and the e2e suite, so the block stays commented out and captcha is configured on the hosted project only. To try it locally, uncomment the block, export `SUPABASE_AUTH_CAPTCHA_SECRET` (Cloudflare publishes test keys: secret `1x0000000000000000000000000000000AA` always passes, with site key `1x00000000000000000000AA`), run `npx supabase stop && npx supabase start`, and set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` in `.env.local`. Revert afterwards.

## Purging stale guest accounts (pg_cron)

Guest sessions that never created or joined a trip stay in `auth.users` forever. The migration `20261222000900_purge_stale_guests.sql` adds `public.purge_stale_anonymous_users(p_older_than interval default '2 days')`. It deletes anonymous users older than that who have **no** row in `public.members`, and returns how many it deleted. People who created or joined a trip are never touched. It cannot be called through the API (only `postgres` and the service role can run it).

To run it daily on the hosted project:

1. In the Supabase dashboard go to **Database > Extensions**, search for `pg_cron` and enable it. It is off by default; scheduling fails until it is on.
2. Open the **SQL editor** and run:

   ```sql
   select cron.schedule(
     'purge-stale-guests',
     '17 3 * * *',  -- every day at 03:17 UTC
     $$ select public.purge_stale_anonymous_users(interval '2 days') $$
   );
   ```

3. Check it with `select * from cron.job;` and, after the first run, `select * from cron.job_run_details order by start_time desc limit 5;`.

To stop it: `select cron.unschedule('purge-stale-guests');`. Locally there is no schedule; call `select public.purge_stale_anonymous_users();` as `postgres` if you want to try it. A guest who is purged simply gets a new guest session next time (their old session token stops working).

## Residual risk: private spending limits (budget guidance)

Members can keep a comfortable spending limit private. The group only sees `budget_guidance`: a
count of responders and, once at least 5 members have responded and at least 3 of them are not
sharing, one typical value (the median rounded to one significant figure). Changing or clearing a
limit is limited to 5 times per trip per 24 hours.

Anyone with the invite link can join as a guest. An attacker who adds many guest accounts and sets
limits from them can still narrow a non-sharer's value down to the rounding band by watching how the
typical value moves. The mitigations are the coarse rounding, the 5-responder and 3-private
thresholds, and the change rate limit. An organizer-approval step for new members (a future change)
would close this fully.

## Booking partners (GetYourGuide, Viator)

Optional. With none of these set, Explore shows sample activities only and says so. Details, how to apply and how to check a key: `docs/PROVIDERS.md`.

- `GETYOURGUIDE_API_TOKEN`, `VIATOR_API_KEY`: server-side only. Never prefix them with `NEXT_PUBLIC_`. Set them in your host's environment settings, not in the repo.
- `VIATOR_USE_SANDBOX=true`: use Viator's sandbox (leave unset in production).
- `TRUSTED_PROXY_HOPS`: the number of trusted proxies in front of the app (for example `1` behind one load balancer that appends the client address). Left at 0, the search route ignores `X-Forwarded-For` and treats every caller as unknown: they share a strict bucket for real provider calls (and the app logs one warning in production when a partner is configured). Never set it higher than the real number of proxies: a caller could then choose their own bucket.
- The search route's rate limiter and cache live in one server instance's memory. With several instances or serverless, each has its own, so use a shared limiter (for example Redis or your host's firewall rate limits) in production.

## Email sign-in

On the hosted Supabase project:

1. **Authentication > Providers > Email**: enabled, with **Confirm email** on. Without it someone could claim another person's address. In the same panel set **Email OTP length** to `6` (the app only accepts 6 digits) and **Email OTP expiration** to `3600` seconds.
2. **Authentication > Email Templates**: put `supabase/templates/sign_in_code.html` in "Magic Link" and `change_email_code.html` in "Change Email Address", so the mail shows the code.
3. **Project Settings > Authentication > SMTP**: add your own email sender. The built-in one only suits testing and will not reach most people.
4. **Authentication > Rate Limits**: check the email limit suits your traffic. The raised values in `supabase/config.jsonc` are for local tests only.

Supabase also keeps a minimum interval between emails to the same person, about 60 seconds on a hosted project (1 second in `supabase/config.jsonc`, for tests). Someone who taps "Resend code" sooner is told to wait a minute, and the code they already have keeps working.

## Privacy and deletion

- Before going public, read `/privacy`, add a contact address for privacy requests (the page has none), and have it checked. It is not legal advice.
- Apply the three `20261225000200` to `20261225000400` migrations with the others (departed members, leaving and deletion, transfer of left trips).
- **Do not delete users from the Supabase dashboard or the admin API** as a way of handling a deletion request. Deleting an organizer's user that way deletes their whole trips, for everyone, with no handover: `trips.organizer_id` cascades. Only `delete_my_account` (the "Delete my data" button) passes a trip on first. Deleting a non-organizer that way only marks them departed, and leaves their name.
- The auth audit log (`auth.audit_log_entries`) keeps entries with the person's email after their account is deleted, and nothing here removes them. `/privacy` says so. Check the hosted project's audit log storage and retention settings, and purge old entries if you promise full erasure.
- Names written into text are not rewritten on deletion, for example the "saved by <name>" note on itinerary and budget items taken from a saved plan.
