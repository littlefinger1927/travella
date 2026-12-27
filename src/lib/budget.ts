/**
 * Budget maths for the trip Budget section. Everything is integer minor units in the trip's one
 * currency (cents; yen for JPY): no floating-point arithmetic on money. The only divisions are the
 * display figures (per person, daily average, percent used), which use the rounding rule below
 * and never feed back into another calculation. Ratios use BigInt so they stay exact even for
 * amounts near the caps (a budget of 10^12 minor units per person for 200 people).
 *
 * Rules (pinned by budget.test.ts and, for the database half, tests/rls/budget.test.ts):
 * - headcount = max(members, trips.group_size or 0).
 * - Budget total = budget_minor (total mode) or budget_minor x headcount (per_person mode).
 * - A shared per_person item costs amount x headcount; a shared per_group item costs amount; an
 *   individual item (member_id set) costs amount either way (one person).
 * - Booked bookings with an amount are confirmed money too. One amount counts, in the order
 *   expense, booking, estimate: a booking linked to a known expense (directly or through its planned
 *   cost) is not counted, and an estimate covered by a counted booking or an expense is not either.
 * - Planned = unsettled estimates + counted bookings + all confirmed expenses. An estimate whose settled_by_expense_id
 *   points at an expense we know about is NOT counted: the expense is. Deleting the expense clears
 *   the link in the database; a link to an expense we do not have is treated as unsettled.
 * - Rounding: round half up to a whole minor unit (5 / 2 -> 3). Used for perPerson, dailyAverage
 *   and percentUsed (whole percent).
 */
import { formatMoney } from "./money";

export const BUDGET_CATEGORIES = ["flights", "accommodation", "food", "activities", "transport", "other", "reserve"] as const;
export const EXPENSE_CATEGORIES = ["flights", "accommodation", "food", "activities", "transport", "other"] as const;
export type BudgetCategory = (typeof BUDGET_CATEGORIES)[number];
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<BudgetCategory, string> = {
  flights: "Flights",
  accommodation: "Accommodation",
  food: "Food",
  activities: "Activities",
  transport: "Transport",
  other: "Other",
  reserve: "Reserve",
};

export type PricingUnit = "per_person" | "per_group";
export type BudgetMode = "total" | "per_person";

export type BudgetTrip = {
  budget_minor: number | null;
  budget_mode: BudgetMode;
  group_size: number | null;
  start_date: string | null;
  end_date: string | null;
  status: "planning" | "locked" | "completed" | "cancelled";
};

export type BudgetItem = {
  id: string;
  category: BudgetCategory;
  amount_minor: number;
  pricing_unit: PricingUnit;
  /** null = shared by the group; set = an individual cost for that one member. */
  member_id: string | null;
  settled_by_expense_id: string | null;
};

export type BudgetExpense = { id: string; amount_minor: number; category: string };

export type BookingStatus = "planned" | "selected" | "pending" | "booked" | "cancelled";

export type BudgetBooking = {
  id: string;
  category: string;
  status: BookingStatus;
  amount_minor: number | null;
  budget_item_id: string | null;
  expense_id: string | null;
};

export type CategoryTotal = { estimated: number; confirmed: number; planned: number };

export type Dashboard = {
  headcount: number;
  budgetTotal: number | null;
  plannedTotal: number;
  confirmedTotal: number;
  estimatedTotal: number;
  remaining: number | null;
  overBudget: number;
  perPerson: number;
  dailyAverage: number | null;
  categoryTotals: Record<BudgetCategory, CategoryTotal>;
  percentUsed: number | null;
};

export function isBudgetCategory(value: string): value is BudgetCategory {
  return (BUDGET_CATEGORIES as readonly string[]).includes(value);
}

/** max(number of members, the organizer's stated group size or 0). */
export function headcountOf(members: readonly unknown[], groupSize: number | null | undefined): number {
  return Math.max(members.length, groupSize ?? 0);
}

/** The whole-group budget, or null when none is set. */
export function budgetTotalOf(trip: Pick<BudgetTrip, "budget_minor" | "budget_mode">, headcount: number): number | null {
  if (trip.budget_minor === null || trip.budget_minor === undefined) return null;
  return trip.budget_mode === "per_person" ? trip.budget_minor * headcount : trip.budget_minor;
}

/** What one estimate costs the group. */
export function itemCost(item: Pick<BudgetItem, "amount_minor" | "pricing_unit" | "member_id">, headcount: number): number {
  if (item.member_id === null) return item.pricing_unit === "per_person" ? item.amount_minor * headcount : item.amount_minor;
  return item.amount_minor;
}

/** round-half-up(numerator / denominator) for non-negative integers, exact (BigInt inside). */
function roundDiv(numerator: number, denominator: number): number {
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  const two = BigInt(2);
  return Number((two * n + d) / (two * d));
}

/** Inclusive number of days between two ISO dates, or null if either is missing or invalid. */
function inclusiveDays(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.round((b - a) / 86_400_000) + 1;
}

function emptyTotals(): Record<BudgetCategory, CategoryTotal> {
  return Object.fromEntries(BUDGET_CATEGORIES.map((c) => [c, { estimated: 0, confirmed: 0, planned: 0 }])) as Record<BudgetCategory, CategoryTotal>;
}

export function computeDashboard(input: {
  trip: BudgetTrip;
  headcount: number;
  items: readonly BudgetItem[];
  expenses: readonly BudgetExpense[];
  bookings?: readonly BudgetBooking[];
}): Dashboard {
  const { trip, headcount, items, expenses, bookings = [] } = input;
  const totals = emptyTotals();
  const known = new Set(expenses.map((e) => e.id));

  let confirmedTotal = 0;
  for (const e of expenses) {
    const category: BudgetCategory = isBudgetCategory(e.category) ? e.category : "other";
    totals[category].confirmed += e.amount_minor;
    confirmedTotal += e.amount_minor;
  }
  const settled = new Set(items.filter((i) => i.settled_by_expense_id !== null && known.has(i.settled_by_expense_id)).map((i) => i.id));
  const booked = new Set<string>();
  for (const b of bookings) {
    if (b.status !== "booked" || b.amount_minor === null) continue;
    if (b.expense_id !== null && known.has(b.expense_id)) {
      if (b.budget_item_id !== null) booked.add(b.budget_item_id);
      continue;
    }
    if (b.budget_item_id !== null) {
      if (settled.has(b.budget_item_id)) continue;
      booked.add(b.budget_item_id);
    }
    const category: BudgetCategory = isBudgetCategory(b.category) ? b.category : "other";
    totals[category].confirmed += b.amount_minor;
    confirmedTotal += b.amount_minor;
  }
  let estimatedTotal = 0;
  for (const i of items) {
    if (settled.has(i.id) || booked.has(i.id)) continue;
    const cost = itemCost(i, headcount);
    totals[i.category].estimated += cost;
    estimatedTotal += cost;
  }
  for (const c of BUDGET_CATEGORIES) totals[c].planned = totals[c].estimated + totals[c].confirmed;

  const plannedTotal = estimatedTotal + confirmedTotal;
  const budgetTotal = budgetTotalOf(trip, headcount);
  const days = trip.status === "locked" || trip.status === "completed" ? inclusiveDays(trip.start_date, trip.end_date) : null;

  let percentUsed: number | null = null;
  if (budgetTotal !== null) {
    if (budgetTotal > 0) percentUsed = Math.min(100, roundDiv(plannedTotal * 100, budgetTotal));
    else percentUsed = plannedTotal === 0 ? 0 : null;
  }

  return {
    headcount,
    budgetTotal,
    plannedTotal,
    confirmedTotal,
    estimatedTotal,
    remaining: budgetTotal === null ? null : budgetTotal - plannedTotal,
    overBudget: budgetTotal === null ? 0 : Math.max(0, plannedTotal - budgetTotal),
    perPerson: headcount > 0 ? roundDiv(plannedTotal, headcount) : 0,
    dailyAverage: days === null ? null : roundDiv(plannedTotal, days),
    categoryTotals: totals,
    percentUsed,
  };
}

export type DashboardText = {
  budget: string | null;
  planned: string;
  confirmed: string;
  estimated: string;
  remaining: string | null;
  overBudget: string;
  perPerson: string;
  dailyAverage: string | null;
  categories: Record<BudgetCategory, { estimated: string; confirmed: string; planned: string }>;
};

/** Every figure of the dashboard as text in the one trip currency. Display only. */
export function formatDashboard(d: Dashboard, currency: string): DashboardText {
  const f = (minor: number) => formatMoney(minor, currency);
  return {
    budget: d.budgetTotal === null ? null : f(d.budgetTotal),
    planned: f(d.plannedTotal),
    confirmed: f(d.confirmedTotal),
    estimated: f(d.estimatedTotal),
    remaining: d.remaining === null ? null : f(d.remaining),
    overBudget: f(d.overBudget),
    perPerson: f(d.perPerson),
    dailyAverage: d.dailyAverage === null ? null : f(d.dailyAverage),
    categories: Object.fromEntries(
      BUDGET_CATEGORIES.map((c) => [c, { estimated: f(d.categoryTotals[c].estimated), confirmed: f(d.categoryTotals[c].confirmed), planned: f(d.categoryTotals[c].planned) }]),
    ) as DashboardText["categories"],
  };
}

export type BarSegments = { confirmed: number; estimated: number; over: number; empty: number };

/**
 * The segmented bar in basis points (they add up to 10000). Confirmed spending comes first, then
 * the remaining estimates; whatever lies beyond the budget is the over-budget part. With no budget
 * the bar shows planned proportions only.
 */
export function barSegments(d: Dashboard): BarSegments {
  const FULL = 10000;
  const budget = d.budgetTotal;
  const scale = Math.max(budget ?? 0, d.plannedTotal);
  if (scale === 0) return { confirmed: 0, estimated: 0, over: 0, empty: FULL };
  const inBudgetLimit = budget === null ? d.plannedTotal : Math.min(budget, d.plannedTotal);
  const confirmedIn = Math.min(d.confirmedTotal, inBudgetLimit);
  const estimatedIn = inBudgetLimit - confirmedIn;
  const over = d.plannedTotal - inBudgetLimit;
  const bp = (v: number) => roundDiv(v * 10000, scale);
  const confirmed = bp(confirmedIn);
  const overBp = bp(over);
  let estimated = bp(estimatedIn);
  if (confirmed + estimated + overBp > FULL) estimated = Math.max(0, FULL - confirmed - overBp);
  const empty = Math.max(0, FULL - confirmed - estimated - overBp);
  return { confirmed, estimated, over: overBp, empty };
}

/** Caps mirrored from the database (minor units). */
export const MAX_BUDGET_MINOR = 1_000_000_000_000;
export const MAX_ITEM_MINOR = 100_000_000_000;
export const MAX_LIMIT_MINOR = 1_000_000_000_000;
