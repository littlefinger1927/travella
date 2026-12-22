"use client";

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
import { tally, votersOf } from "@/lib/tally";
import { VoteButtons } from "./VoteButtons";
import type { TripMember, TripSummary } from "./types";

type Props = {
  trip: TripSummary;
  members: TripMember[];
  me: TripMember;
  isOrganizer: boolean;
  data: DecideData;
  onChanged: () => Promise<void>;
};

const field = "w-full rounded-md border border-neutral-300 px-3 py-2";
const primary = "min-h-11 rounded-md bg-black px-4 text-white disabled:opacity-50";
const secondary = "min-h-11 rounded-md border border-neutral-300 px-3 text-sm disabled:opacity-50";

const KIND_LABEL: Record<Proposal["kind"], string> = { place: "Place", activity: "Activity", stay: "Stay" };
const STATUS_LABEL: Record<Proposal["status"], string> = {
  proposed: "Proposed",
  confirmed: "Confirmed",
  rejected: "Rejected",
};

function isWebLink(url: string | null): url is string {
  return !!url && /^https?:\/\//i.test(url);
}

export function PlacesCard({ trip, members, me, isOrganizer, data, onChanged }: Props) {
  const { proposals, proposalVotes } = data;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<string | null>(null);
  const open = trip.status === "planning" || trip.status === "locked";
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.display_name])), [members]);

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
    <section aria-labelledby="places-heading" className="rounded-md border border-neutral-300 p-4">
      <h2 id="places-heading" className="font-medium">
        Places and activities
      </h2>

      {open && (
        <form onSubmit={onPropose} noValidate className="mt-3 flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            Type
            <select name="kind" defaultValue="place" className={field}>
              <option value="place">Place</option>
              <option value="activity">Activity</option>
              <option value="stay">Stay</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            What is it?
            <input name="title" maxLength={120} autoComplete="off" className={field} />
          </label>
          <label className="flex flex-col gap-1">
            Link (optional)
            <input name="url" type="url" inputMode="url" maxLength={500} autoComplete="off" className={field} />
          </label>
          <label className="flex flex-col gap-1">
            Note (optional)
            <input name="note" maxLength={500} autoComplete="off" className={field} />
          </label>
          <button type="submit" disabled={busy} className={primary}>
            Propose
          </button>
        </form>
      )}

      {proposals.length === 0 ? (
        <p className="mt-3 text-neutral-600">Nothing proposed yet.</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-3">
          {proposals.map((p) => {
            const votes = proposalVotes.filter((v) => v.proposal_id === p.id);
            const t = tally(votes);
            const mineVote = votes.find((v) => v.member_id === me.id);
            // What the member has typed, else the reason they already saved.
            const reason = reasons[p.id] ?? mineVote?.note ?? "";
            return (
              <li key={p.id} className="rounded-md border border-neutral-300 p-3" data-testid="proposal">
                <p className="font-medium">
                  {p.title} <span className="text-sm font-normal text-neutral-600">({KIND_LABEL[p.kind]})</span>
                </p>
                <p className="text-sm">
                  <span className="rounded bg-neutral-100 px-2 py-0.5">{STATUS_LABEL[p.status]}</span>
                  <span className="text-neutral-600"> · proposed by {names.get(p.proposed_by) ?? "Someone"}</span>
                </p>
                {isWebLink(p.url) && (
                  <p className="text-sm">
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="underline">
                      Open link
                    </a>
                  </p>
                )}
                {p.note && <p className="text-sm text-neutral-700">{p.note}</p>}
                <p className="mt-1 text-sm text-neutral-700">
                  Up {t.up} · Maybe {t.maybe} · Down {t.down}
                </p>
                {(["up", "maybe", "down"] as const).map((k) =>
                  t[k] > 0 ? (
                    <p key={k} className="text-sm text-neutral-600">
                      {k === "up" ? "Up" : k === "maybe" ? "Maybe" : "Down"}: {votersOf(votes, k, names).join(", ")}
                    </p>
                  ) : null,
                )}
                {votes.filter((v) => v.note).map((v) => (
                  <p key={v.member_id} className="text-sm text-neutral-600">
                    {names.get(v.member_id) ?? "Someone"}: {v.note}
                  </p>
                ))}

                {open && (
                  <div className="mt-2 flex flex-col gap-2">
                    <label className="flex flex-col gap-1 text-sm">
                      <span className="sr-only">Reason for {p.title}</span>
                      <input
                        aria-label={`Reason for ${p.title}`}
                        placeholder="Add a reason (optional)"
                        maxLength={200}
                        autoComplete="off"
                        value={reason}
                        onChange={(e) => setReasons((r) => ({ ...r, [p.id]: e.target.value }))}
                        className={field}
                      />
                    </label>
                    <VoteButtons
                      subject={p.title}
                      current={mineVote?.vote}
                      disabled={busy}
                      onVote={(v: Vote) =>
                        void run(
                          () => voteProposal(p.id, v, reason.trim() || null),
                          "Could not save your vote. Please try again.",
                        )
                      }
                    />
                    {isOrganizer && (
                      <div className="flex flex-wrap gap-2">
                        {p.status !== "confirmed" && (
                          <button
                            type="button"
                            aria-label={`Confirm ${p.title}`}
                            disabled={busy}
                            onClick={() => void run(() => decideProposal(p.id, "confirmed"), "Could not confirm it.")}
                            className={secondary}
                          >
                            Confirm
                          </button>
                        )}
                        {p.status !== "rejected" && (
                          <button
                            type="button"
                            aria-label={`Reject ${p.title}`}
                            disabled={busy}
                            onClick={() => void run(() => decideProposal(p.id, "rejected"), "Could not reject it.")}
                            className={secondary}
                          >
                            Reject
                          </button>
                        )}
                        {p.status !== "proposed" && (
                          <button
                            type="button"
                            aria-label={`Reopen ${p.title}`}
                            disabled={busy}
                            onClick={() => void run(() => decideProposal(p.id, "proposed"), "Could not reopen it.")}
                            className={secondary}
                          >
                            Reopen
                          </button>
                        )}
                      </div>
                    )}
                    {(isOrganizer || p.proposed_by === me.id) &&
                      (removing === p.id ? (
                        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Remove ${p.title}?`}>
                          <span className="text-sm">Remove this?</span>
                          <button
                            type="button"
                            aria-label={`Confirm removing ${p.title}`}
                            disabled={busy}
                            onClick={async () => {
                              await run(() => deleteProposal(p.id), "Could not remove it.");
                              setRemoving(null);
                            }}
                            className={secondary}
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            aria-label={`Cancel removing ${p.title}`}
                            disabled={busy}
                            onClick={() => setRemoving(null)}
                            className={secondary}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div>
                          <button
                            type="button"
                            aria-label={`Remove ${p.title}`}
                            disabled={busy}
                            onClick={() => setRemoving(p.id)}
                            className={secondary}
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
