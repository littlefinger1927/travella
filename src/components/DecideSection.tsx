"use client";

import { useCallback, useEffect, useState } from "react";
import { loadDecideData, type DecideData } from "@/lib/decide";
import { useRealtimeRefresh } from "@/lib/realtime";
import { DatesCard } from "./DatesCard";
import { PlacesCard } from "./PlacesCard";
import type { TripMember, TripSummary } from "./types";

const TABLES = [
  "trips",
  "members",
  "date_polls",
  "date_availability",
  "date_options",
  "date_option_votes",
  "proposals",
  "proposal_votes",
] as const;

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

  const reload = useCallback(async () => {
    try {
      setData(await loadDecideData(trip.id));
      setFailed(false);
    } catch (err) {
      console.error("Could not load the polls", err);
      setFailed(true);
    }
  }, [trip.id]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const next = await loadDecideData(trip.id);
        if (!active) return;
        setData(next);
        setFailed(false);
      } catch (err) {
        if (!active) return;
        console.error("Could not load the polls", err);
        setFailed(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [trip.id]);

  const onRealtime = useCallback(() => {
    void reload();
    onTripChanged();
  }, [reload, onTripChanged]);
  useRealtimeRefresh(`decide-${trip.id}`, TABLES, onRealtime);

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
