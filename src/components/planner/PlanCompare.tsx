"use client";

import { useEffect, useMemo, useRef } from "react";
import { comparePlans, type CompareVotes, type CompareRow, type TripPlan } from "@/lib/planner";
import { SampleNote } from "./PlanParts";

const GROUPS: { key: CompareRow["group"]; title: string }[] = [
  { key: "totals", title: "Cost and budget" },
  { key: "categories", title: "Where the money goes" },
  { key: "shape", title: "The trip" },
];

/**
 * Two or three plans side by side as a real table. It only shows: nothing here applies a plan. On a narrow
 * screen the table scrolls sideways inside its own region, so the page itself never overflows.
 */
export function PlanCompare({ plans, votes, onClose, headingId = "compare-heading" }: { plans: TripPlan[]; votes?: CompareVotes; onClose: () => void; headingId?: string }) {
  const result = useMemo(() => comparePlans(plans, { votes }), [plans, votes]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return (
    <section aria-labelledby={headingId} className="panel flex min-w-0 flex-col gap-4" data-testid="plan-compare">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div>
          <h3 id={headingId} ref={heading} tabIndex={-1} className="display text-2xl outline-none">
            Compare plans
          </h3>
          <p className="text-sm text-ink-soft">Comparing only shows the numbers side by side. Nothing is applied or saved.</p>
        </div>
        <button type="button" onClick={onClose} className="btn btn-quiet btn-small">
          Close comparison
        </button>
      </div>
      {!result.ok ? (
        <p role="status" className="rounded-xl bg-mist p-3 text-sm">
          {result.error}
        </p>
      ) : (
        <>
          <div>
            <h4 className="text-sm font-semibold">Main differences</h4>
            <ul className="mt-1 list-disc pl-5 text-sm" data-testid="compare-differences">
              {result.differences.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </div>
          <div
            role="region"
            aria-label="Plan comparison table, scrolls sideways on small screens"
            tabIndex={0}
            className="max-w-full overflow-x-auto rounded-xl border-[1.5px] border-line"
          >
            <table className="w-full min-w-[30rem] border-collapse text-left text-sm" data-testid="compare-table">
              <caption className="sr-only">Plans side by side. Prices are sample estimates in US dollars, not quotes.</caption>
              <thead>
                <tr className="bg-mist">
                  <th scope="col" className="sticky left-0 z-10 w-28 bg-mist p-3 font-semibold">
                    <span className="sr-only">What is compared</span>
                  </th>
                  {result.plans.map((p) => (
                    <th key={p.id} scope="col" className="min-w-36 p-3 align-top">
                      <span className="display block text-base">{p.title}</span>
                      <span className="block font-normal text-ink-soft">{p.destination}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              {GROUPS.map((g) => {
                const rows = result.rows.filter((r) => r.group === g.key);
                if (rows.length === 0) return null;
                return (
                  <tbody key={g.key}>
                    <tr>
                      <th scope="rowgroup" colSpan={result.plans.length + 1} className="border-t-2 border-ink bg-paper px-3 pb-1 pt-3 text-left text-xs font-semibold text-ink-soft">
                        {g.title}
                      </th>
                    </tr>
                    {rows.map((r) => (
                      <tr key={r.key} className="border-t border-line" data-testid={`compare-row-${r.key}`}>
                        <th scope="row" className="sticky left-0 z-10 bg-paper p-3 align-top font-semibold">
                          {r.label}
                          {r.spread && <span className="tnum block text-xs font-normal text-ink-soft">Spread {r.spread}</span>}
                        </th>
                        {r.cells.map((c, i) => (
                          <td key={result.plans[i].id} className="p-3 align-top">
                            <span className={r.kind === "text" ? "" : "tnum"}>{c.display}</span>
                            {c.lowest && <span className="chip ml-2">Lowest</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                );
              })}
            </table>
          </div>
          <SampleNote />
        </>
      )}
    </section>
  );
}

/** The sticky action that opens the comparison once two or three plans are ticked. */
export function CompareBar({ count, message, onOpen, onClear }: { count: number; message: string | null; onOpen: () => void; onClear: () => void }) {
  return (
    <div className="sticky bottom-3 z-20 flex flex-col gap-2">
      <p role="status" className={message ? "rounded-xl bg-mist p-3 text-sm font-semibold shadow-sm" : "sr-only"}>
        {message ?? `${count} ${count === 1 ? "plan" : "plans"} ticked for comparison.`}
      </p>
      {count >= 2 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border-[1.5px] border-ink bg-paper p-3 shadow-[0_14px_30px_-18px_rgb(14_26_51/0.5)]" data-testid="compare-bar">
          <button type="button" onClick={onOpen} className="btn btn-primary">
            Compare {count === 3 ? "3" : "2"} plans
          </button>
          <button type="button" onClick={onClear} className="btn btn-quiet btn-small">
            Clear ticks
          </button>
          <span className="text-sm text-ink-soft">{count} ticked, up to three at a time.</span>
        </div>
      )}
    </div>
  );
}
