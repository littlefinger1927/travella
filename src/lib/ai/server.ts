/** Server only: whether AI is on, and the shared limits for the routes that build trips. */
import { createCallerGate } from "../providers/callerGate";

export function aiSettings() {
  const apiKey = process.env.GEMINI_API_KEY ?? "";
  return { enabled: process.env.AI_PLANNING_ENABLED === "true" && apiKey !== "", apiKey, model: process.env.GEMINI_MODEL || "gemini-3.1-flash-lite" };
}

// In memory, per server instance, like the other limits (see docs/PROVIDERS.md).
export const ideaGate = createCallerGate({ perClient: 5, unknown: 10, global: 20, now: () => Date.now() });
