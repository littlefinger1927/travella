import { describe, expect, it } from "vitest";
import { savingsEffect, savingsOptions } from "./savings";

const item = (id: string, category: string, amount: number, extra: object = {}) => ({
  id, title: id, category: category as never, amount_minor: amount, pricing_unit: "per_group" as const, member_id: null, settled_by_expense_id: null, ...extra,
});
const booking = { id: "b", category: "activities", status: "booked" as const, amount_minor: 100, budget_item_id: "booked", expense_id: null };

describe("savingsOptions", () => {
  const items = [
    item("flights", "flights", 90000),
    item("stay", "accommodation", 80000),
    item("dinner", "food", 30000),
    item("reserve", "reserve", 20000),
    item("surf", "activities", 2000, { pricing_unit: "per_person" }),
    item("boat", "activities", 12000),
    item("tram", "transport", 1000),
    item("paid", "activities", 5000, { settled_by_expense_id: "e1" }),
    item("booked", "activities", 5000),
  ];
  const got = savingsOptions({ items, headcount: 4, expenses: [{ id: "e1", category: "activities", amount_minor: 5000 }], bookings: [booking] });

  it("offers only costs that can really be dropped, biggest first, priced for the whole group", () => {
    expect(got.map((o) => [o.id, o.savesMinor])).toEqual([["boat", 12000], ["surf", 8000], ["tram", 1000]]);
  });

  it("says where a choice leaves the group", () => {
    expect(savingsEffect(got, new Set(["boat", "surf"]), 15000)).toEqual({ savesMinor: 20000, overMinor: 0, underMinor: 5000 });
    expect(savingsEffect(got, new Set(["tram"]), 15000)).toEqual({ savesMinor: 1000, overMinor: 14000, underMinor: 0 });
  });
});
