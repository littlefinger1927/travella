import { supabase } from "./supabase";
import { parsePlan, type PlannerInput, type TripPlan } from "./planner";
import type { Vote } from "./tally";

export type PlanStatus = "proposed" | "applied" | "dismissed";

export type PlanProposalRow = {
  id: string;
  trip_id: string;
  title: string;
  destination: string;
  /** The parsed plan, or null when the stored payload is empty or not something this screen can show. */
  plan: TripPlan | null;
  total_minor: number;
  status: PlanStatus;
  created_by: string;
  created_at: string;
  applied_at: string | null;
};

export type PlanVote = { id: string; plan_proposal_id: string; member_id: string; vote: Vote };

export type PlansData = {
  proposals: PlanProposalRow[];
  /** Every member's vote on every plan (members can read each other's votes). */
  votes: PlanVote[];
  /** Whether planner answers are saved for this trip (informational only; they never drive a write). */
  hasPreferences: boolean;
};

export const EMPTY_PLANS: PlansData = { proposals: [], votes: [], hasPreferences: false };

export type ApplyResult = {
  budget_items_added: number;
  itinerary_items_added: number;
  itinerary_items_skipped: number;
  budget_set: boolean;
};

export async function loadPlans(tripId: string): Promise<PlansData> {
  const [proposals, prefs, votes] = await Promise.all([
    supabase
      .from("plan_proposals")
      .select("id, trip_id, title, destination, payload, total_minor, status, created_by, created_at, applied_at")
      .eq("trip_id", tripId)
      .order("created_at")
      .order("id"),
    supabase.from("trip_preferences").select("id").eq("trip_id", tripId).maybeSingle(),
    supabase.from("plan_proposal_votes").select("id, plan_proposal_id, member_id, vote").eq("trip_id", tripId),
  ]);
  if (proposals.error) throw proposals.error;
  if (prefs.error) throw prefs.error;
  if (votes.error) throw votes.error;
  return {
    proposals: (proposals.data ?? []).map((row) => {
      const { payload, ...rest } = row;
      return { ...rest, total_minor: Number(row.total_minor), plan: row.status === "dismissed" ? null : parsePlan(payload, row.id) } as PlanProposalRow;
    }),
    votes: (votes.data ?? []) as PlanVote[],
    hasPreferences: !!prefs.data,
  };
}

async function call(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
}

/**
 * Only what the plan needs is sent as the saved answers. The departure city, dietary and access answers
 * are never sent (the server drops them too).
 */
export function preferencesPayload(input: PlannerInput) {
  const { departureCity: _city, dietary: _diet, accessibility: _access, departureRegion: _region, ...rest } = input;
  void _city;
  void _diet;
  void _access;
  void _region;
  return rest;
}

export const savePlanProposals = (trip: string, input: PlannerInput, plans: TripPlan[]) =>
  call("save_plan_proposals", { p_trip: trip, p_preferences: preferencesPayload(input), p_plans: plans }) as Promise<string[]>;

/** Any member: Interested, Maybe or Skip on a plan that is still proposed. Changing it is allowed. */
export const votePlanProposal = (plan: string, vote: Vote) => call("vote_plan_proposal", { p_plan: plan, p_vote: vote });

export const dismissPlanProposal = (proposal: string) => call("dismiss_plan_proposal", { p_proposal: proposal });

/** `budget` is the exact budget the organizer chose to set (only used when the trip has none), or null. */
export const applyPlanProposal = (proposal: string, budget: { minor: number; mode: "total" | "per_person" } | null) =>
  call("apply_plan_proposal", {
    p_proposal: proposal,
    p_budget_minor: budget ? budget.minor : null,
    p_budget_mode: budget ? budget.mode : null,
  }) as Promise<ApplyResult>;

/** Organizer only: permanently delete dismissed plan stubs. Returns how many were removed. */
export const purgeDismissedPlans = (trip: string) => call("purge_dismissed_plans", { p_trip: trip }) as Promise<number>;
