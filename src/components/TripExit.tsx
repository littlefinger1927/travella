"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { TripMember } from "@/components/types";
import { tripContents, type TripCounts } from "@/lib/deletion";
import { loadTripCounts } from "@/lib/deletionApi";
import { loadMoney } from "@/lib/expensesApi";
import { leaveNote } from "@/lib/leaveNote";
import { selectable } from "@/lib/members";
import { computeBalances } from "@/lib/money";
import { supabase } from "@/lib/supabase";

type Props = {
  trip: { id: string; name: string; currency: string };
  members: TripMember[];
  meId: string;
  isOrganizer: boolean;
};

/** What is looked up once the confirmation opens. `null` until it is there. */
type Checked = { balance: string | null; counts: TripCounts | null };

const listNames = new Intl.ListFormat("en", { type: "conjunction" });

export function TripExit({ trip, members, meId, isOrganizer }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = selectable(members).filter((m) => m.id !== meId).map((m) => m.display_name);

  async function start() {
    setOpen(true);
    setError(null);
    setTyped("");
    setChecked(null);
    try {
      if (isOrganizer) return setChecked({ balance: null, counts: await loadTripCounts(trip.id) });
      const money = await loadMoney(trip.id);
      const mine = computeBalances(members, money.expenses, money.settlements).get(meId) ?? 0;
      setChecked({ balance: leaveNote(mine, trip.currency), counts: null });
    } catch (err) {
      console.error("Could not look the trip up", err);
      setChecked({ balance: isOrganizer ? null : "We couldn't check whether anything is still unsettled.", counts: null });
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc(isOrganizer ? "delete_trip" : "leave_trip", { p_trip: trip.id });
    setBusy(false);
    if (rpcError) {
      console.error("Could not leave or delete the trip", rpcError);
      return setError("That didn't work. Please try again.");
    }
    // Next.js may keep this page for a while: it must not come back with the confirmation open.
    setOpen(false);
    router.replace("/trips");
  }

  const label = isOrganizer ? "Delete trip" : "Leave trip";
  return (
    <section className={open ? "panel basis-full" : undefined}>
      {open && <h2 className="display text-xl">{label}</h2>}
      {!open ? (
        <button type="button" onClick={() => void start()} className="min-h-11 text-sm font-semibold text-ink-soft underline underline-offset-2 hover:text-ink">
          {label}
        </button>
      ) : (
        <div className="mt-3 break-words">
          {isOrganizer ? (
            <>
              <p className="font-semibold">
                This deletes “{trip.name}” for {listNames.format(["you", ...others])}. It cannot be undone.
              </p>
              {checked && (
                <ul data-testid="trip-contents" className="mt-2 list-disc pl-5">
                  {tripContents(checked.counts).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p>
              Your votes, free days and spending limit are removed. Expenses, payments, planned costs, itinerary items and suggestions stay,
              with your name marked “(left)”. You can rejoin with the invite link.
            </p>
          )}
          {!checked && (
            <p role="status" className="mt-3 text-ink-soft">
              Checking the trip...
            </p>
          )}
          {checked?.balance && (
            <p role="status" className="note mt-3">
              {checked.balance}
            </p>
          )}
          {isOrganizer && (
            <label className="lbl mt-3">
              Type the trip name to confirm
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="field" />
            </label>
          )}
          {error && (
            <p role="alert" className="alert mt-3">
              {error}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !checked || (isOrganizer && typed.trim() !== trip.name.trim())}
              onClick={() => void confirm()}
              className="btn btn-danger"
            >
              {isOrganizer ? "Delete for everyone" : "Yes, leave"}
            </button>
            <button type="button" disabled={busy} onClick={() => setOpen(false)} className="btn btn-quiet">
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
