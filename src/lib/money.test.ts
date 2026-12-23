import { describe, expect, it } from "vitest";
import {
  MAX_AMOUNT_MINOR,
  computeBalances,
  currencyDigits,
  formatAmountInput,
  formatMoney,
  parseAmount,
  settleUp,
  splitEqual,
  type ExpenseLike,
  type SettlementLike,
} from "./money";

const sum = (values: Iterable<number>) => [...values].reduce((a, b) => a + b, 0);

describe("splitEqual", () => {
  it("splits evenly when it divides exactly", () => {
    expect([...splitEqual(9000, ["a", "b"])]).toEqual([["a", 4500], ["b", 4500]]);
  });

  it("gives the remainder one minor unit at a time to the first participants in order", () => {
    expect([...splitEqual(100, ["a", "b", "c"])]).toEqual([["a", 34], ["b", 33], ["c", 33]]);
    expect([...splitEqual(101, ["c", "a", "b"])]).toEqual([["c", 34], ["a", 34], ["b", 33]]);
    expect([...splitEqual(5, ["a", "b", "c", "d"])]).toEqual([["a", 2], ["b", 1], ["c", 1], ["d", 1]]);
  });

  it("handles amounts smaller than the group and a group of one", () => {
    expect([...splitEqual(2, ["a", "b", "c"])]).toEqual([["a", 1], ["b", 1], ["c", 0]]);
    expect([...splitEqual(777, ["a"])]).toEqual([["a", 777]]);
  });

  it("ignores repeated ids and returns nothing for no participants", () => {
    expect([...splitEqual(100, ["a", "a", "b"])]).toEqual([["a", 50], ["b", 50]]);
    expect(splitEqual(100, []).size).toBe(0);
  });

  it("always sums to the total and shares differ by at most one", () => {
    for (const amount of [1, 2, 7, 99, 100, 101, 12345, 99999999, MAX_AMOUNT_MINOR]) {
      for (let n = 1; n <= 13; n++) {
        const ids = Array.from({ length: n }, (_, i) => `m${i}`);
        const shares = [...splitEqual(amount, ids).values()];
        expect(sum(shares)).toBe(amount);
        expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
        expect(shares.every((s) => Number.isInteger(s) && s >= 0)).toBe(true);
      }
    }
  });

  it("is deterministic for the same ordered input", () => {
    const ids = ["x", "y", "z"];
    expect([...splitEqual(1001, ids)]).toEqual([...splitEqual(1001, ids)]);
  });
});

const members = [{ id: "a" }, { id: "b" }, { id: "c" }];
const expense = (over: Partial<ExpenseLike>): ExpenseLike => ({
  amount_minor: 9000,
  paid_by: "a",
  participants: ["a", "b"],
  ...over,
});

describe("computeBalances", () => {
  it("credits the payer and debits participants", () => {
    const b = computeBalances(members, [expense({})], []);
    expect([...b]).toEqual([["a", 4500], ["b", -4500], ["c", 0]]);
  });

  it("uses member order, not the stored participant order, for the remainder", () => {
    const b = computeBalances(members, [expense({ amount_minor: 100, paid_by: "c", participants: ["c", "b", "a"] })], []);
    // a is first in member order: owes 34; b owes 33; c paid 100, owes 33 -> +67
    expect([...b]).toEqual([["a", -34], ["b", -33], ["c", 67]]);
  });

  it("applies settlements: the sender's balance rises, the receiver's falls", () => {
    const settlements: SettlementLike[] = [{ from_member: "b", to_member: "a", amount_minor: 4500 }];
    const b = computeBalances(members, [expense({})], settlements);
    expect([...b]).toEqual([["a", 0], ["b", 0], ["c", 0]]);
  });

  it("always sums to zero", () => {
    const expenses = [
      expense({ amount_minor: 1001, paid_by: "a", participants: ["a", "b", "c"] }),
      expense({ amount_minor: 7, paid_by: "b", participants: ["a", "c"] }),
      expense({ amount_minor: 99999999, paid_by: "c", participants: ["a", "b", "c"] }),
    ];
    const settlements: SettlementLike[] = [{ from_member: "a", to_member: "c", amount_minor: 333 }];
    expect(sum(computeBalances(members, expenses, settlements).values())).toBe(0);
  });

  it("ignores ids that are no longer members", () => {
    const b = computeBalances(members, [expense({ participants: ["a", "ghost"] })], []);
    expect(b.has("ghost")).toBe(false);
  });
});

describe("settleUp", () => {
  const apply = (balances: Map<string, number>, transfers: ReturnType<typeof settleUp>) => {
    const out = new Map(balances);
    for (const t of transfers) {
      out.set(t.from, (out.get(t.from) ?? 0) + t.amountMinor);
      out.set(t.to, (out.get(t.to) ?? 0) - t.amountMinor);
    }
    return out;
  };

  it("returns nothing when everyone is settled", () => {
    expect(settleUp(new Map([["a", 0], ["b", 0]]))).toEqual([]);
  });

  it("pairs the largest creditor with the largest debtor", () => {
    const balances = new Map([["a", 5000], ["b", -3000], ["c", -2000]]);
    expect(settleUp(balances)).toEqual([
      { from: "b", to: "a", amountMinor: 3000 },
      { from: "c", to: "a", amountMinor: 2000 },
    ]);
  });

  it("breaks ties by member order", () => {
    const balances = new Map([["a", -1000], ["b", 1000], ["c", 1000], ["d", -1000]]);
    expect(settleUp(balances)).toEqual([
      { from: "a", to: "b", amountMinor: 1000 },
      { from: "d", to: "c", amountMinor: 1000 },
    ]);
  });

  it("zeroes every balance with at most n-1 transfers, all positive", () => {
    const cases: number[][] = [
      [10, -3, -7],
      [1, 1, 1, -3],
      [5, 4, 3, -6, -6],
      [999, -1, -998],
      [33, 33, -66, 1, -1],
    ];
    for (const list of cases) {
      const balances = new Map(list.map((v, i) => [`m${i}`, v] as const));
      const transfers = settleUp(balances);
      expect(transfers.length).toBeLessThanOrEqual(list.length - 1);
      expect(transfers.every((t) => t.amountMinor > 0 && Number.isInteger(t.amountMinor) && t.from !== t.to)).toBe(true);
      expect([...apply(balances, transfers).values()].every((v) => v === 0)).toBe(true);
    }
  });

  it("settles real expenses end to end", () => {
    const expenses = [
      expense({ amount_minor: 1001, paid_by: "a", participants: ["a", "b", "c"] }),
      expense({ amount_minor: 4999, paid_by: "b", participants: ["a", "b"] }),
    ];
    const balances = computeBalances(members, expenses, []);
    const transfers = settleUp(balances);
    expect([...apply(balances, transfers).values()].every((v) => v === 0)).toBe(true);
  });
});

describe("parseAmount", () => {
  it("parses whole and decimal amounts into minor units", () => {
    expect(parseAmount("12", "USD")).toBe(1200);
    expect(parseAmount("12.5", "USD")).toBe(1250);
    expect(parseAmount("12.50", "USD")).toBe(1250);
    expect(parseAmount("0.99", "USD")).toBe(99);
    expect(parseAmount(" 1,234.50 ", "USD")).toBe(123450);
    expect(parseAmount("1,000,000", "USD")).toBe(100000000);
  });

  it("is exact for amounts that floating point gets wrong", () => {
    expect(parseAmount("0.1", "USD")).toBe(10);
    expect(parseAmount("0.07", "USD")).toBe(7);
    expect(parseAmount("1.15", "USD")).toBe(115);
    expect(parseAmount("19.99", "USD")).toBe(1999);
    expect(parseAmount("1000000.00", "USD")).toBe(100000000);
  });

  it("rejects zero, negatives, junk and bad grouping", () => {
    for (const bad of ["", " ", "0", "0.00", "-5", "-0.50", "abc", "12abc", "$12", "1.2.3", "1,23", "12,34,56", ",100", "1e3", ".", "12.", "+5", "١٢"]) {
      expect(parseAmount(bad, "USD"), JSON.stringify(bad)).toBeNull();
    }
  });

  it("rejects more fraction digits than the currency allows", () => {
    expect(parseAmount("1.234", "USD")).toBeNull();
    expect(parseAmount("12.5", "JPY")).toBeNull();
    expect(parseAmount("12.0", "JPY")).toBeNull();
    expect(parseAmount("500", "JPY")).toBe(500);
    expect(parseAmount("1,500", "JPY")).toBe(1500);
  });

  it("rejects amounts over the cap", () => {
    expect(parseAmount("1000000.01", "USD")).toBeNull();
    expect(parseAmount("99999999999999999999", "USD")).toBeNull();
    expect(parseAmount("100000001", "JPY")).toBeNull();
    expect(parseAmount("100000000", "JPY")).toBe(100000000);
  });
});

describe("currency formatting", () => {
  it("knows each currency's fraction digits", () => {
    expect(currencyDigits("USD")).toBe(2);
    expect(currencyDigits("EUR")).toBe(2);
    expect(currencyDigits("JPY")).toBe(0);
  });

  it("formats minor units", () => {
    expect(formatMoney(2350, "USD")).toBe("$23.50");
    expect(formatMoney(4500, "USD")).toBe("$45.00");
    expect(formatMoney(123456, "USD")).toBe("$1,234.56");
    expect(formatMoney(5, "USD")).toBe("$0.05");
    expect(formatMoney(1500, "JPY")).toBe("¥1,500");
    expect(formatMoney(-250, "USD")).toBe("-$2.50");
  });

  it("formats editable amounts without grouping or symbols", () => {
    expect(formatAmountInput(4500, "USD")).toBe("45.00");
    expect(formatAmountInput(5, "USD")).toBe("0.05");
    expect(formatAmountInput(123456, "USD")).toBe("1234.56");
    expect(formatAmountInput(1500, "JPY")).toBe("1500");
    for (const minor of [1, 99, 100, 123450, 100000000]) {
      expect(parseAmount(formatAmountInput(minor, "USD"), "USD")).toBe(minor);
      expect(parseAmount(formatAmountInput(minor, "JPY"), "JPY")).toBe(minor);
    }
  });

  it("round-trips through parseAmount", () => {
    for (const minor of [1, 99, 100, 123450, 99999999]) {
      const text = formatMoney(minor, "USD").replace("$", "");
      expect(parseAmount(text, "USD")).toBe(minor);
    }
  });
});
