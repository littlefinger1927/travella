// src/lib/leaveNote.ts
import { formatMoney } from "./money";

/** A reminder shown before leaving. It never blocks. */
export function leaveNote(balanceMinor: number, currency: string): string | null {
  if (balanceMinor === 0) return null;
  const amount = formatMoney(Math.abs(balanceMinor), currency);
  return balanceMinor < 0 ? `You still owe ${amount}.` : `You are still owed ${amount}.`;
}
