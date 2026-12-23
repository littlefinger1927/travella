import { supabase } from "./supabase";
import type { PlannerInput, TripPlan } from "./planner";

export type PlanStatus = "proposed" | "applied" | "dismissed";

export type PlanProposalRow = {
  id: string;
  trip_id: string;
  title: string;
  destination: string;
  payload: TripPlan;
  total_minor: number;
  status: PlanStatus;
  created_by: string;
  created_at: string;
  applied_at: string | null;
};

export type PlansData = {
  proposals: PlanProposalRow[];
  /** Whether planner answers are saved for this trip (informational only; they never drive a write). */
  hasPreferences: boolean;
};

export const EMPTY_PLANS: PlansData = { proposals: [], hasPreferences: false };

export type ApplyResult = {
  budget_items_added: number;
  itinerary_items_added: number;
  itinerary_items_skipped: number;
  budget_set: boolean;
};

export async function loadPlans(tripId: string): Promise<PlansData> {
  const [proposals, prefs] = await Promise.all([
    supabase
      .from("plan_proposals")
      .select("id, trip_id, title, destination, payload, total_minor, status, created_by, created_at, applied_at")
      .eq("trip_id", tripId)
      .order("created_at")
      .order("id"),
    supabase.from("trip_preferences").select("id").eq("trip_id", tripId).maybeSingle(),
  ]);
  if (proposals.error) throw proposals.error;
  if (prefs.error) throw prefs.error;
  return {
    proposals: (proposals.data ?? []).map((p) => ({ ...p, total_minor: Number(p.total_minor) })) as PlanProposalRow[],
    hasPreferences: !!prefs.data,
  };
}

async function call(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
}

/** The free-text departure city is display only: it is never sent. */
export function preferencesPayload(input: PlannerInput): Omit<PlannerInput, "departureCity"> {
  const { departureCity: _city, ...rest } = input;
  void _city;
  return rest;
}

export const savePlanProposals = (trip: string, input: PlannerInput, plans: TripPlan[]) =>
  call("save_plan_proposals", { p_trip: trip, p_preferences: preferencesPayload(input), p_plans: plans }) as Promise<string[]>;

export const dismissPlanProposal = (proposal: string) => call("dismiss_plan_proposal", { p_proposal: proposal });

/** `budget` is the exact budget the organizer chose to set (only used when the trip has none), or null. */
export const applyPlanProposal = (proposal: string, budget: { minor: number; mode: "total" | "per_person" } | null) =>
  call("apply_plan_proposal", {
    p_proposal: proposal,
    p_budget_minor: budget ? budget.minor : null,
    p_budget_mode: budget ? budget.mode : null,
  }) as Promise<ApplyResult>;

/** A dismissed proposal keeps its row but its plan is cleared: it is a stub, never shown as a plan. */
export const isPlanStub = (p: PlanProposalRow): boolean => !p.payload || typeof p.payload !== "object" || !("itinerary" in p.payload);
