import { interpretWithGemini } from "@/lib/ai/gemini";
import { MAX_REQUEST_CHARS, stripPrivate, type Answers } from "@/lib/ai/tripRequest";
import { createRateLimiter, createTtlCache } from "@/lib/providers/limits";

// In memory, per server instance, like the partner search route. One shared bucket caps the cost.
const clock = () => Date.now();
const limiter = createRateLimiter({ limit: 30, windowMs: 60_000, maxKeys: 1, now: clock });
const cache = createTtlCache<Answers>({ ttlMs: 60 * 60_000, maxEntries: 100, now: clock });

function settings() {
  const apiKey = process.env.GEMINI_API_KEY ?? "";
  return { enabled: process.env.AI_PLANNING_ENABLED === "true" && apiKey !== "", apiKey, model: process.env.GEMINI_MODEL || "gemini-3.8-flash" };
}

/** Whether AI reading is on. Reading the request URL keeps this from being prerendered. */
export async function GET(request: Request) {
  void request.url;
  return Response.json({ enabled: settings().enabled });
}

export async function POST(request: Request) {
  const { enabled, apiKey, model } = settings();
  if (!enabled) return Response.json({ answers: null }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  const raw = typeof body?.text === "string" ? body.text : "";
  if (!raw.trim() || raw.length > MAX_REQUEST_CHARS) return Response.json({ answers: null }, { status: 400 });
  // Stripped again here: the browser's copy of the rule is not the one that counts.
  const text = stripPrivate(raw);
  if (!text) return Response.json({ answers: {} });
  const cached = cache.get(text);
  if (cached) return Response.json({ answers: cached });
  if (!limiter.take("all").allowed) return Response.json({ answers: null }, { status: 429 });
  const answers = await interpretWithGemini(text, { apiKey, model });
  if (!answers) return Response.json({ answers: null }, { status: 502 });
  cache.set(text, answers);
  return Response.json({ answers });
}
