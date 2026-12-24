import { describe, expect, it, vi } from "vitest";
import gygFixture from "../../../tests/fixtures/providers/getyourguide-tours.fixture.json";
import { handleSearch, clientKey, type HandlerDeps } from "./handler";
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
    for (let i = 0; i < 3; i++) expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": "1.2.3.4" }), d)).status).toBe(200);
    const refused = await handleSearch(get("destination=lisbon", { "x-forwarded-for": "1.2.3.4" }), d);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": "9.9.9.9" }), d)).status).toBe(200);
  });
  it("applies a global cap across clients", async () => {
    const now = () => NOW.getTime();
    const d = deps({ globalLimiter: createRateLimiter({ limit: 2, windowMs: 60_000, now }) });
    expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": "1.1.1.1" }), d)).status).toBe(200);
    expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": "2.2.2.2" }), d)).status).toBe(200);
    expect((await handleSearch(get("destination=lisbon", { "x-forwarded-for": "3.3.3.3" }), d)).status).toBe(429);
  });
  it("derives a bounded client key", () => {
    expect(clientKey(new Headers({ "x-forwarded-for": " 1.2.3.4 , 5.6.7.8" }))).toBe("1.2.3.4");
    expect(clientKey(new Headers({ "x-real-ip": "7.7.7.7" }))).toBe("7.7.7.7");
    expect(clientKey(new Headers())).toBe("anonymous");
    expect(clientKey(new Headers({ "x-forwarded-for": "x".repeat(500) })).length).toBe(64);
  });
});
