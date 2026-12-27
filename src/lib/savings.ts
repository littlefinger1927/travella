/**
 * Ways to bring a trip back under budget, taken only from the costs the group has planned. Pure.
 * Only things a group can do without are offered: dropping the estimate for flights, a place to stay
 * or food would hide the cost, not save it. The reserve is not a lever, and anything already spent or
 * booked is committed.
 */
import { itemCost, type BudgetBooking, type BudgetExpense, type BudgetItem } from "./budget";

const OPTIONAL = new Set(["activities", "transport", "other"]);

export type SavingsOption = { id: string; savesMinor: number };

export function savingsOptions<T extends BudgetItem & { id: string }>(input: {
  items: readonly T[];
  headcount: number;
  expenses: readonly BudgetExpense[];
  bookings: readonly BudgetBooking[];
}): (SavingsOption & { item: T })[] {
  const spent = new Set(input.expenses.map((e) => e.id));
  const booked = new Set(input.bookings.filter((b) => b.status === "booked" && b.amount_minor !== null).map((b) => b.budget_item_id));
  return input.items
    .filter((i) => OPTIONAL.has(i.category) && !booked.has(i.id) && !(i.settled_by_expense_id && spent.has(i.settled_by_expense_id)))
    .map((i) => ({ id: i.id, savesMinor: itemCost(i, input.headcount), item: i }))
    .sort((a, b) => b.savesMinor - a.savesMinor || (a.id < b.id ? -1 : 1));
}

/** What dropping the chosen ones does to a group that is `overBudget` over. */
export function savingsEffect(options: readonly SavingsOption[], chosen: ReadonlySet<string>, overBudget: number) {
  const savesMinor = options.reduce((sum, o) => (chosen.has(o.id) ? sum + o.savesMinor : sum), 0);
  return { savesMinor, overMinor: Math.max(0, overBudget - savesMinor), underMinor: Math.max(0, savesMinor - overBudget) };
}
