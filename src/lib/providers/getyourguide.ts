/**
 * GetYourGuide adapter. NOT VERIFIED AGAINST THE LIVE API: there are no credentials in this project,
 * so this was written from GetYourGuide's public OpenAPI spec (https://code.getyourguide.com/partner-api-spec/,
 * read 2026-12-24, see docs/PROVIDERS.md). The HTTP call is thin and separate from the pure mapper, and
 * the mapper is tested with fixtures shaped like the documented response. Confirm with a real partner token
 * before relying on it.
 *
 * Documented request used here: GET https://api.getyourguide.com/1/tours?q=<place name>&currency=USD
 * &cnt_language=en&limit=20 with the `X-ACCESS-TOKEN` header.
 */
import { requestJson } from "./http";
import { searchWord } from "./destinations";
import { cleanText, intInRange, safeHttpsUrl, toMinor } from "./sanitize";
import type { ActivityProvider, Env, ProviderActivity, ProviderContext, ProviderQuery, ProviderResult } from "./types";

export const GYG_TOKEN_ENV = "GETYOURGUIDE_API_TOKEN";
const API_BASE = "https://api.getyourguide.com";
/** Hosts a returned link or image may point to. The sandbox host (gygtest.net) is deliberately not allowed. */
export const GYG_LINK_HOSTS = ["www.getyourguide.com", "getyourguide.com"] as const;
export const GYG_IMAGE_HOSTS = ["cdn.getyourguide.com"] as const;
export const MAX_ITEMS = 20;
const MAX_SCANNED = 100;
const REQUEST_CURRENCY = "USD";

const tokenOf = (env: Env): string | null => {
  const t = env[GYG_TOKEN_ENV];
  return typeof t === "string" && /^[\x21-\x7e]{8,200}$/.test(t) ? t : null;
};
export const isGetYourGuideConfigured = (env: Env): boolean => tokenOf(env) !== null;

type MapContext = { destinationId: string; fetchedAt: string; currency: string };

const asRecord = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function summaryOf(value: unknown): string | null {
  // A display preview: longer text is cut (at 280 characters) rather than dropped.
  if (typeof value !== "string") return null;
  const full = cleanText(value.length > 6000 ? value.slice(0, 6000) : value, 6000);
  if (!full) return null;
  return full.length > 280 ? `${full.slice(0, 280).trimEnd()}…` : full;
}

const UNIT_MINUTES: Record<string, number> = { minute: 1, hour: 60, day: 1440 };

function durationOf(value: unknown): number | null {
  if (!Array.isArray(value)) return null;
  for (const d of value.slice(0, 5)) {
    const r = asRecord(d);
    if (!r || typeof r.duration !== "number" || typeof r.unit !== "string" || !Number.isFinite(r.duration) || r.duration <= 0) continue;
    const factor = UNIT_MINUTES[r.unit];
    if (!factor) continue;
    const minutes = Math.round(r.duration * factor);
    if (minutes >= 1 && minutes <= 43200) return minutes;
  }
  return null;
}

function unitOf(description: unknown): "per_person" | "per_group" | "unknown" {
  if (typeof description !== "string") return "unknown";
  if (/group/i.test(description)) return "per_group";
  if (/person|individual/i.test(description)) return "per_person";
  return "unknown";
}

/**
 * Pure mapper. Returns null when the response does not look like the documented shape (a bad
 * response), otherwise the valid items. Items that fail validation are dropped, never repaired.
 */
export function mapGetYourGuideTours(json: unknown, ctx: MapContext): ProviderActivity[] | null {
  const root = asRecord(json);
  const data = root && asRecord(root.data);
  if (!data || !Array.isArray(data.tours)) return null;
  const out: ProviderActivity[] = [];
  for (const raw of data.tours.slice(0, MAX_SCANNED)) {
    if (out.length >= MAX_ITEMS) break;
    const t = asRecord(raw);
    if (!t) continue;
    const id = intInRange(t.tour_id, 1, Number.MAX_SAFE_INTEGER);
    const title = cleanText(t.title, 200);
    if (id === null || !title) continue;

    // Price: absent means unknown; present but invalid drops the whole item.
    let price: ProviderActivity["price"] = null;
    const priceObj = asRecord(t.price);
    const values = priceObj && asRecord(priceObj.values);
    if (values && "amount" in values) {
      const minor = toMinor(values.amount, ctx.currency);
      if (minor === null) continue;
      price = { minor, currency: ctx.currency, unit: unitOf(priceObj?.description) };
    }

    const ratingValue = typeof t.overall_rating === "number" && Number.isFinite(t.overall_rating) && t.overall_rating >= 0 && t.overall_rating <= 5 ? t.overall_rating : null;
    const ratingCount = intInRange(t.number_of_ratings, 1, 10_000_000);
    const pic = Array.isArray(t.pictures) ? asRecord(t.pictures[0]) : null;
    const rawImage = pic ? (typeof pic.ssl_url === "string" ? pic.ssl_url : pic.url) : null;
    const imageUrl = typeof rawImage === "string" && !/[[\]{}]/.test(rawImage) ? safeHttpsUrl(rawImage, GYG_IMAGE_HOSTS) : null;
    const policy = asRecord(t.cancellation_policy);

    out.push({
      provider: "getyourguide",
      externalId: String(id),
      title,
      summary: summaryOf(t.abstract),
      destinationId: ctx.destinationId,
      category: null,
      durationMinutes: durationOf(t.durations),
      price,
      rating: ratingValue !== null && ratingCount !== null ? { value: ratingValue, count: ratingCount } : null,
      imageUrl,
      imageCredit: imageUrl && pic ? cleanText(pic.copyright, 120) : null,
      bookingUrl: safeHttpsUrl(t.url, GYG_LINK_HOSTS),
      freeCancellation: policy && policy.cancellable === true && (policy.cancellation_fee_value == null || policy.cancellation_fee_value === 0) ? true : null,
      fetchedAt: ctx.fetchedAt,
    });
  }
  return out;
}

export function matchesText(a: Pick<ProviderActivity, "title" | "summary">, text: string | null): boolean {
  if (!text) return true;
  const needle = text.toLowerCase();
  return a.title.toLowerCase().includes(needle) || (a.summary ?? "").toLowerCase().includes(needle);
}

async function search(query: ProviderQuery, ctx: ProviderContext): Promise<ProviderResult<ProviderActivity[]>> {
  const token = tokenOf(ctx.env);
  if (!token) return { status: "not_configured" };
  const place = searchWord("getyourguide", query.destinationId);
  if (!place) return { status: "ok", data: [], reason: "destination_not_mapped" };

  const url = new URL("/1/tours", API_BASE);
  url.searchParams.set("q", place);
  url.searchParams.set("currency", REQUEST_CURRENCY);
  url.searchParams.set("cnt_language", "en");
  url.searchParams.set("limit", String(MAX_ITEMS));

  const res = await requestJson(ctx.fetch, url.toString(), { method: "GET", headers: { "X-ACCESS-TOKEN": token, Accept: "application/json" } }, { timeoutMs: ctx.timeoutMs });
  if (res.status !== "ok") return res;
  const items = mapGetYourGuideTours(res.data, { destinationId: query.destinationId, fetchedAt: ctx.now().toISOString(), currency: REQUEST_CURRENCY });
  if (items === null) return { status: "bad_response" };
  // GetYourGuide's `q` is a place name, not free text, so the person's words are applied here.
  const filtered = items.filter((a) => matchesText(a, query.text));
  return filtered.length === 0 ? { status: "ok", data: [], reason: "no_results" } : { status: "ok", data: filtered };
}

export const getYourGuide: ActivityProvider = {
  id: "getyourguide",
  label: "GetYourGuide",
  isConfigured: isGetYourGuideConfigured,
  search,
};
