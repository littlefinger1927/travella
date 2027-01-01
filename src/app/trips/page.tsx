"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PHOTO_FOCUS } from "@/components/planner/PlanPhoto";
import { destinationPhoto } from "@/lib/photos";
import { destinationIdFor } from "@/lib/tripHeader";
import { EmptySuitcase } from "@/components/figures/EmptySuitcase";
import { loadMyTrips, type MyTripsResult } from "@/lib/myTripsApi";
import { MY_TRIPS_LIMIT, STATUS_TEXT, tripDatesText } from "@/lib/myTrips";
import { claimPendingTransfer } from "@/lib/account";
import { emailSignIn } from "@/lib/features";
import { useAccountEmail, useSessionUserId } from "@/lib/sessionUser";

/** Keyed by person: when someone signs in or out, here or in another tab, the list starts again. */
export default function MyTripsPage() {
  const userId = useSessionUserId();
  return <MyTrips key={userId ?? "nobody"} ready={userId !== undefined} />;
}

function MyTrips({ ready }: { ready: boolean }) {
  const [result, setResult] = useState<MyTripsResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const account = useAccountEmail();
  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    claimPendingTransfer()
      .then((transfer) => {
        if (active) setPending(transfer === "failed");
        return loadMyTrips();
      })
      .then((r) => {
        if (active) setResult(r);
      })
      .catch((err) => {
        if (!active) return;
        console.error("Could not load your trips", err);
        setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attempt, ready]);

  return (
    <main className="page flex-1 pb-20">
      <div className="mt-2 flex max-w-3xl flex-wrap items-center justify-between gap-4">
        <h1 className="display text-[clamp(2.25rem,5vw,3.75rem)] leading-[1]">My Trips</h1>
        {!!result?.trips.length && (
          <Link href="/trips/new" className="btn btn-primary">
            Start a trip
          </Link>
        )}
      </div>
      <p className="mt-3 max-w-[34rem] text-ink-soft">
        {account ? "The trips in your account." : "The trips you are part of on this browser."}
      </p>
      {pending && (
        <p className="note mt-4 max-w-[34rem]" role="status">
          Some earlier trips haven&apos;t moved into your account yet.{" "}
          <button type="button" onClick={retry} className="-my-3 py-3 underline">
            Try again
          </button>
        </p>
      )}

      {failed ? (
        <div className="mt-8 max-w-xl">
          <p role="alert" className="alert">We couldn&apos;t load your trips. Check your connection and try again.</p>
          <button type="button" onClick={retry} className="btn btn-primary mt-4">
            Retry
          </button>
        </div>
      ) : !result ? (
        <p className="mt-8 text-ink-soft" role="status">
          Loading your trips...
        </p>
      ) : result.trips.length === 0 ? (
        <div className="panel mt-8 max-w-xl" data-testid="my-trips-empty">
          <EmptySuitcase className="mx-auto mb-2 w-full max-w-xs" />
          <h2 className="display text-2xl">No trips yet</h2>
          <p className="mt-2 text-ink-soft">
            Trips you start or join show up here.{!account && " They are saved in this browser only."}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/plan" className="btn btn-primary">
              Plan a trip
            </Link>
            <Link href="/trips/new" className="btn btn-quiet">
              Start a trip
            </Link>
          </div>
        </div>
      ) : (
        <>
          <ul className="mt-8 flex max-w-3xl flex-col gap-3" data-testid="my-trips-list">
            {result.trips.map((t) => (
              <li key={t.id}>
                <Link
                  href={`/trips/${t.id}`}
                  data-testid="my-trip"
                  className="panel block overflow-hidden no-underline transition-colors hover:border-[var(--line-strong)]"
                >
                  <TripPhoto destination={t.destination} />
                  <span className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                    <span className="display text-xl">{t.name}</span>
                    <span className="chip">{STATUS_TEXT[t.status]}</span>
                  </span>
                  <span className="mt-1 block text-ink-soft">
                    {t.destination ? `${t.destination} · ` : ""}
                    {tripDatesText(t)}
                  </span>
                  <span className="tnum mt-1 block text-sm text-ink-soft">
                    {t.memberCount} {t.memberCount === 1 ? "person" : "people"} · You are {t.role === "organizer" ? "the organizer" : "a member"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {result.truncated && (
            <p className="note mt-4 max-w-3xl">Showing your {MY_TRIPS_LIMIT} most recent trips.</p>
          )}
        </>
      )}

      {account === null && (
        <p className="mt-10 max-w-[34rem] text-sm text-ink-soft">
          Your trips are tied to this browser.
          {emailSignIn && (
            <>
              {" "}
              <Link href="/account" className="py-3.5 underline">
                Sign in
              </Link>{" "}
              to keep them if you clear it or switch devices.
            </>
          )}
        </p>
      )}
    </main>
  );
}

function TripPhoto({ destination }: { destination: string | null }) {
  const id = destinationIdFor(destination ?? "");
  const photo = destinationPhoto(id);
  if (!photo) return null;
  return (
    <span className="relative -mx-5 -mt-5 mb-4 block aspect-[16/9] bg-mist sm:aspect-[21/9]">
      <Image
        src={photo.src}
        alt=""
        fill
        sizes="(min-width: 800px) 768px, 100vw"
        className="object-cover"
        style={{ objectPosition: PHOTO_FOCUS[id!] ?? "50% 50%" }}
      />
    </span>
  );
}
