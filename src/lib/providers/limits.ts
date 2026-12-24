/**
 * Small in-memory rate limiter and response cache for the provider search route. Both take an
 * injectable clock. They live in one server instance's memory only: with several instances (or a
 * serverless host) each has its own, so production needs a shared limiter (see docs/PROVIDERS.md).
 */

export function createRateLimiter(opts: { limit: number; windowMs: number; maxKeys?: number; now: () => number }) {
  const maxKeys = opts.maxKeys ?? 1000;
  const hits = new Map<string, number[]>();
  return {
    /** Records a hit for `key` and says whether it is allowed. A refused hit is not recorded. */
    take(key: string): { allowed: boolean; retryAfterSeconds: number } {
      const t = opts.now();
      const recent = (hits.get(key) ?? []).filter((x) => t - x < opts.windowMs);
      if (recent.length >= opts.limit) {
        hits.set(key, recent);
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + opts.windowMs - t) / 1000)) };
      }
      recent.push(t);
      hits.delete(key);
      hits.set(key, recent); // re-insert so the Map stays in least-recently-used order
      if (hits.size > maxKeys) {
        const oldest = hits.keys().next().value;
        if (oldest !== undefined) hits.delete(oldest);
      }
      return { allowed: true, retryAfterSeconds: 0 };
    },
    get size() {
      return hits.size;
    },
  };
}

export function createTtlCache<V>(opts: { ttlMs: number; maxEntries?: number; now: () => number }) {
  const maxEntries = opts.maxEntries ?? 200;
  const store = new Map<string, { value: V; expires: number }>();
  return {
    get(key: string): V | undefined {
      const e = store.get(key);
      if (!e) return undefined;
      if (opts.now() >= e.expires) {
        store.delete(key);
        return undefined;
      }
      return e.value;
    },
    set(key: string, value: V) {
      store.delete(key);
      store.set(key, { value, expires: opts.now() + opts.ttlMs });
      while (store.size > maxEntries) {
        const oldest = store.keys().next().value;
        if (oldest === undefined) break;
        store.delete(oldest);
      }
    },
    get size() {
      return store.size;
    },
  };
}
