"use client";

import { useId, useState } from "react";
import { friendlyError } from "@/lib/friendlyError";
import { formatTime, normalizeTime, type ItineraryItem } from "@/lib/itinerary";
import { applyDayChange } from "@/lib/itineraryControlsApi";
import { formatMoney } from "@/lib/money";
import {
  costOfActivity,
  makeDayCheaper,
  moreFreeTime,
  replaceItem,
  suggestNewDay,
  type DayChange,
  type DayContext,
  type DayItem,
} from "@/lib/planner";
import type { PlansData } from "@/lib/plannerApi";
import type { TripSummary } from "./types";

type Props = {
  trip: TripSummary;
  day: string;
  /** This day's items, already in time order. */
  dayItems: ItineraryItem[];
  /** The whole trip's items, so a suggestion never repeats an activity used on another day. */
  allItems: ItineraryItem[];
  plans: PlansData;
  isOrganizer: boolean;
  /** The parent is busy with something else. */
  busy: boolean;
  onChanged: () => Promise<void>;
};

type Mode = "new_day" | "replace" | "cheaper" | "free_time";
const usd = (minor: number) => formatMoney(minor, "USD");

/** "-$40.00", "+$12.00" or "$0.00": exact integer cents, never colour alone. */
function signed(minor: number): string {
  if (minor === 0) return usd(0);
  return `${minor < 0 ? "-" : "+"}${usd(Math.abs(minor))}`;
}

function byTime(a: { startTime: string | null }, b: { startTime: string | null }): number {
  if (a.startTime && !b.startTime) return -1;
  if (!a.startTime && b.startTime) return 1;
  return a.startTime === b.startTime ? 0 : (a.startTime ?? "") < (b.startTime ?? "") ? -1 : 1;
}

export function DayControls({ trip, day, dayItems, allItems, plans, isOrganizer, busy, onChanged }: Props) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [stepFree, setStepFree] = useState(false);
  const [limitedWalking, setLimitedWalking] = useState(false);
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ change: DayChange; ctx: DayContext } | null>(null);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Remember what was asked, so changing an access choice re-runs the same control.
  const [lastMode, setLastMode] = useState<{ mode: Mode; itemId: string | null } | null>(null);

  const planner = dayItems.filter((i) => i.plan_proposal_id !== null);
  const adjustable = planner.filter((i) => !i.confirmed);
  // The plan behind the day's items tells us the destination and the group size the prices were made for.
  let plan = null as PlansData["proposals"][number]["plan"];
  for (const i of planner) {
    const row = plans.proposals.find((p) => p.id === i.plan_proposal_id);
    if (row?.plan) {
      plan = row.plan;
      break;
    }
  }

  // Days made by hand, or with only confirmed planner items, look exactly as before.
  if (adjustable.length === 0) return null;
  // These controls swap in sample activities, which an AI trip to somewhere else does not have.
  if (plan?.priceConfidence === "ai") return null;

  const closed = trip.status === "completed" || trip.status === "cancelled";
  const reason = !isOrganizer
    ? "Only the organizer can change planner items"
    : trip.currency !== "USD"
      ? "These controls are priced in US dollars; this trip uses another currency."
      : closed
        ? "This trip is closed, so it can't be changed."
        : !plan
          ? "The plan behind this day isn't available, so it can't be adjusted."
          : null;
  const disabled = reason !== null || busy || applying;
  const activityOptions = adjustable.filter((i) => i.activity_id);
  const chosenReplace = activityOptions.some((i) => i.id === replaceId) ? replaceId : (activityOptions[0]?.id ?? null);

  function context(filters: { stepFree: boolean; limitedWalking: boolean }): DayContext | null {
    if (!plan) return null;
    return {
      destinationId: plan.destinationId,
      people: plan.people,
      day,
      items: dayItems.map<DayItem>((i) => ({
        id: i.id,
        title: i.title,
        startTime: normalizeTime(i.start_time),
        activityId: i.activity_id,
        adjustable: i.plan_proposal_id !== null && !i.confirmed,
        confirmed: i.confirmed,
      })),
      usedActivityIds: allItems.map((i) => i.activity_id).filter((x): x is string => !!x),
      filters,
    };
  }

  function show(mode: Mode, filters = { stepFree, limitedWalking }, itemId = chosenReplace) {
    const ctx = context(filters);
    if (!ctx) return;
    setError(null);
    setNotice(null);
    const change =
      mode === "new_day" ? suggestNewDay(ctx) : mode === "cheaper" ? makeDayCheaper(ctx) : mode === "free_time" ? moreFreeTime(ctx) : replaceItem(ctx, itemId ?? "");
    setPreview({ change, ctx });
    setLastMode({ mode, itemId });
  }

  function toggleFilter(which: "stepFree" | "limitedWalking", value: boolean) {
    const next = { stepFree: which === "stepFree" ? value : stepFree, limitedWalking: which === "limitedWalking" ? value : limitedWalking };
    setStepFree(next.stepFree);
    setLimitedWalking(next.limitedWalking);
    if (preview && lastMode) show(lastMode.mode, next, lastMode.itemId);
  }

  async function apply() {
    if (!preview || applying) return;
    setError(null);
    setApplying(true);
    try {
      await applyDayChange(trip.id, day, preview.change);
      await onChanged();
      const delta = preview.change.deltaMinor;
      setNotice(`Changed this day. The planner activities estimate changed by ${signed(delta)}.`);
      setPreview(null);
      setLastMode(null);
    } catch (err) {
      console.error("Could not apply the day change", err);
      // The preview stays, so nothing the organizer was looking at is lost.
      setError(friendlyError(err, "Could not apply that change. Nothing was changed. Please try again."));
    } finally {
      setApplying(false);
    }
  }

  const panelId = `${uid}-panel`;
  return (
    <div className="mt-3" data-testid="day-controls">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          aria-expanded={open && !disabled}
          aria-controls={panelId}
          aria-label={`Adjust this day (${day})`}
          disabled={disabled && !open}
          onClick={() => setOpen((o) => !o)}
          className="btn btn-quiet btn-small"
        >
          Adjust this day
        </button>
        {reason && <p className="text-sm text-ink-soft">{reason}</p>}
        {notice && !open && (
          <p role="status" className="text-sm font-semibold">
            {notice}
          </p>
        )}
      </div>

      {open && (
        <div id={panelId} className="panel mt-3 flex flex-col gap-5">
          {notice && (
            <p role="status" className="note">
              {notice}
            </p>
          )}
          <p className="text-sm text-ink-soft">
            Choose a change to preview it. Nothing is saved until you apply it. Confirmed items and items added by hand are never changed.
          </p>

          <fieldset className="flex flex-col gap-2" disabled={disabled}>
            <legend className="text-sm font-semibold">For this suggestion</legend>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={stepFree} onChange={(e) => toggleFilter("stepFree", e.target.checked)} />
              Only suggest step-free activities
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={limitedWalking} onChange={(e) => toggleFilter("limitedWalking", e.target.checked)} />
              Only suggest low-walking activities
            </label>
            <p className="text-sm text-ink-soft">Used for this suggestion only. Not saved.</p>
          </fieldset>

          <div className="flex flex-wrap items-end gap-3">
            <button type="button" disabled={disabled} onClick={() => show("new_day")} className="btn btn-quiet">
              Suggest a new day
            </button>
            <button type="button" disabled={disabled} onClick={() => show("cheaper")} className="btn btn-quiet">
              Make this day cheaper
            </button>
            <button type="button" disabled={disabled} onClick={() => show("free_time")} className="btn btn-quiet">
              More free time
            </button>
          </div>

          <div className="flex flex-col items-start gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            <label className="lbl w-full min-w-0 sm:w-auto sm:flex-1 sm:max-w-[22rem]">
              Activity to replace
              <select
                className="field"
                disabled={disabled || activityOptions.length === 0}
                value={chosenReplace ?? ""}
                onChange={(e) => setReplaceId(e.target.value)}
              >
                {activityOptions.length === 0 && <option value="">No activities to replace</option>}
                {activityOptions.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.start_time ? `${formatTime(i.start_time)}: ` : ""}
                    {i.title}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" disabled={disabled || !chosenReplace} onClick={() => show("replace")} className="btn btn-quiet">
              Replace an activity
            </button>
          </div>

          {preview && <Compare preview={preview} applying={applying} onApply={() => void apply()} onDiscard={() => { setPreview(null); setLastMode(null); setError(null); }} />}

          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Compare({ preview, applying, onApply, onDiscard }: { preview: { change: DayChange; ctx: DayContext }; applying: boolean; onApply: () => void; onDiscard: () => void }) {
  const { change, ctx } = preview;
  const empty = change.remove.length === 0 && change.add.length === 0;
  const removedIds = new Set(change.remove.map((i) => i.id));
  const nowRows = ctx.items.map((i) => ({
    key: i.id,
    title: i.title,
    startTime: i.startTime,
    tag: removedIds.has(i.id) ? "Removed" : null,
    cost: i.activityId ? costOfActivity(ctx.destinationId, ctx.people, i.activityId) : null,
  }));
  const suggestedRows = [
    ...change.keep.map((i) => ({
      key: i.id,
      title: i.title,
      startTime: i.startTime,
      tag: "Kept",
      cost: i.activityId ? costOfActivity(ctx.destinationId, ctx.people, i.activityId) : null,
    })),
    ...change.add.map((a, n) => ({ key: `new-${n}`, title: a.title, startTime: a.startTime, tag: "New", cost: a.costMinor })),
  ].sort(byTime);
  const sortedNow = [...nowRows].sort(byTime);

  return (
    <section aria-label="Compare this day" data-testid="day-compare" className="flex flex-col gap-4 border-t border-line pt-5">
      <h4 className="display text-xl">Compare this day</h4>
      <div className="grid gap-6 md:grid-cols-2 md:gap-0">
        <div data-testid="compare-now" className="md:pr-6">
          <h5 className="text-sm font-semibold text-ink-soft">Now</h5>
          <Rows rows={sortedNow} />
        </div>
        <div data-testid="compare-suggested" className="border-t border-line pt-5 md:border-l md:border-t-0 md:pl-6 md:pt-0">
          <h5 className="text-sm font-semibold text-ink-soft">Suggested</h5>
          <Rows rows={suggestedRows} />
        </div>
      </div>

      <ul className="flex flex-col gap-1" data-testid="compare-summary">
        <li>Kept: {change.keep.length}</li>
        <li>Removed: {change.remove.length}</li>
        <li>Added: {change.add.length}</li>
      </ul>
      <p className="tnum" data-testid="compare-cost">
        Activities cost for the group: {usd(change.activitiesCostBeforeMinor)} now, {usd(change.activitiesCostAfterMinor)} suggested (a difference of{" "}
        {change.deltaMinor === 0 ? usd(0) : `${change.deltaMinor < 0 ? "-" : "+"}${usd(Math.abs(change.deltaMinor))}`})
      </p>
      {change.notes.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-ink-soft" data-testid="compare-notes">
          {change.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <p className="text-sm text-ink-soft">Sample estimates, not quotes.</p>
      <div className="flex flex-wrap items-center gap-2">
        {!empty && (
          <button type="button" disabled={applying} onClick={onApply} className="btn btn-primary">
            {applying ? "Applying..." : "Apply this change"}
          </button>
        )}
        <button type="button" disabled={applying} onClick={onDiscard} className="btn btn-quiet">
          Discard
        </button>
      </div>
    </section>
  );
}

function Rows({ rows }: { rows: { key: string; title: string; startTime: string | null; tag: string | null; cost: number | null }[] }) {
  if (rows.length === 0) return <p className="mt-2 text-ink-soft">Nothing planned.</p>;
  return (
    <ul className="mt-1 flex flex-col">
      {rows.map((r) => (
        <li key={r.key} data-testid="compare-item" className="grid grid-cols-[4.5rem_1fr] gap-x-3 border-t border-line py-2 first:border-t-0">
          <span className="pt-0.5 text-sm font-semibold tabular-nums text-ink-soft">{r.startTime ? formatTime(r.startTime) : "Anytime"}</span>
          <span>
            <span className={r.tag === "Removed" ? "line-through" : ""}>{r.title}</span>
            {r.tag && <span className="chip ml-2 text-xs">{r.tag}</span>}
            {r.cost !== null && r.cost > 0 && <span className="tnum ml-2 text-sm text-ink-soft">{usd(r.cost)} for the group</span>}
            {r.cost === 0 && r.tag === "New" && <span className="ml-2 text-sm text-ink-soft">Free</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
