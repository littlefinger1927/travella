"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { friendlyError } from "@/lib/friendlyError";
import {
  formatDayHeading,
  formatTime,
  groupByDay,
  isWebLink,
  itineraryDays,
  normalizeTime,
  type ItineraryItem,
} from "@/lib/itinerary";
import {
  addItineraryItem,
  deleteItineraryItem,
  updateItineraryItem,
  type ItemInput,
} from "@/lib/itineraryApi";
import { confirmItineraryItem } from "@/lib/itineraryControlsApi";
import type { PlansData } from "@/lib/plannerApi";
import { Avatar } from "./Avatar";
import { DayControls } from "./DayControls";
import type { TripMember, TripSummary } from "./types";

/** A confirmed proposal the member wants to put on the schedule. `nonce` makes repeat clicks count. */
export type ItineraryPrefill = { title: string; url: string | null; nonce: number };

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  items: ItineraryItem[];
  prefill: ItineraryPrefill | null;
  /** The saved plans, so a day that came from a plan can be adjusted. */
  plans: PlansData;
  onChanged: () => Promise<void>;
};

const FIRST_DAY = "first";

export function ItineraryCard({ trip, members, me, isOrganizer, items, prefill, plans, onChanged }: Props) {
  const unlocked = trip.status !== "locked" || !trip.start_date || !trip.end_date;
  const days = useMemo(() => (unlocked ? [] : itineraryDays(trip.start_date, trip.end_date)), [unlocked, trip.start_date, trip.end_date]);
  const byDay = useMemo(() => groupByDay(items, days), [items, days]);
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.display_name])), [members]);
  const indexOf = useMemo(() => new Map(members.map((m, i) => [m.id, i])), [members]);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Which day has its add form open. None at first, so the page does not show a second set of
  // "Note" and "Link" fields next to the proposal form until someone asks for one.
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ title: string; url: string; nonce: number } | null>(null);
  const [handledNonce, setHandledNonce] = useState(0);
  // Bumped after a successful add so the form comes back empty.
  const [formGen, setFormGen] = useState(0);
  const sectionRef = useRef<HTMLElement>(null);

  // A new "Add to itinerary" request opens the first day's form, prefilled (state derived from props).
  if (prefill && prefill.nonce !== handledNonce) {
    setHandledNonce(prefill.nonce);
    setDraft({ title: prefill.title, url: prefill.url ?? "", nonce: prefill.nonce });
    setOpenDay(FIRST_DAY);
    setEditing(null);
  }

  useEffect(() => {
    if (!handledNonce) return;
    const section = sectionRef.current;
    if (!section) return;
    section.scrollIntoView({ block: "start" });
    section.querySelector<HTMLInputElement>('form input[name="title"]')?.focus({ preventScroll: true });
  }, [handledNonce]);

  if (unlocked) {
    return (
      <section aria-labelledby="itinerary-heading">
        <div className="flex items-end justify-between gap-4 border-b-2 border-ink pb-2">
          <h2 id="itinerary-heading" className="display text-3xl">
            Itinerary
          </h2>
        </div>
        <p className="mt-4 text-ink-soft">The itinerary opens once the dates are locked.</p>
      </section>
    );
  }

  const activeDay = openDay === FIRST_DAY ? days[0] : openDay;

  async function run(action: () => Promise<unknown>, fallback: string): Promise<boolean> {
    setError(null);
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

  const fail = (message: string): null => {
    setError(message);
    return null;
  };

  /** Reads and checks the form; returns null (after showing why) when something is wrong. */
  function readForm(form: HTMLFormElement, day: string): ItemInput | null {
    const f = new FormData(form);
    const title = String(f.get("title") ?? "").trim();
    const time = String(f.get("time") ?? "").trim();
    const note = String(f.get("note") ?? "").trim();
    const url = String(f.get("url") ?? "").trim();
    const chosenDay = String(f.get("day") ?? day);
    if (!title) return fail("Give it a title.");
    if (title.length > 120) return fail("Keep the title to 120 characters or fewer.");
    if (time && !normalizeTime(time)) return fail("Enter the time like 14:30.");
    if (note.length > 500) return fail("Keep the note to 500 characters or fewer.");
    if (url && !isWebLink(url)) return fail("Links must start with http:// or https://.");
    return { day: chosenDay, title, startTime: normalizeTime(time), note: note || null, url: url || null };
  }

  async function onAdd(e: FormEvent<HTMLFormElement>, day: string) {
    e.preventDefault();
    const input = readForm(e.currentTarget, day);
    if (!input) return;
    const ok = await run(() => addItineraryItem(trip.id, input), "Could not add that. Please try again.");
    if (ok) {
      setDraft(null);
      setOpenDay(null);
      setFormGen((g) => g + 1);
    }
  }

  async function onSave(e: FormEvent<HTMLFormElement>, item: ItineraryItem) {
    e.preventDefault();
    const input = readForm(e.currentTarget, item.day);
    if (!input) return;
    const ok = await run(() => updateItineraryItem(item.id, input), "Could not save your changes. Please try again.");
    if (ok) setEditing(null);
  }

  return (
    <section ref={sectionRef} aria-labelledby="itinerary-heading">
      <div className="flex items-end justify-between gap-4 border-b-2 border-ink pb-2">
        <h2 id="itinerary-heading" className="display text-3xl">
          Itinerary
        </h2>
        <p className="text-sm text-ink-soft">
          {days.length} {days.length === 1 ? "day" : "days"}
        </p>
      </div>

      <div className="mt-2 flex flex-col">
        {days.map((day, n) => {
          const list = byDay[day] ?? [];
          const adding = activeDay === day;
          return (
            <section
              key={day}
              aria-labelledby={`day-${day}`}
              data-testid="itinerary-day"
              className="border-b border-line py-6 last:border-b-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <h3 id={`day-${day}`} className="display flex items-baseline gap-3 text-2xl">
                  {formatDayHeading(day)}
                  <span className="chip text-xs">Day {n + 1}</span>
                </h3>
                {!adding && (
                  <button
                    type="button"
                    aria-label={`Add an item on ${formatDayHeading(day)}`}
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setEditing(null);
                      setDraft(null);
                      setOpenDay(day);
                    }}
                    className="btn btn-quiet btn-small"
                  >
                    Add an item
                  </button>
                )}
              </div>

              {list.length === 0 ? (
                <p className="mt-3 text-ink-soft">Nothing planned yet.</p>
              ) : (
                <ul className="mt-2 flex flex-col">
                  {list.map((item) => {
                    const adder = names.get(item.added_by) ?? "Someone";
                    const canChange = isOrganizer || item.added_by === me.id;
                    if (editing === item.id) {
                      return (
                        <li key={item.id} data-testid="itinerary-item" className="border-t border-line py-4 first:border-t-0">
                          <ItemForm
                            key={item.id}
                            days={days}
                            day={item.day}
                            initial={{ title: item.title, time: item.start_time ? (normalizeTime(item.start_time) ?? "") : "", note: item.note ?? "", url: item.url ?? "" }}
                            submitLabel="Save changes"
                            busy={busy}
                            onSubmit={(e) => void onSave(e, item)}
                            onCancel={() => {
                              setError(null);
                              setEditing(null);
                            }}
                          />
                        </li>
                      );
                    }
                    return (
                      <li
                        key={item.id}
                        data-testid="itinerary-item"
                        className="grid grid-cols-[4.75rem_1fr] gap-x-4 border-t border-line py-4 first:border-t-0 sm:grid-cols-[6rem_1fr]"
                      >
                        <p className={`pt-1 text-sm font-semibold tabular-nums ${item.start_time ? "text-ink" : "text-ink-soft"}`}>
                          {item.start_time ? formatTime(item.start_time) : "Anytime"}
                        </p>
                        <div>
                          <p className="display text-xl">{item.title}</p>
                          {(item.plan_proposal_id || item.confirmed) && (
                            <p className="mt-1 flex flex-wrap items-center gap-2">
                              {item.plan_proposal_id && <span className="chip">From a plan</span>}
                              {item.confirmed && <span className="chip chip-confirmed">Confirmed</span>}
                            </p>
                          )}
                          {item.note && <p className="mt-1 max-w-[40rem]">{item.note}</p>}
                          {isWebLink(item.url) && (
                            <p className="mt-1 text-sm">
                              <a href={item.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-cobalt underline underline-offset-2">
                                Open link
                              </a>
                            </p>
                          )}
                          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                            <p className="flex items-center gap-2 text-sm text-ink-soft">
                              <Avatar name={adder} index={indexOf.get(item.added_by) ?? 0} size={22} decorative />
                              Added by {adder}
                            </p>
                            {canChange && (
                              <span className="ml-auto flex flex-wrap items-center gap-2">
                                {removing === item.id ? (
                                  <span className="flex flex-wrap items-center gap-2" role="group" aria-label={`Remove ${item.title}?`}>
                                    <span className="text-sm font-semibold">Remove this?</span>
                                    <button
                                      type="button"
                                      aria-label={`Confirm removing ${item.title}`}
                                      disabled={busy}
                                      onClick={async () => {
                                        await run(() => deleteItineraryItem(item.id), "Could not remove it.");
                                        setRemoving(null);
                                      }}
                                      className="btn btn-danger btn-small"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Cancel removing ${item.title}`}
                                      disabled={busy}
                                      onClick={() => setRemoving(null)}
                                      className="btn btn-quiet btn-small"
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      aria-label={item.confirmed ? `Mark ${item.title} as not confirmed` : `Mark ${item.title} as confirmed`}
                                      disabled={busy}
                                      onClick={() => void run(() => confirmItineraryItem(item.id, !item.confirmed), "Could not change that. Please try again.")}
                                      className="btn btn-quiet btn-small"
                                    >
                                      {item.confirmed ? "Unconfirm" : "Confirm"}
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Edit ${item.title}`}
                                      disabled={busy || item.confirmed}
                                      onClick={() => {
                                        setError(null);
                                        setOpenDay(null);
                                        setDraft(null);
                                        setRemoving(null);
                                        setEditing(item.id);
                                      }}
                                      className="btn btn-ghost btn-small"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Remove ${item.title}`}
                                      disabled={busy || item.confirmed}
                                      onClick={() => setRemoving(item.id)}
                                      className="btn btn-ghost btn-small"
                                    >
                                      Remove
                                    </button>
                                  </>
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              <DayControls trip={trip} day={day} dayItems={list} allItems={items} plans={plans} isOrganizer={isOrganizer} busy={busy} onChanged={onChanged} />

              {adding && (
                <div className="mt-4">
                  <ItemForm
                    key={`${day}-${draft?.nonce ?? 0}-${formGen}`}
                    day={day}
                    initial={{ title: draft?.title ?? "", time: "", note: "", url: draft?.url ?? "" }}
                    submitLabel="Add to day"
                    busy={busy}
                    onSubmit={(e) => void onAdd(e, day)}
                    onCancel={() => {
                      setError(null);
                      setDraft(null);
                      setOpenDay(null);
                    }}
                  />
                </div>
              )}
            </section>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="alert mt-2">
          {error}
        </p>
      )}
    </section>
  );
}

type FormProps = {
  day: string;
  /** Only the edit form offers a day picker. */
  days?: string[];
  initial: { title: string; time: string; note: string; url: string };
  submitLabel: string;
  busy: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
};

function ItemForm({ day, days, initial, submitLabel, busy, onSubmit, onCancel }: FormProps) {
  return (
    <form onSubmit={onSubmit} noValidate className="panel flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <label className="lbl">
          Title
          <input name="title" defaultValue={initial.title} maxLength={120} autoComplete="off" className="field" placeholder="e.g. Dinner at the harbour" />
        </label>
        <label className="lbl">
          Time (optional)
          <input name="time" type="time" defaultValue={initial.time} className="field" />
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="lbl">
          Note (optional)
          <input name="note" defaultValue={initial.note} maxLength={500} autoComplete="off" className="field" placeholder="e.g. Booked for four" />
        </label>
        <label className="lbl">
          Link (optional)
          <input name="url" type="url" inputMode="url" defaultValue={initial.url} maxLength={500} autoComplete="off" className="field" placeholder="https://" />
        </label>
      </div>
      {days && (
        <label className="lbl sm:max-w-[14rem]">
          Day
          <select name="day" defaultValue={day} className="field">
            {days.map((d) => (
              <option key={d} value={d}>
                {formatDayHeading(d)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className="btn btn-primary">
          {submitLabel}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className="btn btn-quiet">
          Cancel
        </button>
      </div>
    </form>
  );
}
