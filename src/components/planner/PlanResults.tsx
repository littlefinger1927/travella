"use client";

import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/money";
import { cheapestReachable, describeReach, type PlannerInput, type PlannerResult, type SavingsOutcome, type TripPlan } from "@/lib/planner";
import { CompareBar, PlanCompare } from "./PlanCompare";
import { PlanOptimizer } from "./PlanOptimizer";
import { PlanBanner } from "./PlanPhoto";
import { FitStatus, PlanAssumptions, PlanBreakdown, PlanItinerary, SampleNote } from "./PlanParts";
import { useCompareSelection } from "./useCompareSelection";

type Props = {
  /** The answers the plans were made from (in memory only: the optimizer rebuilds plans from them). */
  input: PlannerInput;
  result: PlannerResult;
  name: string;
  onName: (v: string) => void;
  startingId: string | null;
  error: string | null;
  tripLink: string | null;
  sharingNote: string | null;
  /** The plan shown on the card and the answers that match it (they change when savings are used). */
  onStart: (plan: TripPlan, input: PlannerInput) => void;
  onChange: () => void;
};

const usd = (minor: number) => formatMoney(minor, "USD");

export function PlanResults({ input, result, name, onName, startingId, error, tripLink, sharingNote, onStart, onChange }: Props) {
  const { plans, reason } = result;
  const [applied, setApplied] = useState<Record<string, SavingsOutcome>>({});
  const [comparing, setComparing] = useState(false);
  const compare = useCompareSelection();
  const allOver = plans.length > 0 && plans.every((p) => !p.fitsBudget);
  const best = useMemo(() => {
    if (!allOver) return null;
    const reaches = plans.map((plan) => ({ plan, reach: cheapestReachable(input, plan) }));
    return reaches.reduce((a, b) => (b.reach.totalMinor < a.reach.totalMinor ? b : a));
  }, [allOver, input, plans]);
  const shown = (plan: TripPlan) => applied[plan.id]?.plan ?? plan;
  const picked = compare.selected.map((id) => plans.find((p) => p.id === id)).filter((p): p is TripPlan => !!p).map(shown);
  if (plans.length === 0) {
    return (
      <section aria-labelledby="results-heading" className="panel flex max-w-xl flex-col gap-3">
        <h2 id="results-heading" className="display text-2xl">
          No plans fit yet
        </h2>
        <p className="text-ink-soft">{reason}</p>
        <button type="button" onClick={onChange} className="btn btn-primary self-start">
          Change my answers
        </button>
      </section>
    );
  }
  return (
    <section aria-labelledby="results-heading" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b-2 border-ink pb-3">
        <div>
          <h2 id="results-heading" className="display text-3xl">
            Your plans
          </h2>
          <p className="mt-1 text-sm text-ink-soft">All prices are sample estimates in US dollars, not quotes. Nothing is booked.</p>
        </div>
        <button type="button" onClick={onChange} className="btn btn-quiet btn-small">
          Change my answers
        </button>
      </div>
      {reason && (
        <p role="status" className="note">
          {reason}
        </p>
      )}
      {best && (
        <div className="flex flex-col gap-1 rounded-xl border-[1.5px] border-ink bg-mist p-4" data-testid="all-over-budget">
          <h3 className="display text-xl">Every plan is over your budget</h3>
          <p>
            {best.plan.title} comes closest. {describeReach(best.reach, best.plan.budgetTotalMinor)}
          </p>
          <p className="text-sm text-ink-soft">Each plan below lists ways to save. Nothing changes until you choose the cuts you are happy with and use the plan.</p>
        </div>
      )}
      {comparing && picked.length >= 2 && <PlanCompare plans={picked} onClose={() => setComparing(false)} />}
      <label className="lbl sm:max-w-[20rem]">
        Your name (for the trip)
        <input value={name} onChange={(e) => onName(e.target.value)} maxLength={40} className="field" placeholder="e.g. Maya" autoComplete="nickname" />
      </label>
      <p className="text-sm text-ink-soft" data-testid="plan-sharing-note">
        Starting a trip saves the plan to it, and everyone in the trip can see it. {sharingNote}
      </p>
      {error && (
        <div role="alert" className="alert">
          {error}{" "}
          {tripLink && (
            <a href={tripLink} className="underline underline-offset-2">
              Open the trip
            </a>
          )}
        </div>
      )}
      <ul className="grid gap-6 lg:grid-cols-3">
        {plans.map((original) => {
          const plan = shown(original);
          const outcome = applied[original.id] ?? null;
          return (
          <li key={original.id} className="min-w-0">
            <article data-testid="plan-card" aria-labelledby={`${original.id}-title`} className="panel flex h-full flex-col gap-4">
              <PlanBanner destinationId={plan.destinationId} />
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 self-start font-semibold">
                <input
                  type="checkbox"
                  checked={compare.selected.includes(original.id)}
                  onChange={() => compare.toggle(original.id)}
                  aria-label={`Compare ${plan.title}`}
                  className="size-5 accent-cobalt"
                />
                Compare
              </label>
              <div>
                <h3 id={`${original.id}-title`} className="display text-2xl">
                  {plan.title}
                </h3>
                <p className="text-sm text-ink-soft">{plan.destination}</p>
                <p className="mt-2 text-sm">{plan.summary}</p>
              </div>
              <div>
                <p className="display tnum text-4xl" data-testid="plan-per-person">
                  {usd(plan.perPersonMinor)} <span className="text-base font-semibold text-ink-soft">per person</span>
                </p>
                <p className="tnum text-ink-soft" data-testid="plan-total">
                  {usd(plan.totalMinor)} in total
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <FitStatus plan={plan} />
                  <span className="chip">Sample estimate</span>
                </div>
              </div>
              <details>
                <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-cobalt-deep underline-offset-2 hover:underline">Costs and assumptions</summary>
                <div className="mt-2 flex flex-col gap-4">
                  <PlanBreakdown plan={plan} />
                  <PlanAssumptions plan={plan} />
                </div>
              </details>
              {plan.notes
                .filter((n) => !/^Sample estimate/.test(n))
                .map((n) => (
                  <p key={n} className="text-sm text-ink-soft">
                    {n}
                  </p>
                ))}
              <SampleNote />
              <PlanItinerary plan={plan} />
              {(!original.fitsBudget || outcome) && (
                <PlanOptimizer
                  input={input}
                  plan={original}
                  applied={outcome}
                  startOpen={allOver}
                  onApply={(o) => setApplied((cur) => ({ ...cur, [original.id]: o }))}
                  onUndo={() =>
                    setApplied((cur) => {
                      const { [original.id]: _gone, ...rest } = cur;
                      void _gone;
                      return rest;
                    })
                  }
                />
              )}
              <button
                type="button"
                disabled={startingId !== null}
                onClick={() => onStart(plan, outcome?.input ?? input)}
                aria-label={`Start a trip with ${plan.title}`}
                className="btn btn-primary mt-auto"
              >
                {startingId === original.id ? "Starting..." : "Start a trip with this plan"}
              </button>
            </article>
          </li>
          );
        })}
      </ul>
      <CompareBar
        count={compare.selected.length}
        message={compare.message}
        onOpen={() => setComparing(true)}
        onClear={() => {
          compare.clear();
          setComparing(false);
        }}
      />
    </section>
  );
}
