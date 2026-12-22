# TRAVELLA

Group-trip planning web app: one person creates a trip, shares an invite link, and friends join with just a name.
Built with Next.js 16, Supabase (Postgres, RLS, anonymous auth), Tailwind, Vitest and Playwright.

- Design spec: [docs/superpowers/specs/2026-12-22-travella-phase1-design.md](docs/superpowers/specs/2026-12-22-travella-phase1-design.md)
- Plan 1 (foundation, trips and join): [docs/superpowers/plans/2026-12-22-plan-1-foundation-trips-and-join.md](docs/superpowers/plans/2026-12-22-plan-1-foundation-trips-and-join.md)

## Prerequisites

- Node.js 20+ and npm
- Docker (running), used by the local Supabase stack

## Setup

1. Install dependencies: `npm install`
2. Start the local Supabase stack: `npx supabase start`
   This repo uses its own ports (API 55321, DB 55322, Studio 55323, ... up to 55329, see `supabase/config.jsonc`),
   so it can run next to other Supabase projects. Migrations in `supabase/migrations` are applied on start;
   `npx supabase db reset` rebuilds the database from scratch.
3. Create `.env.local` from the stack's values:
   `npx supabase status -o env` prints them. Copy the API URL and anon key into `.env.local` as
   `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (see `.env.example`). Never commit `.env.local`.
4. Run the app: `npm run dev`, then open http://localhost:3000

## Tests

- `npm test`: unit tests and database row-level-security tests (Vitest). Needs the local Supabase stack running.
  `tests/rls/default-privileges.test.ts` runs SQL through the Docker container `supabase_db_travella`
  (override with `TRAVELLA_DB_CONTAINER`) and is skipped if that container is not available.
- `npm run test:e2e`: Playwright end-to-end tests. They start `npm run dev` on port 3000 (or reuse a running server when not in CI).
- `npm run lint`, `npx tsc --noEmit` and `npm run build` should also pass.

## Before production

- Add CAPTCHA (for example Turnstile) to anonymous sign-ins so guest accounts cannot be mass-created.
- Purge stale anonymous users on a schedule.
- Set a real `site_url` (and redirect URLs) in the Supabase auth config.
- Turn on email confirmations when account upgrade (guest to real account) ships.
- Raise the minimum password length for real accounts.
