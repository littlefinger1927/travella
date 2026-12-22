"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  closeDatePoll,
  deleteDateOption,
  friendlyError,
  lockDates,
  openDatePoll,
  proposeDateOption,
  setAvailability,
  voteDateOption,
  type DecideData,
  type Vote,
} from "@/lib/decide";
import {
  bestFits,
  buildMonths,
  daysBetween,
  formatFullDay,
  formatRange,
  isValidDay,
  MAX_DAY,
  MIN_DAY,
} from "@/lib/dateOverlap";
import { tally, votersOf } from "@/lib/tally";
import { VoteButtons } from "./VoteButtons";
import type { TripMember, TripSummary } from "./types";

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  data: DecideData;
  /** Reload the poll data; resolves when the fresh data has been applied. */
  onChanged: () => Promise<void>;
  /** Reload the trip itself (dates and status change when the organizer locks). */
  onTripChanged: () => void;
};

const field = "w-full rounded-md border border-neutral-300 px-3 py-2";
const primary = "min-h-11 rounded-md bg-black px-4 text-white disabled:opacity-50";
const secondary = "min-h-11 rounded-md border border-neutral-300 px-3 text-sm disabled:opacity-50";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function DatesCard({ trip, members, me, isOrganizer, data, onChanged, onTripChanged }: Props) {
  const { poll, availability, options, optionVotes } = data;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [removing, setRemoving] = useState<string | null>(null);

  const open = trip.status === "planning" || trip.status === "locked";
  const locked = trip.status === "locked";
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.display_name])), [members]);
  const nameOf = (id: string) => names.get(id) ?? "Someone";

  const mine = useMemo(() => new Set(availability[me.id] ?? []), [availability, me.id]);
  const months = useMemo(() => (poll ? buildMonths(poll.window_start, poll.window_end) : []), [poll]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const days of Object.values(availability)) for (const d of days) c[d] = (c[d] ?? 0) + 1;
    return c;
  }, [availability]);
  const fits = useMemo(
    () =>
      poll
        ? bestFits({
            windowStart: poll.window_start,
            windowEnd: poll.window_end,
            nights: poll.nights,
            memberIds: members.map((m) => m.id),
            availability,
          })
        : [],
    [poll, members, availability],
  );

  const isFree = (day: string) => pending[day] ?? mine.has(day);

  async function run(action: () => Promise<unknown>, fallback: string, alsoTrip = false) {
    setError(null);
    setBusy(true);
    try {
      await action();
      await onChanged();
      if (alsoTrip) onTripChanged();
    } catch (err) {
      console.error(fallback, err);
      setError(friendlyError(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  async function toggleDay(day: string) {
    if (!poll) return;
    const next = !isFree(day);
    setPending((p) => ({ ...p, [day]: next }));
    setError(null);
    try {
      await setAvailability(poll.id, [day], next);
      await onChanged();
    } catch (err) {
      console.error("Could not save your day", err);
      setError(friendlyError(err, "Could not save that day. Please try again."));
    } finally {
      setPending((p) => {
        const rest = { ...p };
        delete rest[day];
        return rest;
      });
    }
  }

  function onOpenPoll(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const start = String(f.get("start") ?? "");
    const end = String(f.get("end") ?? "");
    const nights = Number(String(f.get("nights") ?? "").trim());
    if (!start || !end) return setError("Choose the first and last day of the window.");
    if (!isValidDay(start) || !isValidDay(end)) {
      return setError("Use dates between the years 2000 and 2100, like 2027-05-01.");
    }
    const span = daysBetween(start, end);
    if (Number.isNaN(span)) return setError("Those dates don't look right. Please check them.");
    if (span < 0) return setError("The window must end on or after the day it starts.");
    if (span > 366) return setError("The window can be at most a year long.");
    if (!Number.isInteger(nights) || nights < 1 || nights > 60) {
      return setError("Trip length must be a whole number of nights from 1 to 60.");
    }
    if (nights > span) return setError("The trip is longer than the window.");
    void run(() => openDatePoll(trip.id, start, end, nights), "Could not start the date poll.");
  }

  const vote = (optionId: string, v: Vote) =>
    run(() => voteDateOption(optionId, v), "Could not save your vote. Please try again.");

  return (
    <section aria-labelledby="dates-heading" className="rounded-md border border-neutral-300 p-4">
      <h2 id="dates-heading" className="font-medium">
        Dates
      </h2>

      {locked && trip.start_date && trip.end_date && (
        <p className="mt-2" data-testid="dates-locked">
          Dates locked: {formatRange(trip.start_date, trip.end_date)}
        </p>
      )}

      {!poll && open && !locked && (
        isOrganizer ? (
          <form onSubmit={onOpenPoll} noValidate className="mt-3 flex flex-col gap-3">
            <p className="text-sm text-neutral-600">
              Pick the stretch of the calendar to choose from. Everyone then taps the days they are free.
            </p>
            <label className="flex flex-col gap-1">
              Window start
              <input name="start" type="date" min={MIN_DAY} max={MAX_DAY} className={field} />
            </label>
            <label className="flex flex-col gap-1">
              Window end
              <input name="end" type="date" min={MIN_DAY} max={MAX_DAY} className={field} />
            </label>
            <label className="flex flex-col gap-1">
              Trip length (nights)
              <input name="nights" inputMode="numeric" defaultValue="3" className={field} />
            </label>
            <button type="submit" disabled={busy} className={primary}>
              Find dates
            </button>
          </form>
        ) : (
          <p className="mt-2 text-neutral-600">The organizer hasn&apos;t started the date poll yet.</p>
        )
      )}

      {poll && (
        <div className="mt-3">
          <p>Tap the days you&apos;re free</p>
          {months.map((m) => (
            <div key={m.key} className="mt-3">
              <h3 className="mb-1 text-sm font-medium">{m.label}</h3>
              <div aria-hidden className="mb-1 grid grid-cols-7 gap-1 text-center text-xs text-neutral-500">
                {WEEKDAYS.map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {m.cells.map((day, i) =>
                  day === null ? (
                    <span key={`blank-${i}`} />
                  ) : (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={isFree(day)}
                      aria-label={`${formatFullDay(day)}${counts[day] ? `, ${counts[day]} free` : ""}`}
                      disabled={!open || pending[day] !== undefined}
                      onClick={() => toggleDay(day)}
                      className={`relative min-h-11 rounded-md border text-sm ${
                        isFree(day) ? "border-black bg-black text-white" : "border-neutral-300"
                      }`}
                    >
                      {Number(day.slice(8))}
                      {counts[day] ? (
                        <span aria-hidden className="absolute right-1 top-0.5 text-[10px] opacity-70">
                          {counts[day]}
                        </span>
                      ) : null}
                    </button>
                  ),
                )}
              </div>
            </div>
          ))}

          <div className="mt-4">
            <h3 className="font-medium">Best fits</h3>
            {fits.length === 0 ? (
              <p className="text-sm text-neutral-600">No stretch works for anyone yet.</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-2">
                {fits.map((f) => {
                  const range = formatRange(f.start, f.end);
                  return (
                    <li key={f.start} className="rounded-md border border-neutral-300 p-3">
                      <p>
                        {range} · {f.free} of {f.total} free{f.everyone ? " (everyone)" : ""}
                      </p>
                      {!f.everyone && (
                        <p className="text-sm text-neutral-600">
                          Not free: {f.missing.map(nameOf).join(", ")}
                        </p>
                      )}
                      {open && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            aria-label={`Add ${range} as an option`}
                            disabled={busy}
                            onClick={() => run(() => proposeDateOption(trip.id, f.start, f.end), "Could not add that option.")}
                            className={secondary}
                          >
                            Add as option
                          </button>
                          {isOrganizer && (
                            <button
                              type="button"
                              aria-label={`Lock best fit ${range}`}
                              disabled={busy}
                              onClick={() => run(() => lockDates(trip.id, f.start, f.end), "Could not lock the dates.", true)}
                              className={secondary}
                            >
                              Lock these dates
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {isOrganizer && open && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => closeDatePoll(poll.id), "Could not close the poll.")}
              className={`mt-4 ${secondary}`}
            >
              Close poll
            </button>
          )}
        </div>
      )}

      {options.length > 0 && (
        <div className="mt-4">
          <h3 className="font-medium">Date options</h3>
          <ul className="mt-2 flex flex-col gap-3">
            {options.map((o) => {
              const votes = optionVotes.filter((v) => v.option_id === o.id);
              const t = tally(votes);
              const range = formatRange(o.start_date, o.end_date);
              return (
                <li key={o.id} className="rounded-md border border-neutral-300 p-3">
                  <p className="font-medium">{range}</p>
                  <p className="text-sm text-neutral-700">
                    Up {t.up} · Maybe {t.maybe} · Down {t.down}
                  </p>
                  {(["up", "maybe", "down"] as const).map((k) =>
                    t[k] > 0 ? (
                      <p key={k} className="text-sm text-neutral-600">
                        {k === "up" ? "Up" : k === "maybe" ? "Maybe" : "Down"}: {votersOf(votes, k, names).join(", ")}
                      </p>
                    ) : null,
                  )}
                  {open && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <VoteButtons
                        subject={range}
                        current={votes.find((v) => v.member_id === me.id)?.vote}
                        disabled={busy}
                        onVote={(v) => vote(o.id, v)}
                      />
                      {isOrganizer && (
                        <button
                          type="button"
                          aria-label={`Lock dates ${range}`}
                          disabled={busy}
                          onClick={() => run(() => lockDates(trip.id, o.start_date, o.end_date), "Could not lock the dates.", true)}
                          className={secondary}
                        >
                          Lock these dates
                        </button>
                      )}
                      {(isOrganizer || o.created_by === me.id) &&
                        (removing === o.id ? (
                          <span className="flex flex-wrap items-center gap-2" role="group" aria-label={`Remove ${range}?`}>
                            <span className="text-sm">Remove this?</span>
                            <button
                              type="button"
                              aria-label={`Confirm removing ${range}`}
                              disabled={busy}
                              onClick={async () => {
                                await run(() => deleteDateOption(o.id), "Could not remove that option.");
                                setRemoving(null);
                              }}
                              className={secondary}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              aria-label={`Cancel removing ${range}`}
                              disabled={busy}
                              onClick={() => setRemoving(null)}
                              className={secondary}
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Remove ${range}`}
                            disabled={busy}
                            onClick={() => setRemoving(o.id)}
                            className={secondary}
                          >
                            Remove
                          </button>
                        ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
