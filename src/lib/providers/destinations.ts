/**
 * How our six sample destination ids become a search word for each provider. Both providers accept a
 * place NAME as free text in their documented search (GetYourGuide `q`, Viator `searchTerm`), so no
 * provider-internal location id is used or guessed. A destination that is missing here is
 * "unmapped" for that provider: its search returns ok with zero items and a reason.
 */
import type { ProviderId } from "./types";

const NAMES: Record<string, string> = {
  bali: "Bali",
  "mexico-city": "Mexico City",
  "cape-town": "Cape Town",
  lisbon: "Lisbon",
  tokyo: "Tokyo",
  reykjavik: "Reykjavik",
};

const TABLE: Record<ProviderId, Record<string, string>> = {
  getyourguide: { ...NAMES },
  viator: { ...NAMES },
};

export function searchWord(provider: ProviderId, destinationId: string): string | null {
  return Object.prototype.hasOwnProperty.call(TABLE[provider], destinationId) ? TABLE[provider][destinationId] : null;
}
