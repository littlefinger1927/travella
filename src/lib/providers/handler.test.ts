import { describe, expect, it, vi } from "vitest";
import gygFixture from "../../../tests/fixtures/providers/getyourguide-tours.fixture.json";
import { handleSearch, clientKey, ipBucket, trustedHops, type HandlerDeps } from "./handler";
import { createRateLimiter, createTtlCache } from "./limits";
import type { ProviderActivity, ProviderResult } from "./types";

const NOW = new Date("2026-12-24T10:00:00.000Z");
function deps(over: Partial<HandlerDeps> = {}): HandlerDeps {
  const now = () => NOW.getTime();
  return {
    env: {},
    fetch: vi.fn() as unknown as typeof fetch,
    now: () => NOW,
    clientLimiter: createRateLimiter({ limit: 3, windowMs: 60_000, now }),
    globalLimiter: createRateLimiter({ limit: 100, windowMs: 60_000, now }),
    unknownLimiter: createRateLimiter({ limit: 30, windowMs: 60_000, now }),
    cache: createTtlCache<ProviderResult<ProviderActivity[]>>({ ttlMs: 600_000, now }),
    ...over,
  };
}
const get = (qs: string, headers: Record<string, string> = {}) => new Request(`http://localhost/api/providers/search?${qs}`, { headers });

describe("handleSearch", () => {
  it("with no credentials returns not_configured for both and makes zero fetch calls", async () => {
    const d = deps();
    const res = await handleSearch(get("destination=lisbon"), d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      providers: [
        { id: "getyourguide", label: "GetYourGuide", status: "not_configured", count: 0 },
        { id: "viator", label: "Viator", status: "not_configured", count: 0 },
      ],
      activities: [],
    });
    expect(d.fetch).not.toHaveBeenCalled();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
  it("rejects bad input with a 400 and no provider call", async () => {
    const d = deps({ env: { GETYOURGUIDE_API_TOKEN: "tok-1234567890" } });
    for (const qs of ["", "destination=paris", "destination=lisbon&q=" + "a".repeat(80), "destination=lisbon&category=nope"]) {
      const res = await handleSearch(get(qs), d);
      expect(res.status, qs).toBe(400);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(d.fetch).not.toHaveBeenCalled();
  });
  it("returns only validated activities and allows a short private cache when everything is ok", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(gygFixture), { status: 200 }));
    // Only GetYourGuide configured: the other is not_configured, so this is not "all ok" and must not be cached.
    const d = deps({ env: { GETYOURGUIDE_API_TOKEN: "tok-1234567890" }, fetch: f as unknown as typeof fetch });
    const res = await handleSearch(get("destination=lisbon"), d);
    const body = await res.json();
    expect(body.activities).toHaveLength(3);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const both = deps({ env: { GETYOURGUIDE_API_TOKEN: "tok-1234567890", VIATOR_API_KEY: "key-1234567890" }, fetch: (async (u: string) => (String(u).includes("viator") ? new Response(JSON.stringify({ products: { results: [] } })) : new Response(JSON.stringify(gygFixture)))) as typeof fetch });
    const res2 = await handleSearch(get("destination=lisbon"), both);
    expect(res2.headers.get("cache-control")).toBe("private, max-age=60");
  });
  it("rate limits per client, with Retry-After, and does not call providers when refused", async () => {
    const f = vi.fn();
    const d = deps({ fetch: f as unknown as typeof fetch });
    d.env = { TRUSTED_PROXY_HOPS: "1" };
    for (let i = 0; i < 3; i++) expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": "1.2.3.4" }), d)).status).toBe(200);
    const refused = await handleSearch(get("destination=lisbon", { "x-forwarded-for": "1.2.3.4" }), d);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": "9.9.9.9" }), d)).status).toBe(200);
  });
  it("applies a global cap across clients, charged only for real provider calls", async () => {
    const now = () => NOW.getTime();
    const globalLimiter = createRateLimiter({ limit: 2, windowMs: 60_000, now });
    const f = vi.fn(async () => new Response(JSON.stringify(gygFixture), { status: 200 }));
    const d = deps({ env: { GETYOURGUIDE_API_TOKEN: "tok-1234567890", TRUSTED_PROXY_HOPS: "1" }, fetch: f as unknown as typeof fetch, globalLimiter });
    const as = (ip: string, dest = "lisbon") => handleSearch(get(`destination=${dest}`, { "x-forwarded-for": ip }), d);
    expect((await as("1.1.1.1", "lisbon")).status).toBe(200);
    expect((await as("2.2.2.2", "bali")).status).toBe(200);
    expect((await as("3.3.3.3", "tokyo")).status).toBe(429); // a third real call is over the shared cap
    expect((await as("4.4.4.4", "lisbon")).status).toBe(200); // cache hit: not charged, still served
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("a refused client does not reduce the global allowance", async () => {
    const now = () => NOW.getTime();
    const globalLimiter = createRateLimiter({ limit: 1, windowMs: 60_000, now });
    const d = deps({ env: { GETYOURGUIDE_API_TOKEN: "tok-1234567890", TRUSTED_PROXY_HOPS: "1" }, fetch: (async () => new Response(JSON.stringify(gygFixture))) as typeof fetch, globalLimiter, clientLimiter: createRateLimiter({ limit: 1, windowMs: 60_000, now }) });
    expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": "1.1.1.1" }), d)).status).toBe(200);
    for (let i = 0; i < 20; i++) expect((await handleSearch(get("destination=bali", { "x-forwarded-for": "1.1.1.1" }), d)).status).toBe(429);
    // The global allowance (1) was spent by the one real call; refused attempts took nothing, so a cache hit by another client still works.
    expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": "9.9.9.9" }), d)).status).toBe(200);
    expect(globalLimiter.take("all").allowed).toBe(false);
  });
  it("unknown-identity callers do not block each other, and still hit the global cap on cache misses", async () => {
    const now = () => NOW.getTime();
    const f = vi.fn(async () => new Response(JSON.stringify(gygFixture), { status: 200 }));
    const d = deps({ env: { GETYOURGUIDE_API_TOKEN: "tok-1234567890" }, fetch: f as unknown as typeof fetch, globalLimiter: createRateLimiter({ limit: 2, windowMs: 60_000, now }) });
    // A spoofed header is ignored by default, and the per-client limit (3) is not applied to callers with no identity.
    for (let i = 0; i < 10; i++) expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": `10.0.0.${i}` }), d)).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(1); // nine cache hits, none charged
    expect((await handleSearch(get("destination=bali"), d)).status).toBe(200);
    expect((await handleSearch(get("destination=tokyo"), d)).status).toBe(429);
    expect((await handleSearch(get("destination=lisbon"), d)).status).toBe(200); // hits are still served
  });
  it("unknown callers cannot exhaust the global allowance; known clients and cache hits are unaffected", async () => {
    const now = () => NOW.getTime();
    const globalLimiter = createRateLimiter({ limit: 10, windowMs: 60_000, now });
    const f = vi.fn(async () => new Response(JSON.stringify(gygFixture), { status: 200 }));
    const d = deps({ env: { GETYOURGUIDE_API_TOKEN: "tok-1234567890", TRUSTED_PROXY_HOPS: "1" }, fetch: f as unknown as typeof fetch, globalLimiter, unknownLimiter: createRateLimiter({ limit: 2, windowMs: 60_000, now }) });
    const unknown = (dest: string) => handleSearch(get(`destination=${dest}`), d); // no forwarded address: proxy bypass
    const known = (dest: string, ip: string) => handleSearch(get(`destination=${dest}`, { "x-forwarded-for": ip }), d);
    expect((await unknown("lisbon")).status).toBe(200);
    expect((await unknown("bali")).status).toBe(200);
    expect((await unknown("tokyo")).status).toBe(429); // the unknown bucket (2) is spent
    expect((await unknown("lisbon")).status).toBe(200); // cache hit: free
    expect((await unknown("lisbon")).status).toBe(200);
    expect((await known("tokyo", "8.8.8.8")).status).toBe(200); // known clients still get real calls
    expect(f).toHaveBeenCalledTimes(3);
    // Unknown misses used 2 of the 10 shared calls; the refused one used none.
    let left = 0;
    while (globalLimiter.take("all").allowed) left++;
    expect(left).toBe(7);
  });
  it("derives the client key from the right when hops are configured", () => {
    const h = new Headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4, 5.6.7.8" });
    expect(clientKey(h)).toBeNull();
    expect(clientKey(h, 1)).toBe("v4:5.6.7.8");
    expect(clientKey(h, 2)).toBe("v4:1.2.3.4");
    expect(clientKey(h, 9)).toBeNull();
    expect(clientKey(new Headers({ "x-forwarded-for": "not an ip" }), 1)).toBeNull();
    expect(clientKey(new Headers(), 1)).toBeNull();
    expect(clientKey(new Headers({ "x-forwarded-for": "x".repeat(500) }), 1)).toBeNull();
  });
  it("only accepts real addresses, and buckets IPv6 by /64", () => {
    for (const junk of ["1:2", "....", "::::", "999.1.1.1", "1.2.3", "", "abc", "1.2.3.4.5", "fe80::1%eth0", "[1.2.3.4", "1.2.3.4:99999x"]) expect(ipBucket(junk), junk).toBeNull();
    expect(ipBucket("1.2.3.4")).toBe("v4:1.2.3.4");
    expect(ipBucket("1.2.3.4:8080")).toBe("v4:1.2.3.4");
    expect(ipBucket("[2001:db8:1:2:aaaa:bbbb:cccc:dddd]:443")).toBe("v6:2001:0db8:0001:0002");
    expect(ipBucket("[2001:db8:1:2::1]")).toBe("v6:2001:0db8:0001:0002");
    expect(ipBucket("2001:DB8:1:2:ffff::9")).toBe(ipBucket("2001:db8:1:2::1"));
    expect(ipBucket("2001:db8:1:3::1")).not.toBe(ipBucket("2001:db8:1:2::1"));
    expect(ipBucket("::1")).toBe("v6:0000:0000:0000:0000");
    expect(ipBucket("::ffff:1.2.3.4")).toBe("v4:1.2.3.4");
  });
  it("reads trusted hops safely", () => {
    expect([undefined, "", "0", "-1", "abc", "1.5", "9", "1", "3"].map((v) => trustedHops({ TRUSTED_PROXY_HOPS: v }))).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 3]);
  });
  it("bounds memory: spoofed keys cannot grow the limiter without limit", () => {
    const l = createRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 50, now: () => 0 });
    for (let i = 0; i < 10_000; i++) l.take(`k${i}`);
    expect(l.size).toBe(50);
  });
});
