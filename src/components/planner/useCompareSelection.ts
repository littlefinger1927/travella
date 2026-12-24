"use client";

import { useCallback, useState } from "react";

export const MAX_COMPARE = 3;

/**
 * Which plans are ticked for comparison: at most three, in the order they were ticked. Ticking a fourth
 * is refused with a friendly message instead of silently dropping one.
 */
export function useCompareSelection(max = MAX_COMPARE) {
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  const toggle = useCallback(
    (id: string) => {
      setSelected((current) => {
        if (current.includes(id)) {
          setMessage(null);
          return current.filter((x) => x !== id);
        }
        if (current.length >= max) {
          setMessage(`You can compare up to ${max === 3 ? "three" : max} plans at a time. Untick one to pick another.`);
          return current;
        }
        setMessage(null);
        return [...current, id];
      });
    },
    [max],
  );
  const clear = useCallback(() => {
    setSelected([]);
    setMessage(null);
  }, []);
  /** Drops ids that are no longer around (a plan was dismissed or applied). */
  const keepOnly = useCallback((ids: ReadonlySet<string>) => setSelected((cur) => (cur.every((id) => ids.has(id)) ? cur : cur.filter((id) => ids.has(id)))), []);
  return { selected, message, toggle, clear, keepOnly };
}
