"use client";

import { useState, type FormEvent } from "react";
import { formatFullDay } from "@/lib/dateOverlap";
import {
  SAMPLE_NOTE,
  accessibilityWords,
  dollars,
  durationLabel,
  groupCostMinor,
  pricePerPersonMinor,
  priceLabel,
} from "@/lib/explore";
import type { Activity } from "@/lib/planner/types";

export type TripActions = {
  /** Members can suggest; the organizer can also add. */
  canAdd: boolean;
  inTrip: boolean;
  suggested: boolean;
  /** Locked trip dates, as ISO days. Empty until the dates are locked. */
  days: string[];
  /** False when the trip is not priced in US dollars. */
  usdTrip: boolean;
  /** People the group price is shared by (the budget's headcount). */
  people: number;
  busy: boolean;
  onSuggest: () => void;
  onAdd: (day: string | null, startTime: string | null) => Promise<boolean>;
};

type Props = {
  activity: Activity;
  destinationName: string;
  /** People for the "about $x each" line; 1 hides it. */
  people: number;
  saved: boolean;
  onToggleSaved: () => void;
  trip: TripActions | null;
  message: { text: string; error: boolean } | null;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function ActivityCard({ activity: a, destinationName, people, saved, onToggleSaved, trip, message }: Props) {
  const [adding, setAdding] = useState(false);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const free = a.priceMinor === 0;
  const words = accessibilityWords(a);
  const range =
    a.groupMin !== undefined && a.groupMax !== undefined
      ? `For ${a.groupMin} to ${a.groupMax} people`
      : a.groupMax !== undefined
        ? `Up to ${a.groupMax} people`
        : a.groupMin !== undefined
          ? `For ${a.groupMin} or more people`
          : null;
  const each = a.pricingUnit === "per_group" && a.priceMinor > 0 && people > 1 ? pricePerPersonMinor(a, people) : null;

  async function submitAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!trip) return;
    const ok = await trip.onAdd(day || null, day && time ? time : null);
    if (ok) setAdding(false);
  }

  const titleId = `activity-${a.id}`;
  return (
    <li
      data-testid="activity-card"
      data-activity={a.id}
      aria-labelledby={titleId}
      className="flex flex-col rounded-2xl border-[1.5px] border-line bg-paper p-5"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="chip">{cap(a.category)}</span>
        <span className="text-sm text-ink-soft">{destinationName}</span>
        {trip?.inTrip && <span className="chip !bg-cobalt-soft !text-cobalt-deep" data-testid="in-trip-chip">Already in this trip</span>}
      </div>
      <h3 id={titleId} className="display mt-2.5 text-xl leading-snug">
        {a.title}
      </h3>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-2">
        <span className="tnum display text-2xl" data-testid="activity-price">
          {priceLabel(a)}
        </span>
        <span className="text-xs text-ink-soft">{SAMPLE_NOTE}</span>
      </p>
      {each !== null && <p className="tnum text-sm text-ink-soft">About {dollars(each)} each for {people} people</p>}
      <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-soft" aria-label="Details">
        <li>{durationLabel(a.durationMinutes)}</li>
        {range && <li>{range}</li>}
        {words.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        <button
          type="button"
          aria-pressed={saved}
          aria-label={`${saved ? "Saved" : "Save"}: ${a.title}`}
          onClick={onToggleSaved}
          className="btn btn-quiet btn-small aria-pressed:border-cobalt aria-pressed:bg-cobalt-soft aria-pressed:text-cobalt-deep"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
            <path d="M3 1.8h8v10.4L7 9.6l-4 2.6z" />
          </svg>
          {saved ? "Saved" : "Save"}
        </button>
        {trip && (
          <>
            <button
              type="button"
              disabled={trip.suggested || trip.busy}
              aria-label={`${trip.suggested ? "Already suggested" : "Suggest to the group"}: ${a.title}`}
              onClick={trip.onSuggest}
              className="btn btn-quiet btn-small"
            >
              {trip.suggested ? "Already suggested" : "Suggest to the group"}
            </button>
            {trip.canAdd && (
              <button
                type="button"
                aria-expanded={adding}
                disabled={trip.busy || !trip.usdTrip}
                aria-label={`Add to trip: ${a.title}`}
                onClick={() => setAdding((v) => !v)}
                className="btn btn-primary btn-small"
              >
                Add to trip
              </button>
            )}
          </>
        )}
      </div>

      {trip?.canAdd && !trip.usdTrip && (
        <p className="mt-3 text-sm text-ink-soft">Activity prices are in US dollars, so adding is unavailable for this trip.</p>
      )}

      {trip?.canAdd && adding && trip.usdTrip && (
        <form onSubmit={submitAdd} aria-label={`Add ${a.title} to the trip`} className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <label className="lbl">
              Day {free ? "" : "(optional)"}
              <select
                value={day}
                onChange={(e) => setDay(e.target.value)}
                disabled={trip.days.length === 0}
                className="field"
              >
                <option value="">{free ? "Choose a day" : "No day yet"}</option>
                {trip.days.map((d) => (
                  <option key={d} value={d}>
                    {formatFullDay(d)}
                  </option>
                ))}
              </select>
            </label>
            <label className="lbl">
              Start time
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} disabled={!day} className="field" />
            </label>
          </div>
          {trip.days.length === 0 && (
            <p className="text-sm text-ink-soft">Days appear once the dates are locked. You can still add the cost to the budget.</p>
          )}
          <p className="tnum text-sm text-ink-soft">
            {free
              ? "It's free, so nothing is added to the budget. Choose a day to put it on the itinerary."
              : `Adds ${dollars(groupCostMinor(a, trip.people))} to the budget for ${trip.people} ${trip.people === 1 ? "person" : "people"} (sample estimate).`}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={trip.busy || (free && !day)} className="btn btn-primary btn-small">
              Add to trip
            </button>
            <button type="button" onClick={() => setAdding(false)} className="btn btn-quiet btn-small">
              Cancel
            </button>
          </div>
        </form>
      )}

      {message && (
        <p role={message.error ? "alert" : "status"} className={message.error ? "alert mt-3" : "mt-3 text-sm font-semibold"}>
          {message.text}
        </p>
      )}
    </li>
  );
}
