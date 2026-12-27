"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import HL from "./kernel";

/** The app's ink, in the engine's four line weights. The plate matches the card behind the drawing. */
const INK = {
  "--hairline-plate": "var(--paper)",
  "--hairline-hi": "var(--ink)",
  "--hairline-edge": "var(--ink-soft)",
  "--hairline-mid": "rgb(14 26 51 / 0.4)",
  "--hairline-lo": "rgb(14 26 51 / 0.18)",
  "--hairline-stroke": "1.1",
} as CSSProperties;

type Mount = (stage: HTMLElement, svg: SVGElement) => () => void;

/** A line drawing that answers the pointer. Decoration only. `plate` is the colour behind it. */
export function Figure({ name, mount, className = "", plate }: { name: string; mount: Mount; className?: string; plate?: string }) {
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    HL.inject(document);
    const svg = HL.mk("svg", { viewBox: "0 0 400 320" }, el);
    const destroy = mount(el, svg);
    return () => {
      destroy();
      svg.remove();
    };
  }, [mount]);

  const style = plate ? ({ ...INK, "--hairline-plate": plate } as CSSProperties) : INK;
  return <div ref={stage} data-hairline={name} aria-hidden="true" style={style} className={className} />;
}
