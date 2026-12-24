/**
 * The browser re-checks what the route sent before rendering it: the server is trusted, but a stub,
 * a proxy or a bug must still never put a non-https link or markup in front of someone. Pure and client-safe.
 */
import { PROVIDER_IDS, PROVIDER_LABELS, type ProviderActivity, type ProviderId, type ProviderStatusEntry, type SearchResponse } from "./types";

const STATUSES = ["ok", "not_configured", "bad_credentials", "rate_limited", "unavailable", "bad_response"] as const;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max && !/[<>]/.test(v) ? v : null);

export function httpsUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 2000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? v : null;
  } catch {
    return null;
  }
}

function activity(raw: unknown): ProviderActivity | null {
  const a = rec(raw);
  if (!a) return null;
  const provider = (PROVIDER_IDS as readonly unknown[]).includes(a.provider) ? (a.provider as ProviderId) : null;
  const externalId = str(a.externalId, 60);
  const title = str(a.title, 200);
  const destinationId = str(a.destinationId, 40);
  const fetchedAt = typeof a.fetchedAt === "string" && !Number.isNaN(Date.parse(a.fetchedAt)) ? a.fetchedAt : null;
  if (!provider || !externalId || !title || !destinationId || !fetchedAt) return null;
  let price: ProviderActivity["price"] = null;
  if (a.price !== null && a.price !== undefined) {
    const p = rec(a.price);
    if (!p || !Number.isInteger(p.minor) || (p.minor as number) < 0 || typeof p.currency !== "string" || !/^[A-Z]{3}$/.test(p.currency)) return null;
    if (!(p.unit === "per_person" || p.unit === "per_group" || p.unit === "unknown")) return null;
    price = { minor: p.minor as number, currency: p.currency, unit: p.unit };
  }
  const r = rec(a.rating);
  const rating = r && typeof r.value === "number" && r.value >= 0 && r.value <= 5 && Number.isInteger(r.count) && (r.count as number) > 0 ? { value: r.value, count: r.count as number } : null;
  return {
    provider,
    externalId,
    title,
    summary: str(a.summary, 400),
    destinationId,
    category: null,
    durationMinutes: typeof a.durationMinutes === "number" && Number.isInteger(a.durationMinutes) && a.durationMinutes > 0 ? a.durationMinutes : null,
    price,
    rating,
    imageUrl: httpsUrl(a.imageUrl),
    imageCredit: str(a.imageCredit, 120),
    bookingUrl: httpsUrl(a.bookingUrl),
    freeCancellation: a.freeCancellation === true ? true : null,
    fetchedAt,
  };
}

/** Null when the body is not the shape the route promises. Activities that fail are dropped. */
export function parseSearchResponse(json: unknown): SearchResponse | null {
  const root = rec(json);
  if (!root || !Array.isArray(root.providers) || !Array.isArray(root.activities)) return null;
  const providers: ProviderStatusEntry[] = [];
  for (const raw of root.providers.slice(0, 4)) {
    const p = rec(raw);
    if (!p || !(PROVIDER_IDS as readonly unknown[]).includes(p.id) || !(STATUSES as readonly unknown[]).includes(p.status)) return null;
    const id = p.id as ProviderId;
    const reason = p.reason === "destination_not_mapped" || p.reason === "no_results" ? p.reason : undefined;
    providers.push({ id, label: PROVIDER_LABELS[id], status: p.status as ProviderStatusEntry["status"], count: Number.isInteger(p.count) ? (p.count as number) : 0, ...(reason ? { reason } : {}) });
  }
  return { providers, activities: root.activities.slice(0, 60).map(activity).filter((a): a is ProviderActivity => a !== null) };
}

export function parseStatusResponse(json: unknown): { id: ProviderId; label: string; configured: boolean }[] | null {
  const root = rec(json);
  if (!root || !Array.isArray(root.providers)) return null;
  const out: { id: ProviderId; label: string; configured: boolean }[] = [];
  for (const raw of root.providers.slice(0, 4)) {
    const p = rec(raw);
    if (!p || !(PROVIDER_IDS as readonly unknown[]).includes(p.id) || typeof p.configured !== "boolean") return null;
    const id = p.id as ProviderId;
    out.push({ id, label: PROVIDER_LABELS[id], configured: p.configured });
  }
  return out;
}
