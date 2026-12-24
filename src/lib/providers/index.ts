/**
 * Provider registry. SERVER ONLY: credentials are read from process.env in here and nowhere else, and
 * `serverEnv()` refuses to run in a browser. Client code imports from ./types and ./status only.
 */
import { getYourGuide } from "./getyourguide";
import { viator } from "./viator";
import { PROVIDER_IDS, type ActivityProvider, type Env, type ProviderActivity, type ProviderContext, type ProviderId, type ProviderQuery, type ProviderResult, type ProviderStatusEntry, type SearchResponse, type StatusResponse } from "./types";

const PROVIDERS: readonly ActivityProvider[] = [getYourGuide, viator];

export function getProviders(): readonly ActivityProvider[] {
  return PROVIDERS;
}

/** The environment for adapters. Throws if this module is ever bundled into client code. */
export function serverEnv(): Env {
  if (typeof window !== "undefined") throw new Error("Provider credentials are server-side only.");
  return process.env;
}

export function configuredStatus(env: Env): StatusResponse {
  return { providers: PROVIDERS.map((p) => ({ id: p.id, label: p.label, configured: p.isConfigured(env) })) };
}

export type ResultCache = {
  get(key: string): ProviderResult<ProviderActivity[]> | undefined;
  set(key: string, value: ProviderResult<ProviderActivity[]>): void;
};

const SECRET_ENV_NAMES = ["GETYOURGUIDE_API_TOKEN", "VIATOR_API_KEY"] as const;
const secretsIn = (env: Env): string[] => SECRET_ENV_NAMES.map((n) => env[n]).filter((v): v is string => typeof v === "string" && v.length >= 8);

/** Belt and braces: an upstream that echoed our key into a field would otherwise reach the browser. Such items are dropped. */
function withoutSecrets(result: ProviderResult<ProviderActivity[]>, secrets: string[]): ProviderResult<ProviderActivity[]> {
  if (result.status !== "ok" || secrets.length === 0) return result;
  const data = result.data.filter((a) => {
    const text = JSON.stringify(a);
    return !secrets.some((s) => text.includes(s) || text.includes(encodeURIComponent(s)));
  });
  return data.length === result.data.length ? result : { ...result, data };
}

export const cacheKey = (id: ProviderId, q: ProviderQuery) => [id, q.destinationId, q.category ?? "", (q.text ?? "").toLowerCase()].join("|");

/**
 * Runs every configured adapter in parallel. Each is isolated: an adapter that throws or fails never
 * hides the other. Unconfigured adapters are never called. Only `ok` results are cached.
 */
export async function searchAll(
  query: ProviderQuery,
  ctx: ProviderContext,
  cache?: ResultCache,
): Promise<Record<ProviderId, ProviderResult<ProviderActivity[]>>> {
  const entries = await Promise.all(
    PROVIDERS.map(async (p): Promise<[ProviderId, ProviderResult<ProviderActivity[]>]> => {
      if (!p.isConfigured(ctx.env)) return [p.id, { status: "not_configured" }];
      const key = cacheKey(p.id, query);
      const hit = cache?.get(key);
      if (hit) return [p.id, hit];
      try {
        const result = withoutSecrets(await p.search(query, ctx), secretsIn(ctx.env));
        if (result.status === "ok") cache?.set(key, result);
        return [p.id, result];
      } catch {
        // An adapter bug must not take the other provider down, and its message could carry anything.
        return [p.id, { status: "unavailable" }];
      }
    }),
  );
  return Object.fromEntries(entries) as Record<ProviderId, ProviderResult<ProviderActivity[]>>;
}

/** The JSON the search route returns: only our own fields and validated activities. */
export function toSearchResponse(results: Record<ProviderId, ProviderResult<ProviderActivity[]>>): SearchResponse {
  const providers: ProviderStatusEntry[] = [];
  const activities: ProviderActivity[] = [];
  for (const id of PROVIDER_IDS) {
    const r = results[id];
    const label = PROVIDERS.find((p) => p.id === id)!.label;
    if (r.status === "ok") {
      providers.push({ id, label, status: "ok", count: r.data.length, ...(r.reason ? { reason: r.reason } : {}) });
      activities.push(...r.data);
    } else {
      providers.push({ id, label, status: r.status, count: 0 });
    }
  }
  return { providers, activities };
}
