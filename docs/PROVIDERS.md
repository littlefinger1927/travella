# Booking partners (GetYourGuide and Viator)

Status: **the adapters are NOT verified against the live APIs.** This project has no partner credentials. They were written from the providers' public documentation (read on 2026-12-24) and are tested only against hand-written fixtures shaped like the documented responses (`tests/fixtures/providers/`). Before relying on them, run each with a real key and compare the output with the provider's site.

## What it does

- `/explore` has a "From booking partners" region below the sample results. With no partner configured it says "No booking partners are connected, so you are seeing sample activities only." and calls only `/api/providers/status` (names and a yes/no, never a key).
- With a partner configured and a destination chosen, it calls `/api/providers/search?destination=<id>&q=<words>`. The server validates input (one of the six known destination ids, optional known category, optional text up to 60 characters, no control characters), rate limits, caches ok results for 10 minutes, calls each configured partner in parallel (6 second timeout, one retry only for a network error on a GET), validates every field, and returns only our own `ProviderActivity` objects plus a status per partner.
- Provider items show: partner name, "from" price in the currency the partner returned (never converted), "Price from <partner>, as of <time>", rating when returned, image with credit when allowed, and a "View on <partner>" link (new tab, `rel="noopener noreferrer sponsored"`) only when the partner returned one.
- `BookingLinks` (trip page, under the places list) shows a link only when a partner link is known for a confirmed activity. Nothing stores such links yet, so today it shows "Booking links appear here when a booking partner is connected."

## Environment variables (server-side only)

| Name | Purpose |
| --- | --- |
| `GETYOURGUIDE_API_TOKEN` | Sent as the `X-ACCESS-TOKEN` header. |
| `VIATOR_API_KEY` | Sent as the `exp-api-key` header. |
| `VIATOR_USE_SANDBOX` | `true` uses `api.sandbox.viator.com`. Viator's docs say all testing must be in sandbox. Links from the sandbox are not on the link allow-list, so they are dropped. |
| `TRUSTED_PROXY_HOPS` | Trusted proxies in front of the app, for rate limiting. 0 or empty ignores `X-Forwarded-For` (every caller is "unknown": a shared strict bucket). N takes the entry N from the right; it must be a valid IP address. |

There is no partner-id variable: see "Affiliate tracking" below. Never use `NEXT_PUBLIC_` for any of these.

## What the owner must do to get access

1. **GetYourGuide**: apply through the Partner Programme at https://partner.getyourguide.com/ . Their API reference is https://code.getyourguide.com/partner-api-spec/ and says access is secured by an API access token. How long approval takes and what they require (traffic, a live site) is not stated in the public docs I could read: unknown. Once approved you receive a token; put it in `GETYOURGUIDE_API_TOKEN`.
2. **Viator**: apply as an Affiliate partner via https://partnerresources.viator.com/travel-commerce/affiliate/ . Their API docs (https://docs.viator.com/partner-api/technical/) say the key comes from your Viator business development account manager, and that Basic-access affiliates can use `/products/search` and `/search/freetext`-style product endpoints while higher tiers get more. Lead time: unknown. Put the key in `VIATOR_API_KEY`; start with `VIATOR_USE_SANDBOX=true`.
3. Read each partner's terms before launch: caching limits, image usage and attribution, and rules for displaying prices. Viator's docs also describe a no-index policy for some content and certification before production use. This app does not assess whether it meets them.

## Checking a key locally without committing it

Put the values in `.env.local` (git-ignored), run `npm run dev`, open `/explore`, choose a destination. The status line under "From booking partners" says, in words, if a partner declined the key, rate limited you, or did not answer. You can also check a key outside the app, with the key typed into your own shell and not saved in a file:

```bash
read -rs GYG; curl -s -H "X-ACCESS-TOKEN: $GYG" "https://api.getyourguide.com/1/tours?q=Lisbon&currency=USD&cnt_language=en&limit=1"; unset GYG
```

## Documentation read (2026-12-24)

- GetYourGuide: https://code.getyourguide.com/partner-api-spec/ and the spec files under `/spec/` (`api.yaml`, `paths/tours.yaml`, `components/schema/tour.yaml`, `components/commons/{query,objects,fields}.yaml`, `components/schema/picture.yaml`).
  - Used: `GET https://api.getyourguide.com/1/tours` with `q` (a place name), `currency`, `cnt_language`, `limit`; header `X-ACCESS-TOKEN`; response `data.tours[]` with `tour_id`, `title`, `abstract`, `overall_rating`, `number_of_ratings`, `price.values.amount`, `price.description`, `durations[]`, `cancellation_policy`, `pictures[]`, `url`.
- Viator: https://docs.viator.com/partner-api/technical/ (Partner API v2) and, for comparison, https://docs.viator.com/partner-api/affiliate/technical/ (older v1 reference, not used).
  - Used: `POST https://api.viator.com/partner/search/freetext`, headers `exp-api-key`, `Accept: application/json;version=2.0`, `Accept-Language`; body `searchTerm`, `searchTypes[{searchType:"PRODUCTS",pagination}]`, `currency`; response `products.results[]` with `productCode`, `title`, `description`, `images[].variants[]`, `reviews.combinedAverageRating`, `reviews.totalReviews`, `duration.fixedDurationInMinutes`, `pricing.summary.fromPrice`, `pricing.currency`, `productUrl`, `flags`.

## Things I could not confirm, so left out

- **Provider location ids.** Neither partner's location ids for our six destinations could be confirmed from public docs, so none are used. Both searches use the destination's name as text (`q` for GetYourGuide, `searchTerm` for Viator). The consequence: text matching can return activities near or merely mentioning the place. There is no check that an item is really in that destination. The destination table is `src/lib/providers/destinations.ts`.
- **GetYourGuide image sizes.** Picture URLs contain a `[format_id]` placeholder whose valid values are in a wiki page I could not read, so GetYourGuide images are not shown. (Viator images are shown, from `hare-media-cdn.tripadvisor.com` only.)
- **Affiliate tracking.** GetYourGuide's API returns links that already carry its partner id, and they are used as returned. Viator documents a `campaign-value` query parameter on the API call (not a link edit); it is a tracking label, not a partner id, so it is not implemented. No `GETYOURGUIDE_PARTNER_ID` or `VIATOR_PARTNER_ID` is read, and no link is ever edited.
- **Viator `productUrl` in `/search/freetext`.** The documented sample for that endpoint does not show `productUrl`; if it is absent, no link is shown ("didn't return a link").
- Category is not sent to either partner (no confirmed way to filter); results have `category: null`. The free-text box is applied by Viator's search and, for GetYourGuide, locally to the returned items.
- GetYourGuide price unit is guessed from the free-text price description ("person", "group"); anything else is "unknown". Viator's unit is always "unknown".

## Known limitations

- Unverified adapters (above).
- The rate limiter and cache are in memory, per server instance. Production with more than one instance needs a shared limiter. Real provider calls (cache misses) are limited to 120 a minute per instance. With `TRUSTED_PROXY_HOPS` set, each client address (IPv6 by /64) also gets 20 searches a minute. Callers with no trustworthy identity (the variable unset, or set but the forwarded address is missing or not a valid IP) share one stricter bucket of 20 cache misses a minute, so they can never use the whole shared allowance (cache hits are always free). In production the app logs one warning if a partner is configured and the variable is unset, and one if it is set but the address is missing or invalid (a misconfiguration or a request that bypassed the proxy). It never fails to start.
- No currency conversion: provider prices are shown in the currency returned (we request USD) and never feed trip budgets.
- Provider items cannot be added or suggested to a trip yet, so server-side price truth is untouched. Follow-up work.
- No stored provider links, so `BookingLinks` is empty until something stores them.
- Availability is never requested or shown.
- Partner terms (caching duration, image use, attribution wording) are the owner's to read; this app's 10 minute cache and image display have not been checked against them.

## Residual risk

The rate limiter and cache are in the memory of one server instance and are best effort: each instance, restart or serverless cold start has its own, so the real ceiling is the number of instances times the limits, and a determined caller can exceed them. They exist to blunt accidental and casual abuse of the partner quota, not to stop a deliberate one. Production needs a shared limiter (for example Redis) or an edge or firewall rate limit in front of `/api/providers/search`, and `TRUSTED_PROXY_HOPS` set to the true number of proxies. Callers sharing the unknown bucket can still crowd each other out of real calls (cache hits keep working); that is the price of not trusting a header we cannot trust.

## Gemini (optional AI reading of trip requests, and AI trip ideas)

Status: **never run with a real key.** Written from the Interactions API documentation (read 2026-12-27) and tested with fixtures.

- What it does: reads the "Describe your trip" box on `/plan` into form answers. It only fills gaps the built-in reader left, and never produces prices. Sentences about health, diet or religion, emails and phone numbers are removed before anything is sent.
- Turn on: create a key at https://aistudio.google.com/ , set `GEMINI_API_KEY` and `AI_PLANNING_ENABLED=true` on the server. `GEMINI_MODEL` defaults to `gemini-3.1-flash-lite` (`gemini-3.8-flash` answered 503 on every try on 2026-12-27).
- Trip ideas (`/api/ai/ideas`, `/api/ai/plan`): Gemini gives places, activities and low and high unit prices; `src/lib/ai/ideas.ts` checks them and does all the arithmetic, and the plan is saved as `priceConfidence: "ai"`. Needs the migration `20261229000000_ai_estimates.sql` before it is turned on. Limits: 5 a minute per caller, 10 shared by unidentified callers, 20 in all, in memory per server instance.
- **Before turning it on for real people** (Gemini API Additional Terms, effective 2026-03-23): on the free tier Google may use what is sent to improve its products, human reviewers may read it, and the terms say not to submit personal information. Apps offered to users in the EEA, Switzerland or the UK may use **only paid services** (a Cloud Billing account). Read the current terms yourself.
- Limits: 30 AI readings a minute per server instance; identical requests are cached for an hour.
