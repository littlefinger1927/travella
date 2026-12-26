// src/app/account/page.tsx
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DeleteAccount } from "@/components/DeleteAccount";
import { useAccountEmail } from "@/lib/sessionUser";
import { accountMessage, claimPendingTransfer, confirmCode, isEmail, requestCode, signOut, type TransferResult } from "@/lib/account";
import { setCodeStep, useCodeStep } from "@/lib/codeStep";
import { emailSignIn } from "@/lib/features";

const TRANSFER_NOTE: Record<TransferResult, string | null> = {
  none: null,
  // Not "the trips": a trip the guest had left moves too, and is not listed anywhere.
  moved: "Anything from this browser's trips is now in your account.",
  expired: "This browser's earlier trips were already moved, or the transfer ran out of time. Check My Trips, and open an invite link to rejoin any that are missing.",
  failed: "Your earlier trips haven't moved over yet.",
};

export default function AccountPage() {
  const account = useAccountEmail();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const step = useCodeStep();
  const [confirming, setConfirming] = useState(false);
  const [resent, setResent] = useState(false);
  const [askAbandon, setAskAbandon] = useState(false);
  const [transfer, setTransfer] = useState<TransferResult>("none");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState(false);

  // Already signed in when the page opens: finish a move that failed before a reload.
  useEffect(() => {
    let active = true;
    claimPendingTransfer()
      .then((result) => {
        if (active && result !== "none") setTransfer(result);
      })
      .catch((err) => console.error("Could not move earlier trips", err));
    return () => {
      active = false;
    };
  }, []);

  // Signed in some other way, such as in another tab: the code is no longer needed.
  useEffect(() => {
    if (account && !confirming) setCodeStep(null);
  }, [account, confirming]);

  async function run(work: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (err) {
      console.error("Account action failed", err);
      setError(accountMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /** Send a code. If that fails while a code step is showing, the step stays: the last code may still work. */
  async function request(address: string) {
    const flow = await requestCode(address);
    setCodeStep(flow === "signed-in" ? null : { flow, email: address });
    setCode("");
  }

  function send(e: React.FormEvent) {
    e.preventDefault();
    if (!isEmail(email)) return setError("Enter a valid email address.");
    setResent(false);
    setDeleted(false);
    void run(() => request(email.trim()));
  }

  function resend() {
    setResent(false);
    void run(async () => {
      await request(step!.email);
      setResent(true);
    });
  }

  function changeEmail() {
    setCodeStep(null);
    setCode("");
    setError(null);
  }

  function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code from the email.");
    setResent(false);
    void run(async () => {
      setConfirming(true);
      try {
        setTransfer(await confirmCode(step!.flow, step!.email, code));
        setAskAbandon(false);
        setCodeStep(null);
        setCode("");
      } finally {
        setConfirming(false);
      }
    });
  }

  function leave(abandonTrips: boolean) {
    void run(async () => {
      if ((await signOut(abandonTrips)) === "trips-waiting") {
        setTransfer("failed");
        setAskAbandon(true);
        return;
      }
      setTransfer("none");
      setAskAbandon(false);
    });
  }

  function retryMove() {
    void run(async () => {
      setTransfer(await claimPendingTransfer());
      setAskAbandon(false);
    });
  }

  const note = TRANSFER_NOTE[transfer];
  // Signing in happens before the old trips finish moving. Stay on the code step until both are done,
  // so nobody leaves the page halfway.
  const signedIn = confirming ? null : account;

  return (
    <main className="page flex-1 pb-20">
      <div className="mx-auto mt-4 max-w-xl">
        <h1 className="display text-4xl">{signedIn ? "Your account" : emailSignIn ? "Sign in" : "Your data"}</h1>

        {deleted && (
          <p role="status" className="note mt-4">
            Your data has been deleted.
          </p>
        )}

        {error && (
          <p role="alert" className="alert mt-4">
            {error}
          </p>
        )}

        {signedIn === undefined ? (
          <p role="status" className="mt-6 text-ink-soft">
            Loading...
          </p>
        ) : signedIn ? (
          <div className="panel mt-6">
            <p className="text-ink-soft">Signed in as</p>
            <p className="break-all text-lg font-semibold" data-testid="account-email">
              {signedIn}
            </p>
            {note && (
              <p role="status" className="note mt-3">
                {note}
              </p>
            )}
            {transfer === "failed" && (
              <button type="button" disabled={busy} onClick={retryMove} className="btn btn-quiet mt-3">
                Try again
              </button>
            )}
            {askAbandon ? (
              <div role="alert" className="note mt-5">
                <p className="font-semibold">
                  Some trips from before you signed in still haven&apos;t moved into your account. If you sign out now, those trips will be lost.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={() => leave(true)} className="btn btn-danger btn-small">
                    Sign out anyway
                  </button>
                  <button type="button" disabled={busy} onClick={() => setAskAbandon(false)} className="btn btn-quiet btn-small">
                    Stay signed in
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex flex-wrap gap-3">
                <Link href="/trips" className="btn btn-primary">
                  My Trips
                </Link>
                <button type="button" disabled={busy} onClick={() => leave(false)} className="btn btn-quiet">
                  Sign out
                </button>
              </div>
            )}
          </div>
        ) : !emailSignIn ? (
          <p className="panel mt-6 text-ink-soft">
            Signing in by email isn&apos;t available yet. Your trips are tied to this browser, so keep using this one.
          </p>
        ) : step === null ? (
          <form onSubmit={send} noValidate className="panel mt-6">
            <p className="text-ink-soft">
              Signing in is optional. It keeps your trips if you clear this browser or switch devices. We email you a code; there is no password.
            </p>
            <label className="mt-4 block font-semibold" htmlFor="email">
              Email
            </label>
            <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="field mt-1 w-full" />
            <button type="submit" disabled={busy} className="btn btn-primary mt-4">
              Send code
            </button>
          </form>
        ) : (
          <form onSubmit={confirm} noValidate className="panel mt-6">
            <p className="break-words text-ink-soft">We sent a code to {step.email}.</p>
            <label className="mt-4 block font-semibold" htmlFor="code">
              6-digit code
            </label>
            <input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} className="field mt-1 w-full" />
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="submit" disabled={busy} className="btn btn-primary">
                Sign in
              </button>
              <button type="button" disabled={busy} onClick={resend} className="btn btn-quiet">
                Resend code
              </button>
              <button type="button" disabled={busy} onClick={changeEmail} className="btn btn-quiet">
                Use another email
              </button>
            </div>
            <p role="status" className="mt-3 min-h-5 text-sm font-semibold text-ink-soft">
              {resent && "We sent a new code. Use the newest one."}
            </p>
          </form>
        )}

        <DeleteAccount
          onDeleted={() => {
            setDeleted(true);
            setCodeStep(null);
            setTransfer("none");
            setAskAbandon(false);
            setError(null);
            setEmail("");
            setCode("");
          }}
        />
      </div>
    </main>
  );
}
