import { CATEGORY_LABELS } from "@/lib/budget";
import { formatDay } from "@/lib/dateOverlap";
import { formatMoney } from "@/lib/money";
import { CATEGORIES, type ItineraryItem, type TripPlan } from "@/lib/planner";

const usd = (minor: number) => formatMoney(minor, "USD");

/** The label that goes on every plan and every price. */
export function SampleNote({ className = "", ai = false }: { className?: string; ai?: boolean }) {
  return <p className={`text-sm text-ink-soft ${className}`}>{ai ? "AI estimate, not checked." : "Sample estimate, not a quote."}</p>;
}

/** Words plus a symbol, never colour alone. */
export function FitStatus({ plan }: { plan: Pick<TripPlan, "fitsBudget" | "overBudgetMinor" | "budgetUsedPercent"> }) {
  return plan.fitsBudget ? (
    <span className="chip chip-confirmed" data-testid="plan-fit">
      <span aria-hidden>✓</span> Fits your budget
    </span>
  ) : (
    <span className="chip chip-rejected" data-testid="plan-fit">
      <span aria-hidden>▲</span> Over budget by {usd(plan.overBudgetMinor)}
    </span>
  );
}

export function PlanBreakdown({ plan }: { plan: Pick<TripPlan, "budgetBreakdown" | "totalMinor"> }) {
  return (
    <ul className="flex flex-col gap-2.5" aria-label="Where the money goes">
      {CATEGORIES.map((c) => {
        const v = plan.budgetBreakdown[c];
        const pct = plan.totalMinor > 0 ? Math.round((v * 100) / plan.totalMinor) : 0;
        return (
          <li key={c} data-testid={`plan-line-${c}`}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span>{CATEGORY_LABELS[c]}</span>
              <span className="tnum font-semibold">{usd(v)}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-mist" aria-hidden>
              <div className="h-full rounded-full bg-cobalt" style={{ width: `${pct}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function PlanAssumptions({ plan }: { plan: Pick<TripPlan, "assumptions"> }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink-soft">
      {plan.assumptions.map((a) => (
        <li key={a}>{a}</li>
      ))}
    </ul>
  );
}

function priceText(i: ItineraryItem): string {
  const label = i.confidence === "ai" ? "AI estimate" : "sample";
  if (i.priceMinor === 0) return `Free (${label})`;
  return `${usd(i.priceMinor)} ${i.pricingUnit === "per_person" ? "per person" : "per group"} (${label})`;
}

/**
 * Day-by-day itinerary in a native details element (keyboard and screen reader friendly).
 * `writtenNote` is passed on a trip: it is exactly the note applying the plan writes on each activity and
 * free-time item (built by the server from a fixed template), so the preview matches what is written.
 */
export function PlanItinerary({ plan, writtenNote }: { plan: Pick<TripPlan, "itinerary" | "startDate" | "title">; writtenNote?: string }) {
  const days = new Map<number, ItineraryItem[]>();
  for (const i of plan.itinerary) days.set(i.dayIndex, [...(days.get(i.dayIndex) ?? []), i]);
  return (
    <details className="group">
      <summary className="cursor-pointer font-semibold text-cobalt-deep underline-offset-2 hover:underline">
        Day-by-day itinerary <span className="font-normal text-ink-soft">({days.size} days)</span>
      </summary>
      {writtenNote && (
        <p className="note mt-3 text-sm" data-testid="plan-written-note">
          Applying the plan adds each activity and free-time item below with its title, its time and this note: <span className="font-semibold">{writtenNote}</span>. Other lines are shown here only.
        </p>
      )}
      <ol className="mt-3 flex flex-col gap-4">
        {[...days.entries()].map(([dayIndex, items]) => (
          <li key={dayIndex} data-testid="plan-day">
            <h4 className="display text-base">
              Day {dayIndex}
              {items[0].day && <span className="font-normal text-ink-soft">, {formatDay(items[0].day)}</span>}
            </h4>
            <ul className="mt-1 flex flex-col gap-1.5 text-sm">
              {items.map((i, k) => {
                const written = i.kind === "activity" || i.kind === "free_time";
                return (
                  <li key={`${i.startTime}-${k}`} className="grid grid-cols-[3rem_1fr] gap-x-2">
                    <span className="tnum text-ink-soft">{i.startTime}</span>
                    <span>
                      <span className={i.kind === "activity" ? "font-semibold" : ""}>{i.title}</span>
                      {i.kind === "activity" && <span className="tnum text-ink-soft"> · {priceText(i)}</span>}
                      {writtenNote && !written && <span className="text-ink-soft"> (plan only)</span>}
                      {!written && i.kind !== "meal_note" && i.note && <span className="block text-ink-soft">{i.note}</span>}
                      {i.kind === "meal_note" && i.note && <span className="block text-ink-soft">{i.note}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
    </details>
  );
}
