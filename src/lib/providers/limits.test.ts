import { describe, expect, it } from "vitest";
import { createRateLimiter, createTtlCache } from "./limits";

describe("createRateLimiter", () => {
  it("allows up to the limit per window, then refuses with a retry time", () => {
    let t = 0;
    const l = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => t });
    expect([1, 2, 3].map(() => l.take("a").allowed)).toEqual([true, true, true]);
    t = 10_000;
    expect(l.take("a")).toEqual({ allowed: false, retryAfterSeconds: 50 });
  });
  it("lets the window slide and keeps clients apart", () => {
    let t = 0;
    const l = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
    expect(l.take("a").allowed).toBe(true);
    expect(l.take("b").allowed).toBe(true);
    expect(l.take("a").allowed).toBe(false);
    t = 1000;
    expect(l.take("a").allowed).toBe(true);
  });
  it("does not count refused hits against the client", () => {
    let t = 0;
    const l = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
    l.take("a");
    for (let i = 0; i < 50; i++) l.take("a");
    t = 1000;
    expect(l.take("a").allowed).toBe(true);
  });
  it("bounds memory by dropping the least recently used key", () => {
    const l = createRateLimiter({ limit: 1, windowMs: 1000, maxKeys: 2, now: () => 0 });
    l.take("a");
    l.take("b");
    l.take("c"); // evicts a
    expect(l.take("a").allowed).toBe(true);
  });
});

describe("createTtlCache", () => {
  it("returns a value until the ttl, then forgets it", () => {
    let t = 0;
    const c = createTtlCache<string>({ ttlMs: 600_000, now: () => t });
    c.set("k", "v");
    t = 599_999;
    expect(c.get("k")).toBe("v");
    t = 600_000;
    expect(c.get("k")).toBeUndefined();
    expect(c.size).toBe(0);
  });
  it("bounds the number of entries", () => {
    const c = createTtlCache<number>({ ttlMs: 1000, maxEntries: 2, now: () => 0 });
    c.set("a", 1);
    c.set("b", 2);
    c.set("c", 3);
    expect(c.get("a")).toBeUndefined();
    expect(c.get("b")).toBe(2);
    expect(c.get("c")).toBe(3);
  });
});
