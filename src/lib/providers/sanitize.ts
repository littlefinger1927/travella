/**
 * Strict, boring validators for untrusted provider fields. Each returns null instead of repairing
 * a value: callers drop the field (or the whole item) when it fails.
 */

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " " };

/**
 * Plain text from a provider string: removes script/style blocks and tags, decodes a handful of
 * entities, drops control characters and collapses whitespace. Returns null when the input is not a
 * string, ends up empty, or is longer than `max` after cleaning (the caller drops it).
 */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  if (value.length > max * 8 + 2000) return null; // absurd input, do not even scan it
  let s = value.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ");
  s = s.replace(/<br\s*\/?>|<\/p>|<\/li>|<\/div>/gi, " ");
  s = s.replace(/<[^>]*>?/g, " ");
  s = s.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENTITIES[m] ?? m);
  // A decoded entity may have produced a bracket again; the output is plain text, so remove them.
  s = s.replace(/[<>]/g, " ");
  s = s.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  if (s.length === 0 || s.length > max) return null;
  return s;
}

/** An https URL on exactly one of `hosts` (no credentials, no port), at most 2000 characters. */
export function safeHttpsUrl(value: unknown, hosts: readonly string[]): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password || url.port) return null;
  if (!hosts.includes(url.hostname)) return null;
  return value;
}

export function validCurrency(value: unknown): string | null {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) return null;
  try {
    new Intl.NumberFormat("en", { style: "currency", currency: value });
  } catch {
    return null;
  }
  return value;
}

export function currencyExponent(currency: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

/** A major-unit amount (15.15) to integer minor units (1515) for `currency`. Null when it is not a sane non-negative number. */
export function toMinor(amount: unknown, currency: string): number | null {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > 1e9) return null;
  return Math.round(amount * 10 ** currencyExponent(currency));
}

/** Integer in [min, max], or null. */
export function intInRange(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}
