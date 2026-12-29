"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ensureGuestSession } from "@/lib/session";
import { CaptchaError } from "@/lib/captcha";

type Preview = {
  name: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  joined_trip_id: string | null;
};

function JoinPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid" | "error">("loading");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data, error: rpcError } = await supabase.rpc("trip_preview", { p_code: code });
        if (rpcError) throw rpcError;
        if (!active) return;
        const row = (data as Preview[] | null)?.[0];
        if (row) {
          setPreview(row);
          setState("ready");
        } else {
          setState("invalid");
        }
      } catch (err) {
        console.error("Could not load the invite", err);
        if (active) setState("error");
      }
    })();
    return () => {
      active = false;
    };
  }, [code, reloads]);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    const displayName = name.trim();
    if (!displayName) return setError("Your name is required.");
    if (displayName.length > 40) return setError("Your name must be 40 characters or fewer.");
    setError(null);
    setBusy(true);
    try {
      await ensureGuestSession();
      const { data, error: rpcError } = await supabase.rpc("join_trip", {
        p_code: code,
        p_display_name: displayName,
      });
      if (rpcError) throw rpcError;
      router.push(`/trips/${data}`);
    } catch (err) {
      console.error("Could not join the trip", err);
      const message =
        err && typeof err === "object" && "message" in err && typeof err.message === "string" ? err.message : "";
      setError(
        err instanceof CaptchaError
          ? err.message
          : message.includes("invalid invite code")
            ? "This invite link is not valid any more. Ask the organizer for a new one."
            : "We couldn't add you to the trip. Check your connection and try again.",
      );
      setBusy(false);
    }
  }

  if (state === "loading") {
    return (
      <main className="page flex-1 py-10 text-ink-soft" role="status">
        Loading your invite...
      </main>
    );
  }
  if (state === "error") {
    return (
      <main className="page flex-1 py-10">
        <p role="alert" className="alert max-w-xl">
          We couldn&apos;t load this invite. Check your connection and try again.
        </p>
        <button
          type="button"
          onClick={() => {
            setState("loading");
            setReloads((n) => n + 1);
          }}
          className="btn btn-primary mt-4"
        >
          Retry
        </button>
      </main>
    );
  }
  if (state === "invalid" || !preview) {
    return (
      <main className="page flex-1 py-10">
        <div className="panel max-w-xl">
          <h1 className="display text-2xl">This invite has expired</h1>
          <p className="mt-2 text-ink-soft">This invite link is not valid any more. Ask the organizer for a new one.</p>
          <Link href="/trips/new" className="btn btn-quiet mt-5">
            Start a trip
          </Link>
        </div>
      </main>
    );
  }

  const dates = [preview.start_date, preview.end_date].filter(Boolean).join(" to ");

  if (preview.joined_trip_id) {
    return (
      <main className="page flex-1 pb-20">
        <div className="panel mx-auto mt-6 max-w-xl">
          <h1 className="display text-3xl">You&apos;re already in this trip</h1>
          <p className="mb-6 mt-2 text-ink-soft">
            {[preview.name, preview.destination, dates].filter(Boolean).join(" · ")}
          </p>
          <Link href={`/trips/${preview.joined_trip_id}`} className="btn btn-primary">
            Open trip
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="page flex-1 pb-20">
      <div className="mx-auto mt-4 max-w-xl">
        <p className="text-lg text-ink-soft">You are invited to</p>
        <h1 className="display mt-1 text-[clamp(2.25rem,6vw,3.75rem)] leading-[1]">{preview.name}</h1>
        <p className="mb-8 mt-3 text-lg text-ink-soft">{[preview.destination, dates].filter(Boolean).join(" · ")}</p>
        <form onSubmit={join} noValidate className="panel flex flex-col gap-5">
          <label className="lbl">
            Your name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="field"
              placeholder="e.g. Leo"
              required
              maxLength={40}
              autoComplete="nickname"
            />
          </label>
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="btn btn-primary" style={{ minHeight: "3.25rem" }}>
            {busy ? "Joining..." : "Join trip"}
          </button>
        </form>
      </div>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <main className="page flex-1 py-10 text-ink-soft" role="status">
          Loading your invite...
        </main>
      }
    >
      <JoinPage />
    </Suspense>
  );
}
