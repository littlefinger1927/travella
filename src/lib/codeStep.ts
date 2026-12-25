import { useSyncExternalStore } from "react";
import type { CodeFlow } from "./account";

/** A code is on its way to this address. Kept for the tab, so a reload does not lose the place to type it. */
export type CodeStep = { flow: CodeFlow; email: string };

const KEY = "travella:code-step";
let current: CodeStep | null | undefined;
const listeners = new Set<() => void>();

function stored(): CodeStep | null {
  try {
    const step = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as CodeStep | null;
    return step && (step.flow === "upgrade" || step.flow === "existing") && typeof step.email === "string" ? step : null;
  } catch {
    return null;
  }
}

export function codeStep(): CodeStep | null {
  if (current === undefined) current = stored();
  return current;
}

export function setCodeStep(step: CodeStep | null): void {
  current = step;
  try {
    if (step) sessionStorage.setItem(KEY, JSON.stringify(step));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage is blocked: the step still works until the page is reloaded.
  }
  for (const l of listeners) l();
}

export function subscribeCodeStep(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useCodeStep = () => useSyncExternalStore(subscribeCodeStep, codeStep, () => null);
