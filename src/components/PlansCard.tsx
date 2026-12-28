"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { friendlyError } from "@/lib/friendlyError";
import { formatAmountInput, formatMoney, parseAmount } from "@/lib/money";
import { itemDayFor, type CompareVotes, type TripPlan } from "@/lib/planner";
import { applyPlanProposal, dismissPlanProposal, purgeDismissedPlans, votePlanProposal, type PlanProposalRow, type PlansData } from "@/lib/plannerApi";
import { Avatar } from "./Avatar";
import { VoteButtons } from "./VoteButtons";
import { VoteSummary } from "./VoteSummary";
import { PlanCardBoundary } from "./planner/PlanCardBoundary";
import { CompareBar, PlanCompare } from "./planner/PlanCompare";
import { useCompareSelection } from "./planner/useCompareSelection";
import { PlanThumb } from "./planner/PlanPhoto";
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
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const compare = useCompareSelection();
  const [comparing, setComparing] = useState(false);

  const noBudget = trip.budget_minor === null;
  const usdTrip = trip.currency === "USD";
  const locked = trip.status === "locked" && !!trip.start_date && !!trip.end_date;
  // Dismissed plans keep an empty stub row on the server (for the per-member cap); they are never shown as plans.
  const visible = plans.proposals.filter((p) => p.status !== "dismissed");
  const dismissedCount = plans.proposals.length - visible.length;
  // Only readable plans that are still proposed can be compared (applied and unreadable ones cannot).
  const comparable = new Map<string, TripPlan>();
  for (const p of visible) if (p.plan && p.plan.priceConfidence === "sample" && p.status === "proposed") comparable.set(p.id, p.plan);
  const picked = compare.selected.map((id) => comparable.get(id)).filter((x): x is TripPlan => !!x);
  const compareVotes: CompareVotes = {};
  for (const id of comparable.keys()) {
    const v = plans.votes.filter((x) => x.plan_proposal_id === id);
    compareVotes[id] = { up: v.filter((x) => x.vote === "up").length, maybe: v.filter((x) => x.vote === "maybe").length, down: v.filter((x) => x.vote === "down").length };
  }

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
    if (!p.plan) return;
    setError(null);
    setNotice(null);
    setDismissing(null);
    setSetBudget(false);
    // Prefilled from the budget the plan was made for; the organizer can change it.
    setBudgetAmount(formatAmountInput(p.plan.budgetMinor, "USD"));
    setBudgetMode(p.plan.budgetMode);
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

  const canDismiss = (p: PlanProposalRow) => !readOnly && p.status === "proposed" && (isOrganizer || p.created_by === me.id);

  function dismissControl(p: PlanProposalRow): ReactNode {
    if (!canDismiss(p)) return null;
    return dismissing === p.id ? (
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
    );
  }

  function confirmPanel(p: PlanProposalRow, plan: NonNullable<PlanProposalRow["plan"]>) {
    const estimates = Object.values(plan.budgetBreakdown).filter((v) => v > 0).length;
    const candidates = plan.itinerary.filter((i) => i.kind === "activity" || i.kind === "free_time");
    let inRange = 0;
    if (locked) {
      for (const i of candidates) {
        // Same rule as the server: an invalid or out-of-range day is left out.
        const day = itemDayFor(i, trip.start_date!);
        if (day !== null && day >= trip.start_date! && day <= trip.end_date!) inRange++;
      }
    }
    return (
      <div role="group" aria-label={`Apply ${p.title}?`} className="mt-3 rounded-xl bg-mist p-4 text-sm">
        <p className="font-semibold">This will add:</p>
        <ul className="mt-1 list-disc pl-5">
          <li>
            {estimates} budget estimates, labelled as {plan.priceConfidence === "ai" ? "AI" : "sample"} estimates ({usd(plan.totalMinor)} in total)
          </li>
          <li>
            {locked
              ? `Up to ${inRange} itinerary items on days inside your locked dates${inRange < candidates.length ? ` (${candidates.length - inRange} outside them will be left out)` : ""}`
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

  function invalidRow(p: PlanProposalRow) {
    return (
      <div data-testid="plan-invalid">
        <h3 className="display text-xl">This plan could not be shown</h3>
        <p className="text-sm text-ink-soft">Its saved details are not in a form this page can read. It was added by {names.get(p.created_by) ?? "someone"}.</p>
        <div className="mt-3 flex flex-wrap gap-2">{dismissControl(p)}</div>
      </div>
    );
  }

  /** Everyone can vote on a plan that is still proposed; an applied plan shows its final tally read-only. */
  function voteBlock(p: PlanProposalRow) {
    const votes = plans.votes.filter((v) => v.plan_proposal_id === p.id);
    const mine = votes.find((v) => v.member_id === me.id)?.vote;
    return (
      <div className="mt-4" data-testid="plan-votes">
        <p className="font-semibold">{p.status === "applied" ? "Final tally" : "What the group thinks"}</p>
        <VoteSummary votes={votes} members={members} />
        {p.status === "proposed" && !readOnly && (
          <div className="mt-3">
            <VoteButtons
              subject={p.title}
              current={mine}
              disabled={busy}
              onVote={(v) => void run(() => votePlanProposal(p.id, v), "Could not save your vote. Please try again.")}
            />
          </div>
        )}
      </div>
    );
  }

  function planRow(p: PlanProposalRow, plan: NonNullable<PlanProposalRow["plan"]>) {
    const savedBy = names.get(p.created_by) ?? "a member";
    const writtenNote = `From the plan "${p.title}" saved by ${savedBy} (${plan.priceConfidence === "ai" ? "AI estimate, not checked" : "sample estimate"})`;
    return (
      <>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-start gap-3">
            <PlanThumb destinationId={plan.destinationId} />
            <div className="min-w-0">
            <h3 className="display text-xl">{p.title}</h3>
            <p className="text-sm text-ink-soft">
              {p.destination} · {plan.nights} {plan.nights === 1 ? "night" : "nights"} · {plan.people} {plan.people === 1 ? "person" : "people"}
            </p>
            <p className="mt-1 flex items-center gap-2 text-sm text-ink-soft">
              {names.has(p.created_by) && <Avatar name={names.get(p.created_by)!} index={indexOf.get(p.created_by) ?? 0} size={22} decorative />}
              Added by {savedBy}
            </p>
            </div>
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
          <span className="chip">{plan.priceConfidence === "ai" ? "AI estimate, not checked" : "Sample estimate"}</span>
          <span className={`chip ${p.status === "applied" ? "chip-confirmed" : ""}`} data-testid="plan-status">
            <span aria-hidden>{STATUS_MARK[p.status]}</span> {STATUS_LABEL[p.status]}
          </span>
          {p.status === "proposed" && <FitStatus plan={plan} />}
        </div>
        {comparable.has(p.id) && (
          <label className="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-2.5 font-semibold">
            <input
              type="checkbox"
              checked={compare.selected.includes(p.id)}
              onChange={() => {
                compare.keepOnly(new Set(comparable.keys()));
                compare.toggle(p.id);
              }}
              aria-label={`Compare ${p.title}`}
              className="size-5 accent-cobalt"
            />
            Compare
          </label>
        )}
        <div className="mt-3 flex flex-col gap-4">
          <details>
            <summary className="cursor-pointer font-semibold text-cobalt-deep underline-offset-2 hover:underline">Costs and assumptions</summary>
            <div className="mt-3 grid gap-5 sm:grid-cols-2">
              <PlanBreakdown plan={plan} />
              <PlanAssumptions plan={plan} />
            </div>
            <SampleNote className="mt-3" ai={plan.priceConfidence === "ai"} />
          </details>
          <PlanItinerary plan={plan} writtenNote={writtenNote} />
        </div>
        {voteBlock(p)}
        {p.status === "proposed" && !readOnly && (
          <div className="mt-4">
            {isOrganizer && !usdTrip && (
              <p role="note" className="note">
                This plan is priced in US dollars, but this trip uses {trip.currency}, so it can&apos;t be applied. We never convert silently.
              </p>
            )}
            {confirming === p.id ? (
              confirmPanel(p, plan)
            ) : (
              <div className="flex flex-wrap gap-2">
                {isOrganizer && usdTrip && (
                  <button type="button" disabled={busy} aria-label={`Apply ${p.title} to trip`} onClick={() => startConfirm(p)} className="btn btn-primary btn-small">
                    Apply to trip
                  </button>
                )}
                {dismissControl(p)}
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <section aria-labelledby="plans-heading">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b-2 border-ink pb-2">
        <h2 id="plans-heading" className="display text-3xl">
          Plans
        </h2>
        <p className="text-sm text-ink-soft">
          Ideas from the trip builder in US dollars, labelled as sample or AI estimates.{" "}
          <Link href="/plan" className="font-semibold text-cobalt-deep underline underline-offset-2">
            Plan a separate trip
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
      {comparing && picked.length >= 2 && (
        <div className="mt-4">
          <PlanCompare plans={picked} votes={compareVotes} onClose={() => setComparing(false)} headingId="trip-compare-heading" />
        </div>
      )}
      {visible.length === 0 ? (
        <p className="mt-4 text-ink-soft">No plans yet. A plan is saved here when a trip is started from the trip builder.</p>
      ) : (
        <ul className="mt-2 flex flex-col">
          {visible.map((p) => (
            <li key={p.id} data-testid="plan-proposal" className="border-t border-line py-5 first:border-t-0">
              <PlanCardBoundary fallback={invalidRow(p)}>{p.plan ? planRow(p, p.plan) : invalidRow(p)}</PlanCardBoundary>
            </li>
          ))}
        </ul>
      )}
      {comparable.size >= 2 && (
        <CompareBar
          count={picked.length}
          message={compare.message}
          onOpen={() => setComparing(true)}
          onClear={() => {
            compare.clear();
            setComparing(false);
          }}
        />
      )}
      {isOrganizer && !readOnly && dismissedCount > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-4 text-sm">
          {clearing ? (
            <span className="flex flex-wrap items-center gap-2" role="group" aria-label="Clear dismissed plans?">
              <span className="font-semibold">
                Permanently remove {dismissedCount} dismissed {dismissedCount === 1 ? "plan" : "plans"}? This can&apos;t be undone.
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label="Confirm clearing dismissed plans"
                onClick={async () => {
                  await run(() => purgeDismissedPlans(trip.id), "Could not clear the dismissed plans.");
                  setClearing(false);
                }}
                className="btn btn-danger btn-small"
              >
                Confirm
              </button>
              <button type="button" disabled={busy} aria-label="Cancel clearing dismissed plans" onClick={() => setClearing(false)} className="btn btn-quiet btn-small">
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" disabled={busy} onClick={() => setClearing(true)} className="btn btn-quiet btn-small">
              Clear dismissed plans ({dismissedCount})
            </button>
          )}
        </div>
      )}
    </section>
  );
}
