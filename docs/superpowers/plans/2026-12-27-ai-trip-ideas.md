# AI Trip Ideas Implementation Plan

**Goal:** Gemini suggests places anywhere and drafts one into a trip a group can use.

**Architecture:** Gemini returns ideas and unit prices; a pure module validates them and does the
arithmetic, producing an ordinary `TripPlan` marked `priceConfidence: "ai"`. Saving and applying reuse
the existing flow, with one migration so AI costs keep their own label.

Spec: `docs/superpowers/specs/2026-12-27-ai-trip-ideas-design.md`. Built inline, test first.

- [ ] **1. Arithmetic and checks** — `src/lib/ai/ideas.ts` + test.
  `ideaBrief(input)`, `parseIdeas(raw)`, `parseDraft(raw, input)`, `buildAiPlan(input, idea, draft)`,
  `parseIdea(raw)`. Types: `priceConfidence: "sample" | "ai"` in `types.ts`, `planGuard.ts`.
- [ ] **2. Gemini and routes** — `gemini.ts` gets `askGemini`, `suggestIdeas`, `draftPlan`;
  `src/lib/ai/server.ts` (settings, default model); `api/ai/ideas`, `api/ai/plan`;
  `providers/callerGate.ts` from `flights`. Route tests with a fake fetch.
- [ ] **3. Database** — `supabase/migrations/20261229000000_ai_estimates.sql`: confidence `ai`,
  budget source `ai_estimate`, AI title and note in `apply_plan_proposal`. Test in `tests/rls`.
- [ ] **4. Screens** — `components/planner/AiIdeas.tsx` under the sample plans; labels in
  `PlanParts`, `PlansCard`, `BudgetCard`, `ItineraryCard` day controls hidden for AI plans.
- [ ] **5. Check** — unit, database and end-to-end tests (`e2e/ai-ideas.spec.ts`, Gemini faked), lint,
  types, build, then one real run against Gemini locally.
