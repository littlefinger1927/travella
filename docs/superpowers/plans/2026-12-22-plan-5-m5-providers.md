# Plan 5, M5: Provider adapters and booking links

Branch: `plan-5-m5-providers` (from `main` at efd6e21, which contains M1 to M4).
Parent plan: `2026-12-22-plan-5-smart-planner.md`. Same style and verification rules as earlier milestones.

## Goal

An `ActivityProvider` interface with GetYourGuide and Viator adapters. With no credentials the app behaves exactly as it does today (sample catalog only) and says so honestly. With credentials, Explore can show live provider results with attribution, last-updated time and a link out to the provider. No booking, no payment, no inventory we made up.

## Hard rules

1. **No fabricated inventory.** Never generate, cache-seed or hard-code provider activities, prices, ratings, availability or links in app code. Test fixtures live under `tests/fixtures/providers/` only, are clearly labelled fixtures, and are never imported by app code.
2. **Credentials are server-side only.** Read from `process.env` inside server code (route handlers or server-only modules marked `import "server-only"` if the package is available, otherwise a runtime guard). Never `NEXT_PUBLIC_`, never sent to the client, never logged, never in error messages or responses. `.env.example` lists the variable names with empty values. Never read or print `.env.local`.
3. **Graceful degradation.** Each adapter returns a discriminated result: `ok`, `not_configured`, `rate_limited`, `unavailable` (timeout, network, 5xx), `bad_response` (failed schema validation). The UI maps these to plain sentences and keeps the sample catalog fully working in every case. Hard timeout (6 seconds) and no retries that could multiply quota use (at most one retry on a network error for GETs).
4. **Provider data is untrusted.** Validate every response field with a strict mapper (types, lengths, URL scheme https only and host allow-listed per provider, price integer minor units, currency kept as returned). Drop items that fail validation instead of repairing them. Strip HTML. Provider text is rendered as plain text only.
5. **Prices from providers are labelled** `Price from <provider>, as of <time>`; never "sample". Sample prices stay "Sample estimate, not a quote". Never mix the two in one total without labelling. Provider currency may not be USD: show it as returned and do not convert (no exchange rates in this milestone), and do not feed it into trip budgets.
6. **Attribution and links.** Show the provider name, a "View on <provider>" link opening in a new tab with `rel="noopener noreferrer sponsored"`, and the last-updated time. Booking links appear only when the provider returned one. No affiliate id, partner tracking parameter or redirect is invented: use only what the provider's API returns or an env-configured partner id the owner supplies (`GETYOURGUIDE_PARTNER_ID`, `VIATOR_PARTNER_ID`, appended only if set and only per the provider's documented parameter; if you cannot confirm the documented parameter from the provider's public docs, do not append anything and say so in the report).
7. **No booking, no payment, no availability promises.** Availability only if the provider API returns it, shown as "reported by <provider>, check on their site".
8. **Abuse and quota safety.** The server route validates inputs (destination must be one of the six known destination ids plus optional category and free-text query, length-capped, no control characters), applies a small in-memory per-client rate limit and a short in-memory cache (for example 10 minutes keyed by provider, destination, category, query) to protect the partner quota, and never forwards arbitrary client URLs. State plainly in docs that in-memory limits are per server instance and that production needs a shared limiter.

## Design

### Interface (`src/lib/providers/types.ts`, pure types)
```ts
type ProviderId = "getyourguide" | "viator";
type ProviderActivity = {
  provider: ProviderId; externalId: string; title: string; summary: string | null;
  destinationId: string; category: Interest | null; durationMinutes: number | null;
  price: { minor: number; currency: string; unit: PricingUnit | "unknown" } | null;
  rating: { value: number; count: number } | null;
  imageUrl: string | null; imageCredit: string | null; bookingUrl: string | null;
  freeCancellation: boolean | null; fetchedAt: string; // ISO
};
interface ActivityProvider {
  id: ProviderId; label: string;
  isConfigured(env): boolean;
  search(query: ProviderQuery, ctx: { fetch; env; now }): Promise<ProviderResult<ProviderActivity[]>>;
  details?(externalId: string, ctx): Promise<ProviderResult<ProviderActivity>>;
}
```
Adapters take `fetch`, `env` and `now` by injection so they are testable without network.

### Adapters (`src/lib/providers/getyourguide.ts`, `viator.ts`)
Implement against each provider's public partner API documentation. You may read the public documentation with web tools to get endpoint, authentication header and response shape right; record the doc URLs and the date you read them in `docs/PROVIDERS.md`. You cannot test against the live APIs (no credentials), so: keep the HTTP layer thin and separate from the pure response mapper, cover the mapper with fixtures shaped like the documented responses, and state clearly in code comments and the report that these adapters are NOT verified against the live API. Destination ids map to provider location identifiers only through a small explicit table; if a provider location id cannot be confirmed from public docs, leave that destination unmapped for that provider (search returns `ok` with zero items and a reason, never a guess).

### Registry and route
`src/lib/providers/index.ts`: `getProviders(env)`, `searchAll(query, ctx)` (runs configured adapters in parallel, each isolated: one failure never hides the other), and a pure `describeStatus` that turns results into UI sentences. Route handler `src/app/api/providers/search/route.ts` (GET, dynamic, `no-store` for errors, short `private` cache header allowed on success): validates, rate-limits, calls `searchAll`, returns only `ProviderActivity` objects plus per-provider status. Check the Next 16 docs for route handler and caching rules under `cacheComponents`.

### UI
- `/explore`: below the sample results, a "From booking partners" region. With nothing configured it shows one calm sentence ("No booking partners are connected, so you are seeing sample activities only") and does not call the route. With providers configured and a destination chosen it fetches client-side (after the page is interactive, never blocking the sample list), shows loading, empty, partial-failure and error states, and cards that clearly differ from sample cards: provider name, price label with "from", rating when returned, image with credit, last updated, "View on <provider>" link. Provider cards have no "Add to trip" in this milestone (the server must be the price truth for trips; adding provider activities to a trip is follow-up work). A "Suggest" action is also out of scope.
- `BookingLinks` component for the trip page, placed under the confirmed activities in `PlacesCard`/`DecisionRoom` context: for each confirmed activity proposal that has `activity_id`, show a link only if a provider link is known for it; otherwise nothing is shown except one line "Booking links appear here when a booking partner is connected". No search-URL guessing, no invented links. (The Bookings tab itself arrives in M6; build this as a self-contained component.)
- Attribution text per provider component, sentence case, no lemon, no all-caps.

### Docs
`docs/PROVIDERS.md`: how to apply for partner access to each provider (what they require, links to their partner pages, typical lead times stated as unknown if you cannot confirm), exact env var names, how to verify a key works locally without committing it, what degrades without keys, known limitations (unverified adapters, per-instance limiter, no currency conversion, no add-to-trip for provider items, provider terms such as caching and image usage that the owner must read). Add the variable names to `.env.example` (empty values) and mention them in `docs/DEPLOY-NOTES.md`.

## Tests

- Pure (Vitest): mappers for each provider (valid fixture, missing optional fields, hostile fields: non-https and off-allow-list URLs dropped, HTML stripped, oversized strings, negative or float prices, bad currency codes, huge arrays truncated), result classification (401/403 means `not_configured` or `bad_credentials` without echoing the key, 429, 5xx, timeout, invalid JSON), `isConfigured` for each env combination, registry isolation (one adapter throws, the other still returns), `describeStatus` sentences, input validator for the route, rate limiter and cache (injectable clock), a test that no key value ever appears in any returned object or thrown message, and a static test that no file under `src/` outside `tests/` imports from `tests/fixtures`.
- Route test: with no env the route returns not-configured for both and makes zero fetch calls.
- e2e (`e2e/providers.spec.ts`): with no credentials in the e2e environment, Explore shows the "No booking partners are connected" sentence, sample results are intact, and no request to `/api/providers/search` is made; with the route stubbed in Playwright (`page.route`) to return fixture-shaped data, provider cards render with attribution, link attributes, "from" price label, and a partial-failure message when one provider errors. Existing specs must keep passing.

## Verification (agent must run, all clean, real output)

`npx --no-install supabase db reset` from `/Users/ctxdigital/TRAVELLA` only (no new migration expected), `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`, Playwright e2e twice. Grep the final build output and `git diff main` to confirm no secret-looking values and no `NEXT_PUBLIC_` provider keys. Never touch the `howdya` Supabase stack. View Explore (no providers, stubbed providers, partial failure) at 1280 and 390 widths and say which views you could not look at. Commit only on this branch, small commits, trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; no push, no main.

## Out of scope

Real credentials or live API verification, adding or suggesting provider activities in a trip, currency conversion, booking or payment, a provider cache table, My Trips, primary nav and trip tabs (M6), hotels and flights providers.
