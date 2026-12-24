"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadDecideData, type DecideData } from "@/lib/decide";
import { useTripRealtime } from "@/lib/realtime";
import type { ItineraryItem } from "@/lib/itinerary";
import { loadItinerary } from "@/lib/itineraryApi";
import { loadMoney, type MoneyData } from "@/lib/expensesApi";
import { loadBudget, EMPTY_BUDGET, type BudgetData } from "@/lib/budgetApi";
import { loadPlans, EMPTY_PLANS, type PlansData } from "@/lib/plannerApi";
import { BudgetCard } from "./BudgetCard";
import { PlansCard } from "./PlansCard";
import { ExpensesCard } from "./ExpensesCard";
import { ItineraryCard, type ItineraryPrefill } from "./ItineraryCard";
import { DatesCard } from "./DatesCard";
import { PlacesCard } from "./PlacesCard";
import { DecisionRoom } from "./DecisionRoom";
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
  const [items, setItems] = useState<ItineraryItem[]>([]);
  const [money, setMoney] = useState<MoneyData>({ expenses: [], settlements: [] });
  const [budget, setBudget] = useState<BudgetData>(EMPTY_BUDGET);
  const [plans, setPlans] = useState<PlansData>(EMPTY_PLANS);
  const [prefill, setPrefill] = useState<ItineraryPrefill | null>(null);
  const [failed, setFailed] = useState(false);
  const tripId = trip.id;
  const meId = me.id;
  // The itinerary only exists once the dates are locked; before that nothing is loaded.
  const itineraryOpen = trip.status === "locked" && !!trip.start_date && !!trip.end_date;
  const itineraryOpenRef = useRef(itineraryOpen);
  const itemIdsRef = useRef<ReadonlySet<string>>(new Set());
  const moneyIdsRef = useRef<ReadonlySet<string>>(new Set());
  const budgetIdsRef = useRef<ReadonlySet<string>>(new Set());
  const planIdsRef = useRef<ReadonlySet<string>>(new Set());

  // Only the most recent request may update the screen; older responses are dropped.
  const requestCounter = useRef(0);
  const latestRequest = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const dataRef = useRef<DecideData | null>(null);

  useEffect(() => {
    itineraryOpenRef.current = itineraryOpen;
  });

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
        const [next, nextItems, nextMoney, nextBudget, nextPlans] = await Promise.all([
          loadDecideData(tripId),
          itineraryOpenRef.current ? loadItinerary(tripId) : Promise.resolve([] as ItineraryItem[]),
          loadMoney(tripId),
          loadBudget(tripId, meId),
          loadPlans(tripId),
        ]);
        if (!mounted.current || id !== requestCounter.current) return;
        dataRef.current = next;
        itemIdsRef.current = new Set(nextItems.map((i) => i.id));
        moneyIdsRef.current = new Set([...nextMoney.expenses.map((e) => e.id), ...nextMoney.settlements.map((s) => s.id)]);
        budgetIdsRef.current = new Set(nextBudget.items.map((i) => i.id));
        setData(next);
        setItems(nextItems);
        setMoney(nextMoney);
        planIdsRef.current = new Set([...nextPlans.proposals.map((p) => p.id), ...nextPlans.votes.map((v) => v.id)]);
        setBudget(nextBudget);
        setPlans(nextPlans);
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
  }, [tripId, meId]);

  useEffect(() => {
    void reload();
  }, [reload, itineraryOpen]);

  useTripRealtime(tripId, {
    onTripChanged,
    onDataChanged: reload,
    knowsRow: (id) => (dataRef.current?.rowIds.has(id) ?? false) || itemIdsRef.current.has(id) || moneyIdsRef.current.has(id) || budgetIdsRef.current.has(id) || planIdsRef.current.has(id),
  });

  const appliedDestination = plans.proposals.find((p) => p.status === "applied" && p.plan)?.plan?.destinationId ?? null;
  const exploreHref = `/explore?trip=${encodeURIComponent(tripId)}${appliedDestination ? `&destination=${encodeURIComponent(appliedDestination)}` : ""}`;

  if (failed && !data) {
    return (
      <section>
        <p role="alert" className="alert">We couldn&apos;t load the polls. Check your connection and try again.</p>
        <button type="button" onClick={() => void reload()} className="btn btn-primary mt-3">
          Retry
        </button>
      </section>
    );
  }
  if (!data) {
    return (
      <p className="text-ink-soft" role="status">
        Loading dates and places...
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-14">
      <h2 className="sr-only">Decide together</h2>
      {failed && (
        <p role="alert" className="note">
          Could not refresh the latest changes. What you see may be out of date.{" "}
          <button type="button" onClick={() => void reload()} className="font-semibold underline underline-offset-2">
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
      <DecisionRoom
        trip={trip}
        members={members}
        me={me}
        isOrganizer={isOrganizer}
        data={data}
        plans={plans}
        onChanged={reload}
        exploreHref={exploreHref}
      />
      <PlacesCard
        trip={trip}
        members={members}
        me={me}
        isOrganizer={isOrganizer}
        data={data}
        onChanged={reload}
        exploreHref={exploreHref}
        onAddToItinerary={
          itineraryOpen
            ? (p) => setPrefill((prev) => ({ title: p.title, url: p.url, nonce: (prev?.nonce ?? 0) + 1 }))
            : undefined
        }
      />
      <ItineraryCard
        trip={trip}
        members={members}
        me={me}
        isOrganizer={isOrganizer}
        items={items}
        prefill={prefill}
        plans={plans}
        onChanged={reload}
      />
      <BudgetCard
        trip={trip}
        members={members}
        me={me}
        isOrganizer={isOrganizer}
        budget={budget}
        money={money}
        onChanged={reload}
        onTripChanged={onTripChanged}
      />
      <PlansCard
        trip={trip}
        members={members}
        me={me}
        isOrganizer={isOrganizer}
        plans={plans}
        onChanged={reload}
        onTripChanged={onTripChanged}
      />
      <ExpensesCard
        trip={trip}
        members={members}
        me={me}
        isOrganizer={isOrganizer}
        money={money}
        onChanged={reload}
        onTripChanged={onTripChanged}
        budgetLocked={trip.budget_minor !== null || budget.items.length > 0}
      />
    </div>
  );
}
