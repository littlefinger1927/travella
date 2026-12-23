/**
 * Money maths for expenses. Everything is integer minor units (cents; yen for JPY): no
 * floating-point arithmetic on amounts. Formatting for display is the only place a division
 * happens, and it never feeds back into any calculation.
 */

export const MAX_AMOUNT_MINOR = 100_000_000;

export type MemberLike = { id: string };
export type ExpenseLike = { amount_minor: number; paid_by: string; participants: string[] };
export type SettlementLike = { from_member: string; to_member: string; amount_minor: number };
export type Transfer = { from: string; to: string; amountMinor: number };

/**
 * Equal split. share = floor(amount / n); the remainder goes one minor unit each to the first
 * `remainder` participants, in the order given (callers pass members ordered by created_at, then
 * id: the same rule as the database function `split_equal`). Repeated ids count once.
 */
export function splitEqual(amountMinor: number, participantIdsOrdered: readonly string[]): Map<string, number> {
  const ids = [...new Set(participantIdsOrdered)];
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  const base = Math.floor(amountMinor / ids.length);
  const remainder = amountMinor - base * ids.length;
  ids.forEach((id, i) => out.set(id, base + (i < remainder ? 1 : 0)));
  return out;
}

/**
 * paid - owed + settlements sent - settlements received, per member, in member order.
 * Participants are put in member order before the remainder is handed out.
 */
export function computeBalances(
  members: readonly MemberLike[],
  expenses: readonly ExpenseLike[],
  settlements: readonly SettlementLike[],
): Map<string, number> {
  const balances = new Map<string, number>(members.map((m) => [m.id, 0]));
  const add = (id: string, delta: number) => {
    if (balances.has(id)) balances.set(id, (balances.get(id) ?? 0) + delta);
  };
  for (const e of expenses) {
    const wanted = new Set(e.participants);
    const ordered = members.filter((m) => wanted.has(m.id)).map((m) => m.id);
    add(e.paid_by, e.amount_minor);
    for (const [id, share] of splitEqual(e.amount_minor, ordered)) add(id, -share);
  }
  for (const s of settlements) {
    add(s.from_member, s.amount_minor);
    add(s.to_member, -s.amount_minor);
  }
  return balances;
}

/**
 * Greedy minimal-transfer settle-up: repeatedly pair the largest creditor with the largest
 * debtor. Ties go to whoever comes first in the map's order (member order).
 */
export function settleUp(balances: ReadonlyMap<string, number>): Transfer[] {
  const rank = new Map([...balances.keys()].map((id, i) => [id, i]));
  const byOrder = (a: [string, number], b: [string, number]) => rank.get(a[0])! - rank.get(b[0])!;
  const creditors = [...balances].filter(([, v]) => v > 0).sort(byOrder);
  const debtors = [...balances].filter(([, v]) => v < 0).map(([id, v]) => [id, -v] as [string, number]).sort(byOrder);
  const transfers: Transfer[] = [];
  const largest = (list: [string, number][]) => {
    let best = -1;
    list.forEach(([, v], i) => {
      if (v > 0 && (best < 0 || v > list[best][1])) best = i;
    });
    return best;
  };
  for (;;) {
    const c = largest(creditors);
    const d = largest(debtors);
    if (c < 0 || d < 0) break;
    const amount = Math.min(creditors[c][1], debtors[d][1]);
    transfers.push({ from: debtors[d][0], to: creditors[c][0], amountMinor: amount });
    creditors[c][1] -= amount;
    debtors[d][1] -= amount;
  }
  return transfers;
}

/** How many minor-unit digits a currency has (2 for USD, 0 for JPY). */
export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/**
 * Text to minor units, en-US style ("12", "12.5", "1,234.50"), or null when it is not a clean
 * positive amount within the cap for that currency. Pure string work: no floats.
 */
export function parseAmount(text: string, currency: string, max: number = MAX_AMOUNT_MINOR): number | null {
  const t = text.trim();
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/.exec(t);
  if (!m) return null;
  const digits = currencyDigits(currency);
  const fraction = m[2] ?? "";
  if (fraction.length > digits) return null;
  const whole = m[1].replace(/,/g, "").replace(/^0+(?=\d)/, "");
  if (whole.length > String(max).length) return null;
  const minor = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0") || "0");
  if (!Number.isSafeInteger(minor) || minor < 1 || minor > max) return null;
  return minor;
}

/** "$23.50", "¥1,500". Display only. */
export function formatMoney(minor: number, currency: string): string {
  const digits = currencyDigits(currency);
  const value = minor / 10 ** digits;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  } catch {
    return `${value.toFixed(digits)} ${currency}`;
  }
}

/** Minor units as plain editable text for an input: "45.00", "1500" for JPY. No grouping, no symbol. */
export function formatAmountInput(minor: number, currency: string): string {
  const digits = currencyDigits(currency);
  if (digits === 0) return String(minor);
  const unit = 10 ** digits;
  const whole = Math.floor(minor / unit);
  const fraction = String(minor - whole * unit).padStart(digits, "0");
  return `${whole}.${fraction}`;
}
