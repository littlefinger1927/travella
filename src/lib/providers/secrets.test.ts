import { describe, expect, it, vi } from "vitest";
import { searchAll, toSearchResponse } from "./index";
import type { ProviderContext } from "./types";

const GYG_KEY = "gyg-LEAKME-1234567890";
const VIA_KEY = "viator-LEAKME-1234567890";
const NOW = new Date("2026-12-24T10:00:00.000Z");
const env = { GETYOURGUIDE_API_TOKEN: GYG_KEY, VIATOR_API_KEY: VIA_KEY };
const q = { destinationId: "lisbon", category: null, text: null } as const;

function ctxWith(fetchFn: typeof fetch): ProviderContext {
  return { fetch: fetchFn, env, now: () => NOW, timeoutMs: 100 };
}

describe("credentials never leave the server", () => {
  it("a key echoed by the upstream is dropped, not returned", async () => {
    const f = (async (url: string) =>
      String(url).includes("getyourguide")
        ? new Response(JSON.stringify({ data: { tours: [{ tour_id: 1, title: `Walk ${GYG_KEY}` }, { tour_id: 2, title: "Clean" }] } }))
        : new Response(JSON.stringify({ products: { results: [{ productCode: "1P1", title: "Ok", description: `echo ${VIA_KEY}` }] } }))) as typeof fetch;
    const body = toSearchResponse(await searchAll(q, ctxWith(f)));
    expect(JSON.stringify(body)).not.toMatch(/LEAKME/);
    expect(body.activities.map((a) => a.title)).toEqual(["Clean"]);
  });
  it("no result for any failure mode contains a key", async () => {
    const modes: typeof fetch[] = [
      (async () => new Response(`bad ${GYG_KEY} ${VIA_KEY}`, { status: 401 })) as typeof fetch,
      (async () => new Response(`bad ${GYG_KEY} ${VIA_KEY}`, { status: 429 })) as typeof fetch,
      (async () => new Response(`bad ${GYG_KEY} ${VIA_KEY}`, { status: 500 })) as typeof fetch,
      (async () => new Response(`not json ${GYG_KEY} ${VIA_KEY}`, { status: 200 })) as typeof fetch,
      (async () => {
        throw new Error(`network ${GYG_KEY} ${VIA_KEY}`);
      }) as typeof fetch,
    ];
    for (const m of modes) {
      const results = await searchAll(q, ctxWith(m));
      expect(JSON.stringify(results)).not.toMatch(/LEAKME/);
      expect(JSON.stringify(toSearchResponse(results))).not.toMatch(/LEAKME/);
    }
  });
  it("keys travel in headers only, never in a URL", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    await searchAll(q, ctxWith(f as unknown as typeof fetch));
    for (const [url] of f.mock.calls as unknown as [string][]) expect(url).not.toMatch(/LEAKME/);
  });
});
