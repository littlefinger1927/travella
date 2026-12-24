import { handleSearch } from "@/lib/providers/handler";
import { serverEnv } from "@/lib/providers";
import { createRateLimiter, createTtlCache } from "@/lib/providers/limits";
import type { ProviderActivity, ProviderResult } from "@/lib/providers/types";

// In-memory protection for the partner quota. These live in one server instance only: with several
// instances (or serverless), each has its own, so production needs a shared limiter. See docs/PROVIDERS.md.
const clock = () => Date.now();
const clientLimiter = createRateLimiter({ limit: 20, windowMs: 60_000, now: clock });
const globalLimiter = createRateLimiter({ limit: 120, windowMs: 60_000, now: clock });
// Callers with no trustworthy identity share this much stricter bucket (cache misses only).
const unknownLimiter = createRateLimiter({ limit: 20, windowMs: 60_000, maxKeys: 1, now: clock });
const cache = createTtlCache<ProviderResult<ProviderActivity[]>>({ ttlMs: 10 * 60_000, maxEntries: 200, now: clock });

// Reading the request URL makes this handler dynamic under cacheComponents, so it is never prerendered.
export async function GET(request: Request) {
  return handleSearch(request, { env: serverEnv(), fetch, now: () => new Date(), clientLimiter, globalLimiter, unknownLimiter, cache });
}
