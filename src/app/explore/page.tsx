"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityCard, type TripActions } from "@/components/explore/ActivityCard";
import { ExploreBanner } from "@/components/explore/ExploreBanner";
import { PHOTO_FOCUS } from "@/components/planner/PlanPhoto";
import { destinationPhoto } from "@/lib/photos";
import { ProviderSection } from "@/components/explore/ProviderSection";
import { claimPendingTransfer } from "@/lib/account";
import { headcountOf } from "@/lib/budget";
import { itineraryDays } from "@/lib/itinerary";
import {
  DEFAULT_FILTERS,
  KNOWN_ACTIVITY_IDS,
  MAX_GROUP_SIZE,
  MAX_QUERY_LENGTH,
  createSavedStore,
  filterActivities,
  filtersFromParams,
  filtersToQuery,
  sortActivities,
  type DurationFilter,
  type ExploreFilters,
  type PriceFilter,
  type SortKey,
} from "@/lib/explore";
import { addActivityToTrip, loadTripActivityIds, suggestActivity, type TripActivityIds } from "@/lib/exploreApi";
import { friendlyError } from "@/lib/friendlyError";
import { formatFullDay } from "@/lib/dateOverlap";
import { ACTIVITIES, DESTINATIONS, getDestination } from "@/lib/planner/sampleData";
import { INTERESTS, type Interest } from "@/lib/planner/types";
import { useSessionUserId } from "@/lib/sessionUser";
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// The saved list lives in this browser only. useSyncExternalStore keeps every card in step with it
// (and with other tabs through the storage event) without any effect that sets state.
const listeners = new Set<() => void>();
function savedStore() {
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  return createSavedStore(storage, KNOWN_ACTIVITY_IDS);
}
function subscribeSaved(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}
const savedSnapshot = () => JSON.stringify(savedStore().read());
const savedServerSnapshot = () => "[]";
const subscribeNothing = () => () => {};

type TripRow = {
  id: string;
  status: "planning" | "locked" | "completed" | "cancelled";
  start_date: string | null;
  end_date: string | null;
  currency: string;
  group_size: number | null;
  organizer_id: string;
};
type Member = { id: string; user_id: string | null };
/** What was loaded, and for whom: another person must never see it. */
type TripCtx =
  | { tripId: string; userId: string | null; mode: "trip"; trip: TripRow; members: Member[]; isOrganizer: boolean; ids: TripActivityIds }
  | { tripId: string; userId: string | null; mode: "plain"; reason: string };

function Explore() {
  const searchParams = useSearchParams();
  const initial = useMemo(() => filtersFromParams(new URLSearchParams(searchParams.toString())), [searchParams]);
  const tripParam = searchParams.get("trip");
  const tripId = tripParam && UUID.test(tripParam) ? tripParam : null;

  const [view, setView] = useState<{ filters: ExploreFilters; sort: SortKey }>(() => ({ filters: initial.filters, sort: initial.sort }));
  const { filters, sort } = view;

  const savedText = useSyncExternalStore(subscribeSaved, savedSnapshot, savedServerSnapshot);
  const saved = useMemo(() => JSON.parse(savedText) as string[], [savedText]);
  const savedSet = useMemo(() => new Set(saved), [saved]);

  // Trip mode ----------------------------------------------------------------------------------------
  const userId = useSessionUserId();
  const [loadedCtx, setCtx] = useState<TripCtx | null>(null);
  const [reloads, setReloads] = useState(0);
  const [busy, setBusy] = useState(false);
  const ctx = loadedCtx && loadedCtx.tripId === tripId && loadedCtx.userId === userId ? loadedCtx : null;
  const [message, setMessage] = useState<{ id: string; text: string; error: boolean } | null>(null);

  useEffect(() => {
    if (!tripId || userId === undefined) return;
    let active = true;
    (async () => {
      const plain = (reason: string): TripCtx => ({ tripId, userId, mode: "plain", reason });
      try {
        // Just signed in: the trip may still be on its way into the account.
        await claimPendingTransfer();
        if (!userId) {
          if (active) setCtx(plain("You're not signed in to that trip on this device, so you're browsing activities only."));
          return;
        }
        const { data: t, error: tripError } = await supabase.from("trips").select("id, status, start_date, end_date, currency, group_size, organizer_id").eq("id", tripId).maybeSingle();
        if (tripError) throw tripError;
        if (!t) {
          if (active) setCtx(plain("You're not a member of that trip, so you're browsing activities only."));
          return;
        }
        const { data: m, error: membersError } = await supabase.from("members").select("id, user_id").eq("trip_id", tripId).is("left_at", null);
        if (membersError) throw membersError;
        const members = (m ?? []) as Member[];
        if (!members.some((x) => x.user_id === userId)) {
          if (active) setCtx(plain("You're not a member of that trip, so you're browsing activities only."));
          return;
        }
        const ids = await loadTripActivityIds(tripId);
        if (active) setCtx({ tripId, userId, mode: "trip", trip: t as TripRow, members, isOrganizer: (t as TripRow).organizer_id === userId, ids });
      } catch (err) {
        console.error("Could not load the trip for Explore", err);
        if (active) setCtx((prev) => prev && prev.tripId === tripId && prev.userId === userId ? prev : plain("We couldn't load that trip, so you're browsing activities only."));
      }
    })();
    return () => {
      active = false;
    };
  }, [tripId, userId, reloads]);

  const tripLoading = tripId !== null && ctx === null;
  const trip = ctx?.mode === "trip" ? ctx : null;
  const tripNote = ctx?.mode === "plain" ? ctx.reason : null;
  const open = trip ? trip.trip.status === "planning" || trip.trip.status === "locked" : false;
  const tripPeople = trip ? headcountOf(trip.members, trip.trip.group_size) : 1;
  const people = trip ? tripPeople : (filters.groupSize ?? 1);
  const days = trip && trip.trip.status === "locked" && trip.trip.start_date && trip.trip.end_date ? itineraryDays(trip.trip.start_date, trip.trip.end_date) : [];

  // Filters ------------------------------------------------------------------------------------------
  const [queryText, setQueryText] = useState(initial.filters.query);
  // Phones only: the filters fold away so that results are the first thing on screen.
  const [showFilters, setShowFilters] = useState(false);
  const countRef = useRef<HTMLParagraphElement>(null);
  // False in the server's HTML: a choice made before the page can react to it would be silently undone.
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);

  function apply(nextFilters: ExploreFilters, nextSort: SortKey = sort) {
    setView({ filters: nextFilters, sort: nextSort });
    const params = new URLSearchParams(filtersToQuery(nextFilters, nextSort));
    if (tripId) params.set("trip", tripId);
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `/explore?${qs}` : "/explore");
  }
  const change = (patch: Partial<ExploreFilters>) => apply({ ...filters, ...patch });
  function clear() {
    setQueryText("");
    apply({ ...DEFAULT_FILTERS, destinationId: null }, "name");
  }

  const results = useMemo(
    () => sortActivities(filterActivities(ACTIVITIES, filters, savedSet), sort, people),
    [filters, savedSet, sort, people],
  );
  const folded = showFilters ? "" : "max-sm:hidden";
  // What the folded panel is hiding. The search box stays on screen, so it does not count.
  const hiddenFilters = [
    filters.destinationId,
    filters.price !== "any",
    filters.duration !== "any",
    filters.categories.length > 0,
    filters.groupSize,
    filters.freeOnly,
    filters.savedOnly,
  ].filter(Boolean).length;
  const filtersActive = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);
  const destination = filters.destinationId ? getDestination(filters.destinationId) : undefined;

  function toggleSaved(id: string) {
    savedStore().toggle(id);
    for (const l of listeners) l();
  }

  // Trip actions -------------------------------------------------------------------------------------
  const run = useCallback(
    async (id: string, work: () => Promise<string>, fallback: string): Promise<boolean> => {
      setBusy(true);
      setMessage(null);
      try {
        const text = await work();
        setMessage({ id, text, error: false });
        setReloads((n) => n + 1);
        return true;
      } catch (err) {
        console.error(fallback, err);
        setMessage({ id, text: friendlyError(err, fallback), error: true });
        // Someone may have changed the trip since this page loaded.
        setReloads((n) => n + 1);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  function tripActions(activityId: string): TripActions | null {
    if (!trip || !open) return null;
    return {
      canAdd: trip.isOrganizer,
      inTrip: trip.ids.inTrip.has(activityId),
      suggested: trip.ids.suggested.has(activityId),
      days,
      usdTrip: trip.trip.currency === "USD",
      people: tripPeople,
      busy,
      onSuggest: () => void run(activityId, async () => (await suggestActivity(trip.tripId, activityId), "Suggested to the group."), "Could not suggest it. Please try again."),
      onAdd: (day, startTime) =>
        run(
          activityId,
          async () => {
            const r = await addActivityToTrip(trip.tripId, activityId, day, startTime);
            if (r.free) return day ? `Added to ${formatFullDay(day)}. It's free, so there is no budget line.` : "Nothing to add: it's free.";
            return day ? `Added to the budget and to ${formatFullDay(day)}.` : "Added to the budget as a sample estimate.";
          },
          "Could not add it to the trip. Please try again.",
        ),
    };
  }

  const backHref = tripId && trip ? `/trips/${tripId}` : null;

  return (
    <main className="page flex-1 pb-20">
      <div className="pt-4 lg:pt-8">
        {backHref && (
          <p className="mb-3 text-sm">
            <Link href={backHref} className="inline-flex min-h-11 items-center font-semibold text-cobalt underline underline-offset-2">
              Back to the trip
            </Link>
          </p>
        )}
        <h1 className="display text-[clamp(2.25rem,5vw,3.75rem)] leading-[1]">Explore activities</h1>
        <p className="mt-4 max-w-[34rem] text-lg text-ink-soft">
          Browse things to do with rough sample prices. Save the ones you like on this device, no account needed.
        </p>
        {tripLoading && (
          <p role="status" className="mt-3 text-sm text-ink-soft">
            Loading your trip...
          </p>
        )}
        {tripNote && <p className="mt-3 text-sm text-ink-soft">{tripNote}</p>}
        {trip && !open && <p className="mt-3 text-sm text-ink-soft">This trip is closed, so activities can&apos;t be added to it.</p>}
        {trip && open && (
          <p className="mt-3 text-sm text-ink-soft" data-testid="trip-mode-note">
            {trip.isOrganizer
              ? "Suggest an activity to the group, or add it straight to the trip."
              : "Suggest an activity to the group. The organizer can add it to the trip."}
          </p>
        )}
        {destination && <ExploreBanner destinationId={destination.id} name={`${destination.name}, ${destination.country}`} />}
        {!destination && (
          <ul
            aria-label="Places"
            className="-mx-5 mt-5 flex snap-x scroll-px-5 gap-4 overflow-x-auto px-5 pb-4 pt-1"
          >
            {DESTINATIONS.map((d) => {
              const photo = destinationPhoto(d.id);
              if (!photo) return null;
              return (
                <li key={d.id} className="w-60 shrink-0 snap-start sm:w-72">
                  <button
                    type="button"
                    disabled={!ready}
                    aria-label={`Show activities in ${d.name}`}
                    onClick={() => apply({ ...filters, destinationId: d.id }, sort)}
                    className="print block w-full cursor-pointer text-left"
                  >
                    <span className="relative block aspect-[4/3] overflow-hidden">
                      <Image
                        src={photo.src}
                        alt=""
                        fill
                        sizes="(min-width: 640px) 288px, 240px"
                        className="object-cover"
                        style={{ objectPosition: PHOTO_FOCUS[d.id] ?? "50% 50%" }}
                      />
                    </span>
                    <span className="caption block">{d.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <section aria-label="Filters" className="panel mt-8 flex flex-col gap-5">
        <fieldset disabled={!ready} className="contents">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="lbl sm:col-span-2 lg:col-span-1">
            Search
            <input
              type="search"
              value={queryText}
              maxLength={MAX_QUERY_LENGTH}
              autoComplete="off"
              placeholder="e.g. Walk, museum, Lisbon"
              onChange={(e) => {
                setQueryText(e.target.value);
                change({ query: e.target.value });
              }}
              className="field"
            />
          </label>
          <button
            type="button"
            aria-expanded={showFilters}
            onClick={() => setShowFilters((v) => !v)}
            className="btn btn-quiet sm:hidden"
          >
            {hiddenFilters ? `Filters (${hiddenFilters})` : "Filters"}
          </button>
          <label className={`lbl ${folded}`}>
            Destination
            <select value={filters.destinationId ?? ""} onChange={(e) => change({ destinationId: e.target.value || null })} className="field">
              <option value="">All destinations</option>
              {DESTINATIONS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className={`lbl ${folded}`}>
            Price
            <select value={filters.price} onChange={(e) => change({ price: e.target.value as PriceFilter })} className="field">
              <option value="any">Any price</option>
              <option value="free">Free</option>
              <option value="under25">Under $25 per person</option>
              <option value="25to75">$25 to $75 per person</option>
              <option value="over75">Over $75 per person</option>
            </select>
          </label>
          <label className={`lbl ${folded}`}>
            Duration
            <select value={filters.duration} onChange={(e) => change({ duration: e.target.value as DurationFilter })} className="field">
              <option value="any">Any length</option>
              <option value="short">Under 2 hours</option>
              <option value="half">2 to 4 hours</option>
              <option value="long">Over 4 hours</option>
            </select>
          </label>
        </div>

        <fieldset className={`min-w-0 ${folded}`}>
          <legend className="lbl mb-2">Type of activity</legend>
          <div className="flex flex-wrap gap-2">
            {INTERESTS.map((c: Interest) => {
              const on = filters.categories.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() => change({ categories: on ? filters.categories.filter((x) => x !== c) : [...filters.categories, c] })}
                  className="btn btn-quiet btn-small aria-pressed:border-cobalt aria-pressed:bg-cobalt-soft aria-pressed:text-cobalt-deep"
                >
                  {on && (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="m2.5 6.5 2.5 2.5 4.5-5.5" />
                    </svg>
                  )}
                  {cap(c)}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className={`grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[9rem_auto_auto_1fr_14rem] ${folded}`}>
          <label className="lbl">
            Group size
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_GROUP_SIZE}
              value={filters.groupSize ?? ""}
              placeholder="Any"
              onChange={(e) => {
                const n = Number(e.target.value);
                change({ groupSize: e.target.value !== "" && Number.isInteger(n) && n >= 1 && n <= MAX_GROUP_SIZE ? n : null });
              }}
              className="field"
            />
          </label>
          <label className="flex min-h-11 items-center gap-2 font-semibold">
            <input type="checkbox" checked={filters.freeOnly} onChange={(e) => change({ freeOnly: e.target.checked })} className="size-5 accent-cobalt" />
            Free only
          </label>
          <label className="flex min-h-11 items-center gap-2 font-semibold">
            <input type="checkbox" checked={filters.savedOnly} onChange={(e) => change({ savedOnly: e.target.checked })} className="size-5 accent-cobalt" />
            Saved only
          </label>
          <span className="hidden lg:block" />
          <label className="lbl">
            Sort by
            <select value={sort} onChange={(e) => apply(filters, e.target.value as SortKey)} className="field">
              <option value="name">Name</option>
              <option value="price">Price, low to high</option>
              <option value="duration">Duration, short to long</option>
            </select>
          </label>
        </div>
        </fieldset>
      </section>

      <div className="mt-6 flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p ref={countRef} tabIndex={-1} role="status" data-testid="result-count" className="tnum font-semibold">
          {results.length} of {ACTIVITIES.length} activities
        </p>
        {/* With no results, the empty state carries this button instead. */}
        {filtersActive && results.length > 0 && (
          <button
            type="button"
            onClick={() => {
              clear();
              countRef.current?.focus(); // the button goes away with the filters
            }}
            className="btn btn-quiet btn-small"
          >
            Clear filters
          </button>
        )}
        <p className="text-sm text-ink-soft">Saved on this device only. Prices are sample estimates in US dollars.</p>
      </div>

      <div className="mt-3 min-h-[28rem]">
        {results.length === 0 ? (
          <div className="py-10" data-testid="empty-state">
            <p className="display text-2xl">
              {filters.savedOnly && saved.length === 0 ? "You haven't saved anything yet." : "No activities match these filters."}
            </p>
            <p className="mt-2 max-w-[30rem] text-ink-soft">
              {filters.savedOnly && saved.length === 0
                ? "Tap Save on an activity and it will show up here."
                : "Try a wider price, a different group size or fewer types."}
            </p>
            {filtersActive && (
              <button type="button" onClick={clear} className="btn btn-primary mt-5">
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <ul className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Activities">
            {results.map((a) => (
              <ActivityCard
                key={a.id}
                activity={a}
                destinationName={getDestination(a.destinationId)?.name ?? ""}
                people={people}
                saved={savedSet.has(a.id)}
                onToggleSaved={() => toggleSaved(a.id)}
                trip={tripActions(a.id)}
                message={trip && message && message.id === a.id ? message : null}
              />
            ))}
          </ul>
        )}
      </div>

      <ProviderSection destinationId={filters.destinationId} destinationName={destination?.name ?? null} query={filters.query} />

      <p className="mt-12 text-sm">
        <Link href="/credits" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink">
          Photo credits
        </Link>
      </p>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <main className="page flex-1 py-10 text-ink-soft" role="status">
          Loading activities...
        </main>
      }
    >
      <Explore />
    </Suspense>
  );
}
