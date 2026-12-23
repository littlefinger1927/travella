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
