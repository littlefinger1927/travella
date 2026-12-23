"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { friendlyError } from "@/lib/friendlyError";
import { addDays } from "@/lib/dateOverlap";
import { formatAmountInput, formatMoney, parseAmount } from "@/lib/money";
import { applyPlanProposal, dismissPlanProposal, isPlanStub, type PlanProposalRow, type PlansData } from "@/lib/plannerApi";
import { Avatar } from "./Avatar";
import { FitStatus, PlanAssumptions, PlanBreakdown, PlanItinerary, SampleNote } from "./planner/PlanParts";
import type { TripMember, TripSummary } from "./types";

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  plans: PlansData;
  onChanged: () => Promise<void>;
  /** The trip row itself changed (applying a plan can set the budget). */
  onTripChanged: () => void;
};

const STATUS_LABEL = { proposed: "Proposed", applied: "Applied", dismissed: "Dismissed" } as const;
const STATUS_MARK = { proposed: "○", applied: "✓", dismissed: "✕" } as const;
const usd = (minor: number) => formatMoney(minor, "USD");
const MAX_BUDGET = 1_000_000_000_000;

export function PlansCard({ trip, members, me, isOrganizer, plans, onChanged, onTripChanged }: Props) {
  const readOnly = trip.status === "cancelled" || trip.status === "completed";
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.display_name])), [members]);
  const indexOf = useMemo(() => new Map(members.map((m, i) => [m.id, i])), [members]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [setBudget, setSetBudget] = useState(false);
  const [budgetAmount, setBudgetAmount] = useState("");
  const [budgetMode, setBudgetMode] = useState<"total" | "per_person">("total");
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const noBudget = trip.budget_minor === null;
  const usdTrip = trip.currency === "USD";
  const locked = trip.status === "locked" && !!trip.start_date && !!trip.end_date;
  // Dismissed proposals keep an empty stub row (for the caps); it is never shown as a plan.
  const visible = plans.proposals.filter((p) => !isPlanStub(p));

  async function run(action: () => Promise<unknown>, fallback: string): Promise<boolean> {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await action();
      await onChanged();
      return true;
    } catch (err) {
      console.error(fallback, err);
      setError(friendlyError(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function startConfirm(p: PlanProposalRow) {
    setError(null);
    setNotice(null);
    setDismissing(null);
    setSetBudget(false);
    // Prefilled from the budget the plan was made for; the organizer can change it.
    const plan = p.payload;
    setBudgetAmount(formatAmountInput(plan.budgetMinor ?? plan.budgetTotalMinor, "USD"));
    setBudgetMode(plan.budgetMinor !== undefined ? plan.budgetMode : "total");
    setConfirming(p.id);
  }

  async function apply(p: PlanProposalRow) {
    let budget: { minor: number; mode: "total" | "per_person" } | null = null;
    if (noBudget && setBudget) {
      const minor = parseAmount(budgetAmount, "USD", MAX_BUDGET);
      if (minor === null) return void setError("Enter the budget like 2500 or 2,500.50 (more than zero), or untick the box.");
      budget = { minor, mode: budgetMode };
    }
    let summary = "";
    const ok = await run(async () => {
      const r = await applyPlanProposal(p.id, budget);
      summary = `Applied: ${r.budget_items_added} budget estimates and ${r.itinerary_items_added} itinerary items added${
        r.itinerary_items_skipped > 0 ? `, ${r.itinerary_items_skipped} left out` : ""
      }${r.budget_set ? ". The trip budget was set" : ""}.`;
      if (r.budget_set) onTripChanged();
    }, "Could not apply that plan. Please try again.");
    if (ok) {
      setConfirming(null);
      setNotice(summary);
    }
  }

  function confirmPanel(p: PlanProposalRow) {
    const plan = p.payload;
    const estimates = Object.entries(plan.budgetBreakdown).filter(([, v]) => v > 0).length;
    const candidates = plan.itinerary.filter((i) => i.kind === "activity" || i.kind === "free_time");
    let inRange = 0;
    if (locked) {
      for (const i of candidates) {
        const day = i.day ?? addDays(trip.start_date!, i.dayIndex - 1);
        if (day >= trip.start_date! && day <= trip.end_date!) inRange++;
      }
    }
    return (
      <div role="group" aria-label={`Apply ${p.title}?`} className="mt-3 rounded-xl bg-mist p-4 text-sm">
        <p className="font-semibold">This will add:</p>
        <ul className="mt-1 list-disc pl-5">
          <li>
            {estimates} budget estimates, labelled as sample estimates ({usd(plan.totalMinor)} in total)
          </li>
          <li>
            {locked
              ? `${inRange} itinerary items on days inside your locked dates${inRange < candidates.length ? ` (${candidates.length - inRange} outside them will be left out)` : ""}`
              : "No itinerary items yet: lock your dates first and apply the plan then"}
          </li>
          <li>{noBudget ? "The trip budget, only if you tick the box below" : "No change to the trip budget (it already has one)"}</li>
        </ul>
        <p className="mt-2 text-ink-soft">Nothing you already entered is changed or removed.</p>
        {noBudget && (
          <div className="mt-3">
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={setBudget} onChange={(e) => setSetBudget(e.target.checked)} className="size-5" />
              Also set the trip budget
            </label>
            {setBudget && (
              <div className="mt-2 flex flex-wrap items-end gap-3">
                <label className="lbl w-40">
                  Trip budget amount (USD)
                  <input value={budgetAmount} onChange={(e) => setBudgetAmount(e.target.value)} inputMode="decimal" className="field" />
                </label>
                <label className="lbl">
                  Trip budget is
                  <select value={budgetMode} onChange={(e) => setBudgetMode(e.target.value === "per_person" ? "per_person" : "total")} className="field">
                    <option value="total">Total for the group</option>
                    <option value="per_person">Per person</option>
                  </select>
                </label>
              </div>
            )}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void apply(p)} className="btn btn-primary btn-small" aria-label={`Confirm applying ${p.title}`}>
            {busy ? "Applying..." : "Confirm"}
          </button>
          <button type="button" disabled={busy} onClick={() => setConfirming(null)} className="btn btn-quiet btn-small" aria-label={`Cancel applying ${p.title}`}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <section aria-labelledby="plans-heading">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b-2 border-ink pb-2">
        <h2 id="plans-heading" className="display text-3xl">
          Plans
        </h2>
        <p className="text-sm text-ink-soft">
          Ideas from the trip builder, all sample estimates in US dollars.{" "}
          <Link href="/plan" className="font-semibold text-cobalt-deep underline underline-offset-2">
            Make more plans
          </Link>
        </p>
      </div>
      {error && (
        <p role="alert" className="alert mt-4">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="note mt-4" data-testid="plan-applied-notice">
          {notice}
        </p>
      )}
      {visible.length === 0 ? (
        <p className="mt-4 text-ink-soft">No plans yet. Answer a few questions in the trip builder to get ideas.</p>
      ) : (
        <ul className="mt-2 flex flex-col">
          {visible.map((p) => {
            const plan = p.payload;
            const canDismiss = !readOnly && p.status === "proposed" && (isOrganizer || p.created_by === me.id);
            return (
              <li key={p.id} data-testid="plan-proposal" className="border-t border-line py-5 first:border-t-0">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <h3 className="display text-xl">{p.title}</h3>
                    <p className="text-sm text-ink-soft">
                      {p.destination} · {plan.nights} {plan.nights === 1 ? "night" : "nights"} · {plan.people} {plan.people === 1 ? "person" : "people"}
                    </p>
                    <p className="mt-1 flex items-center gap-2 text-sm text-ink-soft">
                      {names.has(p.created_by) && <Avatar name={names.get(p.created_by)!} index={indexOf.get(p.created_by) ?? 0} size={22} decorative />}
                      Added by {names.get(p.created_by) ?? "someone"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="display tnum text-2xl">
                      <span className="sr-only">Total </span>
                      {usd(p.total_minor)}
                    </p>
                    <p className="tnum text-sm text-ink-soft">{usd(plan.perPersonMinor)} per person</p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="chip">Sample estimate</span>
                  <span className={`chip ${p.status === "applied" ? "chip-confirmed" : ""}`} data-testid="plan-status">
                    <span aria-hidden>{STATUS_MARK[p.status]}</span> {STATUS_LABEL[p.status]}
                  </span>
                  {p.status === "proposed" && <FitStatus plan={plan} />}
                </div>
                <div className="mt-3 flex flex-col gap-4">
                  <details>
                    <summary className="cursor-pointer font-semibold text-cobalt-deep underline-offset-2 hover:underline">Costs and assumptions</summary>
                    <div className="mt-3 grid gap-5 sm:grid-cols-2">
                      <PlanBreakdown plan={plan} />
                      <PlanAssumptions plan={plan} />
                    </div>
                    <SampleNote className="mt-3" />
                  </details>
                  <PlanItinerary plan={plan} />
                </div>
                {p.status === "proposed" && !readOnly && (
                  <div className="mt-4">
                    {isOrganizer && !usdTrip && (
                      <p role="note" className="note">
                        This plan is priced in US dollars, but this trip uses {trip.currency}, so it can&apos;t be applied. We never convert silently.
                      </p>
                    )}
                    {confirming === p.id ? (
                      confirmPanel(p)
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {isOrganizer && usdTrip && (
                          <button type="button" disabled={busy} aria-label={`Apply ${p.title} to trip`} onClick={() => startConfirm(p)} className="btn btn-primary btn-small">
                            Apply to trip
                          </button>
                        )}
                        {canDismiss &&
                          (dismissing === p.id ? (
                            <span className="flex flex-wrap items-center gap-2" role="group" aria-label={`Dismiss ${p.title}?`}>
                              <span className="text-sm font-semibold">Dismiss this plan?</span>
                              <button
                                type="button"
                                disabled={busy}
                                aria-label={`Confirm dismissing ${p.title}`}
                                onClick={async () => {
                                  await run(() => dismissPlanProposal(p.id), "Could not dismiss that plan.");
                                  setDismissing(null);
                                }}
                                className="btn btn-danger btn-small"
                              >
                                Confirm
                              </button>
                              <button type="button" disabled={busy} aria-label={`Cancel dismissing ${p.title}`} onClick={() => setDismissing(null)} className="btn btn-quiet btn-small">
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button type="button" disabled={busy} aria-label={`Dismiss ${p.title}`} onClick={() => setDismissing(p.id)} className="btn btn-quiet btn-small">
                              Dismiss
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
