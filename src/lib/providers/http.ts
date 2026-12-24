/**
 * The thin HTTP layer shared by the adapters. It never returns upstream text: only parsed JSON on
 * success or one of our own statuses, so a key can never leak through an error message.
 */
import type { ProviderResult } from "./types";

export const DEFAULT_TIMEOUT_MS = 6000;
export const MAX_BODY_CHARS = 2_000_000;

export async function requestJson(
  fetchFn: typeof fetch,
  url: string,
  init: Omit<RequestInit, "signal" | "cache" | "redirect"> & { method: "GET" | "POST" },
  opts: { timeoutMs?: number } = {},
): Promise<ProviderResult<unknown>> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // One retry for a network error on a GET. Never for a timeout (it may already have used quota) or a POST.
  const attempts = init.method === "GET" ? 2 : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const response = await fetchFn(url, { ...init, signal: controller.signal, cache: "no-store", redirect: "error" });
      const code = response.status;
      if (code === 401 || code === 403) return { status: "bad_credentials" };
      if (code === 429) return { status: "rate_limited" };
      if (code >= 500) return { status: "unavailable" };
      if (code < 200 || code >= 300) return { status: "bad_response" };
      const text = await response.text();
      if (text.length > MAX_BODY_CHARS) return { status: "bad_response" };
      try {
        return { status: "ok", data: JSON.parse(text) as unknown };
      } catch {
        return { status: "bad_response" };
      }
    } catch {
      if (timedOut) return { status: "unavailable" };
      if (attempt === attempts) return { status: "unavailable" };
    } finally {
      clearTimeout(timer);
    }
  }
  return { status: "unavailable" };
}
