"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { TRIP_TABS, nextTabForKey, panelDomId, tabDomId, type TripTab } from "@/lib/tripTabs";

type Props = {
  tab: TripTab;
  onSelect: (tab: TripTab) => void;
  /** Small counts shown as text next to a tab label; only shown when above zero. */
  counts?: Partial<Record<TripTab, { n: number; noun: string }>>;
};

/**
 * Trip sections as a WAI-ARIA tab list: one tab stop, Arrow, Home and End move between tabs.
 * The active tab is bold with an underline bar (not only a color), and scrolls into view inside this strip.
 */
export function TripTabs({ tab, onSelect, counts = {} }: Props) {
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = strip.current;
    const el = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !el) return;
    // Scroll only this strip, never the page.
    const left = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
    box.scrollTo({ left: Math.max(0, left), behavior: "auto" });
  }, [tab]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const next = nextTabForKey(tab, e.key);
    if (!next) return;
    e.preventDefault();
    onSelect(next);
    document.getElementById(tabDomId(next))?.focus();
  }

  return (
    <div ref={strip} className="-mx-5 mb-8 overflow-x-auto border-b-2 border-line px-5 sm:mx-0 sm:px-0" data-testid="trip-tabs">
      <div role="tablist" aria-label="Trip sections" onKeyDown={onKeyDown} className="flex min-w-max gap-1">
        {TRIP_TABS.map((t) => {
          const active = t.id === tab;
          const c = counts[t.id];
          return (
            <button
              key={t.id}
              id={tabDomId(t.id)}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={panelDomId(t.id)}
              tabIndex={active ? 0 : -1}
              onClick={() => onSelect(t.id)}
              className={`relative -mb-0.5 inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-4 px-3 text-base text-ink focus-visible:[outline-offset:-3px] sm:px-4 ${
                active ? "border-ink font-bold" : "border-transparent font-semibold text-ink-soft hover:text-ink"
              }`}
            >
              {t.label}
              {c && " "}
              {c && c.n > 0 && (
                <span className="tnum rounded-full bg-mist px-1.5 text-xs font-semibold text-ink-soft">
                  {c.n}
                  <span className="sr-only"> {c.noun}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
