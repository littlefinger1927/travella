"use client";

import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ensureGuestSession, messageOf } from "@/lib/session";

type Preview = { name: string; destination: string; start_date: string | null; end_date: string | null };

function JoinPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid">("loading");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      } catch {
        if (active) setState("invalid");
      }
    })();
    return () => {
      active = false;
    };
  }, [code]);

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
      setError(messageOf(err, "Could not join the trip."));
      setBusy(false);
    }
  }

  if (state === "loading") return <main className="p-6">Loading...</main>;
  if (state === "invalid" || !preview) {
    return (
      <main className="p-6">
        <p>This invite link is not valid any more. Ask the organizer for a new one.</p>
      </main>
    );
  }

  const dates = [preview.start_date, preview.end_date].filter(Boolean).join(" to ");

  return (
    <main className="mx-auto max-w-xl p-6">
      <p className="text-neutral-600">You are invited to</p>
      <h1 className="text-2xl font-semibold">{preview.name}</h1>
      <p className="mb-6 text-neutral-600">
        {[preview.destination, dates].filter(Boolean).join(" · ")}
      </p>
      <form onSubmit={join} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          Your name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-md border border-neutral-300 px-3 py-2"
            placeholder="Leo"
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
    <Suspense fallback={<main className="p-6">Loading...</main>}>
      <JoinPage />
    </Suspense>
  );
}
