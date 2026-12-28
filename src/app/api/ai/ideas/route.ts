import { ideaBrief, type Idea } from "@/lib/ai/ideas";
import { suggestIdeas } from "@/lib/ai/proposals";
import { aiSettings, ideaGate } from "@/lib/ai/server";
import { validatePlannerInput } from "@/lib/planner";
import { createTtlCache } from "@/lib/providers/limits";

const cache = createTtlCache<Idea[]>({ ttlMs: 60 * 60_000, maxEntries: 100, now: () => Date.now() });

export async function POST(request: Request) {
  const { enabled, apiKey, model } = aiSettings();
  if (!enabled) return Response.json({ ideas: null }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { input?: unknown } | null;
  const valid = validatePlannerInput(body?.input);
  if (!valid.ok) return Response.json({ ideas: null }, { status: 400 });
  const brief = ideaBrief(valid.value);
  const key = JSON.stringify(brief);
  const cached = cache.get(key);
  if (!ideaGate.allow(request, process.env, !cached)) return Response.json({ ideas: null }, { status: 429 });
  const ideas = cached ?? (await suggestIdeas(brief, { apiKey, model }));
  if (!ideas) return Response.json({ ideas: null }, { status: 502 });
  cache.set(key, ideas);
  return Response.json({ ideas });
}
