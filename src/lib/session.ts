import { supabase } from "./supabase";

/** Returns the current user id, signing in as an anonymous guest if there is no session. */
export async function ensureGuestSession(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session.user.id;
  const { data: signedIn, error } = await supabase.auth.signInAnonymously();
  if (error || !signedIn.user) throw error ?? new Error("Could not start a guest session");
  return signedIn.user.id;
}

export function messageOf(err: unknown, fallback: string): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return fallback;
}
