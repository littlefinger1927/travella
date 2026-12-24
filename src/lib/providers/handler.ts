/**
 * The search route's logic, with its dependencies injected so it can be tested without a server.
 * SERVER ONLY (it is only imported from route handlers).
 */
import { parseSearchParams } from "./input";
import { cacheKey, getProviders, searchAll, toSearchResponse, type ResultCache } from "./index";
import type { createRateLimiter } from "./limits";
import type { Env } from "./types";

type Limiter = ReturnType<typeof createRateLimiter>;

export type HandlerDeps = {
  env: Env;
  fetch: typeof fetch;
  now: () => Date;
  clientLimiter: Limiter;
  globalLimiter: Limiter;
  cache: ResultCache;
};

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status: number, headers: Record<string, string>) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

/** How many trusted proxies sit in front of the app (env TRUSTED_PROXY_HOPS). 0 or anything invalid means none. */
export function trustedHops(env: Env): number {
  const n = Number(env.TRUSTED_PROXY_HOPS);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 0;
}

/**
 * The rate-limit bucket for a request. Forwarding headers are client-controlled unless a trusted proxy
 * overwrites them, so by default (0 hops) they are ignored and everyone shares one "unknown" bucket.
 * With N trusted hops the entry counted N from the right is the one the outermost trusted proxy appended.
 */
export function clientKey(headers: Headers, hops = 0): string {
  if (hops < 1) return "unknown";
  const parts = (headers.get("x-forwarded-for") ?? "").split(",").map((x) => x.trim());
  const entry = parts[parts.length - hops];
  return entry && /^[0-9a-fA-F:.]{3,45}$/.test(entry) ? entry : "unknown";
}

export async function handleSearch(request: Request, deps: HandlerDeps): Promise<Response> {
  const parsed = parseSearchParams(new URL(request.url).searchParams);
  if (!parsed.ok) return json({ error: parsed.message }, 400, NO_STORE);

  const tooMany = (wait: number) => json({ error: `Too many searches just now. Try again in ${wait} seconds.` }, 429, { ...NO_STORE, "Retry-After": String(wait) });

  // The client's own allowance first: a refused client never touches the shared allowance.
  const client = deps.clientLimiter.take(clientKey(request.headers, trustedHops(deps.env)));
  if (!client.allowed) return tooMany(client.retryAfterSeconds);

  // The shared allowance protects the partner quota, so only a real provider call (a cache miss) is charged.
  const needsCall = getProviders().some((p) => p.isConfigured(deps.env) && !deps.cache.get(cacheKey(p.id, parsed.query)));
  if (needsCall) {
    const global = deps.globalLimiter.take("all");
    if (!global.allowed) return tooMany(global.retryAfterSeconds);
  }

  const results = await searchAll(parsed.query, { fetch: deps.fetch, env: deps.env, now: deps.now }, deps.cache);
  const body = toSearchResponse(results);
  const allOk = body.providers.every((p) => p.status === "ok");
  return json(body, 200, allOk ? { "Cache-Control": "private, max-age=60" } : NO_STORE);
}
