import { supabase } from "./supabase";
import type { ExpenseLike, SettlementLike } from "./money";

export type Expense = ExpenseLike & {
  id: string;
  trip_id: string;
  title: string;
  spent_on: string;
  category: string;
  created_by: string;
  created_at: string;
};

export type Settlement = SettlementLike & {
  id: string;
  trip_id: string;
  created_by: string;
  created_at: string;
};

export type MoneyData = { expenses: Expense[]; settlements: Settlement[] };

export async function loadMoney(tripId: string): Promise<MoneyData> {
  const [ex, st] = await Promise.all([
    supabase
      .from("expenses")
      .select("id, trip_id, title, amount_minor, paid_by, participants, spent_on, category, created_by, created_at")
      .eq("trip_id", tripId)
      .order("spent_on", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("settlements")
      .select("id, trip_id, from_member, to_member, amount_minor, created_by, created_at")
      .eq("trip_id", tripId)
      .order("created_at", { ascending: false }),
  ]);
  if (ex.error) throw ex.error;
  if (st.error) throw st.error;
  return {
    expenses: (ex.data ?? []).map((e) => ({ ...e, amount_minor: Number(e.amount_minor) })) as Expense[],
    settlements: (st.data ?? []).map((s) => ({ ...s, amount_minor: Number(s.amount_minor) })) as Settlement[],
  };
}

async function call(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
}

export type ExpenseInput = {
  title: string;
  amountMinor: number;
  paidBy: string;
  participants: string[];
  /** ISO day. */
  spentOn: string;
  category: string;
};

export const addExpense = (trip: string, e: ExpenseInput) =>
  call("add_expense", {
    p_trip: trip,
    p_title: e.title,
    p_amount_minor: e.amountMinor,
    p_paid_by: e.paidBy,
    p_participants: e.participants,
    p_spent_on: e.spentOn,
    p_category: e.category,
  });

export const updateExpense = (expense: string, e: ExpenseInput) =>
  call("update_expense", {
    p_expense: expense,
    p_title: e.title,
    p_amount_minor: e.amountMinor,
    p_paid_by: e.paidBy,
    p_participants: e.participants,
    p_spent_on: e.spentOn,
    p_category: e.category,
  });

export const deleteExpense = (expense: string) => call("delete_expense", { p_expense: expense });

export const addSettlement = (trip: string, from: string, to: string, amountMinor: number) =>
  call("add_settlement", { p_trip: trip, p_from: from, p_to: to, p_amount_minor: amountMinor });

export const deleteSettlement = (settlement: string) => call("delete_settlement", { p_settlement: settlement });

export const setTripCurrency = (trip: string, currency: string) =>
  call("set_trip_currency", { p_trip: trip, p_currency: currency });
