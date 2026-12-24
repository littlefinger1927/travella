import { describe, expect, it, vi } from "vitest";
import { requestJson } from "./http";

const KEY = "sekrit-key-1234567890";
const res = (status: number, body: string, headers: Record<string, string> = {}) => new Response(body, { status, headers });

describe("requestJson", () => {
  it("returns parsed JSON on 200", async () => {
    const fetchMock = vi.fn(async () => res(200, '{"a":1}'));
    const r = await requestJson(fetchMock as unknown as typeof fetch, "https://api.example/x", { method: "GET" }, { timeoutMs: 100 });
    expect(r).toEqual({ status: "ok", data: { a: 1 } });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.cache).toBe("no-store");
    expect(init.redirect).toBe("error");
  });
  it.each([
    [401, "bad_credentials"],
    [403, "bad_credentials"],
    [429, "rate_limited"],
    [500, "unavailable"],
    [503, "unavailable"],
    [400, "bad_response"],
    [404, "bad_response"],
    [302, "bad_response"],
  ])("maps HTTP %i to %s without echoing the body", async (code, expected) => {
    const r = await requestJson((async () => res(code, `oops ${KEY}`)) as typeof fetch, "https://api.example/x", { method: "GET" }, { timeoutMs: 100 });
    expect(r).toEqual({ status: expected });
    expect(JSON.stringify(r)).not.toContain(KEY);
  });
  it("maps invalid JSON and oversized bodies to bad_response", async () => {
    expect(await requestJson((async () => res(200, "not json")) as typeof fetch, "https://api.example/x", { method: "GET" }, { timeoutMs: 100 })).toEqual({ status: "bad_response" });
    const big = JSON.stringify({ x: "y".repeat(2_100_000) });
    expect(await requestJson((async () => res(200, big)) as typeof fetch, "https://api.example/x", { method: "GET" }, { timeoutMs: 100 })).toEqual({ status: "bad_response" });
  });
  it("stops reading a streamed body that passes the cap, with or without Content-Length", async () => {
    for (const withLength of [false, true]) {
      let pulled = 0;
      let cancelled = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(c) {
          pulled++;
          c.enqueue(new Uint8Array(500_000).fill(120));
          if (pulled > 1000) c.close();
        },
        cancel() {
          cancelled = true;
        },
      });
      const headers: Record<string, string> = withLength ? { "content-length": "999999999" } : {};
      const r = await requestJson((async () => new Response(stream, { status: 200, headers })) as typeof fetch, "https://api.example/x", { method: "GET" }, { timeoutMs: 1000 });
      expect(r).toEqual({ status: "bad_response" });
      expect(pulled).toBeLessThan(10);
      if (!withLength) expect(cancelled).toBe(true);
    }
  });
  it("rejects early on a too-large Content-Length without reading the body", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(10)); } });
    const r = await requestJson((async () => new Response(stream, { status: 200, headers: { "content-length": "5000000" } })) as typeof fetch, "https://api.example/x", { method: "GET" }, { timeoutMs: 1000 });
    expect(r).toEqual({ status: "bad_response" });
    expect(pulled).toBeLessThan(3);
  });
  it("maps a timeout to unavailable and does not retry (quota)", async () => {
    const fetchMock = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))));
    const r = await requestJson(fetchMock as unknown as typeof fetch, "https://api.example/x", { method: "GET" }, { timeoutMs: 20 });
    expect(r).toEqual({ status: "unavailable" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("retries a GET once on a network error, then gives up", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError(`fetch failed for key ${KEY}`);
    });
    const r = await requestJson(fetchMock as unknown as typeof fetch, "https://api.example/x", { method: "GET" }, { timeoutMs: 100 });
    expect(r).toEqual({ status: "unavailable" });
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("recovers when the single retry succeeds", async () => {
    let n = 0;
    const fetchMock = vi.fn(async () => {
      if (n++ === 0) throw new TypeError("boom");
      return res(200, "[]");
    });
    expect(await requestJson(fetchMock as unknown as typeof fetch, "https://api.example/x", { method: "GET" }, { timeoutMs: 100 })).toEqual({ status: "ok", data: [] });
  });
  it("never retries a POST", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("boom");
    });
    expect(await requestJson(fetchMock as unknown as typeof fetch, "https://api.example/x", { method: "POST", body: "{}" }, { timeoutMs: 100 })).toEqual({ status: "unavailable" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
