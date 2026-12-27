"use client";

import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Avatar, AvatarStack } from "@/components/Avatar";
import { DecideSection } from "@/components/DecideSection";
import { TripExit } from "@/components/TripExit";
import { TripSettings } from "@/components/TripSettings";
import type { TripMember } from "@/components/types";
import { claimPendingTransfer } from "@/lib/account";
import { formatFullDay, formatRange } from "@/lib/dateOverlap";
import { labelLeft, selectable } from "@/lib/members";
import { useSessionUserId } from "@/lib/sessionUser";
import { parseTab, type TripTab } from "@/lib/tripTabs";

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
  currency: string;
  budget_minor: number | null;
  budget_mode: "total" | "per_person";
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function TripHome() {
  const { id } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const tab = parseTab(searchParams.get("tab"));
  // The tab lives in the address so back, forward and shared links work. pushState keeps the page
  // (and everything loaded) in place: Next syncs it into useSearchParams without a reload.
  const selectTab = useCallback((next: TripTab) => {
    const url = new URL(window.location.href);
    if (next === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
    window.scrollTo({ top: 0 });
  }, []);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [members, setMembers] = useState<TripMember[]>([]);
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
        // Just signed in: this trip may still be on its way into the account.
        await claimPendingTransfer();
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
          .select("id, user_id, display_name, role, left_at")
          .eq("trip_id", id)
          // Same order as the split rule (created_at, then id) so shares match the database.
          .order("created_at")
          .order("id");
        if (membersError) throw membersError;
        if (!active) return;
        setTrip(t as Trip);
        setMembers(labelLeft((m ?? []) as TripMember[]));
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
    return <Loading />;
  }
  if (state === "error") {
    return (
      <main className="page flex-1 py-10">
        <p role="alert" className="alert max-w-xl">We couldn&apos;t load this trip. Check your connection and try again.</p>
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
  if (state === "denied" || !trip) {
    return (
      <main className="page flex-1 py-10">
        <div className="panel max-w-xl">
          <h1 className="display text-2xl">This trip is private</h1>
          <p className="mt-2 text-ink-soft">You are not a member of this trip. Ask the organizer for an invite link.</p>
        </div>
      </main>
    );
  }

  const isOrganizer = trip.organizer_id === userId;
  const me = members.find((m) => m.user_id === userId) ?? null;
  // Who is on the trip now. `members` keeps everyone, so old votes and expenses still have names.
  const current = selectable(members);
  const inviteUrl = `${window.location.origin}/join/${trip.invite_code}`;
  const overGroupSize = isOrganizer && trip.group_size !== null && current.length > trip.group_size;
  const dates =
    trip.start_date && trip.end_date
      ? formatRange(trip.start_date, trip.end_date)
      : trip.start_date
        ? `From ${formatFullDay(trip.start_date)}`
        : trip.end_date
          ? `Until ${formatFullDay(trip.end_date)}`
          : null;

  const aside = (
    <>
      <section className="panel">
        <h2 className="display flex items-baseline gap-2 text-xl">
          Who&apos;s in <span className="tnum text-base text-ink-soft">{current.length}</span>
        </h2>
        <ul data-testid="members" className="mt-3 flex flex-col gap-2.5">
          {members.map((m, i) => (
            <li key={m.id} className="flex items-center gap-3">
              <Avatar name={m.display_name} index={i} size={32} decorative />
              <span className={m.left_at ? "text-ink-soft" : "font-semibold"}>{m.display_name}</span>
              {m.role === "organizer" && <span className="chip">organizer</span>}
            </li>
          ))}
        </ul>
      </section>

      <section className="panel" id="invite">
        <h2 className="display text-xl">Invite friends</h2>
        <p className="mt-1 text-sm text-ink-soft">Anyone with this link can join with just a name.</p>
        <input
          readOnly
          aria-label="Invite link"
          value={inviteUrl}
          data-testid="invite-link"
          className="field mt-3 text-sm"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="button" onClick={() => shareInvite(inviteUrl, trip.name)} className="btn btn-primary mt-3 w-full">
          Share invite
        </button>
        <p role="status" className="mt-2 text-sm font-semibold text-ink-soft empty:mt-0">
          {shareNote}
        </p>
        {isOrganizer && !confirmingReset && (
          <button
            type="button"
            onClick={() => setConfirmingReset(true)}
            className="mt-1 min-h-11 text-sm font-semibold text-ink-soft underline underline-offset-2 hover:text-ink"
          >
            Reset invite link
          </button>
        )}
        {isOrganizer && confirmingReset && (
          <div className="note mt-2">
            <p className="font-semibold">Reset link? Everyone with the old link will be locked out.</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={rotate} disabled={resetting} className="btn btn-danger btn-small">
                {resetting ? "Resetting..." : "Confirm"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingReset(false)}
                disabled={resetting}
                className="btn btn-quiet btn-small"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="flex flex-wrap gap-x-6">
        {isOrganizer && <TripSettings trip={trip} onSaved={refreshTrip} />}
        {me && <TripExit trip={trip} members={members} meId={me.id} isOrganizer={isOrganizer} />}
      </div>
    </>
  );

  return (
    <main className="page flex-1 pb-24">
      {tab === "overview" ? (
        <header
          className="mb-8 mt-2 flex flex-col gap-6 rounded-[1.75rem] bg-cobalt-deep px-6 py-8 text-white sm:px-10 sm:py-10 lg:flex-row lg:items-end lg:justify-between"
          style={{ ["--ring" as string]: "var(--cobalt-deep)" }}
        >
          <div className="min-w-0">
            <h1 className="display text-[clamp(2.25rem,5.5vw,4.25rem)] leading-[0.98]" data-testid="trip-name">
              {trip.name}
            </h1>
            <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-lg text-white/85">
              {trip.destination && <span>{trip.destination}</span>}
              <span>{dates ?? "Dates not chosen yet"}</span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <AvatarStack people={current.map((m) => ({ name: m.display_name, index: members.indexOf(m) }))} size={44} />
            <span className="text-sm font-semibold text-white/85">{current.length} going</span>
          </div>
        </header>
      ) : (
        <header className="mb-4 mt-2">
          <h1 className="display text-[clamp(1.75rem,4vw,2.5rem)] leading-[1.02]" data-testid="trip-name">
            {trip.name}
          </h1>
          <p className="mt-1 text-ink-soft">
            {[trip.destination, dates ?? "Dates not chosen yet"].filter(Boolean).join(" · ")}
          </p>
        </header>
      )}

      {me && (
        <DecideSection
          trip={trip}
          members={members}
          me={me}
          isOrganizer={isOrganizer}
          onTripChanged={refreshTrip}
          tab={tab}
          onTabChange={selectTab}
          overviewTop={
            overGroupSize ? (
              <p role="status" className="note max-w-2xl">
                More people have joined than the group size you set ({trip.group_size}). Update it if the plan has changed.
              </p>
            ) : null
          }
          overviewAside={aside}
        />
      )}

      {error && (
        <p role="alert" className="alert mt-6 max-w-xl">
          {error}
        </p>
      )}
    </main>
  );
}

function Loading() {
  return (
    <main className="page flex-1 py-10 text-ink-soft" role="status">
      Loading your trip...
    </main>
  );
}

/** Keyed by person: when someone signs in or out, here or in another tab, nothing of the last one stays. */
function TripForUser() {
  const userId = useSessionUserId();
  return userId === undefined ? <Loading /> : <TripHome key={userId ?? "nobody"} />;
}

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <TripForUser />
    </Suspense>
  );
}
