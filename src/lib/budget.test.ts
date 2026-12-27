import { describe, expect, it } from "vitest";
import {
  BUDGET_CATEGORIES,
  EXPENSE_CATEGORIES,
  barSegments,
  budgetTotalOf,
  computeDashboard,
  formatDashboard,
  headcountOf,
  itemCost,
  type BudgetExpense,
  type BudgetItem,
  type BudgetTrip,
} from "./budget";

const trip = (over: Partial<BudgetTrip> = {}): BudgetTrip => ({
  budget_minor: null,
  budget_mode: "total",
  group_size: null,
  start_date: null,
  end_date: null,
  status: "planning",
  ...over,
});

let n = 0;
const item = (over: Partial<BudgetItem> = {}): BudgetItem => ({
  id: `i${++n}`,
  category: "other",
  amount_minor: 10000,
  pricing_unit: "per_group",
  member_id: null,
  settled_by_expense_id: null,
  ...over,
});
const expense = (over: Partial<BudgetExpense> = {}): BudgetExpense => ({
  id: `e${++n}`,
  amount_minor: 5000,
  category: "other",
  ...over,
});
const members = (k: number) => Array.from({ length: k }, (_, i) => ({ id: `m${i}` }));

describe("categories", () => {
  it("has seven budget categories and six expense categories (reserve is budget only)", () => {
    expect(BUDGET_CATEGORIES).toEqual(["flights", "accommodation", "food", "activities", "transport", "other", "reserve"]);
    expect(EXPENSE_CATEGORIES).toEqual(["flights", "accommodation", "food", "activities", "transport", "other"]);
  });
});

describe("headcountOf", () => {
  it("is the larger of the member count and the stated group size", () => {
    expect(headcountOf(members(3), null)).toBe(3);
    expect(headcountOf(members(3), 5)).toBe(5);
    expect(headcountOf(members(6), 4)).toBe(6);
    expect(headcountOf([], null)).toBe(0);
  });
});

describe("budgetTotalOf", () => {
  it("is null without a budget", () => {
    expect(budgetTotalOf(trip(), 4)).toBeNull();
  });
  it("is the amount in total mode and amount x headcount in per-person mode", () => {
    expect(budgetTotalOf(trip({ budget_minor: 200000 }), 4)).toBe(200000);
    expect(budgetTotalOf(trip({ budget_minor: 50000, budget_mode: "per_person" }), 4)).toBe(200000);
  });
  it("follows the headcount when the group changes", () => {
    const t = trip({ budget_minor: 50000, budget_mode: "per_person" });
    expect(budgetTotalOf(t, 4)).toBe(200000);
    expect(budgetTotalOf(t, 5)).toBe(250000);
  });
  it("allows a budget of exactly zero", () => {
    expect(budgetTotalOf(trip({ budget_minor: 0 }), 4)).toBe(0);
  });
});

describe("itemCost", () => {
  it("shared per-person costs amount x headcount", () => {
    expect(itemCost(item({ amount_minor: 30000, pricing_unit: "per_person" }), 4)).toBe(120000);
  });
  it("shared per-group costs the amount", () => {
    expect(itemCost(item({ amount_minor: 30000, pricing_unit: "per_group" }), 4)).toBe(30000);
  });
  it("an individual item costs the amount either way (one person)", () => {
    expect(itemCost(item({ amount_minor: 30000, pricing_unit: "per_person", member_id: "m1" }), 4)).toBe(30000);
    expect(itemCost(item({ amount_minor: 30000, pricing_unit: "per_group", member_id: "m1" }), 4)).toBe(30000);
  });
  it("recomputes when the headcount changes", () => {
    const i = item({ amount_minor: 1000, pricing_unit: "per_person" });
    expect(itemCost(i, 2)).toBe(2000);
    expect(itemCost(i, 7)).toBe(7000);
  });
});

describe("computeDashboard", () => {
  it("returns nulls and zeros for an empty trip with no budget", () => {
    const d = computeDashboard({ trip: trip(), headcount: 3, items: [], expenses: [] });
    expect(d).toMatchObject({
      budgetTotal: null,
      plannedTotal: 0,
      confirmedTotal: 0,
      estimatedTotal: 0,
      remaining: null,
      overBudget: 0,
      perPerson: 0,
      dailyAverage: null,
      percentUsed: null,
      headcount: 3,
    });
  });

  it("total budget: planned, remaining and per person", () => {
    const d = computeDashboard({
      trip: trip({ budget_minor: 200000 }),
      headcount: 4,
      items: [item({ category: "flights", amount_minor: 30000, pricing_unit: "per_person" }), item({ category: "accommodation", amount_minor: 40000 })],
      expenses: [],
    });
    expect(d.budgetTotal).toBe(200000);
    expect(d.estimatedTotal).toBe(160000);
    expect(d.plannedTotal).toBe(160000);
    expect(d.remaining).toBe(40000);
    expect(d.overBudget).toBe(0);
    expect(d.perPerson).toBe(40000);
    expect(d.percentUsed).toBe(80);
  });

  it("per-person budget scales with headcount and recomputes when someone joins", () => {
    const t = trip({ budget_minor: 50000, budget_mode: "per_person" });
    const items = [item({ category: "flights", amount_minor: 30000, pricing_unit: "per_person" })];
    const four = computeDashboard({ trip: t, headcount: 4, items, expenses: [] });
    expect(four.budgetTotal).toBe(200000);
    expect(four.plannedTotal).toBe(120000);
    expect(four.remaining).toBe(80000);
    const five = computeDashboard({ trip: t, headcount: 5, items, expenses: [] });
    expect(five.budgetTotal).toBe(250000);
    expect(five.plannedTotal).toBe(150000);
    expect(five.remaining).toBe(100000);
    expect(five.perPerson).toBe(30000);
  });

  it("individual items count toward the total and the category, not multiplied", () => {
    const d = computeDashboard({
      trip: trip({ budget_minor: 100000 }),
      headcount: 4,
      items: [item({ category: "activities", amount_minor: 8000, pricing_unit: "per_person", member_id: "m2" })],
      expenses: [],
    });
    expect(d.plannedTotal).toBe(8000);
    expect(d.categoryTotals.activities).toEqual({ estimated: 8000, confirmed: 0, planned: 8000 });
    expect(d.perPerson).toBe(2000);
  });

  it("separates estimated from confirmed and sums them into planned", () => {
    const d = computeDashboard({
      trip: trip({ budget_minor: 100000 }),
      headcount: 2,
      items: [item({ category: "food", amount_minor: 20000 })],
      expenses: [expense({ category: "food", amount_minor: 7000 }), expense({ category: "transport", amount_minor: 3000 })],
    });
    expect(d.estimatedTotal).toBe(20000);
    expect(d.confirmedTotal).toBe(10000);
    expect(d.plannedTotal).toBe(30000);
    expect(d.categoryTotals.food).toEqual({ estimated: 20000, confirmed: 7000, planned: 27000 });
    expect(d.categoryTotals.transport).toEqual({ estimated: 0, confirmed: 3000, planned: 3000 });
  });

  it("does not double count an estimate settled by an expense", () => {
    const exp = expense({ id: "exp-1", category: "accommodation", amount_minor: 45000 });
    const est = item({ category: "accommodation", amount_minor: 40000, settled_by_expense_id: "exp-1" });
    const d = computeDashboard({ trip: trip({ budget_minor: 100000 }), headcount: 2, items: [est], expenses: [exp] });
    expect(d.estimatedTotal).toBe(0);
    expect(d.confirmedTotal).toBe(45000);
    expect(d.plannedTotal).toBe(45000);
    expect(d.categoryTotals.accommodation).toEqual({ estimated: 0, confirmed: 45000, planned: 45000 });
  });

  it("counts the estimate again when the linked expense is deleted (link cleared)", () => {
    const est = item({ category: "accommodation", amount_minor: 40000, settled_by_expense_id: null });
    const d = computeDashboard({ trip: trip(), headcount: 2, items: [est], expenses: [] });
    expect(d.estimatedTotal).toBe(40000);
    expect(d.plannedTotal).toBe(40000);
  });

  it("treats a link to an expense that is not in the list as unsettled (stale link)", () => {
    const est = item({ category: "food", amount_minor: 1000, settled_by_expense_id: "gone" });
    const d = computeDashboard({ trip: trip(), headcount: 2, items: [est], expenses: [] });
    expect(d.estimatedTotal).toBe(1000);
  });

  it("settling does not change planned when the amounts are equal, and moves the estimate to confirmed", () => {
    const base = { trip: trip({ budget_minor: 100000 }), headcount: 2 };
    const before = computeDashboard({ ...base, items: [item({ id: "x", category: "food", amount_minor: 9000 })], expenses: [expense({ id: "ex", category: "food", amount_minor: 9000 })] });
    const after = computeDashboard({ ...base, items: [item({ id: "x", category: "food", amount_minor: 9000, settled_by_expense_id: "ex" })], expenses: [expense({ id: "ex", category: "food", amount_minor: 9000 })] });
    // Before settling the same money is counted twice; after, once.
    expect(before.plannedTotal).toBe(18000);
    expect(after.plannedTotal).toBe(9000);
    expect(after.confirmedTotal).toBe(9000);
    expect(after.estimatedTotal).toBe(0);
  });

  it("exact boundary: planned equals the budget leaves 0 remaining and 0 over", () => {
    const d = computeDashboard({ trip: trip({ budget_minor: 50000 }), headcount: 2, items: [item({ amount_minor: 50000 })], expenses: [] });
    expect(d.remaining).toBe(0);
    expect(d.overBudget).toBe(0);
    expect(d.percentUsed).toBe(100);
  });

  it("overrun: remaining goes negative and overBudget is the excess", () => {
    const d = computeDashboard({ trip: trip({ budget_minor: 50000 }), headcount: 2, items: [item({ amount_minor: 50001 })], expenses: [] });
    expect(d.remaining).toBe(-1);
    expect(d.overBudget).toBe(1);
    expect(d.percentUsed).toBe(100);
  });

  it("a zero budget: anything planned is over, nothing planned is 0%", () => {
    expect(computeDashboard({ trip: trip({ budget_minor: 0 }), headcount: 2, items: [], expenses: [] }).percentUsed).toBe(0);
    const d = computeDashboard({ trip: trip({ budget_minor: 0 }), headcount: 2, items: [item({ amount_minor: 100 })], expenses: [] });
    expect(d.overBudget).toBe(100);
    expect(d.percentUsed).toBeNull();
  });

  it("no budget: remaining, over budget and percent used are null or zero", () => {
    const d = computeDashboard({ trip: trip(), headcount: 2, items: [item({ amount_minor: 999 })], expenses: [] });
    expect(d.budgetTotal).toBeNull();
    expect(d.remaining).toBeNull();
    expect(d.overBudget).toBe(0);
    expect(d.percentUsed).toBeNull();
  });

  it("daily average is null without locked dates and exact (inclusive days) with them", () => {
    const items = [item({ amount_minor: 90000 })];
    expect(computeDashboard({ trip: trip(), headcount: 2, items, expenses: [] }).dailyAverage).toBeNull();
    expect(computeDashboard({ trip: trip({ start_date: "2027-05-03", end_date: "2027-05-05" }), headcount: 2, items, expenses: [] }).dailyAverage).toBeNull();
    const locked = trip({ status: "locked", start_date: "2027-05-03", end_date: "2027-05-05" });
    expect(computeDashboard({ trip: locked, headcount: 2, items, expenses: [] }).dailyAverage).toBe(30000);
    const oneDay = trip({ status: "locked", start_date: "2027-05-03", end_date: "2027-05-03" });
    expect(computeDashboard({ trip: oneDay, headcount: 2, items, expenses: [] }).dailyAverage).toBe(90000);
  });

  it("rounds per-person and daily average half up to a whole minor unit", () => {
    const lockedTwo = trip({ status: "locked", start_date: "2027-05-03", end_date: "2027-05-04" });
    // 100 / 3 = 33.33 -> 33 ; 101 / 3 = 33.67 -> 34 ; 5 / 2 = 2.5 -> 3
    expect(computeDashboard({ trip: trip(), headcount: 3, items: [item({ amount_minor: 100 })], expenses: [] }).perPerson).toBe(33);
    expect(computeDashboard({ trip: trip(), headcount: 3, items: [item({ amount_minor: 101 })], expenses: [] }).perPerson).toBe(34);
    expect(computeDashboard({ trip: trip(), headcount: 2, items: [item({ amount_minor: 5 })], expenses: [] }).perPerson).toBe(3);
    expect(computeDashboard({ trip: lockedTwo, headcount: 2, items: [item({ amount_minor: 5 })], expenses: [] }).dailyAverage).toBe(3);
    expect(computeDashboard({ trip: lockedTwo, headcount: 2, items: [item({ amount_minor: 4 })], expenses: [] }).dailyAverage).toBe(2);
  });

  it("per-person is 0 (not a division by zero) with no headcount", () => {
    expect(computeDashboard({ trip: trip(), headcount: 0, items: [item()], expenses: [] }).perPerson).toBe(0);
  });

  it("reports every one of the seven categories, reserve included", () => {
    const d = computeDashboard({ trip: trip(), headcount: 2, items: [item({ category: "reserve", amount_minor: 2500 })], expenses: [] });
    expect(Object.keys(d.categoryTotals)).toEqual([...BUDGET_CATEGORIES]);
    expect(d.categoryTotals.reserve).toEqual({ estimated: 2500, confirmed: 0, planned: 2500 });
  });

  it("stays exact beyond 2^53 / 100 style money sizes", () => {
    const big = item({ amount_minor: 100_000_000_000, pricing_unit: "per_person" });
    const d = computeDashboard({ trip: trip({ budget_minor: 1_000_000_000_000, budget_mode: "per_person" }), headcount: 200, items: [big], expenses: [] });
    expect(d.budgetTotal).toBe(200_000_000_000_000);
    expect(d.plannedTotal).toBe(20_000_000_000_000);
    expect(d.percentUsed).toBe(10);
    expect(Number.isSafeInteger(d.plannedTotal)).toBe(true);
  });

  it("only ever yields integers", () => {
    const d = computeDashboard({
      trip: trip({ budget_minor: 777, status: "locked", start_date: "2027-05-03", end_date: "2027-05-09" }),
      headcount: 7,
      items: [item({ amount_minor: 333, pricing_unit: "per_person" }), item({ amount_minor: 1 })],
      expenses: [expense({ amount_minor: 17 })],
    });
    for (const v of [d.plannedTotal, d.confirmedTotal, d.estimatedTotal, d.remaining, d.overBudget, d.perPerson, d.dailyAverage, d.percentUsed]) {
      expect(Number.isInteger(v)).toBe(true);
    }
  });
});

describe("property: categories always sum to the planned total", () => {
  // A small deterministic PRNG so a failure reproduces.
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }
  it("holds for 300 random trips", () => {
    const r = rng(20261222);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
    for (let run = 0; run < 300; run++) {
      const headcount = 1 + Math.floor(r() * 12);
      const expenses = Array.from({ length: Math.floor(r() * 8) }, (_, i) =>
        expense({ id: `r${run}e${i}`, amount_minor: 1 + Math.floor(r() * 500000), category: pick(EXPENSE_CATEGORIES) }),
      );
      const items = Array.from({ length: Math.floor(r() * 12) }, (_, i) =>
        item({
          id: `r${run}i${i}`,
          category: pick(BUDGET_CATEGORIES),
          amount_minor: 1 + Math.floor(r() * 900000),
          pricing_unit: pick(["per_person", "per_group"] as const),
          member_id: r() < 0.3 ? `m${Math.floor(r() * headcount)}` : null,
          settled_by_expense_id: r() < 0.3 && expenses.length ? pick(expenses).id : null,
        }),
      );
      const d = computeDashboard({
        trip: trip({ budget_minor: r() < 0.2 ? null : Math.floor(r() * 3000000), budget_mode: pick(["total", "per_person"] as const) }),
        headcount,
        items,
        expenses,
      });
      const sum = (k: "estimated" | "confirmed" | "planned") => BUDGET_CATEGORIES.reduce((a, c) => a + d.categoryTotals[c][k], 0);
      expect(sum("planned"), `run ${run}`).toBe(d.plannedTotal);
      expect(sum("estimated"), `run ${run}`).toBe(d.estimatedTotal);
      expect(sum("confirmed"), `run ${run}`).toBe(d.confirmedTotal);
      expect(d.plannedTotal).toBe(d.estimatedTotal + d.confirmedTotal);
      expect(d.confirmedTotal).toBe(expenses.reduce((a, e) => a + e.amount_minor, 0));
      if (d.budgetTotal !== null) expect(d.remaining).toBe(d.budgetTotal - d.plannedTotal);
    }
  });
});

describe("currency consistency", () => {
  it("formats every figure in the one trip currency", () => {
    const d = computeDashboard({
      trip: trip({ budget_minor: 200000, status: "locked", start_date: "2027-05-03", end_date: "2027-05-04" }),
      headcount: 2,
      items: [item({ category: "food", amount_minor: 50000 })],
      expenses: [expense({ category: "food", amount_minor: 10000 })],
    });
    const usd = formatDashboard(d, "USD");
    expect(usd).toMatchObject({ budget: "$2,000.00", planned: "$600.00", confirmed: "$100.00", estimated: "$500.00", remaining: "$1,400.00", perPerson: "$300.00", dailyAverage: "$300.00" });
    for (const v of [usd.planned, usd.confirmed, usd.remaining, usd.perPerson, usd.categories.food.planned]) expect(v).toContain("$");
    const jpy = formatDashboard(d, "JPY");
    expect(jpy.planned).toBe("¥60,000");
    expect(jpy.categories.food.confirmed).toBe("¥10,000");
    expect(jpy.planned).not.toContain("$");
  });
  it("formats an overrun as a positive over-budget amount and no-budget as null", () => {
    const over = formatDashboard(computeDashboard({ trip: trip({ budget_minor: 1000 }), headcount: 1, items: [item({ amount_minor: 1550 })], expenses: [] }), "USD");
    expect(over.overBudget).toBe("$5.50");
    expect(over.remaining).toBe("-$5.50");
    const none = formatDashboard(computeDashboard({ trip: trip(), headcount: 1, items: [], expenses: [] }), "USD");
    expect(none.budget).toBeNull();
    expect(none.remaining).toBeNull();
    expect(none.dailyAverage).toBeNull();
  });
});

describe("barSegments", () => {
  const seg = (budget: number | null, items: number[], confirmed: number) =>
    barSegments(
      computeDashboard({
        trip: trip({ budget_minor: budget }),
        headcount: 1,
        items: items.map((a) => item({ amount_minor: a })),
        expenses: confirmed ? [expense({ amount_minor: confirmed })] : [],
      }),
    );

  it("splits a budget into confirmed, estimated and empty parts (basis points)", () => {
    expect(seg(10000, [3000], 2000)).toEqual({ confirmed: 2000, estimated: 3000, over: 0, empty: 5000 });
  });
  it("puts the part beyond the budget in the over-budget segment", () => {
    // Budget 10000, planned 12500: scale is 12500. In budget 10000 -> 8000 bp; over 2500 -> 2000 bp.
    expect(seg(10000, [10500], 2000)).toEqual({ confirmed: 1600, estimated: 6400, over: 2000, empty: 0 });
  });
  it("with no budget it shows planned proportions with no empty or over part", () => {
    expect(seg(null, [3000], 1000)).toEqual({ confirmed: 2500, estimated: 7500, over: 0, empty: 0 });
  });
  it("is all empty for nothing planned", () => {
    expect(seg(10000, [], 0)).toEqual({ confirmed: 0, estimated: 0, over: 0, empty: 10000 });
    expect(seg(null, [], 0)).toEqual({ confirmed: 0, estimated: 0, over: 0, empty: 10000 });
  });
});

describe("bookings in the dashboard", () => {
  const trip = { budget_minor: 500000, budget_mode: "total" as const, group_size: 4, start_date: null, end_date: null, status: "planning" as const };
  const hotel = { id: "i1", category: "accommodation" as const, amount_minor: 140000, pricing_unit: "per_group" as const, member_id: null, settled_by_expense_id: null };
  const booking = { id: "b1", category: "accommodation", status: "booked" as const, amount_minor: 150000, budget_item_id: "i1", expense_id: null };
  const run = (bookings: (typeof booking | Record<string, unknown>)[], expenses: { id: string; amount_minor: number; category: string }[] = [], items = [hotel]) =>
    computeDashboard({ trip, headcount: 4, items, expenses, bookings: bookings as never });

  it("a booked booking counts as confirmed and replaces its estimate", () => {
    const d = run([booking]);
    expect(d.confirmedTotal).toBe(150000);
    expect(d.estimatedTotal).toBe(0);
    expect(d.plannedTotal).toBe(150000);
    expect(d.categoryTotals.accommodation).toEqual({ estimated: 0, confirmed: 150000, planned: 150000 });
  });

  it("any other status leaves the estimate counting", () => {
    for (const status of ["planned", "selected", "pending", "cancelled"]) {
      const d = run([{ ...booking, status }]);
      expect([d.confirmedTotal, d.estimatedTotal], status).toEqual([0, 140000]);
    }
  });

  it("a booking with no amount leaves the estimate counting", () => {
    expect(run([{ ...booking, amount_minor: null }]).plannedTotal).toBe(140000);
  });

  it("an expense wins over the booking, whether linked to it or to its planned cost", () => {
    const expense = { id: "e1", amount_minor: 155000, category: "accommodation" };
    expect(run([{ ...booking, expense_id: "e1" }], [expense]).plannedTotal).toBe(155000);
    expect(run([booking], [expense], [{ ...hotel, settled_by_expense_id: "e1" as never }]).plannedTotal).toBe(155000);
  });

  it("a booking without a planned cost adds to the total", () => {
    const d = run([{ ...booking, budget_item_id: null }]);
    expect(d.plannedTotal).toBe(290000);
    expect(d.remaining).toBe(210000);
  });
});
