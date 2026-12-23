import { tally, type Vote, type VoteLike } from "@/lib/tally";
import { Avatar } from "./Avatar";
import type { TripMember } from "./types";

const ORDER: Vote[] = ["up", "maybe", "down"];
const LABEL: Record<Vote, string> = { up: "Up", maybe: "Maybe", down: "Down" };
const BAR: Record<Vote, string> = { up: "var(--cobalt)", maybe: "repeating-linear-gradient(135deg, #7d869c 0 4px, #c3c9d6 4px 8px)", down: "var(--chili)" };

/**
 * One compact read of where a decision stands: a proportional bar, the exact counts as text,
 * and who voted each way as colored discs.
 */
export function VoteSummary({ votes, members }: { votes: VoteLike[]; members: TripMember[] }) {
  const t = tally(votes);
  const total = t.up + t.maybe + t.down;
  const indexOf = new Map(members.map((m, i) => [m.id, i]));
  const nameOf = new Map(members.map((m) => [m.id, m.display_name]));

  return (
    <div className="mt-3">
      <div aria-hidden className="flex h-2.5 overflow-hidden rounded-full bg-mist">
        {total > 0 &&
          ORDER.map((k) =>
            t[k] > 0 ? <span key={k} style={{ width: `${(t[k] / total) * 100}%`, background: BAR[k] }} /> : null,
          )}
      </div>
      <p className="tnum mt-1.5 text-sm font-semibold text-ink-soft">
        Up {t.up} · Maybe {t.maybe} · Down {t.down}
      </p>
      {total > 0 && (
        <div className="mt-2 flex flex-col gap-1.5">
          {ORDER.map((k) => {
            const who = votes.filter((v) => v.vote === k);
            if (who.length === 0) return null;
            return (
              <div key={k} className="flex items-center gap-2 text-sm">
                <span className="w-14 shrink-0 text-ink-soft">{LABEL[k]}</span>
                <span className="flex flex-wrap gap-1">
                  {who.map((v) => (
                    <Avatar
                      key={v.member_id}
                      name={nameOf.get(v.member_id) ?? "Someone"}
                      index={indexOf.get(v.member_id) ?? 0}
                      size={26}
                    />
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
