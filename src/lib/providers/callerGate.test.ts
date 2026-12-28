import { describe, expect, it } from "vitest";
import { createCallerGate } from "./callerGate";

const from = (ip: string) => new Request("http://localhost/x", { headers: { "x-forwarded-for": ip } });
const env = { TRUSTED_PROXY_HOPS: "1" };
const gate = () => createCallerGate({ perClient: 2, unknown: 1, global: 3, now: () => 0 });

describe("createCallerGate", () => {
  it("limits one caller without touching another", () => {
    const g = gate();
    expect([1, 2, 3].map(() => g.allow(from("1.1.1.1"), env, true))).toEqual([true, true, false]);
    expect(g.allow(from("2.2.2.2"), env, true)).toBe(true);
    expect(g.allow(from("3.3.3.3"), env, true)).toBe(false);
  });

  it("shares a small allowance between callers it cannot tell apart, and cached answers cost none of it", () => {
    const g = gate();
    expect(g.allow(from("1.1.1.1"), {}, true)).toBe(true);
    expect(g.allow(from("2.2.2.2"), {}, true)).toBe(false);
    expect(g.allow(from("2.2.2.2"), {}, false)).toBe(true);
  });
});
