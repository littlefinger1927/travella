"use client";

import Link from "next/link";
import { useState } from "react";
import { claimPendingTransfer, deleteAccount, deletionMessage } from "@/lib/account";
import { planDeletion, type AccountDeletion } from "@/lib/deletion";
import { loadMemberships } from "@/lib/deletionApi";
import { useAccountEmail, useSessionUserId } from "@/lib/sessionUser";

/** Keyed by person: a half-confirmed deletion must not carry over to whoever is signed in next. */
export function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const userId = useSessionUserId();
  return <Panel key={userId ?? "nobody"} userId={userId} onDeleted={onDeleted} />;
}

const privacyLink = "underline underline-offset-2";

function TripList({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="font-semibold">{title}</p>
      <ul className="mt-1 list-disc pl-5">
        {lines.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

function Panel({ userId, onDeleted }: { userId: string | null | undefined; onDeleted: () => void }) {
  const email = useAccountEmail();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [plan, setPlan] = useState<AccountDeletion | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Nothing is stored for a browser with no session: only the link to the privacy page is needed.
  if (!userId)
    return (
      <p className="mt-4">
        <Link href="/privacy" className={`inline-flex min-h-11 items-center text-ink-soft ${privacyLink}`}>
          Privacy
        </Link>
      </p>
    );

  async function readPlan(): Promise<AccountDeletion> {
    // Trips still on their way into this account would be deleted too, so they are listed too.
    if ((await claimPendingTransfer()) === "failed") throw new Error("Earlier trips have not moved in yet");
    return planDeletion(await loadMemberships(userId!), userId!);
  }

  /** Say what will go before asking to confirm. With no list there is nothing to confirm. */
  async function start() {
    setOpen(true);
    setTyped("");
    setPlan(null);
    setError(null);
    try {
      setPlan(await readPlan());
    } catch (err) {
      console.error("Could not work out what would be deleted", err);
      setError("We couldn't list what would be deleted, so nothing can be deleted yet. Check your connection, then cancel and try again.");
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      // Others may have left or joined since the list was made, which changes what gets deleted.
      let fresh: AccountDeletion;
      try {
        fresh = await readPlan();
      } catch (err) {
        console.error("Could not check what would be deleted", err);
        return setError("We couldn't check your trips again, so nothing was deleted. Check your connection and try again.");
      }
      if (JSON.stringify(fresh) !== JSON.stringify(plan)) {
        setPlan(fresh);
        setTyped("");
        return setError("Your trips changed since this list was made. Nothing was deleted. Check the list and confirm again.");
      }
      await deleteAccount();
      setOpen(false);
      onDeleted();
    } catch (err) {
      console.error("Could not delete the account", err);
      setError(deletionMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt-6">
      <h2 className="display text-xl">Delete my data</h2>
      <p className="mt-1 text-ink-soft">
        Removes you from every trip.{" "}
        <Link href="/privacy" className={privacyLink}>
          What we store
        </Link>
      </p>
      {!open ? (
        <button type="button" onClick={() => void start()} className="btn btn-quiet mt-3">
          Delete my data
        </button>
      ) : (
        <div className="mt-3 break-words">
          {!plan && !error && (
            <p role="status" className="text-ink-soft">
              Checking your trips...
            </p>
          )}
          {plan && (
            <div data-testid="deletion-plan">
              <p className="font-semibold">This cannot be undone.</p>
              <p className="mt-2">
                {email ? `Your account (${email}) and its sign-in are deleted.` : "This browser's guest session is deleted."} You lose
                access to every trip. Your votes, free days and spending limits are removed, and your name in each trip becomes “Former
                member”, including trips you had left.
              </p>
              <TripList title="Deleted for everyone, with everything in them:" lines={plan.deleted} />
              <TripList title="Passed to a new organizer:" lines={plan.passed.map((p) => `${p.trip} → ${p.to}`)} />
              <TripList title="You are removed, and the trip goes on:" lines={plan.left} />
              <p className="mt-3">
                In trips that go on, expenses, payments, ideas, itinerary and budget items stay. Notes and other text written in a trip
                may still contain your name.
              </p>
            </div>
          )}
          {plan && (
            <label className="lbl mt-3">
              Type &quot;delete&quot; to confirm
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="off" className="field" />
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
              disabled={busy || !plan || typed.trim().toLowerCase() !== "delete"}
              onClick={() => void confirm()}
              className="btn btn-danger"
            >
              Delete for good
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
