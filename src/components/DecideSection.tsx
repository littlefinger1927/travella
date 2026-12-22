"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadDecideData, type DecideData } from "@/lib/decide";
import { useTripRealtime } from "@/lib/realtime";
import { DatesCard } from "./DatesCard";
import { PlacesCard } from "./PlacesCard";
import type { TripMember, TripSummary } from "./types";

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  /** Ask the trip page to reload the trip and member list. */
  onTripChanged: () => void;
};

export function DecideSection({ trip, members, me, isOrganizer, onTripChanged }: Props) {
  const [data, setData] = useState<DecideData | null>(null);
  const [failed, setFailed] = useState(false);
  const tripId = trip.id;

  // Only the most recent request may update the screen; older responses are dropped.
  const requestCounter = useRef(0);
  const latestRequest = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const dataRef = useRef<DecideData | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback((): Promise<void> => {
    const id = ++requestCounter.current;
    const request = (async () => {
      try {
        const next = await loadDecideData(tripId);
        if (!mounted.current || id !== requestCounter.current) return;
        dataRef.current = next;
        setData(next);
        setFailed(false);
      } catch (err) {
        if (!mounted.current || id !== requestCounter.current) return;
        console.error("Could not load the polls", err);
        // Keep whatever is already on screen; only the inline notice changes.
        setFailed(true);
      }
    })();
    latestRequest.current = request;
    // A superseded caller still waits for the newest data to land.
    return request.then(() => (latestRequest.current !== request ? latestRequest.current ?? undefined : undefined));
  }, [tripId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useTripRealtime(tripId, {
    onTripChanged,
    onDataChanged: reload,
    knowsRow: (id) => dataRef.current?.rowIds.has(id) ?? false,
  });

  if (failed && !data) {
    return (
      <section className="mt-6">
        <p role="alert">We couldn&apos;t load the polls. Check your connection and try again.</p>
        <button
          type="button"
          onClick={() => void reload()}
          className="mt-2 min-h-11 rounded-md bg-black px-5 text-white"
        >
          Retry
        </button>
      </section>
    );
  }
  if (!data) {
    return (
      <p className="mt-6" role="status">
        Loading polls...
      </p>
    );
  }

  return (
    <div className="mt-6 flex flex-col gap-4">
      <h2 className="sr-only">Decide together</h2>
      {failed && (
        <p role="alert" className="rounded-md border border-neutral-300 bg-neutral-50 p-3 text-sm">
          Could not refresh the latest changes. What you see may be out of date.{" "}
          <button type="button" onClick={() => void reload()} className="underline">
            Try again
          </button>
        </p>
      )}
      <DatesCard
        trip={trip}
        members={members}
        me={me}
        isOrganizer={isOrganizer}
        data={data}
        onChanged={reload}
        onTripChanged={onTripChanged}
      />
      <PlacesCard
        trip={trip}
        members={members}
        me={me}
        isOrganizer={isOrganizer}
        data={data}
        onChanged={reload}
      />
    </div>
  );
}
