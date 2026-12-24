/**
 * Types for booking-partner activity providers (GetYourGuide, Viator). Pure types, safe to import from
 * client code. Everything a provider returns is untrusted until a strict mapper has validated it.
 */
import type { Interest, PricingUnit } from "@/lib/planner/types";

export const PROVIDER_IDS = ["getyourguide", "viator"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const PROVIDER_LABELS: Record<ProviderId, string> = { getyourguide: "GetYourGuide", viator: "Viator" };

export type ProviderActivity = {
  provider: ProviderId;
  externalId: string;
  title: string;
  summary: string | null;
  /** The destination the search was for. Providers do not tell us which of our destinations an item is in. */
  destinationId: string;
  /** Always null today: neither provider's documented search returns a category we can map without guessing. */
  category: Interest | null;
  durationMinutes: number | null;
  /** Integer minor units of `currency`, exactly as the provider returned it (no conversion). */
  price: { minor: number; currency: string; unit: PricingUnit | "unknown" } | null;
  rating: { value: number; count: number } | null;
  imageUrl: string | null;
  imageCredit: string | null;
  /** Only ever a link the provider returned (https, on that provider's own host). */
  bookingUrl: string | null;
  /** True only when the provider says so; null means unknown, never "no". */
  freeCancellation: boolean | null;
  /** ISO time we asked the provider. This is the "last updated" shown to people. */
  fetchedAt: string;
};

export type ProviderQuery = {
  destinationId: string;
  category: Interest | null;
  text: string | null;
};

export type Env = Record<string, string | undefined>;

export type ProviderContext = {
  fetch: typeof fetch;
  env: Env;
  now: () => Date;
  /** Hard timeout per request. Defaults to 6000. */
  timeoutMs?: number;
};

/** Why an ok result is empty. */
export type EmptyReason = "destination_not_mapped" | "no_results";

export type ProviderResult<T> =
  | { status: "ok"; data: T; reason?: EmptyReason }
  | { status: "not_configured" }
  | { status: "bad_credentials" }
  | { status: "rate_limited" }
  | { status: "unavailable" }
  | { status: "bad_response" };

export type ProviderStatus = ProviderResult<unknown>["status"];

export interface ActivityProvider {
  id: ProviderId;
  label: string;
  isConfigured(env: Env): boolean;
  search(query: ProviderQuery, ctx: ProviderContext): Promise<ProviderResult<ProviderActivity[]>>;
  details?(externalId: string, ctx: ProviderContext): Promise<ProviderResult<ProviderActivity>>;
}

/** What the search route returns for one provider. No upstream text, only our own fixed fields. */
export type ProviderStatusEntry = {
  id: ProviderId;
  label: string;
  status: ProviderStatus;
  reason?: EmptyReason;
  count: number;
};

export type SearchResponse = {
  providers: ProviderStatusEntry[];
  activities: ProviderActivity[];
};

export type StatusResponse = {
  providers: { id: ProviderId; label: string; configured: boolean }[];
};
