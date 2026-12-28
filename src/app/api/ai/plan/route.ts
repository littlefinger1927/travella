import { buildAiPlan, ideaBrief, parseIdea, type Draft } from "@/lib/ai/ideas";
import { draftTrip } from "@/lib/ai/proposals";
import { aiSettings, ideaGate } from "@/lib/ai/server";
import { validatePlannerInput } from "@/lib/planner";
import { createTtlCache } from "@/lib/providers/limits";

// A 21 night draft takes a while.
export const maxDuration = 60;

const cache = createTtlCache<Draft>({ ttlMs: 60 * 60_000, maxEntries: 100, now: () => Date.now() });

export async function POST(request: Request) {
  const { enabled, apiKey, model } = aiSettings();
  if (!enabled) return Response.json({ plan: null }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { input?: unknown; idea?: unknown } | null;
  const valid = validatePlannerInput(body?.input);
  const idea = parseIdea(body?.idea);
  if (!valid.ok || !idea) return Response.json({ plan: null }, { status: 400 });
  const brief = ideaBrief(valid.value);
  const key = JSON.stringify([brief, idea]);
  const cached = cache.get(key);
  if (!ideaGate.allow(request, process.env, !cached)) return Response.json({ plan: null }, { status: 429 });
  const draft = cached ?? (await draftTrip(brief, idea, valid.value, { apiKey, model }));
  if (!draft) return Response.json({ plan: null }, { status: 502 });
  cache.set(key, draft);
  return Response.json({ plan: buildAiPlan(valid.value, idea, draft) });
}
