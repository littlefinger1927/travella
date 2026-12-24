/**
 * Viator adapter. NOT VERIFIED AGAINST THE LIVE API: there are no credentials in this project, so this
 * was written from Viator's public Partner API v2 documentation (https://docs.viator.com/partner-api/technical/,
 * read 2026-12-24, see docs/PROVIDERS.md). The HTTP call is thin and separate from the pure mapper, and the
 * mapper is tested with fixtures shaped like the documented response. Confirm with a real partner key
 * (in Viator's sandbox first) before relying on it.
 *
 * Documented request used here: POST https://api.viator.com/partner/search/freetext with headers
 * `exp-api-key`, `Accept: application/json;version=2.0`, `Accept-Language`, and a body of
 * { searchTerm, searchTypes: [{ searchType: "PRODUCTS", pagination }], currency }.
 * Viator's docs say to test in sandbox (api.sandbox.viator.com); set VIATOR_USE_SANDBOX=true for that.
 */
import { requestJson } from "./http";
import { searchWord } from "./destinations";
import { cleanText, intInRange, safeHttpsUrl, toMinor, validCurrency } from "./sanitize";
import { MAX_ITEMS } from "./getyourguide";
import type { ActivityProvider, Env, ProviderActivity, ProviderContext, ProviderQuery, ProviderResult } from "./types";

export const VIATOR_KEY_ENV = "VIATOR_API_KEY";
export const VIATOR_SANDBOX_ENV = "VIATOR_USE_SANDBOX";
const PROD_BASE = "https://api.viator.com/partner";
const SANDBOX_BASE = "https://api.sandbox.viator.com/partner";
/** Hosts a returned link or image may point to. Sandbox and staging hosts are deliberately not allowed. */
export const VIATOR_LINK_HOSTS = ["www.viator.com", "viator.com"] as const;
export const VIATOR_IMAGE_HOSTS = ["hare-media-cdn.tripadvisor.com"] as const;
const MAX_SCANNED = 100;
const REQUEST_CURRENCY = "USD";

const keyOf = (env: Env): string | null => {
  const k = env[VIATOR_KEY_ENV];
  return typeof k === "string" && /^[\x21-\x7e]{8,200}$/.test(k) ? k : null;
};
export const isViatorConfigured = (env: Env): boolean => keyOf(env) !== null;

const asRecord = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function summaryOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const full = cleanText(value.length > 6000 ? value.slice(0, 6000) : value, 6000);
  if (!full) return null;
  return full.length > 280 ? `${full.slice(0, 280).trimEnd()}…` : full;
}

function imageOf(images: unknown): string | null {
  if (!Array.isArray(images)) return null;
  const list = images.slice(0, 10).map(asRecord).filter((x): x is Record<string, unknown> => x !== null);
  const cover = list.find((i) => i.isCover === true) ?? list[0];
  if (!cover || !Array.isArray(cover.variants)) return null;
  let best: { url: string; distance: number } | null = null;
  for (const raw of cover.variants.slice(0, 30)) {
    const v = asRecord(raw);
    if (!v || typeof v.width !== "number") continue;
    const url = safeHttpsUrl(v.url, VIATOR_IMAGE_HOSTS);
    if (!url) continue;
    const distance = Math.abs(v.width - 480);
    if (!best || distance < best.distance) best = { url, distance };
  }
  return best?.url ?? null;
}

/**
 * Pure mapper. Returns null when the response does not look like the documented shape (a bad
 * response), otherwise the valid items. Items that fail validation are dropped, never repaired.
 */
export function mapViatorProducts(json: unknown, ctx: { destinationId: string; fetchedAt: string }): ProviderActivity[] | null {
  const root = asRecord(json);
  const products = root && asRecord(root.products);
  if (!products || !Array.isArray(products.results)) return null;
  const out: ProviderActivity[] = [];
  for (const raw of products.results.slice(0, MAX_SCANNED)) {
    if (out.length >= MAX_ITEMS) break;
    const p = asRecord(raw);
    if (!p) continue;
    const code = typeof p.productCode === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(p.productCode) ? p.productCode : null;
    const title = cleanText(p.title, 200);
    if (!code || !title) continue;

    // Price: absent means unknown; present but invalid (amount or currency) drops the whole item.
    let price: ProviderActivity["price"] = null;
    const pricing = asRecord(p.pricing);
    const summary = pricing && asRecord(pricing.summary);
    if (summary && "fromPrice" in summary) {
      const currency = validCurrency(pricing?.currency);
      const minor = currency ? toMinor(summary.fromPrice, currency) : null;
      if (!currency || minor === null) continue;
      price = { minor, currency, unit: "unknown" };
    }

    const reviews = asRecord(p.reviews);
    const ratingValue = reviews && typeof reviews.combinedAverageRating === "number" && Number.isFinite(reviews.combinedAverageRating) && reviews.combinedAverageRating >= 0 && reviews.combinedAverageRating <= 5 ? reviews.combinedAverageRating : null;
    const ratingCount = reviews ? intInRange(reviews.totalReviews, 1, 10_000_000) : null;
    const duration = asRecord(p.duration);

    out.push({
      provider: "viator",
      externalId: code,
      title,
      summary: summaryOf(p.description),
      destinationId: ctx.destinationId,
      category: null,
      durationMinutes: duration ? intInRange(duration.fixedDurationInMinutes, 1, 43200) : null,
      price,
      rating: ratingValue !== null && ratingCount !== null ? { value: ratingValue, count: ratingCount } : null,
      imageUrl: imageOf(p.images),
      imageCredit: null,
      bookingUrl: safeHttpsUrl(p.productUrl, VIATOR_LINK_HOSTS),
      freeCancellation: Array.isArray(p.flags) && p.flags.includes("FREE_CANCELLATION") ? true : null,
      fetchedAt: ctx.fetchedAt,
    });
  }
  return out;
}

async function search(query: ProviderQuery, ctx: ProviderContext): Promise<ProviderResult<ProviderActivity[]>> {
  const key = keyOf(ctx.env);
  if (!key) return { status: "not_configured" };
  const place = searchWord("viator", query.destinationId);
  if (!place) return { status: "ok", data: [], reason: "destination_not_mapped" };

  const base = ctx.env[VIATOR_SANDBOX_ENV] === "true" ? SANDBOX_BASE : PROD_BASE;
  const body = {
    searchTerm: query.text ? `${place} ${query.text}` : place,
    searchTypes: [{ searchType: "PRODUCTS", pagination: { start: 1, count: MAX_ITEMS } }],
    currency: REQUEST_CURRENCY,
  };
  const res = await requestJson(
    ctx.fetch,
    `${base}/search/freetext`,
    {
      method: "POST",
      headers: { "exp-api-key": key, Accept: "application/json;version=2.0", "Accept-Language": "en-US", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    { timeoutMs: ctx.timeoutMs },
  );
  if (res.status !== "ok") return res;
  const items = mapViatorProducts(res.data, { destinationId: query.destinationId, fetchedAt: ctx.now().toISOString() });
  if (items === null) return { status: "bad_response" };
  return items.length === 0 ? { status: "ok", data: [], reason: "no_results" } : { status: "ok", data: items };
}

export const viator: ActivityProvider = { id: "viator", label: "Viator", isConfigured: isViatorConfigured, search };
