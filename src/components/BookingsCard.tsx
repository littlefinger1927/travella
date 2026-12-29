"use client";

import { useState, type FormEvent } from "react";
import {
  addBooking,
  deleteBooking,
  updateBooking,
  BOOKING_STATUSES,
  STATUS_LABELS,
  type Booking,
  type BookingInput,
  type BookingStatus,
} from "@/lib/bookingsApi";
import { CATEGORY_LABELS, EXPENSE_CATEGORIES, MAX_ITEM_MINOR, type ExpenseCategory } from "@/lib/budget";
import type { BudgetItemRow } from "@/lib/budgetApi";
import type { Expense } from "@/lib/expensesApi";
import { friendlyError } from "@/lib/friendlyError";
import { formatAmountInput, formatMoney, parseAmount } from "@/lib/money";
import { formatFullDay } from "@/lib/dateOverlap";
import { selectable } from "@/lib/members";
import type { TripMember, TripSummary } from "./types";

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  bookings: Booking[];
  items: BudgetItemRow[];
  expenses: Expense[];
  onChanged: () => Promise<unknown>;
};

export function BookingsCard({ trip, members, me, isOrganizer, bookings, items, expenses, onChanged }: Props) {
  const readOnly = trip.status === "cancelled";
  const currency = trip.currency;
  /** null: closed. "new" or a booking id: that form is open. */
  const [open, setOpen] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameOf = (id: string) => members.find((m) => m.id === id)?.display_name ?? "Someone";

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

  function close() {
    setError(null);
    setReturnTo(open);
    setOpen(null);
  }

  async function save(e: FormEvent<HTMLFormElement>, booking: Booking | null) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (name: string) => String(f.get(name) ?? "").trim();
    const title = text("title");
    const url = text("url");
    const amount = text("amount");
    const amountMinor = amount === "" ? null : parseAmount(amount, currency, MAX_ITEM_MINOR);
    if (!title) return setError("Say what is being booked.");
    if (url && !/^https?:\/\//i.test(url)) return setError("Links must start with http:// or https://.");
    if (amount !== "" && amountMinor === null) return setError(`Enter the total as a number in ${currency}, such as 450.`);
    const input: BookingInput = {
      category: text("category") as ExpenseCategory,
      title,
      status: text("status") as BookingStatus,
      provider: text("provider"),
      reference: text("reference"),
      url,
      bookedOn: text("bookedOn") || null,
      amountMinor,
      cancelBy: text("cancelBy") || null,
      notes: text("notes"),
      responsibleId: text("responsible") || null,
      itemId: text("item") || null,
      expenseId: text("expense") || null,
    };
    const ok = await run(
      () => (booking ? updateBooking(booking.id, input) : addBooking(trip.id, input)),
      "Could not save the booking. Please try again.",
    );
    if (ok) close();
  }

  const form = (booking: Booking | null) => {
    // A planned cost or expense can be covered by one live booking at a time.
    const taken = (key: "budget_item_id" | "expense_id") =>
      new Set(bookings.filter((b) => b.id !== booking?.id && b.status !== "cancelled").map((b) => b[key]));
    const takenItems = taken("budget_item_id");
    const takenExpenses = taken("expense_id");
    return (
      <form
        aria-label={booking ? `Edit ${booking.title}` : "Record a booking"}
        onSubmit={(e) => void save(e, booking)}
        noValidate
        className="panel mt-4 flex flex-col gap-4"
      >
        <label className="lbl">
          What is booked?
          <input name="title" autoFocus maxLength={120} autoComplete="off" defaultValue={booking?.title ?? ""} className="field" placeholder="e.g. Flights to Lisbon" />
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="lbl">
            Category
            <select name="category" defaultValue={booking?.category ?? "accommodation"} className="field">
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="lbl">
            Status
            <select name="status" defaultValue={booking?.status ?? "booked"} className="field">
              {BOOKING_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="lbl">
            Total amount ({currency})
            <input
              name="amount"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={booking?.amount_minor ? formatAmountInput(booking.amount_minor, currency) : ""}
              className="field tnum"
            />
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="lbl">
            Replaces planned cost
            <select name="item" defaultValue={booking?.budget_item_id ?? ""} className="field">
              <option value="">None</option>
              {items
                .filter((i) => !takenItems.has(i.id) && (isOrganizer || i.created_by === me.id || i.id === booking?.budget_item_id))
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title}
                  </option>
                ))}
            </select>
          </label>
          <label className="lbl">
            Person responsible
            <select name="responsible" defaultValue={booking ? (booking.responsible_id ?? "") : me.id} className="field">
              <option value="">Nobody yet</option>
              {selectable(members, booking?.responsible_id ? [booking.responsible_id] : []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.display_name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <details>
          <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-cobalt-deep">Reference, link, dates and notes</summary>
          <div className="mt-2 flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="lbl">
                Provider
                <input name="provider" maxLength={80} autoComplete="off" defaultValue={booking?.provider ?? ""} className="field" />
              </label>
              <label className="lbl">
                Reference number
                <input name="reference" maxLength={80} autoComplete="off" defaultValue={booking?.reference ?? ""} className="field" />
              </label>
            </div>
            <label className="lbl">
              Booking link
              <input name="url" type="url" inputMode="url" maxLength={500} autoComplete="off" defaultValue={booking?.url ?? ""} className="field" placeholder="https://" />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="lbl">
                Booked on
                <input name="bookedOn" type="date" defaultValue={booking?.booked_on ?? ""} className="field" />
              </label>
              <label className="lbl">
                Free cancellation until
                <input name="cancelBy" type="date" defaultValue={booking?.cancel_by ?? ""} className="field" />
              </label>
            </div>
            <label className="lbl">
              Paid by expense
              <select name="expense" defaultValue={booking?.expense_id ?? ""} className="field">
                <option value="">Not recorded as an expense</option>
                {expenses
                  .filter((x) => !takenExpenses.has(x.id))
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title} ({formatMoney(x.amount_minor, currency)})
                    </option>
                  ))}
              </select>
            </label>
            <label className="lbl">
              Notes
              <input name="notes" maxLength={500} autoComplete="off" defaultValue={booking?.notes ?? ""} className="field" />
            </label>
          </div>
        </details>
        <p className="text-sm text-ink-soft">Everyone on the trip can see this. Do not enter card details.</p>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className="btn btn-primary">
            Save booking
          </button>
          <button type="button" disabled={busy} onClick={close} className="btn btn-ghost">
            Cancel
          </button>
        </div>
      </form>
    );
  };

  return (
    <section aria-labelledby="records-heading">
      <div className="border-b-2 border-ink pb-2">
        <h2 id="records-heading" className="display text-3xl">
          Booking records
        </h2>
      </div>
      <p className="mt-3 max-w-[40rem] text-sm text-ink-soft">
        Book on the provider&apos;s site, then record it here. Only a booking marked Booked counts towards the budget.
      </p>
      {error && (
        <p role="alert" className="alert mt-4">
          {error}
        </p>
      )}
      {!readOnly &&
        (open === "new" ? (
          form(null)
        ) : (
          <button
            type="button"
            autoFocus={returnTo === "new"}
            onClick={() => {
              setError(null);
              setOpen("new");
            }}
            className="btn btn-primary mt-4"
          >
            Record a booking
          </button>
        ))}
      {bookings.length > 0 && (
        <ul className="mt-4 flex flex-col">
          {bookings.map((b) => {
            const canChange = !readOnly && (isOrganizer || b.created_by === me.id);
            if (open === b.id) return <li key={b.id}>{form(b)}</li>;
            return (
              <li key={b.id} data-testid="booking-record" className="border-t border-line py-4 first:border-t-0">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="display break-words text-xl">{b.title}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
                      <span className={`chip ${b.status === "booked" ? "chip-confirmed" : b.status === "cancelled" ? "chip-rejected" : ""}`}>
                        {STATUS_LABELS[b.status]}
                      </span>
                      <span>{CATEGORY_LABELS[b.category]}</span>
                      {b.responsible_id && <span>{nameOf(b.responsible_id)} is responsible</span>}
                    </p>
                  </div>
                  <p className="display tnum shrink-0 text-xl">
                    {b.amount_minor === null ? <span className="text-base text-ink-soft">Amount unknown</span> : formatMoney(b.amount_minor, currency)}
                  </p>
                </div>
                <dl className="mt-2 flex flex-col gap-0.5 text-sm">
                  {b.provider && <Line label="Provider" value={b.provider} />}
                  {b.reference && <Line label="Reference" value={b.reference} />}
                  {b.booked_on && <Line label="Booked on" value={formatFullDay(b.booked_on)} />}
                  {b.cancel_by && <Line label="Free cancellation until" value={formatFullDay(b.cancel_by)} />}
                  {b.notes && <Line label="Notes" value={b.notes} />}
                </dl>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {b.url && /^https?:\/\//i.test(b.url) && (
                    <a href={b.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-cobalt-deep underline underline-offset-2">
                      Open booking link
                    </a>
                  )}
                  {canChange && (
                    <span className="ml-auto flex flex-wrap items-center gap-2">
                      {removing === b.id ? (
                        <>
                          <span className="text-sm font-semibold">Remove this?</span>
                          <button
                            type="button"
                            autoFocus
                            aria-label={`Confirm removing ${b.title}`}
                            disabled={busy}
                            onClick={async () => {
                              await run(() => deleteBooking(b.id), "Could not remove that booking.");
                              setRemoving(null);
                            }}
                            className="btn btn-danger btn-small"
                          >
                            Confirm
                          </button>
                          <button type="button" aria-label={`Keep ${b.title}`} disabled={busy} onClick={() => setRemoving(null)} className="btn btn-quiet btn-small">
                            Keep
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            autoFocus={returnTo === b.id}
                            aria-label={`Edit ${b.title}`}
                            disabled={busy}
                            onClick={() => {
                              setError(null);
                              setOpen(b.id);
                            }}
                            className="btn btn-quiet btn-small"
                          >
                            Edit
                          </button>
                          <button type="button" aria-label={`Remove ${b.title}`} disabled={busy} onClick={() => setRemoving(b.id)} className="btn btn-ghost btn-small">
                            Remove
                          </button>
                        </>
                      )}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="text-ink-soft">{label}:</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
}
