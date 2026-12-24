import { describe, expect, it, vi } from "vitest";
import fixture from "../../../tests/fixtures/providers/getyourguide-tours.fixture.json";
import { getYourGuide, isGetYourGuideConfigured, mapGetYourGuideTours } from "./getyourguide";
import type { ProviderContext } from "./types";

const NOW = new Date("2026-12-24T10:00:00.000Z");
const map = (json: unknown) => mapGetYourGuideTours(json, { destinationId: "lisbon", fetchedAt: NOW.toISOString(), currency: "USD" });
const KEY = "gyg-secret-token-abc123";
const ctx = (fetchFn: typeof fetch, env: Record<string, string | undefined> = { GETYOURGUIDE_API_TOKEN: KEY }): ProviderContext => ({ fetch: fetchFn, env, now: () => NOW, timeoutMs: 100 });
const okJson = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;

describe("isGetYourGuideConfigured", () => {
  it("needs a plausible token", () => {
    expect(isGetYourGuideConfigured({})).toBe(false);
    expect(isGetYourGuideConfigured({ GETYOURGUIDE_API_TOKEN: "" })).toBe(false);
    expect(isGetYourGuideConfigured({ GETYOURGUIDE_API_TOKEN: "   " })).toBe(false);
    expect(isGetYourGuideConfigured({ GETYOURGUIDE_API_TOKEN: "has space" })).toBe(false);
    expect(isGetYourGuideConfigured({ GETYOURGUIDE_API_TOKEN: "line\nbreak" })).toBe(false);
    expect(isGetYourGuideConfigured({ GETYOURGUIDE_API_TOKEN: "x".repeat(300) })).toBe(false);
    expect(isGetYourGuideConfigured({ GETYOURGUIDE_API_TOKEN: KEY })).toBe(true);
  });
});

describe("mapGetYourGuideTours", () => {
  it("maps a fixture shaped like the documented response", () => {
    const items = map(fixture)!;
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({
      provider: "getyourguide",
      externalId: "100001",
      title: "FIXTURE guided walk through the old town",
      summary: "FIXTURE abstract with markup & an entity.",
      destinationId: "lisbon",
      category: null,
      durationMinutes: 150,
      price: { minor: 2550, currency: "USD", unit: "per_person" },
      rating: { value: 4.6, count: 321 },
      // The picture URL still has the [format_id] placeholder and we cannot confirm valid ids: no image.
      imageUrl: null,
      imageCredit: null,
      bookingUrl: "https://www.getyourguide.com/lisbon-l42/fixture-guided-walk-t100001/?partner_id=FIXTURE&psrc=partner_api&currency=USD",
      freeCancellation: true,
      fetchedAt: NOW.toISOString(),
    });
  });
  it("copes with missing optional fields", () => {
    const [, second] = map(fixture)!;
    expect(second).toMatchObject({ externalId: "100002", summary: null, durationMinutes: null, rating: null, bookingUrl: null, freeCancellation: null, price: { minor: 8000, unit: "per_group" } });
  });
  it("reads durations in days and a discounted price", () => {
    const third = map(fixture)![2];
    expect(third.durationMinutes).toBe(1440);
    expect(third.price).toEqual({ minor: 4000, currency: "USD", unit: "per_person" });
  });
  it("returns null (bad response) when the shape is wrong", () => {
    for (const bad of [null, 5, "x", [], {}, { data: {} }, { data: { tours: "no" } }]) expect(map(bad), JSON.stringify(bad)).toBeNull();
  });
  it("drops hostile items instead of repairing them", () => {
    const tour = (extra: Record<string, unknown>) => ({ tour_id: 1, title: "Ok", ...extra });
    const run = (extra: Record<string, unknown>) => map({ data: { tours: [tour(extra)] } })!;
    expect(run({}).length).toBe(1);
    expect(run({ tour_id: "abc" })).toHaveLength(0);
    expect(run({ tour_id: -4 })).toHaveLength(0);
    expect(run({ tour_id: 1.5 })).toHaveLength(0);
    expect(run({ title: "" })).toHaveLength(0);
    expect(run({ title: "<b></b>" })).toHaveLength(0);
    expect(run({ title: "t".repeat(500) })).toHaveLength(0);
    expect(run({ title: 7 })).toHaveLength(0);
    expect(run({ price: { values: { amount: -5 } } })).toHaveLength(0);
    expect(run({ price: { values: { amount: "5" } } })).toHaveLength(0);
    expect(run({ price: { values: { amount: Number.POSITIVE_INFINITY } } })).toHaveLength(0);
  });
  it("strips HTML from text and never lets markup through", () => {
    const [a] = map({ data: { tours: [{ tour_id: 1, title: "<img src=x onerror=alert(1)>Walk <b>now</b>", abstract: "<script>alert(1)</script><p>Nice &lt;b&gt;</p>" }] } })!;
    expect(a.title).toBe("Walk now");
    expect(a.summary).toBe("Nice b");
    expect(JSON.stringify(a)).not.toMatch(/[<>]/);
  });
  it("drops links that are not https on the provider host, but keeps the item", () => {
    for (const url of ["http://www.getyourguide.com/x", "https://evil.example/x", "javascript:alert(1)", "https://www.getyourguide.com.evil.example/x", "https://gygtest.net/x"]) {
      const [a] = map({ data: { tours: [{ tour_id: 1, title: "Ok", url }] } })!;
      expect(a.bookingUrl, url).toBeNull();
    }
  });
  it("only uses an image URL that is https on the provider CDN and has no placeholder", () => {
    const pic = (url: string) => map({ data: { tours: [{ tour_id: 1, title: "Ok", pictures: [{ url, ssl_url: url, copyright: "<b>Someone</b>" }] }] } })![0];
    expect(pic("https://cdn.getyourguide.com/img/tour_img-1-145.jpg")).toMatchObject({ imageUrl: "https://cdn.getyourguide.com/img/tour_img-1-145.jpg", imageCredit: "Someone" });
    expect(pic("https://cdn.getyourguide.com/img/tour_img-1-[format_id].jpg").imageUrl).toBeNull();
    expect(pic("https://evil.example/a.jpg").imageUrl).toBeNull();
    expect(pic("http://cdn.getyourguide.com/a.jpg").imageUrl).toBeNull();
  });
  it("drops an out-of-range rating but keeps the item, and needs both rating and count", () => {
    const r = (extra: Record<string, unknown>) => map({ data: { tours: [{ tour_id: 1, title: "Ok", ...extra }] } })![0].rating;
    expect(r({ overall_rating: 4.2, number_of_ratings: 10 })).toEqual({ value: 4.2, count: 10 });
    expect(r({ overall_rating: 9, number_of_ratings: 10 })).toBeNull();
    expect(r({ overall_rating: 4.2 })).toBeNull();
    expect(r({ overall_rating: 4.2, number_of_ratings: 0 })).toBeNull();
    expect(r({ overall_rating: 4.2, number_of_ratings: 1.5 })).toBeNull();
  });
  it("truncates a long summary for display and caps the number of items", () => {
    const tours = Array.from({ length: 500 }, (_, i) => ({ tour_id: i + 1, title: `T${i}`, abstract: "a".repeat(1500) }));
    const items = map({ data: { tours } })!;
    expect(items.length).toBe(20);
    expect(items[0].summary!.length).toBeLessThanOrEqual(281);
    expect(items[0].summary!.endsWith("…")).toBe(true);
  });
  it("does not treat a free-form price description as authoritative", () => {
    const u = (description: unknown) => map({ data: { tours: [{ tour_id: 1, title: "Ok", price: { values: { amount: 5 }, description } }] } })![0].price!.unit;
    expect(u("per person")).toBe("per_person");
    expect(u("individual")).toBe("per_person");
    expect(u("per Group up to 10 people")).toBe("per_group");
    expect(u("something else")).toBe("unknown");
    expect(u(undefined)).toBe("unknown");
  });
});

describe("getYourGuide adapter", () => {
  it("does nothing without a token", async () => {
    const f = vi.fn();
    expect(await getYourGuide.search({ destinationId: "lisbon", category: null, text: null }, ctx(f as unknown as typeof fetch, {}))).toEqual({ status: "not_configured" });
    expect(f).not.toHaveBeenCalled();
  });
  it("sends the documented request: GET /1/tours with q, currency, cnt_language, limit and the X-ACCESS-TOKEN header", async () => {
    const f = vi.fn(okJson(fixture));
    const r = await getYourGuide.search({ destinationId: "lisbon", category: "food", text: null }, ctx(f as unknown as typeof fetch));
    expect(r.status).toBe("ok");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://api.getyourguide.com/1/tours");
    expect(u.searchParams.get("q")).toBe("Lisbon");
    expect(u.searchParams.get("currency")).toBe("USD");
    expect(u.searchParams.get("cnt_language")).toBe("en");
    expect(u.searchParams.get("limit")).toBe("20");
    expect((init.headers as Record<string, string>)["X-ACCESS-TOKEN"]).toBe(KEY);
    expect(url).not.toContain(KEY);
  });
  it("filters by free text locally and says so when nothing matches", async () => {
    const r = await getYourGuide.search({ destinationId: "lisbon", category: null, text: "minimal" }, ctx(okJson(fixture)));
    expect(r.status === "ok" && r.data.map((a) => a.externalId)).toEqual(["100002"]);
    const none = await getYourGuide.search({ destinationId: "lisbon", category: null, text: "zzzz" }, ctx(okJson(fixture)));
    expect(none).toEqual({ status: "ok", data: [], reason: "no_results" });
  });
  it("returns ok with no items and a reason for an unmapped destination, without calling the API", async () => {
    const f = vi.fn();
    expect(await getYourGuide.search({ destinationId: "atlantis", category: null, text: null }, ctx(f as unknown as typeof fetch))).toEqual({ status: "ok", data: [], reason: "destination_not_mapped" });
    expect(f).not.toHaveBeenCalled();
  });
  it("classifies failures and never leaks the token", async () => {
    const q = { destinationId: "lisbon", category: null, text: null } as const;
    const leaky = (code: number) => (async () => new Response(`denied for ${KEY}`, { status: code })) as typeof fetch;
    expect(await getYourGuide.search(q, ctx(leaky(401)))).toEqual({ status: "bad_credentials" });
    expect(await getYourGuide.search(q, ctx(leaky(429)))).toEqual({ status: "rate_limited" });
    expect(await getYourGuide.search(q, ctx(leaky(502)))).toEqual({ status: "unavailable" });
    expect(await getYourGuide.search(q, ctx(okJson({ nope: true })))).toEqual({ status: "bad_response" });
    const thrown = (async () => {
      throw new Error(`socket closed ${KEY}`);
    }) as typeof fetch;
    const r = await getYourGuide.search(q, ctx(thrown));
    expect(r).toEqual({ status: "unavailable" });
    expect(JSON.stringify(r)).not.toContain(KEY);
  });
});
