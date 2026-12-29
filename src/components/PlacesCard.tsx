"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import {
  decideProposal,
  deleteProposal,
  friendlyError,
  proposePlace,
  voteProposal,
  type DecideData,
  type Proposal,
  type Vote,
} from "@/lib/decide";
import { activityById, catalogLine } from "@/lib/explore";
import { isWebLink } from "@/lib/itinerary";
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
  onChanged: () => Promise<void>;
  /** The Explore page for this trip. */
  exploreHref?: string;
  /** Offered for confirmed proposals once the itinerary is open. */
  onAddToItinerary?: (proposal: Proposal) => void;
};

const RAIL: Record<Proposal["status"], string> = {
  proposed: "var(--line-strong)",
  confirmed: "var(--lemon)",
  rejected: "var(--chili)",
};

const KIND_LABEL: Record<Proposal["kind"], string> = { place: "Place", activity: "Activity", stay: "Stay", destination: "Destination" };
const STATUS_LABEL: Record<Proposal["status"], string> = {
  proposed: "Proposed",
  confirmed: "Confirmed",
  rejected: "Rejected",
};

export function PlacesCard({ trip, members, me, isOrganizer, data, onChanged, exploreHref, onAddToItinerary }: Props) {
  // Destinations are decided in the Votes panel, not here.
  const proposals = data.proposals.filter((p) => p.kind !== "destination");
  const { proposalVotes } = data;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<string | null>(null);
  // Decided once, when the card first has data: a friend's idea arriving must not fold away a form being typed in.
  const [adding, setAdding] = useState(() => proposals.length === 0);
  // Focus follows a button press only, never the first load.
  const [askedToAdd, setAskedToAdd] = useState(false);
  const open = trip.status === "planning" || trip.status === "locked";
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.display_name])), [members]);
  const indexOf = useMemo(() => new Map(members.map((m, i) => [m.id, i])), [members]);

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

  async function onPropose(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const title = String(f.get("title") ?? "").trim();
    const url = String(f.get("url") ?? "").trim();
    const note = String(f.get("note") ?? "").trim();
    const kind = String(f.get("kind") ?? "place") as Proposal["kind"];
    if (!title) return setError("Say what you are proposing.");
    if (title.length > 120) return setError("Keep the name to 120 characters or fewer.");
    if (url && !/^https?:\/\//i.test(url)) return setError("Links must start with http:// or https://.");
    const ok = await run(
      () => proposePlace(trip.id, kind, title, url || null, note || null),
      "Could not add your proposal. Please try again.",
    );
    if (ok) form.reset();
  }

  return (
    <section aria-labelledby="places-heading">
      <div className="flex items-end justify-between gap-4 border-b-2 border-ink pb-2">
        <h2 id="places-heading" className="display text-3xl">
          Places and activities
        </h2>
        {open && exploreHref && (
          <Link href={exploreHref} className="btn btn-quiet btn-small mb-0.5 shrink-0">
            Find activities
          </Link>
        )}
      </div>

      {open && !adding && (
        <button
          type="button"
          onClick={() => {
            setAdding(true);
            setAskedToAdd(true);
          }}
          className="btn btn-primary mt-4"
        >
          Add an idea
        </button>
      )}

      {open && adding && (
        <form onSubmit={onPropose} noValidate className="panel mt-4 flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
            <label className="lbl">
              Type
              <select name="kind" defaultValue="place" className="field">
                <option value="place">Place</option>
                <option value="activity">Activity</option>
                <option value="stay">Stay</option>
              </select>
            </label>
            <label className="lbl">
              What is it?
              <input name="title" autoFocus={askedToAdd} maxLength={120} autoComplete="off" className="field" placeholder="e.g. Alfama walking tour" />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="lbl">
              Link (optional)
              <input name="url" type="url" inputMode="url" maxLength={500} autoComplete="off" className="field" placeholder="https://" />
            </label>
            <label className="lbl">
              Note (optional)
              <input name="note" maxLength={500} autoComplete="off" className="field" placeholder="e.g. Why it's worth the group's time" />
            </label>
          </div>
          <div>
            <button type="submit" disabled={busy} className="btn btn-primary">
              Propose
            </button>
          </div>
        </form>
      )}

      {proposals.length === 0 ? (
        <p className="mt-4 text-ink-soft">Nothing proposed yet. Add the first idea above.</p>
      ) : (
        <ul className="mt-5 flex flex-col gap-4">
          {proposals.map((p) => {
            const votes = proposalVotes.filter((v) => v.proposal_id === p.id);
            const mineVote = votes.find((v) => v.member_id === me.id);
            // What the member has typed, else the reason they already saved.
            const reason = reasons[p.id] ?? mineVote?.note ?? "";
            const proposer = names.get(p.proposed_by) ?? "Someone";
            return (
              <li
                key={p.id}
                data-testid="proposal"
                className="relative overflow-hidden rounded-2xl border-[1.5px] border-line bg-paper p-5 pl-7"
                style={p.status === "rejected" ? { opacity: 0.75 } : undefined}
              >
                <span aria-hidden className="absolute inset-y-0 left-0 w-2" style={{ background: RAIL[p.status] }} />
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <p className="display text-2xl">{p.title}</p>
                  <span className="flex items-center gap-1.5">
                    <span className="chip">{KIND_LABEL[p.kind]}</span>
                    <span className={`chip ${p.status === "confirmed" ? "chip-confirmed" : p.status === "rejected" ? "chip-rejected" : ""}`}>
                      {p.status === "confirmed" && (
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="m2.5 6.5 2.5 2.5 4.5-5.5" />
                        </svg>
                      )}
                      {STATUS_LABEL[p.status]}
                    </span>
                  </span>
                </div>
                <p className="mt-1.5 flex items-center gap-2 text-sm text-ink-soft">
                  <Avatar name={proposer} index={indexOf.get(p.proposed_by) ?? 0} size={22} decorative />
                  {proposer} proposed this
                </p>
                {(() => {
                  const sample = activityById(p.activity_id);
                  return sample ? (
                    <p data-testid="proposal-catalog-line" className="mt-2 text-sm text-ink-soft">
                      {catalogLine(sample)}
                    </p>
                  ) : null;
                })()}
                {p.note && <p className="mt-3 max-w-[40rem]">{p.note}</p>}
                {isWebLink(p.url) && (
                  <p className="mt-2 text-sm">
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-cobalt underline underline-offset-2">
                      Open link
                    </a>
                  </p>
                )}

                <VoteSummary votes={votes} members={members} />
                {votes.some((v) => v.note) && (
                  <div className="mt-3 flex flex-col gap-2">
                    {votes
                      .filter((v) => v.note)
                      .map((v) => (
                        <p key={v.member_id} className="flex items-start gap-2 text-sm">
                          <Avatar
                            name={names.get(v.member_id) ?? "Someone"}
                            index={indexOf.get(v.member_id) ?? 0}
                            size={22}
                            decorative
                          />
                          <span>
                            <span className="font-semibold">{names.get(v.member_id) ?? "Someone"}:</span> {v.note}
                          </span>
                        </p>
                      ))}
                  </div>
                )}

                {open && (
                  <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
                    <label className="lbl">
                      <span className="sr-only">Reason for {p.title}</span>
                      <input
                        aria-label={`Reason for ${p.title}`}
                        placeholder="Add a reason (optional)"
                        maxLength={200}
                        autoComplete="off"
                        value={reason}
                        onChange={(e) => setReasons((r) => ({ ...r, [p.id]: e.target.value }))}
                        className="field"
                      />
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <VoteButtons
                        subject={p.title}
                        current={mineVote?.vote}
                        disabled={busy || p.status !== "proposed"}
                        onVote={(v: Vote) =>
                          void run(
                            () => voteProposal(p.id, v, reason.trim() || null),
                            "Could not save your vote. Please try again.",
                          )
                        }
                      />
                      {onAddToItinerary && p.status === "confirmed" && (
                        <button
                          type="button"
                          aria-label={`Add to itinerary: ${p.title}`}
                          disabled={busy}
                          onClick={() => onAddToItinerary(p)}
                          className="btn btn-quiet btn-small"
                        >
                          Add to itinerary
                        </button>
                      )}
                      {isOrganizer && p.status !== "confirmed" && (
                        <button
                          type="button"
                          aria-label={`Confirm ${p.title}`}
                          disabled={busy}
                          onClick={() => void run(() => decideProposal(p.id, "confirmed"), "Could not confirm it.")}
                          className="btn btn-primary btn-small"
                        >
                          Confirm
                        </button>
                      )}
                      {isOrganizer && p.status !== "rejected" && (
                        <button
                          type="button"
                          aria-label={`Reject ${p.title}`}
                          disabled={busy}
                          onClick={() => void run(() => decideProposal(p.id, "rejected"), "Could not reject it.")}
                          className="btn btn-quiet btn-small"
                        >
                          Reject
                        </button>
                      )}
                      {isOrganizer && p.status !== "proposed" && (
                        <button
                          type="button"
                          aria-label={`Reopen ${p.title}`}
                          disabled={busy}
                          onClick={() => void run(() => decideProposal(p.id, "proposed"), "Could not reopen it.")}
                          className="btn btn-quiet btn-small"
                        >
                          Reopen
                        </button>
                      )}
                      {(isOrganizer || p.proposed_by === me.id) &&
                        (removing === p.id ? (
                          <span className="ml-auto flex flex-wrap items-center gap-2" role="group" aria-label={`Remove ${p.title}?`}>
                            <span className="text-sm font-semibold">Remove this?</span>
                            <button
                              type="button"
                              aria-label={`Confirm removing ${p.title}`}
                              disabled={busy}
                              onClick={async () => {
                                await run(() => deleteProposal(p.id), "Could not remove it.");
                                setRemoving(null);
                              }}
                              className="btn btn-danger btn-small"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              aria-label={`Cancel removing ${p.title}`}
                              disabled={busy}
                              onClick={() => setRemoving(null)}
                              className="btn btn-quiet btn-small"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Remove ${p.title}`}
                            disabled={busy}
                            onClick={() => setRemoving(p.id)}
                            className="btn btn-ghost btn-small ml-auto"
                          >
                            Remove
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <p role="alert" className="alert mt-4">
          {error}
        </p>
      )}
    </section>
  );
}
