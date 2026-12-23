import { supabase } from "./supabase";
import type { BudgetCategory, BudgetItem, BudgetMode, PricingUnit } from "./budget";

export type BudgetItemRow = BudgetItem & {
  trip_id: string;
  title: string;
  source: string;
  confidence: string;
  created_by: string;
  created_at: string;
};

/** Your own private limit (row-level security returns nobody else's). */
export type MyLimit = { comfortable_minor: number; share: boolean } | null;

/**
 * What the group may know. typical_minor is the median rounded to one significant figure, or null
 * until enough people (5, at least 3 of them private) have responded. `shared` holds only people
 * who chose to show their amount.
 */
export type Guidance = {
  responders: number;
  typical_minor: number | null;
  shared: { member_id: string; amount_minor: number }[];
};

export type BudgetData = { items: BudgetItemRow[]; myLimit: MyLimit; guidance: Guidance };

export const EMPTY_BUDGET: BudgetData = { items: [], myLimit: null, guidance: { responders: 0, typical_minor: null, shared: [] } };

export async function loadBudget(tripId: string, myMemberId: string): Promise<BudgetData> {
  const [items, limit, guidance] = await Promise.all([
    supabase
      .from("budget_items")
      .select("id, trip_id, category, title, amount_minor, pricing_unit, member_id, source, confidence, settled_by_expense_id, created_by, created_at")
      .eq("trip_id", tripId)
      .order("created_at"),
    supabase.from("member_spend_limits").select("comfortable_minor, share").eq("trip_id", tripId).eq("member_id", myMemberId).maybeSingle(),
    supabase.rpc("budget_guidance", { p_trip: tripId }),
  ]);
  if (items.error) throw items.error;
  if (limit.error) throw limit.error;
  if (guidance.error) throw guidance.error;
  const g = guidance.data as Guidance;
  return {
    items: (items.data ?? []).map((i) => ({ ...i, amount_minor: Number(i.amount_minor) })) as BudgetItemRow[],
    myLimit: limit.data ? { comfortable_minor: Number(limit.data.comfortable_minor), share: !!limit.data.share } : null,
    guidance: {
      responders: g.responders,
      typical_minor: g.typical_minor === null ? null : Number(g.typical_minor),
      shared: (g.shared ?? []).map((s) => ({ member_id: s.member_id, amount_minor: Number(s.amount_minor) })),
    },
  };
}

async function call(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
}

export type BudgetItemInput = {
  category: BudgetCategory;
  title: string;
  amountMinor: number;
  pricingUnit: PricingUnit;
  /** null = shared by the group. */
  memberId: string | null;
};

export const setTripBudget = (trip: string, amountMinor: number | null, mode: BudgetMode) =>
  call("set_trip_budget", { p_trip: trip, p_amount: amountMinor, p_mode: mode });

export const addBudgetItem = (trip: string, i: BudgetItemInput) =>
  call("add_budget_item", {
    p_trip: trip,
    p_category: i.category,
    p_title: i.title,
    p_amount_minor: i.amountMinor,
    p_pricing_unit: i.pricingUnit,
    p_member_id: i.memberId,
  });

export const updateBudgetItem = (item: string, i: BudgetItemInput) =>
  call("update_budget_item", {
    p_item: item,
    p_category: i.category,
    p_title: i.title,
    p_amount_minor: i.amountMinor,
    p_pricing_unit: i.pricingUnit,
    p_member_id: i.memberId,
  });

export const deleteBudgetItem = (item: string) => call("delete_budget_item", { p_item: item });
export const settleBudgetItem = (item: string, expense: string) => call("settle_budget_item", { p_item: item, p_expense: expense });
export const unsettleBudgetItem = (item: string) => call("unsettle_budget_item", { p_item: item });
export const setMySpendLimit = (trip: string, amountMinor: number, share: boolean) =>
  call("set_my_spend_limit", { p_trip: trip, p_amount: amountMinor, p_share: share });
export const clearMySpendLimit = (trip: string) => call("clear_my_spend_limit", { p_trip: trip });
