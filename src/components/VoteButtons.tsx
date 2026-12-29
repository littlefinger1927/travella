"use client";

import { VOTE_LABEL, voteButtonName, type Vote } from "@/lib/tally";

function Icon({ vote }: { vote: Vote }) {
  const common = { width: 14, height: 14, viewBox: "0 0 14 14", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, className: "shrink-0" } as const;
  if (vote === "up") return <svg {...common}><path d="M2.5 8.5 7 4l4.5 4.5" /></svg>;
  if (vote === "down") return <svg {...common}><path d="M2.5 5.5 7 10l4.5-4.5" /></svg>;
  return <svg {...common}><path d="M3 7h8" /></svg>;
}

type Props = {
  /** What is being voted on, used in the accessible name: "Vote interested on <subject>". */
  subject: string;
  current: Vote | undefined;
  disabled?: boolean;
  onVote: (vote: Vote) => void;
};

const ACTIVE: Record<Vote, string> = {
  up: "border-cobalt bg-cobalt text-white",
  maybe: "border-ink-soft bg-ink-soft text-white",
  down: "border-chili bg-chili text-white",
};

export function VoteButtons({ subject, current, disabled, onVote }: Props) {
  return (
    <div className="flex w-full gap-1.5 sm:w-auto" role="group" aria-label={`Votes on ${subject}`}>
      {(["up", "maybe", "down"] as const).map((vote) => (
        <button
          key={vote}
          type="button"
          aria-label={voteButtonName(vote, subject)}
          aria-pressed={current === vote}
          disabled={disabled}
          onClick={() => onVote(vote)}
          className={`btn btn-small min-w-0 flex-auto gap-1 !px-1.5 border-[1.5px] sm:min-w-[5.25rem] sm:flex-none sm:gap-1.5 sm:!px-[0.9rem] ${
            current === vote ? ACTIVE[vote] : "border-line bg-paper text-ink hover:border-[var(--line-strong)]"
          }`}
        >
          <Icon vote={vote} />
          {VOTE_LABEL[vote]}
        </button>
      ))}
    </div>
  );
}
