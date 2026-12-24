"use client";

import { formatMoney } from "@/lib/money";
import type { PlannerResult, TripPlan } from "@/lib/planner";
import { PlanBanner } from "./PlanPhoto";
import { FitStatus, PlanAssumptions, PlanBreakdown, PlanItinerary, SampleNote } from "./PlanParts";

type Props = {
  result: PlannerResult;
  name: string;
  onName: (v: string) => void;
  startingId: string | null;
  error: string | null;
  tripLink: string | null;
  sharingNote: string | null;
  onStart: (plan: TripPlan) => void;
  onChange: () => void;
};

const usd = (minor: number) => formatMoney(minor, "USD");

export function PlanResults({ result, name, onName, startingId, error, tripLink, sharingNote, onStart, onChange }: Props) {
  const { plans, reason } = result;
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
      <label className="lbl sm:max-w-[20rem]">
        Your name (for the trip)
        <input value={name} onChange={(e) => onName(e.target.value)} maxLength={40} className="field" placeholder="Maya" autoComplete="nickname" />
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
        {plans.map((plan) => (
          <li key={plan.id} className="min-w-0">
            <article data-testid="plan-card" aria-labelledby={`${plan.id}-title`} className="panel flex h-full flex-col gap-4">
              <PlanBanner destinationId={plan.destinationId} />
              <div>
                <h3 id={`${plan.id}-title`} className="display text-2xl">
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
              <PlanBreakdown plan={plan} />
              <div>
                <h4 className="text-sm font-semibold">Assumptions</h4>
                <div className="mt-1">
                  <PlanAssumptions plan={plan} />
                </div>
              </div>
              {plan.notes
                .filter((n) => !/^Sample estimate/.test(n))
                .map((n) => (
                  <p key={n} className="text-sm text-ink-soft">
                    {n}
                  </p>
                ))}
              <SampleNote />
              <PlanItinerary plan={plan} />
              <button
                type="button"
                disabled={startingId !== null}
                onClick={() => onStart(plan)}
                aria-label={`Start a trip with ${plan.title}`}
                className="btn btn-primary mt-auto"
              >
                {startingId === plan.id ? "Starting..." : "Start a trip with this plan"}
              </button>
            </article>
          </li>
        ))}
      </ul>
    </section>
  );
}
