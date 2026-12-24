/** Validates the query string of the search route. Pure. */
import { DESTINATIONS } from "@/lib/planner/sampleData";
import { INTERESTS, type Interest } from "@/lib/planner/types";
import type { ProviderQuery } from "./types";

export const MAX_TEXT_LENGTH = 60;
const DESTINATION_IDS: ReadonlySet<string> = new Set(DESTINATIONS.map((d) => d.id));

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export type ParsedQuery = { ok: true; query: ProviderQuery } | { ok: false; message: string };

export function parseSearchParams(params: URLSearchParams): ParsedQuery {
  const destination = params.get("destination");
  if (!destination || !DESTINATION_IDS.has(destination)) return { ok: false, message: "Choose one of the listed destinations." };

  const categoryRaw = params.get("category");
  let category: Interest | null = null;
  if (categoryRaw !== null && categoryRaw !== "") {
    if (!(INTERESTS as readonly string[]).includes(categoryRaw)) return { ok: false, message: "That type of activity isn't one we know." };
    category = categoryRaw as Interest;
  }

  const raw = params.get("q");
  let text: string | null = null;
  if (raw !== null) {
    if (raw.length > MAX_TEXT_LENGTH) return { ok: false, message: `Search words can be at most ${MAX_TEXT_LENGTH} characters.` };
    if (CONTROL.test(raw)) return { ok: false, message: "Search words can't contain control characters." };
    const trimmed = raw.replace(/\s+/g, " ").trim();
    text = trimmed === "" ? null : trimmed;
  }
  return { ok: true, query: { destinationId: destination, category, text } };
}
