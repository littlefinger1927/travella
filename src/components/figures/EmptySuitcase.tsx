"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import HL from "./kernel";
import { mountSuitcase } from "./suitcase";

/** The app's ink, in the engine's four line weights. The plate matches the card behind the drawing. */
const INK = {
  "--hairline-plate": "var(--paper)",
  "--hairline-hi": "var(--ink)",
  "--hairline-edge": "var(--ink-soft)",
  "--hairline-mid": "rgb(14 26 51 / 0.4)",
  "--hairline-lo": "rgb(14 26 51 / 0.18)",
  "--hairline-stroke": "1.1",
} as CSSProperties;

/** An open suitcase with nothing in it, for screens with nothing to show yet. Decoration only. */
export function EmptySuitcase({ className = "" }: { className?: string }) {
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    HL.inject(document);
    const svg = HL.mk("svg", { viewBox: "0 0 400 320" }, el);
    const destroy = mountSuitcase(el, svg);
    return () => {
      destroy();
      svg.remove();
    };
  }, []);

  return <div ref={stage} data-hairline="suitcase" aria-hidden="true" style={INK} className={className} />;
}
