"use client";

import { useMemo, useState, type FormEvent } from "react";
import type { Booking } from "@/lib/bookingsApi";
import {
  BUDGET_CATEGORIES,
  CATEGORY_LABELS,
  MAX_BUDGET_MINOR,
  MAX_ITEM_MINOR,
  MAX_LIMIT_MINOR,
  barSegments,
  computeDashboard,
  formatDashboard,
  headcountOf,
  isBudgetCategory,
  itemCost,
  type BudgetCategory,
  type BudgetMode,
  type PricingUnit,
} from "@/lib/budget";
import {
  addBudgetItem,
  clearMySpendLimit,
  deleteBudgetItem,
  setMySpendLimit,
  setTripBudget,
  settleBudgetItem,
  unsettleBudgetItem,
  updateBudgetItem,
  type BudgetData,
  type BudgetItemInput,
  type BudgetItemRow,
} from "@/lib/budgetApi";
import type { MoneyData } from "@/lib/expensesApi";
import { savingsOptions } from "@/lib/savings";
import { selectable } from "@/lib/members";
import { friendlyError } from "@/lib/friendlyError";
import { formatAmountInput, formatMoney, parseAmount } from "@/lib/money";
import { Avatar } from "./Avatar";
import { SavingsSuggestions } from "./SavingsSuggestions";
import type { TripMember, TripSummary } from "./types";

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  budget: BudgetData;
  money: MoneyData;
  bookings: Booking[];
  onChanged: () => Promise<void>;
  /** The trip row itself changed (the budget lives on it). */
  onTripChanged: () => void;
};

const amountHint = (currency: string) =>
  currency === "JPY" ? "Enter the amount as a whole number, like 1500." : "Enter the amount like 12.50 (more than zero).";

export function BudgetCard({ trip, members, me, isOrganizer, budget, money, bookings, onChanged, onTripChanged }: Props) {
  const currency = trip.currency;
  const readOnly = trip.status === "cancelled";
  const { items, myLimit, guidance } = budget;
  const { expenses } = money;
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.display_name])), [members]);
  const indexOf = useMemo(() => new Map(members.map((m, i) => [m.id, i])), [members]);
  const nameOf = (id: string) => names.get(id) ?? "Someone";
  const colorIndex = (id: string) => indexOf.get(id) ?? 0;
  const fmt = (minor: number) => formatMoney(minor, currency);

  const headcount = headcountOf(selectable(members), trip.group_size);
  const dash = useMemo(() => computeDashboard({ trip, headcount, items, expenses, bookings }), [trip, headcount, items, expenses, bookings]);
  // With nothing to add up, a column of zeros says nothing.
  const nothingPlanned = dash.plannedTotal === 0;
  // Planned costs that a booking stands in for.
  const bookedItems = useMemo(
    () => new Map(bookings.filter((b) => b.status === "booked" && b.amount_minor !== null && b.budget_item_id).map((b) => [b.budget_item_id, b])),
    [bookings],
  );
  const text = formatDashboard(dash, currency);
  const bar = barSegments(dash);
  const expenseById = useMemo(() => new Map(expenses.map((e) => [e.id, e])), [expenses]);
  const usedExpenseIds = useMemo(() => new Set(items.map((i) => i.settled_by_expense_id).filter((x): x is string => !!x)), [items]);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [settling, setSettling] = useState<string | null>(null);
  const [formGen, setFormGen] = useState(0);
  const [adding, setAdding] = useState(false);
  // Focus follows the button, so it is only moved once the form has been opened or closed by hand.
  const [addMoved, setAddMoved] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(() => trip.budget_minor === null);
  // Set once the editor has been opened or closed by hand, so that focus follows it.
  const [budgetMoved, setBudgetMoved] = useState(false);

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

  // The budget ------------------------------------------------------------------------------------
  async function onSaveBudget(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const mode = String(f.get("budgetMode")) === "per_person" ? "per_person" : "total";
    const raw = String(f.get("budgetAmount") ?? "").trim();
    // A budget of exactly zero is allowed; empty clears it.
    const isZero = /^0+(\.0*)?$/.test(raw);
    const amountMinor = raw === "" ? null : isZero ? 0 : parseAmount(raw, currency, MAX_BUDGET_MINOR);
    if (raw !== "" && amountMinor === null) return void fail(amountHint(currency));
    const ok = await run(() => setTripBudget(trip.id, amountMinor, mode as BudgetMode), "Could not save the budget. Please try again.");
    if (!ok) return;
    setBudgetOpen(amountMinor === null);
    setBudgetMoved(true);
    onTripChanged();
  }
  async function onClearBudget() {
    const ok = await run(() => setTripBudget(trip.id, null, trip.budget_mode), "Could not clear the budget. Please try again.");
    if (!ok) return;
    setBudgetOpen(true);
    onTripChanged();
  }

  // Planned costs ---------------------------------------------------------------------------------
  function readItem(form: HTMLFormElement): BudgetItemInput | null {
    const f = new FormData(form);
    const title = String(f.get("itemTitle") ?? "").trim();
    const category = String(f.get("itemCategory") ?? "");
    const amountMinor = parseAmount(String(f.get("itemAmount") ?? ""), currency, MAX_ITEM_MINOR);
    const pricingUnit = String(f.get("itemUnit") ?? "");
    const forWho = String(f.get("itemFor") ?? "");
    if (!title) return fail("Say what the cost is for.");
    if (title.length > 120) return fail("Keep the description to 120 characters or fewer.");
    if (!isBudgetCategory(category)) return fail("Choose a category.");
    if (amountMinor === null) return fail(amountHint(currency));
    if (pricingUnit !== "per_person" && pricingUnit !== "per_group") return fail("Choose whether the price is per person or per group.");
    return {
      category,
      title,
      amountMinor,
      pricingUnit: pricingUnit as PricingUnit,
      memberId: forWho && forWho !== "everyone" ? forWho : null,
    };
  }
  async function onAddItem(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = readItem(e.currentTarget);
    if (!input) return;
    const ok = await run(() => addBudgetItem(trip.id, input), "Could not add that planned cost. Please try again.");
    if (ok) setFormGen((g) => g + 1);
  }
  async function onSaveItem(e: FormEvent<HTMLFormElement>, item: BudgetItemRow) {
    e.preventDefault();
    const input = readItem(e.currentTarget);
    if (!input) return;
    const ok = await run(() => updateBudgetItem(item.id, input), "Could not save your changes. Please try again.");
    if (ok) setEditing(null);
  }
  async function onSettle(e: FormEvent<HTMLFormElement>, item: BudgetItemRow) {
    e.preventDefault();
    const expense = String(new FormData(e.currentTarget).get("settleExpense") ?? "");
    if (!expense) return void fail("Choose the expense that paid for it.");
    const ok = await run(() => settleBudgetItem(item.id, expense), "Could not mark that as spent. Please try again.");
    if (ok) setSettling(null);
  }

  // Your private limit ----------------------------------------------------------------------------
  async function onSaveLimit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const amountMinor = parseAmount(String(f.get("limitAmount") ?? ""), currency, MAX_LIMIT_MINOR);
    if (amountMinor === null) return void fail(amountHint(currency));
    await run(() => setMySpendLimit(trip.id, amountMinor, f.get("limitShare") === "on"), "Could not save your limit. Please try again.");
  }

  function removeControls(item: BudgetItemRow) {
    if (removing === item.id) {
      return (
        <span className="flex flex-wrap items-center gap-2" role="group" aria-label={`Remove ${item.title}?`}>
          <span className="text-sm font-semibold">Remove this?</span>
          <button
            type="button"
            aria-label={`Confirm removing ${item.title}`}
            disabled={busy}
            onClick={async () => {
              await run(() => deleteBudgetItem(item.id), "Could not remove it.");
              setRemoving(null);
            }}
            className="btn btn-danger btn-small"
          >
            Confirm
          </button>
          <button type="button" aria-label={`Cancel removing ${item.title}`} disabled={busy} onClick={() => setRemoving(null)} className="btn btn-quiet btn-small">
            Cancel
          </button>
        </span>
      );
    }
    return (
      <button
        type="button"
        aria-label={`Remove ${item.title}`}
        disabled={busy}
        onClick={() => {
          setError(null);
          setEditing(null);
          setSettling(null);
          setRemoving(item.id);
        }}
        className="btn btn-ghost btn-small"
      >
        Remove
      </button>
    );
  }

  const over = dash.overBudget > 0;
  const guidanceText = (() => {
    const who = `${guidance.responders} of ${headcount} ${headcount === 1 ? "person has" : "people have"} set a limit.`;
    if (guidance.typical_minor !== null) return `${who} Most people are comfortable with about ${fmt(guidance.typical_minor)}.`;
    return `${who} Waiting for more people before showing a range.`;
  })();

  return (
    <section aria-labelledby="budget-heading">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b-2 border-ink pb-2">
        <h2 id="budget-heading" className="display text-3xl">
          Budget
        </h2>
        <p data-testid="budget-summary" className="text-sm text-ink-soft">
          {dash.budgetTotal === null ? (
            isOrganizer ? "No budget yet. Set one below." : "The organizer hasn't set a budget yet."
          ) : (
            <>
              <span className="display tnum text-lg text-ink">{text.budget}</span>{" "}
              {trip.budget_mode === "per_person"
                ? `budget (${fmt(trip.budget_minor ?? 0)} per person, ${headcount} ${headcount === 1 ? "person" : "people"})`
                : "budget for the group"}
            </>
          )}
        </p>
      </div>
      {readOnly && (
        <p role="status" className="note mt-4">
          This trip is cancelled, so the budget can be read but not changed.
        </p>
      )}

      {isOrganizer && !readOnly && !budgetOpen && (
        <button
          type="button"
          autoFocus={budgetMoved}
          onClick={() => {
            setBudgetOpen(true);
            setBudgetMoved(true);
          }}
          className="btn btn-quiet btn-small mt-4"
        >
          Edit budget
        </button>
      )}
      {isOrganizer && !readOnly && budgetOpen && (
        <form
          key={`${trip.budget_minor}-${trip.budget_mode}`}
          aria-label="Set budget"
          onSubmit={(e) => void onSaveBudget(e)}
          noValidate
          className="panel mt-5 flex flex-col gap-4"
        >
          <div className="grid gap-4 sm:grid-cols-[11rem_1fr]">
            <label className="lbl">
              Budget amount
              <span className="relative block">
                <input
                  name="budgetAmount"
                  autoFocus={budgetMoved}
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={trip.budget_minor === null ? "" : formatAmountInput(trip.budget_minor, currency)}
                  placeholder={currency === "JPY" ? "e.g. 200000" : "0.00"}
                  className="field tnum !pr-14"
                />
                <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm font-semibold text-ink-soft">
                  {currency}
                </span>
              </span>
            </label>
            <label className="lbl sm:max-w-[18rem]">
              Budget is
              <select name="budgetMode" defaultValue={trip.budget_mode} className="field">
                <option value="total">Total for the group</option>
                <option value="per_person">Per person</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy} className="btn btn-primary">
              Save budget
            </button>
            {trip.budget_minor !== null && (
              <button type="button" disabled={busy} onClick={() => void onClearBudget()} className="btn btn-quiet">
                Clear budget
              </button>
            )}
            {trip.budget_minor !== null && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setBudgetOpen(false);
                }}
                className="btn btn-ghost"
              >
                Cancel
              </button>
            )}
          </div>
          <p className="text-sm text-ink-soft">The currency ({currency}) is fixed once the trip has a budget or planned costs. Leave the amount empty to clear it.</p>
        </form>
      )}

      {/* Dashboard --------------------------------------------------------------------------- */}
      <div className="mt-8" data-testid="budget-dashboard">
        <h3 className="display text-xl">Plan versus budget</h3>
        {nothingPlanned && dash.budgetTotal === null ? (
          <p className="mt-2 text-ink-soft">Totals appear here once there is a budget or a cost.</p>
        ) : (
          <>
        <div
          role="img"
          aria-label={`Confirmed ${text.confirmed}, estimates ${text.estimated}${dash.budgetTotal === null ? "" : over ? `, over budget by ${text.overBudget}` : `, left to spend ${text.remaining}`}`}
          className="mt-3 flex h-4 w-full overflow-hidden rounded-full border-[1.5px] border-ink bg-paper"
        >
          <span style={{ width: `${bar.confirmed / 100}%`, background: "var(--ink)" }} />
          <span style={{ width: `${bar.estimated / 100}%`, background: "var(--cobalt)" }} />
          <span
            style={{
              width: `${bar.over / 100}%`,
              background: "repeating-linear-gradient(135deg, var(--chili) 0 5px, var(--chili-soft) 5px 9px)",
            }}
          />
        </div>
        {!nothingPlanned && (
        <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-soft">
          <li className="flex items-center gap-2">
            <span aria-hidden className="inline-block size-3 rounded-sm" style={{ background: "var(--ink)" }} />
            Confirmed <span className="tnum font-semibold text-ink">{text.confirmed}</span>
          </li>
          <li className="flex items-center gap-2">
            <span aria-hidden className="inline-block size-3 rounded-sm" style={{ background: "var(--cobalt)" }} />
            Estimates <span className="tnum font-semibold text-ink">{text.estimated}</span>
          </li>
          {dash.budgetTotal !== null && !over && (
            <li className="flex items-center gap-2">
              <span aria-hidden className="inline-block size-3 rounded-sm border-[1.5px] border-ink" />
              Left to spend <span className="tnum font-semibold text-ink">{text.remaining}</span>
            </li>
          )}
        </ul>
        )}
        {over && (
          <p data-testid="budget-over" className="mt-2 font-semibold text-chili">
            <span aria-hidden>▲ </span>Over budget by <span className="display tnum text-lg">{text.overBudget}</span>
          </p>
        )}
        <dl className="mt-5 grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
          {!nothingPlanned && (
            <>
              <Stat label="Planned" value={text.planned} />
              <Stat label="Confirmed" value={text.confirmed} />
            </>
          )}
          {dash.budgetTotal === null ? (
            <Stat label="Remaining" value="No budget set" plain />
          ) : over ? (
            <Stat label="Over budget" value={text.overBudget} warn />
          ) : (
            <Stat label="Remaining" value={text.remaining ?? ""} />
          )}
          {!nothingPlanned && (
            <>
              <Stat label="Per person" value={text.perPerson} />
              {text.dailyAverage === null ? (
                <Stat label="Daily average" value="Lock dates to see this" plain />
              ) : (
                <Stat label="Daily average" value={text.dailyAverage} />
              )}
            </>
          )}
        </dl>
          </>
        )}
      </div>

      {dash.overBudget > 0 && !readOnly && (
        <SavingsSuggestions
          options={savingsOptions({ items, headcount, expenses, bookings })}
          overBudget={dash.overBudget}
          currency={currency}
          nameOf={nameOf}
          canRemove={(i) => isOrganizer || i.created_by === me.id}
          busy={busy}
          onRemove={(ids) =>
            run(async () => {
              try {
                for (const id of ids) await deleteBudgetItem(id);
              } catch (err) {
                await onChanged();
                throw err;
              }
            }, "Could not remove everything you picked.")
          }
        />
      )}

      {/* Categories --------------------------------------------------------------------------- */}
      <div className="mt-8" hidden={nothingPlanned}>
        <h3 className="display text-xl">By category</h3>
        <ul className="mt-2 flex flex-col">
          {BUDGET_CATEGORIES.filter((c) => dash.categoryTotals[c].planned > 0).map((c) => {
            const t = dash.categoryTotals[c];
            const share = dash.plannedTotal === 0 ? 0 : Math.round((t.planned * 100) / dash.plannedTotal);
            return (
              <li key={c} data-testid={`budget-category-${c}`} className="border-t border-line py-3 first:border-t-0">
                <div className="flex items-baseline justify-between gap-4">
                  <p className="font-semibold">{CATEGORY_LABELS[c]}</p>
                  <p className="display tnum text-lg">{text.categories[c].planned}</p>
                </div>
                <p className="mt-0.5 text-sm text-ink-soft">
                  Estimated {text.categories[c].estimated} · Confirmed {text.categories[c].confirmed}
                  {dash.plannedTotal > 0 && <> · {share}% of planned</>}
                </p>
                <div aria-hidden className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-mist">
                  <div className="h-full rounded-full" style={{ width: `${share}%`, background: "var(--ink)" }} />
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Planned items ------------------------------------------------------------------------ */}
      <div className="mt-8">
        <h3 className="display text-xl">Planned costs</h3>
        {items.length === 0 ? (
          <p className="mt-2 text-ink-soft">No planned costs yet. Add the first one with the button below.</p>
        ) : (
          BUDGET_CATEGORIES.filter((c) => items.some((i) => i.category === c)).map((c) => (
            <div key={c} className="mt-4">
              <h4 className="text-base font-semibold text-ink-soft">{CATEGORY_LABELS[c]}</h4>
              <ul className="mt-1 flex flex-col">
                {items
                  .filter((i) => i.category === c)
                  .map((i) => {
                    const canChange = !readOnly && (isOrganizer || i.created_by === me.id);
                    if (editing === i.id) {
                      return (
                        <li key={i.id} data-testid="budget-item" className="border-t border-line py-4 first:border-t-0">
                          <ItemForm
                            ariaLabel={`Edit ${i.title}`}
                            members={members}
                            currency={currency}
                            initial={{
                              title: i.title,
                              category: i.category,
                              amount: formatAmountInput(i.amount_minor, currency),
                              unit: i.pricing_unit,
                              memberId: i.member_id,
                            }}
                            submitLabel="Save changes"
                            busy={busy}
                            onSubmit={(e) => void onSaveItem(e, i)}
                            onCancel={() => {
                              setError(null);
                              setEditing(null);
                            }}
                          />
                        </li>
                      );
                    }
                    const linked = i.settled_by_expense_id ? expenseById.get(i.settled_by_expense_id) : undefined;
                    const cost = itemCost(i, headcount);
                    const booking = linked ? undefined : bookedItems.get(i.id);
                    const candidates = expenses.filter((x) => x.category === i.category && !usedExpenseIds.has(x.id));
                    return (
                      <li key={i.id} data-testid="budget-item" className="border-t border-line py-4 first:border-t-0">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="display break-words text-xl">{i.title}</p>
                            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-soft">
                              {i.member_id ? (
                                <>
                                  <Avatar name={nameOf(i.member_id)} index={colorIndex(i.member_id)} size={20} decorative />
                                  <span>For {nameOf(i.member_id)}</span>
                                </>
                              ) : (
                                <span>Shared</span>
                              )}
                              <span aria-hidden>·</span>
                              <span className="tnum">
                                {fmt(i.amount_minor)} {i.pricing_unit === "per_person" ? "per person" : "per group"}
                                {!i.member_id && i.pricing_unit === "per_person" && ` × ${headcount}`}
                              </span>
                            </p>
                          </div>
                          <p className={`display tnum shrink-0 text-xl ${linked || booking ? "text-ink-soft line-through" : ""}`}>
                            <span className="sr-only">{linked ? "Not counted, replaced by an expense: " : booking ? "Not counted, replaced by a booking: " : "Counts "}</span>
                            {fmt(cost)}
                          </p>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                          <span className="chip">{i.source === "ai_estimate" ? "AI estimate from a plan" : i.source === "planner" ? "Sample estimate from a plan" : i.source === "sample" ? "Sample estimate from Explore" : "Estimate"}</span>
                          {booking && (
                            <span className="chip chip-confirmed">
                              Booked: {booking.title} ({fmt(booking.amount_minor!)})
                            </span>
                          )}
                          {linked && (
                            <span className="chip chip-confirmed">
                              Settled by expense: {linked.title} ({fmt(linked.amount_minor)})
                            </span>
                          )}
                          {canChange && (
                            <span className="ml-auto flex flex-wrap items-center gap-2">
                              {linked ? (
                                <button
                                  type="button"
                                  aria-label={`Undo ${i.title} as spent`}
                                  disabled={busy}
                                  onClick={() => void run(() => unsettleBudgetItem(i.id), "Could not undo that.")}
                                  className="btn btn-quiet btn-small"
                                >
                                  Undo
                                </button>
                              ) : (
                                settling !== i.id && (
                                  <button
                                    type="button"
                                    aria-label={`Mark ${i.title} as spent`}
                                    disabled={busy}
                                    onClick={() => {
                                      setError(null);
                                      setRemoving(null);
                                      setEditing(null);
                                      setSettling(i.id);
                                    }}
                                    className="btn btn-quiet btn-small"
                                  >
                                    Mark as spent
                                  </button>
                                )
                              )}
                              {removing !== i.id && (
                                <button
                                  type="button"
                                  aria-label={`Edit ${i.title}`}
                                  disabled={busy}
                                  onClick={() => {
                                    setError(null);
                                    setRemoving(null);
                                    setSettling(null);
                                    setEditing(i.id);
                                  }}
                                  className="btn btn-ghost btn-small"
                                >
                                  Edit
                                </button>
                              )}
                              {removeControls(i)}
                            </span>
                          )}
                        </div>
                        {settling === i.id && !linked && (
                          <form aria-label={`Link an expense to ${i.title}`} onSubmit={(e) => void onSettle(e, i)} noValidate className="mt-3 flex flex-wrap items-end gap-3">
                            {candidates.length === 0 ? (
                              <p className="text-sm text-ink-soft">
                                No unlinked {CATEGORY_LABELS[i.category].toLowerCase()} expenses yet. Add one under Expenses first.
                              </p>
                            ) : (
                              <label className="lbl min-w-[14rem]">
                                Paid by this expense
                                <select name="settleExpense" defaultValue={candidates[0].id} className="field">
                                  {candidates.map((x) => (
                                    <option key={x.id} value={x.id}>
                                      {x.title} ({fmt(x.amount_minor)})
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                            {candidates.length > 0 && (
                              <button type="submit" disabled={busy} className="btn btn-primary btn-small">
                                Link expense
                              </button>
                            )}
                            <button type="button" disabled={busy} onClick={() => setSettling(null)} className="btn btn-quiet btn-small">
                              Cancel
                            </button>
                          </form>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))
        )}

        {!readOnly && !adding && (
          <button
            type="button"
            autoFocus={addMoved}
            onClick={() => {
              setError(null);
              setAdding(true);
              setAddMoved(true);
            }}
            className="btn btn-primary mt-4"
          >
            Add a planned cost
          </button>
        )}
        {!readOnly && adding && (
          <div className="mt-8">
            <h4 className="display text-lg">Add a planned cost</h4>
            <div className="mt-3">
              <ItemForm
                key={formGen}
                autoFocus
                ariaLabel="Add planned cost"
                members={members}
                currency={currency}
                initial={{ title: "", category: "flights", amount: "", unit: "per_person", memberId: null }}
                submitLabel="Add planned cost"
                busy={busy}
                onSubmit={(e) => void onAddItem(e)}
                onCancel={() => {
                  setError(null);
                  setAdding(false);
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Private limit ------------------------------------------------------------------------ */}
      {!readOnly && (
        <div className="mt-10">
          <h3 className="display text-xl">Your comfortable limit (only you can see this)</h3>
          <form
            key={`${myLimit?.comfortable_minor ?? "none"}-${myLimit?.share ?? false}`}
            aria-label="Your comfortable limit"
            onSubmit={(e) => void onSaveLimit(e)}
            noValidate
            className="panel mt-3 flex flex-col gap-4"
          >
            <label className="lbl sm:max-w-[14rem]">
              Your comfortable amount
              <span className="relative block">
                <input
                  name="limitAmount"
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={myLimit ? formatAmountInput(myLimit.comfortable_minor, currency) : ""}
                  placeholder={currency === "JPY" ? "e.g. 100000" : "0.00"}
                  className="field tnum !pr-14"
                />
                <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm font-semibold text-ink-soft">
                  {currency}
                </span>
              </span>
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
              <input type="checkbox" name="limitShare" defaultChecked={myLimit?.share ?? false} className="size-4 accent-[var(--cobalt)]" />
              Share my amount with the group
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" disabled={busy} className="btn btn-primary">
                Save limit
              </button>
              {myLimit && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => clearMySpendLimit(trip.id), "Could not clear your limit. Please try again.")}
                  className="btn btn-quiet"
                >
                  Clear limit
                </button>
              )}
            </div>
            <p className="text-sm text-ink-soft">
              Nobody else can see this unless you tick the box. The group only sees a rough figure once enough people have added one.
            </p>
          </form>
          <div data-testid="budget-guidance" className="mt-4">
            <p>{guidanceText}</p>
            <p className="mt-1 text-sm text-ink-soft">
              This is an approximate range. Anyone who can join with the invite link could, in theory, narrow it down, so only enter a limit you are comfortable with the group roughly inferring.
            </p>
            {guidance.shared.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {guidance.shared.map((s) => (
                  <li key={s.member_id} className="flex items-center gap-2">
                    <Avatar name={nameOf(s.member_id)} index={colorIndex(s.member_id)} size={22} decorative />
                    <span>
                      <span className="font-semibold">{nameOf(s.member_id)}</span> shared a limit of{" "}
                      <span className="tnum font-semibold">{fmt(s.amount_minor)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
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

function Stat({ label, value, warn = false, plain = false }: { label: string; value: string; warn?: boolean; plain?: boolean }) {
  return (
    <div>
      <dt className="text-sm text-ink-soft">{label}</dt>
      <dd className={plain ? "mt-0.5 text-sm font-semibold text-ink-soft" : `display tnum mt-0.5 text-2xl ${warn ? "text-chili" : ""}`}>
        {warn && <span aria-hidden>▲ </span>}
        {value}
      </dd>
    </div>
  );
}

type FormProps = {
  ariaLabel: string;
  members: TripMember[];
  currency: string;
  initial: { title: string; category: BudgetCategory; amount: string; unit: PricingUnit; memberId: string | null };
  submitLabel: string;
  busy: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
};

function ItemForm({ autoFocus, ariaLabel, members, currency, initial, submitLabel, busy, onSubmit, onCancel }: FormProps) {
  return (
    <form onSubmit={onSubmit} noValidate aria-label={ariaLabel} className="panel flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
        <label className="lbl">
          What is the cost for?
          <input name="itemTitle" autoFocus={autoFocus} defaultValue={initial.title} maxLength={120} autoComplete="off" className="field" placeholder="e.g. Flights to Lisbon" />
        </label>
        <label className="lbl">
          Amount
          <span className="relative block">
            <input
              name="itemAmount"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={initial.amount}
              placeholder={currency === "JPY" ? "e.g. 30000" : "0.00"}
              className="field tnum !pr-14"
            />
            <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm font-semibold text-ink-soft">
              {currency}
            </span>
          </span>
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="lbl">
          Category
          <select name="itemCategory" defaultValue={initial.category} className="field">
            {BUDGET_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="lbl">
          Price is
          <select name="itemUnit" defaultValue={initial.unit} className="field">
            <option value="per_person">Per person</option>
            <option value="per_group">Per group</option>
          </select>
        </label>
        <label className="lbl">
          For
          <select name="itemFor" defaultValue={initial.memberId ?? "everyone"} className="field">
            <option value="everyone">Everyone</option>
            {selectable(members, [initial.memberId]).map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-sm text-ink-soft">Per person is multiplied by the group size when it is for everyone. A cost for one person counts once.</p>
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
