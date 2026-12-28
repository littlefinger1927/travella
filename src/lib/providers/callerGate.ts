/**
 * The layered limit the activity search uses, for other routes. SERVER ONLY. A caller's own allowance
 * comes first, so a refused one never touches anyone else's. Callers who cannot be told apart share a
 * smaller bucket. In memory, per server instance (see docs/PROVIDERS.md).
 */
import { clientKey, trustedHops } from "./handler";
import { createRateLimiter } from "./limits";
import type { Env } from "./types";

export function createCallerGate(opts: { perClient: number; unknown: number; global: number; now: () => number }) {
  const windowMs = 60_000;
  const client = createRateLimiter({ limit: opts.perClient, windowMs, now: opts.now });
  const unknown = createRateLimiter({ limit: opts.unknown, windowMs, maxKeys: 1, now: opts.now });
  const global = createRateLimiter({ limit: opts.global, windowMs, maxKeys: 1, now: opts.now });
  return {
    /** `needsCall` is false for an answer already cached, which costs the shared allowance nothing. */
    allow(request: Request, env: Env, needsCall: boolean): boolean {
      const key = clientKey(request.headers, trustedHops(env));
      if (key && !client.take(key).allowed) return false;
      if (!needsCall) return true;
      if (key === null && !unknown.take("unknown").allowed) return false;
      return global.take("all").allowed;
    },
  };
}
