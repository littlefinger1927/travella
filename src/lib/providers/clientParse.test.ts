import { describe, expect, it } from "vitest";
import { httpsUrl, parseSearchResponse, parseStatusResponse } from "./clientParse";
import { durationWords, formatAsOf, formatMinor, priceLabel, priceLine } from "./format";

const good = {
  provider: "viator", externalId: "1P1", title: "Walk", summary: "Nice", destinationId: "lisbon", category: null, durationMinutes: 90,
  price: { minor: 5990, currency: "EUR", unit: "unknown" }, rating: { value: 4.5, count: 3 }, imageUrl: "https://hare-media-cdn.tripadvisor.com/a.jpg",
  imageCredit: null, bookingUrl: "https://www.viator.com/x", freeCancellation: true, fetchedAt: "2026-12-24T10:00:00.000Z",
};
const res = (activities: unknown[], providers: unknown[] = [{ id: "viator", status: "ok", count: 1 }]) => ({ providers, activities });

describe("parseSearchResponse", () => {
  it("accepts what the route sends", () => {
    const r = parseSearchResponse(res([good]))!;
    expect(r.activities).toEqual([good]);
    expect(r.providers).toEqual([{ id: "viator", label: "Viator", status: "ok", count: 1 }]);
  });
  it("rejects a body that is not the promised shape", () => {
    for (const bad of [null, [], {}, { providers: 1, activities: [] }, res([], [{ id: "evil", status: "ok" }]), res([], [{ id: "viator", status: "weird" }])]) expect(parseSearchResponse(bad)).toBeNull();
  });
  it("drops activities with markup or bad numbers, and nulls unsafe links", () => {
    const r = parseSearchResponse(res([{ ...good, title: "<b>x</b>" }, { ...good, price: { minor: -1, currency: "USD", unit: "unknown" } }, { ...good, price: { minor: 1.5, currency: "USD", unit: "unknown" } }, { ...good, provider: "nope" }, { ...good, bookingUrl: "javascript:alert(1)", imageUrl: "http://x.example/a.jpg" }]))!;
    expect(r.activities).toHaveLength(1);
    expect(r.activities[0]).toMatchObject({ bookingUrl: null, imageUrl: null });
  });
  it("keeps an activity with no price", () => {
    expect(parseSearchResponse(res([{ ...good, price: null }]))!.activities[0].price).toBeNull();
  });
  it("httpsUrl only passes https without credentials", () => {
    expect(httpsUrl("https://a.example/x")).toBe("https://a.example/x");
    for (const bad of ["http://a.example", "https://u:p@a.example", "ftp://a", "", 3, null]) expect(httpsUrl(bad)).toBeNull();
  });
});

describe("parseStatusResponse", () => {
  it("accepts names and a boolean only", () => {
    expect(parseStatusResponse({ providers: [{ id: "viator", label: "x", configured: true }] })).toEqual([{ id: "viator", label: "Viator", configured: true }]);
    expect(parseStatusResponse({ providers: [{ id: "viator", configured: "yes" }] })).toBeNull();
    expect(parseStatusResponse(null)).toBeNull();
  });
});

describe("format", () => {
  it("shows the provider currency as returned, with its code", () => {
    expect(formatMinor(5990, "EUR")).toBe("€59.90");
    expect(formatMinor(1500, "JPY")).toBe("¥1,500");
    expect(priceLine({ minor: 2550, currency: "USD", unit: "per_person" })).toBe("from $25.50 USD per person");
    expect(priceLine({ minor: 5990, currency: "EUR", unit: "unknown" })).toBe("from €59.90 EUR");
    expect(priceLine({ minor: 8000, currency: "USD", unit: "per_group" })).toBe("from $80.00 USD per group");
    expect(priceLine(null)).toBeNull();
  });
  it("labels provenance exactly as the milestone requires", () => {
    expect(priceLabel("Viator", "2026-12-24T10:00:00.000Z", "en-US", "UTC")).toBe("Price from Viator, as of Dec 24, 10:00 AM");
    expect(formatAsOf("nope")).toBe("an unknown time");
  });
  it("words durations", () => {
    expect([null, 45, 60, 150, 120, 1440, 2880].map(durationWords)).toEqual([null, "45 min", "1 hour", "2 h 30 min", "2 hours", "1 day", "2 days"]);
  });
});
