import { Pip } from "./Avatar";

/**
 * A static June calendar for the home page. Each person who is free on a day leaves
 * a pip in their color; the day everyone overlaps fills lemon. It shows the product's
 * idea in one picture, with no screenshot needed.
 */
const FREE: Record<number, number[]> = {
  3: [0, 1],
  4: [0, 1, 3],
  5: [0, 1, 2, 3, 4],
  6: [0, 1, 2, 3, 4],
  7: [0, 1, 2, 3, 4],
  8: [0, 1, 3],
  9: [1, 2],
  12: [2, 4],
  13: [2, 3, 4],
  14: [3],
  19: [0, 4],
  20: [0, 4],
};
const EVERYONE = 5;
const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
// June 2027 starts on a Tuesday and has 30 days.
const LEAD = 2;
const DAYS = 30;

export function HeroCalendar() {
  const cells: (number | null)[] = [...Array<null>(LEAD).fill(null), ...Array.from({ length: DAYS }, (_, i) => i + 1)];
  return (
    <div className="panel select-none" role="img" aria-label="A calendar where five friends' free days overlap from June 5 to June 7">
      <div className="mb-3 flex items-baseline justify-between">
        <span className="display text-2xl">June</span>
        <span className="text-sm font-semibold text-ink-soft">Everyone is free Jun 5 to Jun 7</span>
      </div>
      <div aria-hidden className="grid grid-cols-7 gap-1.5 text-center text-xs font-semibold text-ink-soft">
        {WEEKDAYS.map((w, i) => (
          <span key={i}>{w}</span>
        ))}
      </div>
      <div aria-hidden className="mt-1.5 grid grid-cols-7 gap-1.5">
        {cells.map((d, i) => {
          if (d === null) return <span key={`b${i}`} />;
          const who = FREE[d] ?? [];
          const everyone = who.length === EVERYONE;
          return (
            <span
              key={d}
              className="hero-cell flex aspect-square flex-col justify-between rounded-xl p-1.5 text-xs font-semibold"
              style={{
                ["--i" as string]: i,
                background: everyone ? "var(--lemon)" : "var(--mist)",
                border: everyone ? "1.5px solid var(--ink)" : "1.5px solid transparent",
              }}
            >
              <span>{d}</span>
              <span className="flex flex-wrap gap-[3px]">
                {who.map((w) => (
                  <Pip key={w} index={w} size={7} />
                ))}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
