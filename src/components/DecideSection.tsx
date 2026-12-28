"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadDecideData, type DecideData } from "@/lib/decide";
import { useTripRealtime } from "@/lib/realtime";
import type { ItineraryItem } from "@/lib/itinerary";
import { loadItinerary } from "@/lib/itineraryApi";
import { loadMoney, type MoneyData } from "@/lib/expensesApi";
import { loadBudget, EMPTY_BUDGET, type BudgetData } from "@/lib/budgetApi";
import { loadPlans, EMPTY_PLANS, type PlansData } from "@/lib/plannerApi";
import { loadBookings, type Booking } from "@/lib/bookingsApi";
import { BookingsCard } from "./BookingsCard";
import { BudgetCard } from "./BudgetCard";
import { PlansCard } from "./PlansCard";
import { ExpensesCard } from "./ExpensesCard";
import { ItineraryCard, type ItineraryPrefill } from "./ItineraryCard";
import { DatesCard } from "./DatesCard";
import { PlacesCard } from "./PlacesCard";
import { DecisionRoom } from "./DecisionRoom";
import { BookingLinks } from "./BookingLinks";
import { TripTabs } from "./TripTabs";
import { buildRoomItems, groupOpenItems } from "@/lib/decisionRoom";
import { nextStep } from "@/lib/nextStep";
import { selectable } from "@/lib/members";
import { panelDomId, tabDomId, type TripTab } from "@/lib/tripTabs";
import type { TripMember, TripSummary } from "./types";

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  /** Ask the trip page to reload the trip and member list. */
  onTripChanged: () => void;
  /** The active tab, from the page address. */
  tab: TripTab;
  onTabChange: (tab: TripTab) => void;
  /** Overview only: a note above the dates, and the side column (who is in, invite). */
  overviewTop?: ReactNode;
  overviewAside?: ReactNode;
};

export function DecideSection({ trip, members, me, isOrganizer, onTripChanged, tab, onTabChange, overviewTop, overviewAside }: Props) {
  const [data, setData] = useState<DecideData | null>(null);
  const [items, setItems] = useState<ItineraryItem[]>([]);
  const [money, setMoney] = useState<MoneyData>({ expenses: [], settlements: [] });
  const [budget, setBudget] = useState<BudgetData>(EMPTY_BUDGET);
  const [plans, setPlans] = useState<PlansData>(EMPTY_PLANS);
  const [bookings, setBookings] = useState<Booking[]>([]);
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
  const bookingIdsRef = useRef<ReadonlySet<string>>(new Set());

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
        const [next, nextItems, nextMoney, nextBudget, nextPlans, nextBookings] = await Promise.all([
          loadDecideData(tripId),
          itineraryOpenRef.current ? loadItinerary(tripId) : Promise.resolve([] as ItineraryItem[]),
          loadMoney(tripId),
          loadBudget(tripId, meId),
          loadPlans(tripId),
          loadBookings(tripId),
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
        bookingIdsRef.current = new Set(nextBookings.map((b) => b.id));
        setBookings(nextBookings);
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
    knowsRow: (id) => (dataRef.current?.rowIds.has(id) ?? false) || itemIdsRef.current.has(id) || moneyIdsRef.current.has(id) || budgetIdsRef.current.has(id) || planIdsRef.current.has(id) || bookingIdsRef.current.has(id),
  });

  const appliedDestination = plans.proposals.find((p) => p.status === "applied" && p.plan?.priceConfidence === "sample")?.plan?.destinationId ?? null;
  const exploreHref = `/explore?trip=${encodeURIComponent(tripId)}${appliedDestination ? `&destination=${encodeURIComponent(appliedDestination)}` : ""}`;

  const counts = useMemo(() => {
    if (!data) return {};
    const open = groupOpenItems(buildRoomItems(data.proposals, data.proposalVotes, plans.proposals, plans.votes)).reduce((n, g) => n + g.items.length, 0);
    return { votes: { n: open, noun: "open" }, itinerary: { n: items.length, noun: items.length === 1 ? "item" : "items" } };
  }, [data, plans, items]);

  // Everything is loaded once here, and every tab stays mounted: a tab only decides which panel is shown
  // (the others are hidden, not removed). That way a half-typed form, an open plan comparison or a
  // pending suggestion in one tab is still there when you come back, and nothing is fetched again.
  const notice = failed && data && (
    <p role="alert" className="note">
      Could not refresh the latest changes. What you see may be out of date.{" "}
      <button type="button" onClick={() => void reload()} className="font-semibold underline underline-offset-2">
        Try again
      </button>
    </p>
  );

  const unavailable = failed && !data ? (
    <section>
      <p role="alert" className="alert">We couldn&apos;t load this section. Check your connection and try again.</p>
      <button type="button" onClick={() => void reload()} className="btn btn-primary mt-3">
        Retry
      </button>
    </section>
  ) : (
    <p className="text-ink-soft" role="status">
      Loading dates and places...
    </p>
  );

  const next = data
    ? nextStep({
        status: trip.status,
        hasPoll: !!data.poll,
        isOrganizer,
        people: selectable(members).length,
        myFreeDays: data.availability[me.id]?.length ?? 0,
      })
    : null;

  function panel(id: TripTab, content: ReactNode) {
    const active = tab === id;
    // Until the first load finishes there is nothing to keep: only the open tab shows the loading or error state.
    if (!data && !active) return null;
    return (
      <div key={id} role="tabpanel" id={panelDomId(id)} aria-labelledby={tabDomId(id)} hidden={!active} className="flex flex-col gap-14">
        {data || id === "overview" ? content : unavailable}
      </div>
    );
  }

  return (
    <>
      <TripTabs tab={tab} onSelect={onTabChange} counts={counts} />
      {panel(
        "overview",
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start lg:gap-14">
          <div className="flex min-w-0 flex-col gap-8">
            {overviewTop}
            {notice}
            {next && (
              <p className="display text-2xl leading-snug" data-testid="next-step">
                {next}
                {trip.status === "locked" && (
                  <button type="button" onClick={() => {
                      onTabChange("activities");
                      // This button is about to be hidden with its panel; leave focus on the tab it opened.
                      document.getElementById(tabDomId("activities"))?.focus();
                    }} className="btn btn-primary mt-2 flex font-sans text-base">
                    Go to Activities
                  </button>
                )}
                {isOrganizer && !data?.poll && trip.status === "planning" && selectable(members).length < 2 && (
                  <a href="#invite" className="block py-2.5 font-sans text-base font-semibold text-cobalt-deep underline underline-offset-4">
                    Go to the invite link
                  </a>
                )}
              </p>
            )}
            {data ? <DatesCard trip={trip} members={members} me={me} isOrganizer={isOrganizer} data={data} onChanged={reload} onTripChanged={onTripChanged} /> : unavailable}
          </div>
          <aside aria-label="People and invite" className="flex flex-col gap-5 lg:sticky lg:top-6">
            {overviewAside}
          </aside>
        </div>,
      )}
      {data && (
        <>
          {panel(
            "itinerary",
            <>
              {notice}
              <ItineraryCard trip={trip} members={members} me={me} isOrganizer={isOrganizer} items={items} prefill={prefill} plans={plans} onChanged={reload} />
              <PlansCard trip={trip} members={members} me={me} isOrganizer={isOrganizer} plans={plans} onChanged={reload} onTripChanged={onTripChanged} />
            </>,
          )}
          {panel(
            "activities",
            <>
              {notice}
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
                    ? (p) => {
                        setPrefill((prev) => ({ title: p.title, url: p.url, nonce: (prev?.nonce ?? 0) + 1 }));
                        onTabChange("itinerary");
                      }
                    : undefined
                }
              />
            </>,
          )}
          {panel(
            "votes",
            <>
              {notice}
              <DecisionRoom
                trip={trip}
                members={members}
                me={me}
                isOrganizer={isOrganizer}
                data={data}
                plans={plans}
                onChanged={reload}
                exploreHref={exploreHref}
                plansHref={`/trips/${trip.id}?tab=itinerary#plans-heading`}
              />
            </>,
          )}
          {panel(
            "budget",
            <>
              {notice}
              <BudgetCard trip={trip} members={members} me={me} isOrganizer={isOrganizer} budget={budget} money={money} bookings={bookings} onChanged={reload} onTripChanged={onTripChanged} />
              <ExpensesCard
                trip={trip}
                members={members}
                me={me}
                isOrganizer={isOrganizer}
                money={money}
                onChanged={reload}
                onTripChanged={onTripChanged}
                budgetLocked={trip.budget_minor !== null || budget.items.length > 0 || bookings.some((b) => b.amount_minor !== null)}
              />
            </>,
          )}
          {panel(
            "bookings",
            <>
              {notice}
              <BookingsCard
                trip={trip}
                members={members}
                me={me}
                isOrganizer={isOrganizer}
                bookings={bookings}
                items={budget.items}
                expenses={money.expenses}
                onChanged={reload}
              />
              <BookingsPanel proposals={data.proposals} exploreHref={exploreHref} votesHref={`/trips/${trip.id}?tab=votes`} />
            </>,
          )}
        </>
      )}
    </>
  );
}

function BookingsPanel({ proposals, exploreHref, votesHref }: { proposals: DecideData["proposals"]; exploreHref: string; votesHref: string }) {
  const confirmed = proposals.filter((p) => p.kind === "activity" && p.status === "confirmed");
  return (
    <section aria-labelledby="bookings-heading">
      <div className="border-b-2 border-ink pb-2">
        <h2 id="bookings-heading" className="display text-3xl">
          Still to book
        </h2>
      </div>
      {confirmed.length === 0 ? (
        <div className="mt-4 max-w-[40rem]" data-testid="bookings-empty">
          <p className="text-ink-soft">
            No activities are confirmed yet. Once the organizer confirms one, it shows up here. Booking links appear when a booking
            partner is connected.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link href={votesHref} className="btn btn-primary">
              Go to Votes
            </Link>
            <Link href={exploreHref} className="btn btn-quiet">
              Find activities
            </Link>
          </div>
        </div>
      ) : (
        <>
          <h3 className="display mt-4 text-lg">Confirmed activities</h3>
          <ul className="mt-2 flex flex-col gap-1" data-testid="confirmed-activities">
            {confirmed.map((p) => (
              <li key={p.id} className="flex items-center gap-2">
                <span className="chip chip-confirmed">
                  <span aria-hidden>✓</span> Confirmed
                </span>
                <span className="font-semibold">{p.title}</span>
              </li>
            ))}
          </ul>
          <BookingLinks
            activities={confirmed.filter((p) => p.activity_id).map((p) => ({ activityId: p.activity_id as string, title: p.title }))}
          />
        </>
      )}
    </section>
  );
}
