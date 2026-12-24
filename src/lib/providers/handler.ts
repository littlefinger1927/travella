/**
 * The search route's logic, with its dependencies injected so it can be tested without a server.
 * SERVER ONLY (it is only imported from route handlers).
 */
import { isIP } from "node:net";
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

/** A bucket key for an address string, or null when it is not an address. IPv6 clients share a bucket per /64. */
export function ipBucket(raw: string): string | null {
  let s = raw.trim();
  const bracket = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(s);
  if (bracket) s = bracket[1];
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d{1,5}$/.test(s)) s = s.slice(0, s.lastIndexOf(":"));
  if (s.includes("%")) return null;
  const kind = isIP(s);
  if (kind === 4) return `v4:${s}`;
  if (kind !== 6) return null;
  // Expand to eight 16-bit groups (an embedded IPv4 tail becomes two groups).
  let text = s.toLowerCase();
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (tail) {
    const o = tail[1].split(".").map(Number);
    text = text.slice(0, -tail[1].length) + ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16);
  }
  const [head, rest] = text.split("::");
  const a = head ? head.split(":") : [];
  const b = rest !== undefined && rest !== "" ? rest.split(":") : [];
  const groups = rest === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill("0"), ...b];
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => parseInt(g, 16));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  // IPv4-mapped (::ffff:a.b.c.d) is the same client as its IPv4 address.
  if (nums.slice(0, 5).every((n) => n === 0) && nums[5] === 0xffff) return `v4:${nums[6] >> 8}.${nums[6] & 255}.${nums[7] >> 8}.${nums[7] & 255}`;
  return `v6:${nums.slice(0, 4).map((n) => n.toString(16).padStart(4, "0")).join(":")}`;
}

/**
 * The rate-limit bucket for a request, or null when there is no trustworthy client identity. Forwarding
 * headers are client-controlled unless a trusted proxy overwrites them, so by default (0 hops) they are
 * ignored. With N trusted hops the entry counted N from the right is the one the outermost trusted proxy
 * appended; it must parse as an IP address.
 */
export function clientKey(headers: Headers, hops = 0): string | null {
  if (hops < 1) return null;
  const parts = (headers.get("x-forwarded-for") ?? "").split(",");
  const entry = parts[parts.length - hops];
  return entry ? ipBucket(entry) : null;
}

let warned = false;
function warnOnce(env: Env, hops: number) {
  if (warned || hops > 0 || env.NODE_ENV !== "production") return;
  warned = true;
  console.warn("TRUSTED_PROXY_HOPS is not set to a valid number, so searches are limited only by the shared allowance. See docs/PROVIDERS.md.");
}

export async function handleSearch(request: Request, deps: HandlerDeps): Promise<Response> {
  const parsed = parseSearchParams(new URL(request.url).searchParams);
  if (!parsed.ok) return json({ error: parsed.message }, 400, NO_STORE);

  const tooMany = (wait: number) => json({ error: `Too many searches just now. Try again in ${wait} seconds.` }, 429, { ...NO_STORE, "Retry-After": String(wait) });

  // The client's own allowance first: a refused client never touches the shared allowance.
  const hops = trustedHops(deps.env);
  warnOnce(deps.env, hops);
  // With no trustworthy identity there is no per-client limit (callers would only lock each other out);
  // the shared allowance, charged on cache misses, is the protection.
  const key = clientKey(request.headers, hops);
  if (key) {
    const client = deps.clientLimiter.take(key);
    if (!client.allowed) return tooMany(client.retryAfterSeconds);
  }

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
