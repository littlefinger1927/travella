import { describe, expect, it, vi } from "vitest";
import fixture from "../../../tests/fixtures/providers/viator-freetext.fixture.json";
import { isViatorConfigured, mapViatorProducts, viator } from "./viator";
import type { ProviderContext } from "./types";

const NOW = new Date("2026-12-24T10:00:00.000Z");
const map = (json: unknown) => mapViatorProducts(json, { destinationId: "lisbon", fetchedAt: NOW.toISOString() });
const KEY = "00000000-aaaa-bbbb-cccc-1234567890ab";
const ctx = (fetchFn: typeof fetch, env: Record<string, string | undefined> = { VIATOR_API_KEY: KEY }): ProviderContext => ({ fetch: fetchFn, env, now: () => NOW, timeoutMs: 100 });
const okJson = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;
const wrap = (...results: unknown[]) => ({ products: { totalCount: results.length, results } });

describe("isViatorConfigured", () => {
  it("needs a plausible key", () => {
    expect(isViatorConfigured({})).toBe(false);
    expect(isViatorConfigured({ VIATOR_API_KEY: "" })).toBe(false);
    expect(isViatorConfigured({ VIATOR_API_KEY: "a b c d e f g h" })).toBe(false);
    expect(isViatorConfigured({ VIATOR_API_KEY: "ab\r\ncd1234567" })).toBe(false);
    expect(isViatorConfigured({ VIATOR_API_KEY: KEY })).toBe(true);
  });
  it("does not treat the other provider's variable as a key", () => {
    expect(isViatorConfigured({ GETYOURGUIDE_API_TOKEN: KEY })).toBe(false);
  });
});

describe("mapViatorProducts", () => {
  it("maps a fixture shaped like the documented response", () => {
    const items = map(fixture)!;
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({
      provider: "viator",
      externalId: "900001P1",
      title: "FIXTURE sunset boat tour",
      summary: "FIXTURE description with markup .",
      destinationId: "lisbon",
      category: null,
      durationMinutes: 180,
      price: { minor: 5990, currency: "EUR", unit: "unknown" },
      rating: { value: 4.5, count: 12 },
      imageUrl: "https://hare-media-cdn.tripadvisor.com/media/attractions-splice-spp-480x320/00/00/00/01.jpg",
      imageCredit: null,
      bookingUrl: "https://www.viator.com/tours/Lisbon/fixture-sunset-boat-tour/d538-900001P1?pid=FIXTURE&mcid=0&medium=api",
      freeCancellation: true,
      fetchedAt: NOW.toISOString(),
    });
  });
  it("keeps the currency as returned and does not convert", () => {
    expect(map(fixture)![0].price).toMatchObject({ currency: "EUR", minor: 5990 });
    expect(map(fixture)![1].price).toEqual({ minor: 12000, currency: "USD", unit: "unknown" });
  });
  it("copes with missing optional fields", () => {
    const [, bare, noPrice] = map(fixture)!;
    expect(bare).toMatchObject({ summary: null, durationMinutes: null, rating: null, imageUrl: null, bookingUrl: null, freeCancellation: null });
    expect(noPrice).toMatchObject({ price: null, freeCancellation: null });
  });
  it("returns null when the shape is wrong", () => {
    for (const bad of [null, 1, "x", [], {}, { products: {} }, { products: { results: "no" } }]) expect(map(bad), JSON.stringify(bad)).toBeNull();
  });
  it("treats a result with no products block as zero items, not a bad response, when products is present", () => {
    expect(map({ products: { totalCount: 0, results: [] } })).toEqual([]);
  });
  it("drops hostile items instead of repairing them", () => {
    const run = (extra: Record<string, unknown>) => map(wrap({ productCode: "1234P1", title: "Ok", ...extra }))!;
    expect(run({})).toHaveLength(1);
    expect(run({ productCode: "../../etc" })).toHaveLength(0);
    expect(run({ productCode: "" })).toHaveLength(0);
    expect(run({ productCode: 5 })).toHaveLength(0);
    expect(run({ productCode: "A".repeat(80) })).toHaveLength(0);
    expect(run({ title: "x".repeat(500) })).toHaveLength(0);
    expect(run({ title: "<script>x</script>" })).toHaveLength(0);
    expect(run({ pricing: { summary: { fromPrice: -3 }, currency: "USD" } })).toHaveLength(0);
    expect(run({ pricing: { summary: { fromPrice: "3" }, currency: "USD" } })).toHaveLength(0);
    expect(run({ pricing: { summary: { fromPrice: 3 }, currency: "usd" } })).toHaveLength(0);
    expect(run({ pricing: { summary: { fromPrice: 3 }, currency: "DOLLARS" } })).toHaveLength(0);
    expect(run({ pricing: { summary: { fromPrice: 3 } } })).toHaveLength(0);
    expect(run({ pricing: { summary: { fromPrice: 3.999 }, currency: "USD" } })[0].price!.minor).toBe(400);
  });
  it("drops non-https or off-allow-list links and images but keeps the item", () => {
    const img = (url: string) => ({ images: [{ isCover: true, variants: [{ width: 480, height: 320, url }] }] });
    for (const url of ["http://www.viator.com/x", "https://evil.example/x", "https://www.viator.com.evil.example/x", "javascript:alert(1)", "https://shop.live.rc.viator.com/x"]) {
      const [a] = map(wrap({ productCode: "1P1", title: "Ok", productUrl: url, ...img(url) }))!;
      expect(a.bookingUrl, url).toBeNull();
      expect(a.imageUrl, url).toBeNull();
    }
  });
  it("picks the allowed image variant closest to 480 wide", () => {
    const [a] = map(
      wrap({
        productCode: "1P1",
        title: "Ok",
        images: [
          {
            isCover: true,
            variants: [
              { width: 50, url: "https://hare-media-cdn.tripadvisor.com/a-50.jpg" },
              { width: 400, url: "https://evil.example/400.jpg" },
              { width: 674, url: "https://hare-media-cdn.tripadvisor.com/a-674.jpg" },
              { width: 540, url: "https://hare-media-cdn.tripadvisor.com/a-540.jpg" },
            ],
          },
        ],
      }),
    )!;
    expect(a.imageUrl).toBe("https://hare-media-cdn.tripadvisor.com/a-540.jpg");
  });
  it("caps rating to 0..5 and needs a count", () => {
    const r = (reviews: unknown) => map(wrap({ productCode: "1P1", title: "Ok", reviews }))![0].rating;
    expect(r({ combinedAverageRating: 4.9, totalReviews: 3 })).toEqual({ value: 4.9, count: 3 });
    expect(r({ combinedAverageRating: 7, totalReviews: 3 })).toBeNull();
    expect(r({ combinedAverageRating: 4 })).toBeNull();
    expect(r({ combinedAverageRating: 4, totalReviews: 0 })).toBeNull();
  });
  it("caps the number of items and truncates a long summary", () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ productCode: `${i}P1`, title: `T${i}`, description: "d".repeat(3000) }));
    const items = map(wrap(...many))!;
    expect(items).toHaveLength(20);
    expect(items[0].summary!.length).toBeLessThanOrEqual(281);
  });
  it("reports free cancellation only when the flag is there", () => {
    const f = (flags: unknown) => map(wrap({ productCode: "1P1", title: "Ok", flags }))![0].freeCancellation;
    expect(f(["PRIVATE_TOUR", "FREE_CANCELLATION"])).toBe(true);
    expect(f(["PRIVATE_TOUR"])).toBeNull();
    expect(f("FREE_CANCELLATION")).toBeNull();
  });
});

describe("viator adapter", () => {
  const q = { destinationId: "lisbon", category: null, text: null } as const;
  it("does nothing without a key", async () => {
    const f = vi.fn();
    expect(await viator.search(q, ctx(f as unknown as typeof fetch, {}))).toEqual({ status: "not_configured" });
    expect(f).not.toHaveBeenCalled();
  });
  it("sends the documented request: POST /partner/search/freetext with exp-api-key, versioned Accept and a PRODUCTS search", async () => {
    const f = vi.fn(okJson(fixture));
    const r = await viator.search({ destinationId: "mexico-city", category: null, text: "tacos" }, ctx(f as unknown as typeof fetch));
    expect(r.status).toBe("ok");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.viator.com/partner/search/freetext");
    expect(init.method).toBe("POST");
    const h = init.headers as Record<string, string>;
    expect(h["exp-api-key"]).toBe(KEY);
    expect(h.Accept).toBe("application/json;version=2.0");
    expect(h["Accept-Language"]).toBe("en-US");
    expect(h["Content-Type"]).toBe("application/json");
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({ searchTerm: "Mexico City tacos", searchTypes: [{ searchType: "PRODUCTS", pagination: { start: 1, count: 20 } }], currency: "USD" });
    expect(url + init.body).not.toContain(KEY);
  });
  it("uses the sandbox only when VIATOR_USE_SANDBOX is exactly true", async () => {
    const f = vi.fn(okJson(fixture));
    await viator.search(q, ctx(f as unknown as typeof fetch, { VIATOR_API_KEY: KEY, VIATOR_USE_SANDBOX: "true" }));
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("https://api.sandbox.viator.com/partner/search/freetext");
    const g = vi.fn(okJson(fixture));
    await viator.search(q, ctx(g as unknown as typeof fetch, { VIATOR_API_KEY: KEY, VIATOR_USE_SANDBOX: "yes" }));
    expect((g.mock.calls[0] as unknown as [string])[0]).toBe("https://api.viator.com/partner/search/freetext");
  });
  it("returns ok with a reason for an unmapped destination or an empty result", async () => {
    const f = vi.fn();
    expect(await viator.search({ ...q, destinationId: "atlantis" }, ctx(f as unknown as typeof fetch))).toEqual({ status: "ok", data: [], reason: "destination_not_mapped" });
    expect(f).not.toHaveBeenCalled();
    expect(await viator.search(q, ctx(okJson(wrap())))).toEqual({ status: "ok", data: [], reason: "no_results" });
  });
  it("classifies failures and never leaks the key", async () => {
    const leaky = (code: number) => (async () => new Response(`denied for ${KEY}`, { status: code })) as typeof fetch;
    expect(await viator.search(q, ctx(leaky(401)))).toEqual({ status: "bad_credentials" });
    expect(await viator.search(q, ctx(leaky(403)))).toEqual({ status: "bad_credentials" });
    expect(await viator.search(q, ctx(leaky(429)))).toEqual({ status: "rate_limited" });
    expect(await viator.search(q, ctx(leaky(500)))).toEqual({ status: "unavailable" });
    expect(await viator.search(q, ctx(okJson({ nope: 1 })))).toEqual({ status: "bad_response" });
    const thrown = (async () => {
      throw new Error(`down ${KEY}`);
    }) as typeof fetch;
    const r = await viator.search(q, ctx(thrown));
    expect(JSON.stringify(r)).not.toContain(KEY);
  });
});
