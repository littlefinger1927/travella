/** Display helpers for provider activities. Pure and client-safe. */
import { currencyExponent } from "./sanitize";
import type { ProviderActivity } from "./types";

/** "$25.50", "€59.90", "¥1,500": the provider's own currency, never converted. */
export function formatMinor(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / 10 ** currencyExponent(currency));
}

/** The price line, e.g. "from $25.50 USD per person". Null when the provider gave no price. */
export function priceLine(price: ProviderActivity["price"]): string | null {
  if (!price) return null;
  const unit = price.unit === "per_person" ? " per person" : price.unit === "per_group" ? " per group" : "";
  return `from ${formatMinor(price.minor, price.currency)} ${price.currency}${unit}`;
}

export function formatAsOf(iso: string, locale = "en-US", timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "an unknown time";
  return d.toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });
}

/** The provenance label: "Price from Viator, as of Dec 24, 10:00 AM". */
export function priceLabel(providerLabel: string, fetchedAt: string, locale = "en-US", timeZone?: string): string {
  return `Price from ${providerLabel}, as of ${formatAsOf(fetchedAt, locale, timeZone)}`;
}

export function durationWords(minutes: number | null): string | null {
  if (minutes === null) return null;
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0 && h % 24 === 0) return h === 24 ? "1 day" : `${h / 24} days`;
  return m === 0 ? `${h} ${h === 1 ? "hour" : "hours"}` : `${h} h ${m} min`;
}
