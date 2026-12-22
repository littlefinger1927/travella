"use client";

import { useParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { DecideSection } from "@/components/DecideSection";

type Trip = {
  id: string;
  name: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  invite_code: string;
  organizer_id: string;
  group_size: number | null;
  status: "planning" | "locked" | "completed" | "cancelled";
};
type Member = { id: string; user_id: string; display_name: string; role: "organizer" | "member" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function TripHome() {
  const { id } = useParams<{ id: string }>();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "denied" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const refreshTrip = useCallback(() => setReloads((n) => n + 1), []);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const shareTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set once the trip has loaded, so a later failed background reload keeps the page.
  const loadedOnce = useRef(false);

  useEffect(() => {
    return () => {
      if (shareTimer.current) clearTimeout(shareTimer.current);
    };
  }, []);

  function flashShareNote(text: string) {
    setShareNote(text);
    if (shareTimer.current) clearTimeout(shareTimer.current);
    shareTimer.current = setTimeout(() => setShareNote(null), 4000);
  }

  async function shareInvite(inviteUrl: string, tripName: string) {
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: tripName, url: inviteUrl });
        return;
      }
      await navigator.clipboard.writeText(inviteUrl);
      flashShareNote("Link copied");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      flashShareNote("Could not copy, select the link and copy it");
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (!UUID.test(id)) {
          setState("denied");
          return;
        }
        const { data: sessionData } = await supabase.auth.getSession();
        const uid = sessionData.session?.user.id ?? null;
        if (!uid) {
          // No session means no membership: nothing to query, and no throwaway account.
          setState("denied");
          return;
        }
        const { data: t, error: tripError } = await supabase
          .from("trips")
          .select("*")
          .eq("id", id)
          .maybeSingle();
        if (tripError) throw tripError;
        if (!active) return;
        setUserId(uid);
        if (!t) {
          setState("denied");
          return;
        }
        const { data: m, error: membersError } = await supabase
          .from("members")
          .select("id, user_id, display_name, role")
          .eq("trip_id", id)
          .order("created_at");
        if (membersError) throw membersError;
        if (!active) return;
        setTrip(t as Trip);
        setMembers((m ?? []) as Member[]);
        loadedOnce.current = true;
        setState("ready");
      } catch (err) {
        if (!active) return;
        console.error("Could not load the trip", err);
        // A failed refresh must not replace a trip that is already on screen.
        if (!loadedOnce.current) setState("error");
      }
    })();
    return () => {
      active = false;
    };
  }, [id, reloads]);

  async function rotate() {
    setError(null);
    setResetting(true);
    try {
      const { error: rpcError } = await supabase.rpc("rotate_invite_code", { p_trip: id });
      if (rpcError) throw rpcError;
      setConfirmingReset(false);
      setReloads((n) => n + 1);
    } catch (err) {
      console.error("Could not reset the invite link", err);
      setError("Could not reset the invite link. Please try again.");
    } finally {
      setResetting(false);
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
        <p role="alert">We couldn&apos;t load this trip. Check your connection and try again.</p>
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
  if (state === "denied" || !trip) {
    return (
      <main className="p-6">
        <p>You are not a member of this trip. Ask the organizer for an invite link.</p>
      </main>
    );
  }

  const isOrganizer = trip.organizer_id === userId;
  const me = members.find((m) => m.user_id === userId) ?? null;
  const inviteUrl = `${window.location.origin}/join/${trip.invite_code}`;
  const overGroupSize = isOrganizer && trip.group_size !== null && members.length > trip.group_size;
  const dates = [trip.start_date, trip.end_date].filter(Boolean).join(" to ");

  return (
    <main className="mx-auto max-w-2xl p-6">
      <h1 className="text-2xl font-semibold" data-testid="trip-name">{trip.name}</h1>
      <p className="text-neutral-600">
        {[trip.destination, dates].filter(Boolean).join(" · ")}
      </p>

      {overGroupSize && (
        <p role="status" className="mt-4 rounded-md border border-neutral-300 bg-neutral-50 p-3 text-sm">
          More people have joined than the group size you set ({trip.group_size}). Update it if the plan has changed.
        </p>
      )}

      <section className="mt-6">
        <h2 className="mb-2 font-medium">Invite friends</h2>
        <div className="flex gap-2">
          <input
            readOnly
            aria-label="Invite link"
            value={inviteUrl}
            data-testid="invite-link"
            className="min-w-0 flex-1 rounded-md border border-neutral-300 px-3 py-2"
            onFocus={(e) => e.currentTarget.select()}
          />
          <button
            type="button"
            onClick={() => shareInvite(inviteUrl, trip.name)}
            className="min-h-11 shrink-0 rounded-md bg-black px-4 text-white"
          >
            Share invite
          </button>
        </div>
        <p role="status" className="mt-2 min-h-5 text-sm text-neutral-700">
          {shareNote}
        </p>
        {isOrganizer && !confirmingReset && (
          <button
            type="button"
            onClick={() => setConfirmingReset(true)}
            className="mt-2 min-h-11 text-sm underline"
          >
            Reset invite link
          </button>
        )}
        {isOrganizer && confirmingReset && (
          <div className="mt-2 rounded-md border border-neutral-300 p-3">
            <p>Reset link? Everyone with the old link will be locked out.</p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={rotate}
                disabled={resetting}
                className="min-h-11 rounded-md bg-black px-4 text-white disabled:opacity-50"
              >
                {resetting ? "Resetting..." : "Confirm"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingReset(false)}
                disabled={resetting}
                className="min-h-11 rounded-md border border-neutral-300 px-4 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="mt-6">
        <h2 className="mb-2 font-medium">Who is in ({members.length})</h2>
        <ul data-testid="members">
          {members.map((m) => (
            <li key={m.id}>
              {m.display_name}
              {m.role === "organizer" && <span className="text-neutral-500"> (organizer)</span>}
            </li>
          ))}
        </ul>
      </section>

      {me && (
        <DecideSection
          trip={trip}
          members={members}
          me={me}
          isOrganizer={isOrganizer}
          onTripChanged={refreshTrip}
        />
      )}

      {error && <p role="alert" className="mt-4 text-red-700">{error}</p>}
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
      <TripHome />
    </Suspense>
  );
}
