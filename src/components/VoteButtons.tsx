"use client";

import type { Vote } from "@/lib/tally";

const LABELS: Record<Vote, string> = { up: "Up", maybe: "Maybe", down: "Down" };

function Icon({ vote }: { vote: Vote }) {
  const common = { width: 14, height: 14, viewBox: "0 0 14 14", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  if (vote === "up") return <svg {...common}><path d="M2.5 8.5 7 4l4.5 4.5" /></svg>;
  if (vote === "down") return <svg {...common}><path d="M2.5 5.5 7 10l4.5-4.5" /></svg>;
  return <svg {...common}><path d="M3 7h8" /></svg>;
}

type Props = {
  /** What is being voted on, used in the accessible name: "Vote up on <subject>". */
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
    <div className="inline-flex gap-1.5" role="group" aria-label={`Votes on ${subject}`}>
      {(["up", "maybe", "down"] as const).map((vote) => (
        <button
          key={vote}
          type="button"
          aria-label={`Vote ${vote} on ${subject}`}
          aria-pressed={current === vote}
          disabled={disabled}
          onClick={() => onVote(vote)}
          className={`btn btn-small min-w-[5.25rem] gap-1.5 border-[1.5px] ${
            current === vote ? ACTIVE[vote] : "border-line bg-paper text-ink hover:border-[var(--line-strong)]"
          }`}
        >
          <Icon vote={vote} />
          {LABELS[vote]}
        </button>
      ))}
    </div>
  );
}
