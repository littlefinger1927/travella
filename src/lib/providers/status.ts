/** Plain sentences for provider results. Pure and client-safe: no upstream text ever reaches these. */
import type { ProviderStatusEntry } from "./types";

export const NO_PARTNERS_SENTENCE = "No booking partners are connected, so you are seeing sample activities only.";
export const ALL_FAILED_SENTENCE = "We couldn't get activities from any booking partner right now. The sample activities above still work.";
export const PARTIAL_SENTENCE = "Some booking partners could not be reached, so this list may be missing activities.";

export type StatusLine = { id: ProviderStatusEntry["id"]; text: string; problem: boolean };

export type StatusDescription = {
  /** No provider is configured at all. */
  noneConfigured: boolean;
  /** At least one configured provider answered (even with zero items). */
  anyAnswered: boolean;
  /** Some configured providers failed and some answered. */
  partial: boolean;
  /** Every configured provider failed. */
  allFailed: boolean;
  /** One sentence for the whole region, or null when everything is fine. */
  headline: string | null;
  lines: StatusLine[];
};

function lineFor(e: ProviderStatusEntry): StatusLine | null {
  const name = e.label;
  switch (e.status) {
    case "ok":
      if (e.count > 0) return null;
      return {
        id: e.id,
        problem: false,
        text: e.reason === "destination_not_mapped" ? `${name} isn't searched for this destination yet.` : `${name} had no activities for this search.`,
      };
    case "rate_limited":
      return { id: e.id, problem: true, text: `${name} is limiting requests right now. Try again in a minute.` };
    case "unavailable":
      return { id: e.id, problem: true, text: `${name} didn't answer in time, so its activities are left out.` };
    case "bad_response":
      return { id: e.id, problem: true, text: `${name} sent something we couldn't read, so its activities are left out.` };
    case "bad_credentials":
      return { id: e.id, problem: true, text: `${name} declined our connection. The site owner needs to check the partner access.` };
    case "not_configured":
      return null;
  }
}

export function describeStatus(entries: readonly ProviderStatusEntry[]): StatusDescription {
  const configured = entries.filter((e) => e.status !== "not_configured");
  if (configured.length === 0) {
    return { noneConfigured: true, anyAnswered: false, partial: false, allFailed: false, headline: NO_PARTNERS_SENTENCE, lines: [] };
  }
  const answered = configured.filter((e) => e.status === "ok");
  const failed = configured.length - answered.length;
  const lines = entries.map(lineFor).filter((l): l is StatusLine => l !== null);
  const allFailed = answered.length === 0;
  const partial = failed > 0 && answered.length > 0;
  return {
    noneConfigured: false,
    anyAnswered: answered.length > 0,
    partial,
    allFailed,
    headline: allFailed ? ALL_FAILED_SENTENCE : partial ? PARTIAL_SENTENCE : null,
    lines,
  };
}
