"use client";

import { useMemo, useState, type FormEvent } from "react";
import { formatDay } from "@/lib/dateOverlap";
import {
  addExpense,
  addSettlement,
  deleteExpense,
  deleteSettlement,
  setTripCurrency,
  updateExpense,
  type Expense,
  type ExpenseInput,
  type MoneyData,
  type Settlement,
} from "@/lib/expensesApi";
import { friendlyError } from "@/lib/friendlyError";
import { CATEGORY_LABELS, EXPENSE_CATEGORIES, isBudgetCategory } from "@/lib/budget";
import { selectable } from "@/lib/members";
import { computeBalances, formatAmountInput, formatMoney, parseAmount, settleUp } from "@/lib/money";
import { Avatar } from "./Avatar";
import type { TripMember, TripSummary } from "./types";

export const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY", "CHF", "MXN", "BRL", "INR"] as const;

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  money: MoneyData;
  onChanged: () => Promise<void>;
  /** The trip row itself changed (currency). */
  onTripChanged: () => void;
  /** The trip has a budget or planned costs, so the currency is fixed. */
  budgetLocked?: boolean;
};

type PaymentDraft = { from: string; to: string; amountMinor: number | null; nonce: number };

function todayIso(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function dayLabel(iso: string): string {
  const year = iso.slice(0, 4);
  return Number(year) === new Date().getFullYear() ? formatDay(iso) : `${formatDay(iso)}, ${year}`;
}

export function ExpensesCard({ trip, members, me, isOrganizer, money, onChanged, onTripChanged, budgetLocked = false }: Props) {
  const { expenses, settlements } = money;
  const currency = trip.currency;
  const readOnly = trip.status === "cancelled";
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.display_name])), [members]);
  const indexOf = useMemo(() => new Map(members.map((m, i) => [m.id, i])), [members]);
  const nameOf = (id: string) => names.get(id) ?? "Someone";
  const colorIndex = (id: string) => indexOf.get(id) ?? 0;

  const balances = useMemo(() => computeBalances(members, expenses, settlements), [members, expenses, settlements]);
  const transfers = useMemo(() => settleUp(balances), [balances]);
  const total = useMemo(() => expenses.reduce((sum, e) => sum + e.amount_minor, 0), [expenses]);
  const hasMoney = expenses.length > 0 || settlements.length > 0;
  const currencyLocked = hasMoney || budgetLocked;

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [payment, setPayment] = useState<PaymentDraft | null>(null);
  const [pendingCurrency, setPendingCurrency] = useState<string | null>(null);
  // Bumped after a successful add so the form comes back empty.
  const [formGen, setFormGen] = useState(0);
  const [adding, setAdding] = useState(false);
  const [addMoved, setAddMoved] = useState(false);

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

  /** Reads and checks the expense form; returns null (after showing why) when something is wrong. */
  function readExpense(form: HTMLFormElement): ExpenseInput | null {
    const f = new FormData(form);
    const title = String(f.get("title") ?? "").trim();
    const amountText = String(f.get("amount") ?? "");
    const paidBy = String(f.get("paidBy") ?? "");
    const sharing = f.getAll("who").map(String);
    const spentOn = String(f.get("date") ?? "");
    const category = String(f.get("category") ?? "other");
    if (!title) return fail("Say what it was for.");
    if (title.length > 120) return fail("Keep the description to 120 characters or fewer.");
    const amountMinor = parseAmount(amountText, currency);
    if (amountMinor === null) {
      return fail(
        currency === "JPY"
          ? "Enter the amount as a whole number, like 1500."
          : "Enter the amount like 12.50 (more than zero, up to 1,000,000).",
      );
    }
    if (!paidBy) return fail("Choose who paid.");
    if (sharing.length === 0) return fail("Choose at least one person to split it between.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn)) return fail("Choose the date.");
    if (!(EXPENSE_CATEGORIES as readonly string[]).includes(category)) return fail("Choose a category.");
    return { title, amountMinor, paidBy, participants: sharing, spentOn, category };
  }

  async function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = readExpense(e.currentTarget);
    if (!input) return;
    const ok = await run(() => addExpense(trip.id, input), "Could not add that expense. Please try again.");
    if (ok) setFormGen((g) => g + 1);
  }

  async function onSave(e: FormEvent<HTMLFormElement>, expense: Expense) {
    e.preventDefault();
    const input = readExpense(e.currentTarget);
    if (!input) return;
    const ok = await run(() => updateExpense(expense.id, input), "Could not save your changes. Please try again.");
    if (ok) setEditing(null);
  }

  async function onRecordPayment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const from = String(f.get("from") ?? "");
    const to = String(f.get("to") ?? "");
    const amountMinor = parseAmount(String(f.get("paymentAmount") ?? ""), currency);
    if (!from || !to) return void fail("Choose who paid and who got paid.");
    if (from === to) return void fail("A payment needs two different people.");
    if (amountMinor === null) {
      return void fail(
        currency === "JPY"
          ? "Enter the amount as a whole number, like 1500."
          : "Enter the amount like 12.50 (more than zero, up to 1,000,000).",
      );
    }
    const ok = await run(() => addSettlement(trip.id, from, to, amountMinor), "Could not record that payment. Please try again.");
    if (ok) setPayment(null);
  }

  async function onCurrency(next: string) {
    if (next === currency) return;
    setPendingCurrency(next);
    const ok = await run(() => setTripCurrency(trip.id, next), "Could not change the currency. Please try again.");
    if (ok) onTripChanged();
    setPendingCurrency(null);
  }

  function removeControls(id: string, label: string, onConfirm: () => Promise<unknown>) {
    if (removing === id) {
      return (
        <span className="flex flex-wrap items-center gap-2" role="group" aria-label={`Remove ${label}?`}>
          <span className="text-sm font-semibold">Remove this?</span>
          <button
            type="button"
            aria-label={`Confirm removing ${label}`}
            disabled={busy}
            onClick={async () => {
              await onConfirm();
              setRemoving(null);
            }}
            className="btn btn-danger btn-small"
          >
            Confirm
          </button>
          <button
            type="button"
            aria-label={`Cancel removing ${label}`}
            disabled={busy}
            onClick={() => setRemoving(null)}
            className="btn btn-quiet btn-small"
          >
            Cancel
          </button>
        </span>
      );
    }
    return (
      <button
        type="button"
        aria-label={`Remove ${label}`}
        disabled={busy}
        onClick={() => {
          setError(null);
          setEditing(null);
          setRemoving(id);
        }}
        className="btn btn-ghost btn-small"
      >
        Remove
      </button>
    );
  }

  const settledNote = hasMoney && transfers.length === 0;

  return (
    <section aria-labelledby="expenses-heading">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b-2 border-ink pb-2">
        <h2 id="expenses-heading" className="display text-3xl">
          Expenses
        </h2>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {expenses.length > 0 && (
            <p className="text-sm text-ink-soft">
              <span className="display tnum text-lg text-ink">{formatMoney(total, currency)}</span> across{" "}
              {expenses.length} {expenses.length === 1 ? "expense" : "expenses"}
            </p>
          )}
          {isOrganizer && !readOnly ? (
            <label className="flex items-center gap-2 text-sm font-semibold">
              Currency
              <select
                value={pendingCurrency ?? currency}
                disabled={busy || currencyLocked}
                onChange={(e) => void onCurrency(e.target.value)}
                className="field !min-h-10 !w-auto !py-1.5"
              >
                {(CURRENCIES as readonly string[]).includes(currency) ? null : <option value={currency}>{currency}</option>}
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="chip" title="Every amount on this trip is in this currency">
              {currency}
            </span>
          )}
        </div>
      </div>
      {isOrganizer && !readOnly && currencyLocked && (
        <p className="mt-2 text-sm text-ink-soft">The currency is fixed once there are expenses, payments or a budget.</p>
      )}
      {readOnly && (
        <p role="status" className="note mt-4">
          This trip is cancelled, so expenses can be read but not changed.
        </p>
      )}

      {/* Who owes whom + balances ------------------------------------------------------------ */}
      <div className="mt-6 grid gap-x-12 gap-y-8 md:grid-cols-2">
        <section aria-labelledby="settle-heading">
          <h3 id="settle-heading" className="display text-xl">
            Settle up
          </h3>
          {transfers.length > 0 ? (
            <ul className="mt-2 flex flex-col">
              {transfers.map((t) => {
                const mayRecord = !readOnly && (isOrganizer || t.from === me.id || t.to === me.id);
                return (
                  <li
                    key={`${t.from}-${t.to}`}
                    data-testid="transfer"
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line py-3 first:border-t-0"
                  >
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Avatar name={nameOf(t.from)} index={colorIndex(t.from)} size={26} decorative />
                      <span>
                        <span className="font-semibold">{nameOf(t.from)}</span> pays{" "}
                        <span className="font-semibold">{nameOf(t.to)}</span>{" "}
                        <span className="display tnum text-lg">{formatMoney(t.amountMinor, currency)}</span>
                      </span>
                    </p>
                    {mayRecord && (
                      <button
                        type="button"
                        aria-label={`Record payment ${nameOf(t.from)} to ${nameOf(t.to)}`}
                        disabled={busy}
                        onClick={() => {
                          setError(null);
                          setPayment((prev) => ({ from: t.from, to: t.to, amountMinor: t.amountMinor, nonce: (prev?.nonce ?? 0) + 1 }));
                        }}
                        className="btn btn-quiet btn-small"
                      >
                        Record payment
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 text-ink-soft">
              {settledNote ? <span className="font-semibold text-ink">All settled up.</span> : "Add an expense to see who owes whom."}
            </p>
          )}
          {!readOnly && !payment && hasMoney && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setError(null);
                const other = members.find((m) => m.id !== me.id && !m.left_at) ?? members.find((m) => m.id !== me.id);
                setPayment((prev) => ({ from: me.id, to: other?.id ?? me.id, amountMinor: null, nonce: (prev?.nonce ?? 0) + 1 }));
              }}
              className="btn btn-quiet btn-small mt-3"
            >
              Record a payment
            </button>
          )}
          {payment && !readOnly && (
            <form
              key={payment.nonce}
              aria-label="Record a payment"
              onSubmit={(e) => void onRecordPayment(e)}
              noValidate
              className="panel mt-3 flex flex-col gap-4"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="lbl">
                  Who paid
                  <select name="from" defaultValue={payment.from} className="field">
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="lbl">
                  Paid to
                  <select name="to" defaultValue={payment.to} className="field">
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="lbl sm:max-w-[12rem]">
                Payment amount
                <input
                  name="paymentAmount"
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={payment.amountMinor ? formatAmountInput(payment.amountMinor, currency) : ""}
                  placeholder={currency === "JPY" ? "e.g. 1500" : "0.00"}
                  className="field tnum"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" disabled={busy} className="btn btn-primary">
                  Save payment
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setPayment(null);
                  }}
                  className="btn btn-quiet"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>

        {hasMoney && (
          <section aria-labelledby="balances-heading">
            <h3 id="balances-heading" className="display text-xl">
              Balances
            </h3>
            <ul data-testid="balances" className="mt-2 flex flex-col">
              {members.map((m, i) => {
                const v = balances.get(m.id) ?? 0;
                if (m.left_at && v === 0) return null;
                return (
                  <li
                    key={m.id}
                    data-testid="balance"
                    className="flex items-center justify-between gap-3 border-t border-line py-2.5 first:border-t-0"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <Avatar name={m.display_name} index={i} size={28} decorative />
                      <span className="truncate font-semibold">{m.display_name}</span>
                    </span>
                    {v === 0 ? (
                      <span className="text-ink-soft">is settled up</span>
                    ) : (
                      <span className="text-right">
                        <span className={v > 0 ? "text-ink" : "text-chili"}>{v > 0 ? "is owed" : "owes"}</span>{" "}
                        <span className={`display tnum text-lg ${v > 0 ? "text-ink" : "text-chili"}`}>
                          {formatMoney(Math.abs(v), currency)}
                        </span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      {/* Add an expense ---------------------------------------------------------------------- */}
      {!readOnly && !adding && (
        <button
          type="button"
          autoFocus={addMoved}
          onClick={() => {
            setError(null);
            setAdding(true);
            setAddMoved(true);
          }}
          className="btn btn-primary mt-8"
        >
          Add an expense
        </button>
      )}
      {!readOnly && adding && (
        <div className="mt-10">
          <h3 className="display text-xl">Add an expense</h3>
          <div className="mt-3">
            <ExpenseForm
              key={formGen}
              autoFocus
              ariaLabel="Add expense"
              members={members}
              currency={currency}
              initial={{ title: "", amount: "", paidBy: me.id, sharing: "all", date: null, category: "other" }}
              submitLabel="Add expense"
              busy={busy}
              onSubmit={(e) => void onAdd(e)}
              onCancel={() => {
                setError(null);
                setAdding(false);
              }}
            />
          </div>
        </div>
      )}

      {/* The list ---------------------------------------------------------------------------- */}
      <div className="mt-10">
        <h3 className="display text-xl">All expenses</h3>
        {expenses.length === 0 ? (
          <p className="mt-2 text-ink-soft">No expenses yet. Add the first one with the button above.</p>
        ) : (
          <ul className="mt-2 flex flex-col">
            {expenses.map((x) => {
              const canChange = !readOnly && (isOrganizer || x.created_by === me.id);
              if (editing === x.id) {
                return (
                  <li key={x.id} data-testid="expense" className="border-t border-line py-4 first:border-t-0">
                    <ExpenseForm
                      ariaLabel={`Edit ${x.title}`}
                      members={members}
                      currency={currency}
                      initial={{
                        title: x.title,
                        amount: formatAmountInput(x.amount_minor, currency),
                        paidBy: x.paid_by,
                        sharing: x.participants,
                        date: x.spent_on,
                        category: x.category,
                      }}
                      submitLabel="Save changes"
                      busy={busy}
                      onSubmit={(e) => void onSave(e, x)}
                      onCancel={() => {
                        setError(null);
                        setEditing(null);
                      }}
                    />
                  </li>
                );
              }
              const sharing = members.filter((m) => x.participants.includes(m.id));
              return (
                <li key={x.id} data-testid="expense" className="border-t border-line py-4 first:border-t-0">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="display break-words text-xl">{x.title}</p>
                      <p className="mt-1 text-sm text-ink-soft">
                        Paid by <span className="font-semibold text-ink">{nameOf(x.paid_by)}</span> · {dayLabel(x.spent_on)}
                      </p>
                      <p className="mt-1.5">
                        <span className="chip" data-testid="expense-category">
                          {isBudgetCategory(x.category) ? CATEGORY_LABELS[x.category] : "Other"}
                        </span>
                      </p>
                    </div>
                    <p className="display tnum shrink-0 text-xl">{formatMoney(x.amount_minor, currency)}</p>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <p className="flex items-center gap-2 text-sm text-ink-soft">
                      <span className="inline-flex" aria-hidden>
                        {sharing.slice(0, 6).map((m, i) => (
                          <span key={m.id} style={{ marginLeft: i === 0 ? 0 : -6 }}>
                            <Avatar name={m.display_name} index={colorIndex(m.id)} size={22} ring decorative />
                          </span>
                        ))}
                      </span>
                      <span className="sr-only">Split between {sharing.map((m) => m.display_name).join(", ")}</span>
                      <span aria-hidden>{sharing.length === 1 ? "Just one person" : `Split ${sharing.length} ways`}</span>
                    </p>
                    {canChange && (
                      <span className="ml-auto flex flex-wrap items-center gap-2">
                        {removing !== x.id && (
                          <button
                            type="button"
                            aria-label={`Edit ${x.title}`}
                            disabled={busy}
                            onClick={() => {
                              setError(null);
                              setRemoving(null);
                              setEditing(x.id);
                            }}
                            className="btn btn-ghost btn-small"
                          >
                            Edit
                          </button>
                        )}
                        {removeControls(x.id, x.title, () => run(() => deleteExpense(x.id), "Could not remove it."))}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {settlements.length > 0 && (
        <div className="mt-10">
          <h3 className="display text-xl">Payments made</h3>
          <ul className="mt-2 flex flex-col">
            {settlements.map((s: Settlement) => {
              const canChange = !readOnly && (isOrganizer || s.created_by === me.id);
              const label = `payment from ${nameOf(s.from_member)} to ${nameOf(s.to_member)}`;
              return (
                <li
                  key={s.id}
                  data-testid="payment"
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line py-3 first:border-t-0"
                >
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Avatar name={nameOf(s.from_member)} index={colorIndex(s.from_member)} size={26} decorative />
                    <span>
                      <span className="font-semibold">{nameOf(s.from_member)}</span> paid{" "}
                      <span className="font-semibold">{nameOf(s.to_member)}</span>{" "}
                      <span className="display tnum text-lg">{formatMoney(s.amount_minor, currency)}</span>
                    </span>
                  </p>
                  {canChange && (
                    removeControls(s.id, label, () => run(() => deleteSettlement(s.id), "Could not remove it."))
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

type FormProps = {
  ariaLabel: string;
  members: TripMember[];
  currency: string;
  /** `sharing: "all"` checks everyone, including people who join while the form is open. */
  initial: { title: string; amount: string; paidBy: string; sharing: string[] | "all"; date: string | null; category: string };
  submitLabel: string;
  busy: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
};

function ExpenseForm({ autoFocus, ariaLabel, members, currency, initial, submitLabel, busy, onSubmit, onCancel }: FormProps) {
  // Read once on mount: the form is remounted (new key) after every successful add.
  const [today] = useState(todayIso);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [paidBy, setPaidBy] = useState(initial.paidBy);
  const isChecked = (id: string) => picked[id] ?? (initial.sharing === "all" || initial.sharing.includes(id));
  return (
    <form onSubmit={onSubmit} noValidate aria-label={ariaLabel} className="panel flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
        <label className="lbl">
          What was it for?
          <input name="title" autoFocus={autoFocus} defaultValue={initial.title} maxLength={120} autoComplete="off" className="field" placeholder="e.g. Dinner at the harbour" />
        </label>
        <label className="lbl">
          Amount
          <span className="relative block">
            <input
              name="amount"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={initial.amount}
              placeholder={currency === "JPY" ? "e.g. 1500" : "0.00"}
              className="field tnum !pr-14"
            />
            <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm font-semibold text-ink-soft">
              {currency}
            </span>
          </span>
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
        <label className="lbl">
          Paid by
          <select name="paidBy" value={paidBy} onChange={(e) => setPaidBy(e.target.value)} className="field">
            {/* The chosen payer stays listed even after leaving, or the select would jump to someone else. */}
            {selectable(members, [initial.paidBy, paidBy]).map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
          </select>
        </label>
        <label className="lbl">
          Date
          <input name="date" type="date" defaultValue={initial.date ?? today} min="2000-01-01" max="2100-12-31" className="field" />
        </label>
      </div>
      <label className="lbl sm:max-w-[16rem]">
        Category
        <select name="category" defaultValue={isBudgetCategory(initial.category) && initial.category !== "reserve" ? initial.category : "other"} className="field">
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="min-w-0">
        <legend className="lbl mb-2">Split between</legend>
        <div className="flex flex-wrap gap-2">
          {selectable(members, initial.sharing === "all" ? [] : initial.sharing).map((m) => (
            <label
              key={m.id}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full border-[1.5px] border-line bg-paper py-1 pl-3 pr-4 font-semibold has-[:checked]:border-ink has-[:checked]:bg-mist"
            >
              <input
                type="checkbox"
                name="who"
                value={m.id}
                checked={isChecked(m.id)}
                onChange={(e) => setPicked((prev) => ({ ...prev, [m.id]: e.target.checked }))}
                className="size-4 accent-[var(--cobalt)]"
              />
              <Avatar name={m.display_name} index={members.indexOf(m)} size={22} decorative />
              {m.display_name}
            </label>
          ))}
        </div>
        <p className="mt-2 text-sm text-ink-soft">Shared equally. Any leftover cent goes to the first people in the list.</p>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className="btn btn-primary">
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" disabled={busy} onClick={onCancel} className="btn btn-quiet">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
