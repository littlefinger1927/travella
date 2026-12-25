import { useSyncExternalStore } from "react";
import { supabase } from "./supabase";

// Who this browser's session belongs to, for every page. One listener stays on for the life of the
// tab, so a page Next.js keeps mounted but hidden is already up to date when it is shown again.
// Sign-ins and sign-outs in other tabs arrive here too.
let current: { id: string | null; email: string | null } | undefined;
let started = false;
const listeners = new Set<() => void>();

export function subscribeSessionUser(listener: () => void): () => void {
  listeners.add(listener);
  if (!started) {
    started = true;
    // Fires once with the current session, then on every change. No Supabase calls inside it.
    supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      current = { id: user?.id ?? null, email: user && !user.is_anonymous ? (user.email ?? null) : null };
      for (const l of listeners) l();
    });
  }
  return () => void listeners.delete(listener);
}

export const sessionUserId = () => (current ? current.id : undefined);
export const accountEmail = () => (current ? current.email : undefined);
const unknown = () => undefined;

/**
 * The session's user id: `undefined` while loading, `null` with no session. The same person signing
 * in again (Supabase repeats SIGNED_IN on tab focus) gives the same id, so nothing re-renders.
 */
export const useSessionUserId = () => useSyncExternalStore(subscribeSessionUser, sessionUserId, unknown);

/** The signed-in account's email. `undefined` while loading, `null` for guests and visitors. */
export const useAccountEmail = () => useSyncExternalStore(subscribeSessionUser, accountEmail, unknown);
