// src/app/account/page.tsx
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAccountEmail } from "@/components/useAccountEmail";
import { accountMessage, claimPendingTransfer, confirmCode, isEmail, requestCode, signOut, type CodeFlow, type TransferResult } from "@/lib/account";

const TRANSFER_NOTE: Record<TransferResult, string | null> = {
  none: null,
  moved: "The trips from this browser are now in your account.",
  expired: "This browser's earlier trips were already moved, or the transfer ran out of time. Check My Trips, and open an invite link to rejoin any that are missing.",
  failed: "Your earlier trips haven't moved over yet.",
};

export default function AccountPage() {
  const account = useAccountEmail();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [flow, setFlow] = useState<CodeFlow | null>(null);
  const [transfer, setTransfer] = useState<TransferResult>("none");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  function send(e: React.FormEvent) {
    e.preventDefault();
    if (!isEmail(email)) return setError("Enter a valid email address.");
    void run(async () => {
      setFlow(await requestCode(email));
      setCode("");
    });
  }

  function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code from the email.");
    void run(async () => {
      setTransfer(await confirmCode(flow!, email, code));
      setFlow(null);
      setCode("");
    });
  }

  const note = TRANSFER_NOTE[transfer];
  // Signing in happens before the old trips finish moving. Stay on the code step until both are done,
  // so nobody leaves the page halfway.
  const signedIn = flow === null ? account : account === undefined ? undefined : null;

  return (
    <main className="page flex-1 pb-20">
      <div className="mx-auto mt-4 max-w-xl">
        <h1 className="display text-4xl">{signedIn ? "Your account" : "Sign in"}</h1>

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
              <button type="button" disabled={busy} onClick={() => void run(async () => setTransfer(await claimPendingTransfer()))} className="btn btn-quiet mt-3">
                Try again
              </button>
            )}
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/trips" className="btn btn-primary">
                My Trips
              </Link>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await signOut();
                    setTransfer("none");
                  })
                }
                className="btn btn-quiet"
              >
                Sign out
              </button>
            </div>
          </div>
        ) : flow === null ? (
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
            <p className="break-words text-ink-soft">We sent a code to {email.trim()}.</p>
            <label className="mt-4 block font-semibold" htmlFor="code">
              6-digit code
            </label>
            <input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} className="field mt-1 w-full" />
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="submit" disabled={busy} className="btn btn-primary">
                Sign in
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setFlow(null);
                  setError(null);
                }}
                className="btn btn-quiet"
              >
                Use another email or resend
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
