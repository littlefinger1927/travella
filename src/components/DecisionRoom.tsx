"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ROOM_KIND_LABEL,
  buildRoomItems,
  decidedItems,
  groupOpenItems,
  suggestedDestinationIds,
  type RoomItem,
} from "@/lib/decisionRoom";
import { decideProposal, friendlyError, suggestDestination, voteProposal, type DecideData, type Vote } from "@/lib/decide";
import { getDestination, DESTINATIONS } from "@/lib/planner/sampleData";
import { votePlanProposal, type PlansData } from "@/lib/plannerApi";
import { Avatar } from "./Avatar";
import { VoteButtons } from "./VoteButtons";
import { VoteSummary } from "./VoteSummary";
import type { TripMember, TripSummary } from "./types";

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  data: DecideData;
  plans: PlansData;
  onChanged: () => Promise<void>;
  /** The Explore page for this trip. */
  exploreHref: string;
  /** Where the plans live (the Itinerary tab). */
  plansHref: string;
};

const STATUS_TEXT = { open: "Open", confirmed: "Confirmed", rejected: "Rejected", applied: "Applied" } as const;

/**
 * The group decision room: every open idea (destinations, activities, places, stays and itinerary plans)
 * with everyone's votes, and the organizer's Confirm and Reject. Nothing is final until the organizer
 * decides. It only shows votes and titles: never anyone's spend limits or preferences.
 */
export function DecisionRoom({ trip, members, me, isOrganizer, data, plans, onChanged, exploreHref, plansHref }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState("");
  const open = trip.status === "planning" || trip.status === "locked";
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.display_name])), [members]);
  const indexOf = useMemo(() => new Map(members.map((m, i) => [m.id, i])), [members]);

  const items = useMemo(
    () => buildRoomItems(data.proposals, data.proposalVotes, plans.proposals, plans.votes),
    [data.proposals, data.proposalVotes, plans.proposals, plans.votes],
  );
  const groups = useMemo(() => groupOpenItems(items), [items]);
  const decided = useMemo(() => decidedItems(items), [items]);
  const suggested = useMemo(() => suggestedDestinationIds(items), [items]);
  const available = DESTINATIONS.filter((d) => !suggested.has(d.id));

  async function run(action: () => Promise<unknown>, fallback: string): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      await action();
      await onChanged();
      return true;
    } catch (err) {
      console.error(fallback, err);
      setError(friendlyError(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onSuggest() {
    if (!pick) return setError("Choose a place to suggest.");
    if (await run(() => suggestDestination(trip.id, pick), "Could not suggest that destination. Please try again.")) setPick("");
  }

  const vote = (item: RoomItem, v: Vote) =>
    void run(
      () => (item.kind === "plan" ? votePlanProposal(item.id, v) : voteProposal(item.id, v, null)),
      "Could not save your vote. Please try again.",
    );

  function suggestedBy(item: RoomItem) {
    const who = item.suggestedBy ? names.get(item.suggestedBy) : null;
    if (!who) return null;
    return (
      <p className="mt-1 flex items-center gap-2 text-sm text-ink-soft">
        <Avatar name={who} index={indexOf.get(item.suggestedBy!) ?? 0} size={22} decorative />
        Suggested by {who}
      </p>
    );
  }

  function destinationLine(item: RoomItem) {
    const d = item.destinationId ? getDestination(item.destinationId) : undefined;
    return d ? <p className="mt-1 text-sm text-ink-soft">{d.country} · {d.blurb}</p> : null;
  }

  function openItem(item: RoomItem) {
    const mine = item.votes.find((v) => v.member_id === me.id)?.vote;
    return (
      <li key={item.id} data-testid="room-item" className="border-t border-line py-5 first:border-t-0">
        <h4 className="display text-xl">{item.title}</h4>
        {suggestedBy(item)}
        {destinationLine(item)}
        <VoteSummary votes={item.votes} members={members} />
        {open && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <VoteButtons subject={item.title} current={mine} disabled={busy} onVote={(v) => vote(item, v)} />
            {isOrganizer && item.kind !== "plan" && (
              <>
                <button
                  type="button"
                  aria-label={`Confirm ${item.title}`}
                  disabled={busy}
                  onClick={() => void run(() => decideProposal(item.id, "confirmed"), "Could not confirm it.")}
                  className="btn btn-primary btn-small"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  aria-label={`Reject ${item.title}`}
                  disabled={busy}
                  onClick={() => void run(() => decideProposal(item.id, "rejected"), "Could not reject it.")}
                  className="btn btn-quiet btn-small"
                >
                  Reject
                </button>
              </>
            )}
            {isOrganizer && item.kind === "plan" && (
              <Link href={plansHref} className="btn btn-quiet btn-small" aria-label={`Review and apply ${item.title} in Plans`}>
                Review and apply in Plans
              </Link>
            )}
          </div>
        )}
      </li>
    );
  }

  function decidedItem(item: RoomItem) {
    const chosen = item.kind === "destination" && item.status === "confirmed";
    return (
      <li key={item.id} data-testid="room-decided-item" className="border-t border-line py-4 first:border-t-0">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h4 className="display text-lg">{item.title}</h4>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-ink-soft">
              <span className="chip">{ROOM_KIND_LABEL[item.kind]}</span>
              <span className={`chip ${item.status === "rejected" ? "chip-rejected" : "chip-confirmed"}`}>
                <span aria-hidden>{item.status === "rejected" ? "✕" : "✓"}</span> {STATUS_TEXT[item.status]}
              </span>
              {chosen && <span className="chip chip-confirmed" data-testid="chosen-chip">Chosen</span>}
            </p>
          </div>
          {open && isOrganizer && item.kind !== "plan" && (
            <button
              type="button"
              aria-label={`Reopen ${item.title}`}
              disabled={busy}
              onClick={() => void run(() => decideProposal(item.id, "proposed"), "Could not reopen it.")}
              className="btn btn-quiet btn-small"
            >
              Reopen
            </button>
          )}
        </div>
        <VoteSummary votes={item.votes} members={members} />
      </li>
    );
  }

  return (
    <section aria-labelledby="votes-heading">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b-2 border-ink pb-2">
        <h2 id="votes-heading" className="display text-3xl">
          Votes
        </h2>
        <p className="text-sm text-ink-soft">Everyone votes. Nothing is final until the organizer decides.</p>
      </div>

      {open && (
        <div className="panel mt-4 flex flex-wrap items-end gap-3">
          <label className="lbl">
            Suggest somewhere to go
            <select value={pick} onChange={(e) => setPick(e.target.value)} className="field" disabled={available.length === 0}>
              <option value="">{available.length === 0 ? "All suggested" : "Choose a place"}</option>
              {available.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}, {d.country}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={busy || available.length === 0} onClick={() => void onSuggest()} className="btn btn-primary">
            Suggest destination
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="alert mt-4">
          {error}
        </p>
      )}

      {groups.length === 0 ? (
        <p className="mt-4 max-w-[40rem] text-ink-soft" data-testid="room-empty">
          Nothing to vote on yet. Suggest a destination above,{" "}
          <Link href={exploreHref} className="font-semibold text-cobalt-deep underline underline-offset-2">
            browse Explore
          </Link>{" "}
          for activities to suggest, or{" "}
          <Link href="/plan" className="font-semibold text-cobalt-deep underline underline-offset-2">
            build a plan
          </Link>{" "}
          for the group to vote on.
        </p>
      ) : (
        <div className="mt-4 flex flex-col gap-6">
          {groups.map((g) => (
            <div key={g.kind} data-testid={`room-group-${g.kind}`}>
              <h3 className="display text-2xl">{g.heading}</h3>
              <ul className="mt-1 flex flex-col">{g.items.map(openItem)}</ul>
            </div>
          ))}
        </div>
      )}

      {decided.length > 0 && (
        <details className="mt-6 border-t-2 border-line pt-4" data-testid="room-decided" open>
          <summary className="cursor-pointer font-semibold text-cobalt-deep underline-offset-2 hover:underline">
            Decided ({decided.length})
          </summary>
          <ul className="mt-2 flex flex-col">{decided.map(decidedItem)}</ul>
        </details>
      )}
    </section>
  );
}
