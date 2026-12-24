import { describe, expect, it, vi } from "vitest";
import gygFixture from "../../../tests/fixtures/providers/getyourguide-tours.fixture.json";
import viatorFixture from "../../../tests/fixtures/providers/viator-freetext.fixture.json";
import { cacheKey, configuredStatus, searchAll, toSearchResponse, type ResultCache } from "./index";
import type { ProviderContext, ProviderResult, ProviderActivity } from "./types";

const NOW = new Date("2026-12-24T10:00:00.000Z");
const GYG_KEY = "gyg-token-1234567890";
const VIA_KEY = "viator-key-1234567890";
const q = { destinationId: "lisbon", category: null, text: null } as const;
const ctx = (fetchFn: typeof fetch, env: Record<string, string | undefined>): ProviderContext => ({ fetch: fetchFn, env, now: () => NOW, timeoutMs: 100 });
const router = (routes: { gyg?: () => Response | Promise<Response>; via?: () => Response | Promise<Response> }) =>
  vi.fn(async (url: string) => {
    if (String(url).includes("getyourguide")) return routes.gyg!();
    return routes.via!();
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const BOTH = { GETYOURGUIDE_API_TOKEN: GYG_KEY, VIATOR_API_KEY: VIA_KEY };

describe("configuredStatus", () => {
  it("reports each provider and never the key", () => {
    expect(configuredStatus({}).providers.map((p) => p.configured)).toEqual([false, false]);
    expect(configuredStatus({ VIATOR_API_KEY: VIA_KEY }).providers.map((p) => [p.id, p.configured])).toEqual([["getyourguide", false], ["viator", true]]);
    expect(JSON.stringify(configuredStatus(BOTH))).not.toMatch(new RegExp(`${GYG_KEY}|${VIA_KEY}`));
  });
});

describe("searchAll", () => {
  it("makes no network calls when nothing is configured", async () => {
    const f = vi.fn();
    const r = await searchAll(q, ctx(f as unknown as typeof fetch, {}));
    expect(r).toEqual({ getyourguide: { status: "not_configured" }, viator: { status: "not_configured" } });
    expect(f).not.toHaveBeenCalled();
  });
  it("only calls the configured provider", async () => {
    const f = router({ via: () => json(viatorFixture) });
    const r = await searchAll(q, ctx(f, { VIATOR_API_KEY: VIA_KEY }));
    expect(r.getyourguide.status).toBe("not_configured");
    expect(r.viator.status).toBe("ok");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("isolates failures: one provider erroring never hides the other", async () => {
    const f = router({ gyg: () => json(gygFixture), via: () => json({}, 500) });
    const r = await searchAll(q, ctx(f, BOTH));
    expect(r.getyourguide.status).toBe("ok");
    expect(r.viator).toEqual({ status: "unavailable" });
  });
  it("isolates a provider that throws", async () => {
    const f = router({
      gyg: () => {
        throw new Error(`kaboom ${GYG_KEY}`);
      },
      via: () => json(viatorFixture),
    });
    const r = await searchAll(q, ctx(f, BOTH));
    expect(r.viator.status).toBe("ok");
    expect(r.getyourguide.status).toBe("unavailable");
    expect(JSON.stringify(r)).not.toContain(GYG_KEY);
  });
  it("runs the providers in parallel", async () => {
    const order: string[] = [];
    const slow = (name: string) => async () => {
      order.push(`start ${name}`);
      await new Promise((r) => setTimeout(r, 30));
      order.push(`end ${name}`);
      return json(name === "gyg" ? gygFixture : viatorFixture);
    };
    await searchAll(q, ctx(router({ gyg: slow("gyg"), via: slow("via") }), BOTH));
    expect(order.slice(0, 2).every((x) => x.startsWith("start"))).toBe(true);
  });
  it("caches ok results only, keyed by provider, destination, category and query", async () => {
    const store = new Map<string, ProviderResult<ProviderActivity[]>>();
    const cache: ResultCache = { get: (k) => store.get(k), set: (k, v) => void store.set(k, v) };
    const f = router({ gyg: () => json(gygFixture), via: () => json({}, 500) });
    await searchAll(q, ctx(f, BOTH), cache);
    await searchAll(q, ctx(f, BOTH), cache);
    const calls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(calls.filter((u) => u.includes("getyourguide"))).toHaveLength(1); // second time came from the cache
    expect(calls.filter((u) => u.includes("viator"))).toHaveLength(2); // a failure is retried, not cached
    expect([...store.keys()]).toEqual([cacheKey("getyourguide", q)]);
    expect(cacheKey("viator", { destinationId: "bali", category: "food", text: "Walk" })).toBe("viator|bali|food|walk");
  });
});

describe("toSearchResponse", () => {
  it("returns only our own fields: statuses, counts and validated activities", async () => {
    const f = router({ gyg: () => json(gygFixture), via: () => json({}, 429) });
    const body = toSearchResponse(await searchAll(q, ctx(f, BOTH)));
    expect(body.providers).toEqual([
      { id: "getyourguide", label: "GetYourGuide", status: "ok", count: 3 },
      { id: "viator", label: "Viator", status: "rate_limited", count: 0 },
    ]);
    expect(body.activities).toHaveLength(3);
    expect(JSON.stringify(body)).not.toMatch(new RegExp(`${GYG_KEY}|${VIA_KEY}`));
  });
  it("carries the empty-result reason", async () => {
    const body = toSearchResponse(await searchAll({ ...q, destinationId: "atlantis" }, ctx(vi.fn() as unknown as typeof fetch, BOTH)));
    expect(body.providers.map((p) => p.reason)).toEqual(["destination_not_mapped", "destination_not_mapped"]);
  });
});
