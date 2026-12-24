/**
 * The search route's logic, with its dependencies injected so it can be tested without a server.
 * SERVER ONLY (it is only imported from route handlers).
 */
import { parseSearchParams } from "./input";
import { searchAll, toSearchResponse, type ResultCache } from "./index";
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

/** A coarse client key from proxy headers. Spoofable off-platform, which is why there is also a global cap. */
export function clientKey(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const raw = forwarded || headers.get("x-real-ip")?.trim() || "anonymous";
  return raw.slice(0, 64);
}

export async function handleSearch(request: Request, deps: HandlerDeps): Promise<Response> {
  const parsed = parseSearchParams(new URL(request.url).searchParams);
  if (!parsed.ok) return json({ error: parsed.message }, 400, NO_STORE);

  const global = deps.globalLimiter.take("all");
  const client = deps.clientLimiter.take(clientKey(request.headers));
  if (!global.allowed || !client.allowed) {
    const wait = Math.max(global.retryAfterSeconds, client.retryAfterSeconds);
    return json({ error: `Too many searches just now. Try again in ${wait} seconds.` }, 429, { ...NO_STORE, "Retry-After": String(wait) });
  }

  const results = await searchAll(parsed.query, { fetch: deps.fetch, env: deps.env, now: deps.now }, deps.cache);
  const body = toSearchResponse(results);
  const allOk = body.providers.every((p) => p.status === "ok");
  return json(body, 200, allOk ? { "Cache-Control": "private, max-age=60" } : NO_STORE);
}
