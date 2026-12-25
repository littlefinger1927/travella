// src/lib/account.ts
import { supabase } from "./supabase";
import { ensureGuestSession } from "./session";
import { CaptchaError, getCaptchaToken } from "./captcha";

/** "upgrade": the guest becomes the account. "existing": sign in to an account that already exists. */
export type CodeFlow = "upgrade" | "existing";
export type TransferResult = "none" | "moved" | "expired" | "failed";

export const TRANSFER_KEY = "travella:guest-transfer";

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

const normalize = (email: string) => email.trim().toLowerCase();

/** Before leaving a guest session that has trips, keep a one-time ticket to bring them along. */
async function prepareTransfer(userId: string): Promise<void> {
  const { count, error } = await supabase.from("members").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (error) throw error;
  if (!count) return;
  const { data, error: rpcError } = await supabase.rpc("create_guest_transfer");
  if (rpcError) throw rpcError;
  localStorage.setItem(TRANSFER_KEY, data as string);
}

export async function requestCode(email: string): Promise<CodeFlow> {
  const address = normalize(email);
  const userId = await ensureGuestSession();
  const { error } = await supabase.auth.updateUser({ email: address });
  if (!error) return "upgrade";
  if (error.code !== "email_exists") throw error;
  await prepareTransfer(userId);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const captchaToken = siteKey ? await getCaptchaToken(siteKey) : undefined;
  const { error: otpError } = await supabase.auth.signInWithOtp({
    email: address,
    options: { shouldCreateUser: false, ...(captchaToken ? { captchaToken } : {}) },
  });
  if (otpError) throw otpError;
  return "existing";
}

export async function confirmCode(flow: CodeFlow, email: string, code: string): Promise<TransferResult> {
  const { error } = await supabase.auth.verifyOtp({
    email: normalize(email),
    token: code.trim(),
    type: flow === "upgrade" ? "email_change" : "email",
  });
  if (error) throw error;
  if (flow === "upgrade") {
    // Same user, nothing to move. A ticket from an abandoned attempt would now be useless.
    localStorage.removeItem(TRANSFER_KEY);
    await supabase.auth.refreshSession();
    return "none";
  }
  return claimPendingTransfer();
}

let claiming: Promise<TransferResult> | null = null;

/** Bring a guest's trips into the signed-in account, if a ticket is waiting. Safe to call any time. */
export function claimPendingTransfer(): Promise<TransferResult> {
  // A ticket works once, so a second claim made while the first is running would report "expired".
  claiming ??= claimTicket().finally(() => {
    claiming = null;
  });
  return claiming;
}

async function claimTicket(): Promise<TransferResult> {
  const secret = localStorage.getItem(TRANSFER_KEY);
  if (!secret) return "none";
  const { data } = await supabase.auth.getSession();
  if (!data.session || data.session.user.is_anonymous) return "none";
  const { error } = await supabase.rpc("claim_guest_transfer", { p_secret: secret });
  if (error && !/transfer has expired/.test(error.message)) return "failed";
  localStorage.removeItem(TRANSFER_KEY);
  return error ? "expired" : "moved";
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) throw error;
  localStorage.removeItem(TRANSFER_KEY);
}

export function accountMessage(err: unknown): string {
  if (err instanceof CaptchaError) return err.message;
  const { code = "", message = "" } = (err ?? {}) as { code?: string; message?: string };
  if (code === "otp_expired") return "That code is wrong or has expired. Check it, or ask for a new one.";
  if (code.startsWith("over_")) return "Too many attempts. Wait a few minutes and try again.";
  if (code === "email_address_invalid" || code === "validation_failed") return "Enter a valid email address.";
  if (/error sending/i.test(message)) return "We couldn't send the email. Try again in a moment.";
  return "Something went wrong. Check your connection and try again.";
}
