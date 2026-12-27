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
import { selectable } from "@/lib/members";
import { Avatar, Pip } from "./Avatar";
import { VoteButtons } from "./VoteButtons";
import { VoteSummary } from "./VoteSummary";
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
  const indexOf = useMemo(() => new Map(members.map((m, i) => [m.id, i])), [members]);

  const here = useMemo(() => selectable(members), [members]);
  const mine = useMemo(() => new Set(availability[me.id] ?? []), [availability, me.id]);
  const months = useMemo(() => (poll ? buildMonths(poll.window_start, poll.window_end) : []), [poll]);
  // day -> traveler indexes who are free that day, in the order people joined.
  const freeBy = useMemo(() => {
    const c: Record<string, number[]> = {};
    for (const [memberId, days] of Object.entries(availability)) {
      const idx = indexOf.get(memberId);
      if (idx === undefined) continue;
      for (const d of days) (c[d] ??= []).push(idx);
    }
    for (const list of Object.values(c)) list.sort((a, b) => a - b);
    return c;
  }, [availability, indexOf]);
  const fits = useMemo(
    () =>
      poll
        ? bestFits({
            windowStart: poll.window_start,
            windowEnd: poll.window_end,
            nights: poll.nights,
            memberIds: here.map((m) => m.id),
            availability,
          })
        : [],
    [poll, here, availability],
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
    <section aria-labelledby="dates-heading">
      <div className="flex items-end justify-between gap-4 border-b-2 border-ink pb-2">
        <h2 id="dates-heading" className="display text-3xl">
          Dates
        </h2>
        {poll && <p className="text-sm text-ink-soft">{poll.nights}-night trip</p>}
      </div>

      {locked && trip.start_date && trip.end_date && (
        <p
          className="display mt-4 flex items-center gap-3 rounded-2xl bg-lemon px-5 py-4 text-xl"
          data-testid="dates-locked"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="4" y="9" width="12" height="8" rx="2" />
            <path d="M7 9V6a3 3 0 0 1 6 0v3" />
          </svg>
          <span>Dates locked: {formatRange(trip.start_date, trip.end_date)}</span>
        </p>
      )}
      {locked && isOrganizer && <p className="mt-2 text-sm text-ink-soft">To change them, use Edit trip.</p>}

      {!poll && open && !locked && (
        isOrganizer ? (
          <form onSubmit={onOpenPoll} noValidate className="panel mt-4 flex flex-col gap-4">
            <p className="max-w-[34rem] text-ink-soft">
              Pick the stretch of the calendar to choose from. Everyone then taps the days they are free.
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="lbl">
                Window start
                <input name="start" type="date" min={MIN_DAY} max={MAX_DAY} className="field" />
              </label>
              <label className="lbl">
                Window end
                <input name="end" type="date" min={MIN_DAY} max={MAX_DAY} className="field" />
              </label>
              <label className="lbl">
                Trip length (nights)
                <input name="nights" inputMode="numeric" defaultValue="3" className="field" />
              </label>
            </div>
            <div>
              <button type="submit" disabled={busy} className="btn btn-primary">
                Find dates
              </button>
            </div>
          </form>
        ) : (
          <p className="mt-4 text-ink-soft">The organizer hasn&apos;t started the date poll yet.</p>
        )
      )}

      {poll && (
        <div className="mt-5">
          <p className="font-semibold">Tap the days you&apos;re free</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-ink-soft">
            <span className="inline-flex items-center gap-2">
              <span aria-hidden className="inline-block h-4 w-4 rounded-md border-2 border-cobalt bg-cobalt-soft" />
              Your free days
            </span>
            <span className="inline-flex items-center gap-2">
              <span aria-hidden className="inline-block h-4 w-4 rounded-md border-[1.5px] border-ink bg-lemon" />
              Everyone is free
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Pip index={0} />
              <Pip index={1} />
              Dots show who is free
            </span>
          </div>

          <div className={`mt-4 grid gap-8 ${months.length > 1 ? "md:grid-cols-2" : ""}`}>
            {months.map((m) => (
              <div key={m.key}>
                <h3 className="display mb-2 text-xl">{m.label}</h3>
                <div aria-hidden className="mb-1 grid grid-cols-7 gap-1.5 text-center text-xs font-semibold text-ink-soft">
                  {WEEKDAYS.map((w) => (
                    <span key={w}>{w}</span>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {m.cells.map((day, i) => {
                    if (day === null) return <span key={`blank-${i}`} />;
                    const who = freeBy[day] ?? [];
                    const everyone = here.length > 0 && who.length === here.length;
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={isFree(day)}
                        aria-label={`${formatFullDay(day)}${who.length ? `, ${who.length} free` : ""}`}
                        data-everyone={everyone}
                        disabled={!open || pending[day] !== undefined}
                        onClick={() => toggleDay(day)}
                        className="day"
                      >
                        <span>{Number(day.slice(8))}</span>
                        <span aria-hidden className="flex flex-wrap gap-[3px]">
                          {who.map((idx) => (
                            <Pip key={idx} index={idx} size={9} />
                          ))}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-8">
            <h3 className="display text-2xl">Best fits</h3>
            {fits.length === 0 ? (
              <p className="mt-2 text-ink-soft">No stretch works for anyone yet. Tap some days to get started.</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-3">
                {fits.map((f) => {
                  const range = formatRange(f.start, f.end);
                  return (
                    <li
                      key={f.start}
                      className="panel flex flex-col gap-4 !p-4 sm:flex-row sm:items-center sm:justify-between"
                      style={f.everyone ? { background: "var(--lemon-soft)", borderColor: "var(--ink)" } : undefined}
                    >
                      <div className="min-w-0">
                        <p className="display text-2xl">{range}</p>
                        <p className="tnum text-sm font-semibold text-ink-soft">
                          {f.free} of {f.total} free{f.everyone ? " (everyone)" : ""}
                        </p>
                        <span className="mt-2 flex flex-wrap gap-1">
                          {here.map((m) => (
                            <Avatar key={m.id} name={m.display_name} index={indexOf.get(m.id)!} size={26} muted={f.missing.includes(m.id)} />
                          ))}
                        </span>
                        {!f.everyone && (
                          <p className="mt-2 text-sm text-ink-soft">Not free: {f.missing.map(nameOf).join(", ")}</p>
                        )}
                      </div>
                      {open && !locked && (
                        <div className="flex shrink-0 flex-wrap gap-2">
                          <button
                            type="button"
                            aria-label={`Add ${range} as an option`}
                            disabled={busy}
                            onClick={() => run(() => proposeDateOption(trip.id, f.start, f.end), "Could not add that option.")}
                            className="btn btn-quiet btn-small"
                          >
                            Add as option
                          </button>
                          {isOrganizer && (
                            <button
                              type="button"
                              aria-label={`Lock best fit ${range}`}
                              disabled={busy}
                              onClick={() => run(() => lockDates(trip.id, f.start, f.end), "Could not lock the dates.", true)}
                              className="btn btn-quiet btn-small"
                            >
                              Lock dates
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
              className="btn btn-quiet btn-small mt-5"
            >
              Close poll
            </button>
          )}
        </div>
      )}

      {options.length > 0 && (
        <div className="mt-8">
          <h3 className="display text-2xl">Date options</h3>
          <ul className="mt-3 flex flex-col gap-3">
            {options.map((o) => {
              const votes = optionVotes.filter((v) => v.option_id === o.id);
              const range = formatRange(o.start_date, o.end_date);
              return (
                <li key={o.id} className="panel !p-4">
                  <p className="display text-2xl">{range}</p>
                  <VoteSummary votes={votes} members={members} />
                  {open && !locked && (
                    <div className="mt-4 flex flex-wrap items-center gap-2">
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
                          className="btn btn-primary btn-small"
                        >
                          Lock dates
                        </button>
                      )}
                      {(isOrganizer || o.created_by === me.id) &&
                        (removing === o.id ? (
                          <span className="flex flex-wrap items-center gap-2" role="group" aria-label={`Remove ${range}?`}>
                            <span className="text-sm font-semibold">Remove this?</span>
                            <button
                              type="button"
                              aria-label={`Confirm removing ${range}`}
                              disabled={busy}
                              onClick={async () => {
                                await run(() => deleteDateOption(o.id), "Could not remove that option.");
                                setRemoving(null);
                              }}
                              className="btn btn-danger btn-small"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              aria-label={`Cancel removing ${range}`}
                              disabled={busy}
                              onClick={() => setRemoving(null)}
                              className="btn btn-quiet btn-small"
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
                            className="btn btn-ghost btn-small ml-auto"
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
        <p role="alert" className="alert mt-4">
          {error}
        </p>
      )}
    </section>
  );
}
