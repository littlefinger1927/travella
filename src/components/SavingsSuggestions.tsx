"use client";

import { useState } from "react";
import { CATEGORY_LABELS } from "@/lib/budget";
import type { BudgetItemRow } from "@/lib/budgetApi";
import { formatMoney } from "@/lib/money";
import { savingsEffect, type SavingsOption } from "@/lib/savings";

type Props = {
  options: (SavingsOption & { item: BudgetItemRow })[];
  overBudget: number;
  currency: string;
  nameOf: (memberId: string) => string;
  canRemove: (item: BudgetItemRow) => boolean;
  busy: boolean;
  onRemove: (ids: string[]) => Promise<unknown>;
};

/** Shown while a trip is over budget. Picking only shows the effect; nothing changes until Remove is confirmed. */
export function SavingsSuggestions({ options, overBudget, currency, nameOf, canRemove, busy, onRemove }: Props) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const fmt = (minor: number) => formatMoney(minor, currency);
  // Something removed by someone else drops out of the choice.
  const chosen = options.filter((o) => picked.has(o.id));
  const effect = savingsEffect(options, picked, overBudget);
  const everything = savingsEffect(options, new Set(options.map((o) => o.id)), overBudget);
  const blocked = chosen.some((o) => !canRemove(o.item));

  function toggle(id: string) {
    setConfirming(false);
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <section aria-labelledby="savings-heading" className="mt-8">
      <h3 id="savings-heading" className="display text-xl">
        Ways to get back under budget
      </h3>
      {options.length === 0 ? (
        <p className="mt-2 text-ink-soft">
          Nothing planned here is optional. Flights, places to stay and food are not listed, because deleting an estimate would not save that money. Look for
          cheaper ones, or raise the budget by {fmt(overBudget)}.
        </p>
      ) : (
        <>
          <p className="mt-2 text-ink-soft">
            Pick what you could skip to see the difference. Nothing changes until you remove it.
            {everything.overMinor > 0 && ` Skipping all of these would still leave you ${fmt(everything.overMinor)} over.`}
          </p>
          <ul className="mt-2 flex flex-col">
            {options.map((o) => (
              <li key={o.id} data-testid="saving" className="border-t border-line first:border-t-0">
                <label className="flex min-h-12 items-center gap-3 py-2">
                  <input type="checkbox" checked={picked.has(o.id)} onChange={() => toggle(o.id)} className="size-5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold break-words">{o.item.title}</span>
                    <span className="block text-sm text-ink-soft">
                      {CATEGORY_LABELS[o.item.category]}
                      {o.item.member_id ? `, for ${nameOf(o.item.member_id)}` : ""}
                    </span>
                  </span>
                  <span className="display tnum shrink-0 text-lg">{fmt(o.savesMinor)}</span>
                </label>
              </li>
            ))}
          </ul>
          <p role="status" className="mt-2 font-semibold">
            {chosen.length === 0
              ? ""
              : `Saves ${fmt(effect.savesMinor)}. ${effect.overMinor > 0 ? `You would still be ${fmt(effect.overMinor)} over.` : `You would be ${fmt(effect.underMinor)} under budget.`}`}
          </p>
          {chosen.length > 0 &&
            (blocked ? (
              <p className="mt-1 text-sm text-ink-soft">Only the organizer, or whoever added a cost, can remove it.</p>
            ) : confirming ? (
              <div role="group" aria-label="Remove the chosen costs?" className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">
                  Remove {chosen.length === 1 ? "this cost" : `these ${chosen.length} costs`} from the budget? The itinerary stays as it is.
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    await onRemove(chosen.map((o) => o.id));
                    setPicked(new Set());
                    setConfirming(false);
                  }}
                  className="btn btn-danger btn-small"
                >
                  Yes, remove
                </button>
                <button type="button" onClick={() => setConfirming(false)} className="btn btn-quiet btn-small">
                  Keep
                </button>
              </div>
            ) : (
              <button type="button" disabled={busy} onClick={() => setConfirming(true)} className="btn btn-quiet mt-2">
                Remove from budget
              </button>
            ))}
        </>
      )}
    </section>
  );
}
