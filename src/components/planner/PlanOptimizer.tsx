"use client";

import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/money";
import { applySuggestions, cheapestReachable, describeReach, suggestSavings, type PlannerInput, type SavingsOutcome, type TripPlan } from "@/lib/planner";

const usd = (minor: number) => formatMoney(minor, "USD");

/** Words plus a symbol, never colour alone. */
function Fit({ fits, over }: { fits: boolean; over: number }) {
  return fits ? (
    <span>
      <span aria-hidden>✓</span> fits your budget
    </span>
  ) : (
    <span>
      <span aria-hidden>▲</span> still over by {usd(over)}
    </span>
  );
}

type Props = {
  input: PlannerInput;
  /** The original plan the suggestions are made for. */
  plan: TripPlan;
  /** Set while this card shows the adjusted plan. */
  applied: SavingsOutcome | null;
  /** Open at first (every plan is over budget). */
  startOpen: boolean;
  onApply: (outcome: SavingsOutcome) => void;
  onUndo: () => void;
};

/**
 * Concrete cuts for an over-budget plan. The person picks; nothing changes until "Use this plan", and the
 * effect (before and after) is shown first. Combining recomputes once, so savings are never just added up.
 */
export function PlanOptimizer({ input, plan, applied, startOpen, onApply, onUndo }: Props) {
  const [open, setOpen] = useState(startOpen);
  const [chosen, setChosen] = useState<string[]>([]);
  const suggestions = useMemo(() => suggestSavings(input, plan), [input, plan]);
  const reach = useMemo(() => cheapestReachable(input, plan), [input, plan]);
  const picked = useMemo(() => suggestions.filter((s) => chosen.includes(s.id)), [suggestions, chosen]);
  const outcome = useMemo(() => applySuggestions(input, plan, picked), [input, plan, picked]);
  const panelId = `${plan.id}-savings`;

  if (applied) {
    return (
      <div className="flex flex-col gap-2 rounded-xl bg-mist p-3 text-sm" data-testid="optimizer-applied">
        <p className="font-semibold">This card now shows your adjusted plan.</p>
        <p>
          <span className="tnum">{usd(applied.beforeTotalMinor)}</span> before, <span className="tnum">{usd(applied.afterTotalMinor)}</span> now: saves{" "}
          <span className="tnum">{usd(applied.savingsMinor)}</span>. <Fit fits={applied.fitsBudget} over={applied.afterOverBudgetMinor} />.
        </p>
        <p className="text-ink-soft">Only this card changed, and only on this screen. Starting a trip saves the plan shown here.</p>
        <button type="button" onClick={onUndo} className="btn btn-quiet btn-small self-start">
          Undo and go back to the original
        </button>
      </div>
    );
  }
  if (suggestions.length === 0) {
    return (
      <p className="rounded-xl bg-mist p-3 text-sm" data-testid="optimizer-none">
        We can&apos;t find a way to lower this one with the sample data. Raising the budget or shortening the trip would help.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3" data-testid="optimizer">
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)} className="btn btn-quiet btn-small self-start">
        {open ? "Hide ways to save" : "See ways to save"}
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-3 rounded-xl bg-mist p-3 text-sm">
          <div>
            <h4 className="font-semibold">Ways to save on this plan</h4>
            <p className="mt-1" data-testid="optimizer-reach">
              {describeReach(reach, plan.budgetTotalMinor)}
            </p>
            <p className="mt-1 text-ink-soft">Sample estimates, not quotes. Nothing changes until you choose cuts and use the plan.</p>
          </div>
          <fieldset className="min-w-0">
            <legend className="font-semibold">Choose the cuts you are happy with</legend>
            <ul className="mt-2 flex flex-col gap-2">
              {suggestions.map((s) => (
                <li key={s.id}>
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border-[1.5px] border-line bg-paper p-3 has-[:checked]:border-cobalt has-[:checked]:bg-cobalt-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-cobalt">
                    <input
                      type="checkbox"
                      checked={chosen.includes(s.id)}
                      onChange={() => setChosen(chosen.includes(s.id) ? chosen.filter((x) => x !== s.id) : [...chosen, s.id])}
                      className="mt-1 size-5 shrink-0 accent-cobalt"
                      data-testid={`suggestion-${s.id}`}
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold">{s.title}</span>
                      <span className="block">{s.whatChanges}</span>
                      <span className="block text-ink-soft">You give up: {s.givesUp}</span>
                      <span className="tnum mt-1 block text-ink-soft">
                        On its own: saves {usd(s.savingsMinor)}, total {usd(s.newTotalMinor)} ({usd(s.newPerPersonMinor)} per person), <Fit fits={s.fitsBudget} over={s.newOverBudgetMinor} />.
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <div aria-live="polite" data-testid="optimizer-effect">
            {outcome ? (
              <div className="flex flex-col gap-2 rounded-xl border-[1.5px] border-ink bg-paper p-3">
                <h4 className="font-semibold">Before and after</h4>
                <dl className="tnum grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                  <dt className="text-ink-soft">Before</dt>
                  <dd>
                    {usd(outcome.beforeTotalMinor)} in total, {usd(outcome.beforePerPersonMinor)} per person, over budget by {usd(outcome.beforeOverBudgetMinor)}
                  </dd>
                  <dt className="text-ink-soft">After</dt>
                  <dd data-testid="optimizer-after">
                    {usd(outcome.afterTotalMinor)} in total, {usd(outcome.afterPerPersonMinor)} per person, <Fit fits={outcome.fitsBudget} over={outcome.afterOverBudgetMinor} />
                  </dd>
                  <dt className="text-ink-soft">Saves</dt>
                  <dd>{usd(outcome.savingsMinor)}</dd>
                </dl>
                {picked.length > 1 && <p className="text-ink-soft">The cuts overlap, so this is worked out again for the plan as a whole, not added up.</p>}
                {outcome.includesNoFlights && <p className="font-semibold">Flights are not included in this plan. Your group books and pays for them.</p>}
                <p className="text-ink-soft">All sample estimates, not a quote.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => onApply(outcome)} className="btn btn-primary btn-small">
                    Use this plan
                  </button>
                  <button type="button" onClick={() => setChosen([])} className="btn btn-quiet btn-small">
                    Clear choices
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-ink-soft">Tick one or more cuts to see the plan before and after.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
