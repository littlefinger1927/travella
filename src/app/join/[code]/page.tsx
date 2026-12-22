"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ensureGuestSession } from "@/lib/session";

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
        err && typeof err === "object" && "message" in err && typeof err.message === "string"
          ? err.message
          : "";
      setError(
        message.includes("invalid invite code")
          ? "This invite link is not valid any more. Ask the organizer for a new one."
          : "We couldn't add you to the trip. Check your connection and try again.",
      );
      setBusy(false);
    }
  }

  if (state === "loading") {
    return (
      <main className="p-6" role="status">
        Loading...
      </main>
    );
  }
  if (state === "error") {
    return (
      <main className="p-6">
        <p role="alert">We couldn&apos;t load this invite. Check your connection and try again.</p>
        <button
          type="button"
          onClick={() => {
            setState("loading");
            setReloads((n) => n + 1);
          }}
          className="mt-3 min-h-11 rounded-md bg-black px-5 text-white"
        >
          Retry
        </button>
      </main>
    );
  }
  if (state === "invalid" || !preview) {
    return (
      <main className="p-6">
        <p>This invite link is not valid any more. Ask the organizer for a new one.</p>
      </main>
    );
  }

  const dates = [preview.start_date, preview.end_date].filter(Boolean).join(" to ");

  if (preview.joined_trip_id) {
    return (
      <main className="mx-auto max-w-xl p-6">
        <h1 className="text-2xl font-semibold">You&apos;re already in this trip</h1>
        <p className="mb-6 text-neutral-600">
          {[preview.name, preview.destination, dates].filter(Boolean).join(" · ")}
        </p>
        <Link
          href={`/trips/${preview.joined_trip_id}`}
          className="inline-flex min-h-11 items-center rounded-md bg-black px-5 text-white"
        >
          Open trip
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-xl p-6">
      <p className="text-neutral-600">You are invited to</p>
      <h1 className="text-2xl font-semibold">{preview.name}</h1>
      <p className="mb-6 text-neutral-600">
        {[preview.destination, dates].filter(Boolean).join(" · ")}
      </p>
      <form onSubmit={join} noValidate className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          Your name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-md border border-neutral-300 px-3 py-2"
            placeholder="Leo"
            required
            maxLength={40}
            autoComplete="nickname"
          />
        </label>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-black px-5 py-3 text-white disabled:opacity-50"
        >
          {busy ? "Joining..." : "Join trip"}
        </button>
      </form>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <main className="p-6" role="status">
          Loading...
        </main>
      }
    >
      <JoinPage />
    </Suspense>
  );
}
