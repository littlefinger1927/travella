import { supabase } from "./supabase";
import { CaptchaError, getCaptchaToken } from "./captcha";

/** Returns the current user id, signing in as an anonymous guest if there is no session. */
export async function ensureGuestSession(): Promise<string> {
  const { data, error: sessionError } = await supabase.auth.getSession();
  // A failed refresh is not "no session": a new guest here would replace a real person.
  if (sessionError) throw sessionError;
  if (data.session) return data.session.user.id;
  // Optional bot protection: with no site key (local dev, e2e) sign in exactly as before.
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const captchaToken = siteKey ? await getCaptchaToken(siteKey) : undefined;
  const { data: signedIn, error } = await supabase.auth.signInAnonymously(
    captchaToken ? { options: { captchaToken } } : undefined,
  );
  if (error && /captcha/i.test(error.message)) throw new CaptchaError();
  if (error || !signedIn.user) throw error ?? new Error("Could not start a guest session");
  return signedIn.user.id;
}

export function messageOf(err: unknown, fallback: string): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return fallback;
}
