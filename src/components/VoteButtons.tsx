"use client";

import type { Vote } from "@/lib/tally";

const LABELS: Record<Vote, string> = { up: "Up", maybe: "Maybe", down: "Down" };

type Props = {
  /** What is being voted on, used in the accessible name: "Vote up on <subject>". */
  subject: string;
  current: Vote | undefined;
  disabled?: boolean;
  onVote: (vote: Vote) => void;
};

export function VoteButtons({ subject, current, disabled, onVote }: Props) {
  return (
    <div className="flex gap-2" role="group" aria-label={`Votes on ${subject}`}>
      {(["up", "maybe", "down"] as const).map((vote) => (
        <button
          key={vote}
          type="button"
          aria-label={`Vote ${vote} on ${subject}`}
          aria-pressed={current === vote}
          disabled={disabled}
          onClick={() => onVote(vote)}
          className={`min-h-11 min-w-16 rounded-md border px-3 text-sm disabled:opacity-50 ${
            current === vote ? "border-black bg-black text-white" : "border-neutral-300"
          }`}
        >
          {LABELS[vote]}
        </button>
      ))}
    </div>
  );
}
