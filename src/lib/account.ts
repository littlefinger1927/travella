// src/lib/account.ts
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { ensureGuestSession } from "./session";
import { CaptchaError, getCaptchaToken } from "./captcha";

/** "upgrade": the guest becomes the account. "existing": sign in to an account that already exists. */
export type CodeFlow = "upgrade" | "existing";
export type TransferResult = "none" | "moved" | "expired" | "failed";

export const TRANSFER_KEY = "travella:guest-transfer";

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

const normalize = (email: string) => email.trim().toLowerCase();

/** The one-time secret that lets an account take over a guest's trips, and the guest it is for. */
type Ticket = { secret: string; guestId: string };

function readTicket(): Ticket | null {
  try {
    const ticket = JSON.parse(localStorage.getItem(TRANSFER_KEY) ?? "null") as Ticket | null;
    return ticket?.secret && ticket.guestId ? ticket : null;
  } catch {
    return null;
  }
}
const dropTicket = () => localStorage.removeItem(TRANSFER_KEY);

/**
 * One tab at a time may sign in with, or claim, the ticket. Other tabs notice a sign-in at once and
 * would otherwise race this one for a ticket that works only once.
 */
function withTicketLock<T>(work: () => Promise<T>): Promise<T> {
  // Browsers offer locks on secure pages only.
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks ? (locks.request(TRANSFER_KEY, work) as Promise<T>) : work();
}

/** Before a guest session can be replaced, keep a ticket for its trips. No trips: no ticket, not even an old one. */
async function prepareTransfer(guestId: string): Promise<void> {
  const { data, error: rpcError } = await supabase.rpc("create_guest_transfer");
  // Already an account on the server (it was confirmed elsewhere): its trips are safe where they are.
  if (rpcError?.message.includes("only a guest can do this")) return dropTicket();
  if (rpcError) throw rpcError;
  // The server counts trips the guest has left too, which this browser cannot see.
  if (!data) return dropTicket();
  localStorage.setItem(TRANSFER_KEY, JSON.stringify({ secret: data as string, guestId } satisfies Ticket));
}

/** This browser's guest is already the account, so there is nothing to move. Pick up the new status. */
async function finishUpgrade(): Promise<void> {
  dropTicket();
  const { error } = await supabase.auth.refreshSession();
  if (error) throw error;
}

/** Email a code. "signed-in" means none was needed: an earlier code worked but its reply was lost. */
export async function requestCode(email: string): Promise<CodeFlow | "signed-in"> {
  const address = normalize(email);
  const userId = await ensureGuestSession();
  // Ask the server: after a lost reply the stored session still says "guest", and updateUser would
  // start changing the account's address.
  const { data: me, error: meError } = await supabase.auth.getUser();
  if (meError) throw meError;
  if (!me.user.is_anonymous) {
    await finishUpgrade();
    return "signed-in";
  }
  // On both paths: even a new address can turn out to sign in someone else (see confirmCode).
  await prepareTransfer(userId);
  const { data, error } = await supabase.auth.updateUser({ email: address });
  if (!error) {
    // An earlier confirmation can still land between the check above and this call.
    if (data.user.is_anonymous || data.user.email !== address) return "upgrade";
    await finishUpgrade();
    return "signed-in";
  }
  if (error.code !== "email_exists") throw error;
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const captchaToken = siteKey ? await getCaptchaToken(siteKey) : undefined;
  const { error: otpError } = await supabase.auth.signInWithOtp({
    email: address,
    options: { shouldCreateUser: false, ...(captchaToken ? { captchaToken } : {}) },
  });
  if (otpError) throw otpError;
  return "existing";
}

export function confirmCode(flow: CodeFlow, email: string, code: string): Promise<TransferResult> {
  return withTicketLock(async () => {
    const { data: before, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const guest = before.session?.user;
    // Always a fresh ticket, while the guest session still exists to make one: the stored one may be expired
    // or replaced on the server, and the guest may have started a first trip after the code was sent.
    if (guest?.is_anonymous) await prepareTransfer(guest.id);
    const { data, error } = await supabase.auth.verifyOtp({
      email: normalize(email),
      token: code.trim(),
      type: flow === "upgrade" ? "email_change" : "email",
    });
    if (error) throw error;
    // Compare users rather than trust the flow: when two devices ask for the same new address, the
    // other device's code signs in the other device's user.
    if (guest && data.user?.id === guest.id) {
      dropTicket();
      await supabase.auth.refreshSession();
      return "none";
    }
    return claimTicket();
  });
}

let claiming: Promise<TransferResult> | null = null;

/** Bring a guest's trips into the signed-in account, if a ticket is waiting. Safe to call any time. */
export async function claimPendingTransfer(): Promise<TransferResult> {
  if (!readTicket()) return "none";
  // A ticket works once, so a second claim made while the first is running would report "expired".
  claiming ??= withTicketLock(claimTicket).finally(() => {
    claiming = null;
  });
  return claiming;
}

async function claimTicket(): Promise<TransferResult> {
  const ticket = readTicket();
  if (!ticket) return "none";
  const { data, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) return "failed";
  const user = data.session?.user;
  if (!user) return "none";
  const sameUser = user.id === ticket.guestId;
  if (user.is_anonymous || sameUser) {
    // Of use only while its own guest is still here. Another guest's ticket is a leftover, and a
    // guest who became the account already has the trips.
    if (!(user.is_anonymous && sameUser)) dropTicket();
    return "none";
  }
  const { error } = await supabase.rpc("claim_guest_transfer", { p_secret: ticket.secret });
  if (error && !/transfer has expired/.test(error.message)) return "failed";
  dropTicket();
  return error ? "expired" : "moved";
}

/**
 * Sign out of this browser. Trips still waiting to move get one more try first; if they still cannot,
 * nothing happens and the answer is "trips-waiting". Call again with `abandonTrips` once the person agrees.
 */
export async function signOut(abandonTrips = false): Promise<"done" | "trips-waiting"> {
  if (!abandonTrips && (await claimPendingTransfer()) === "failed") return "trips-waiting";
  // First, whatever happens next: this looks signed out while the request below is still running, and
  // the next person on this device must not be able to claim it.
  dropTicket();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  // The local session is gone before the server is told, so a network failure still signs out here.
  if (error && !isAuthRetryableFetchError(error)) throw error;
  return "done";
}

const WAITING = "Some earlier trips are still waiting to move into this account, so nothing was deleted. Try again in a moment.";

/**
 * Delete this account, or this guest, for good. Trips still waiting to move in are brought in first,
 * so they go too.
 */
export async function deleteAccount(): Promise<void> {
  if ((await claimPendingTransfer()) === "failed") throw new Error(WAITING);
  let { error } = await supabase.rpc("delete_my_account");
  // Two members of one trip deleting at the same moment can deadlock. The database rolls one back
  // whole, so it is safe to run again.
  if (error?.code === "40P01") ({ error } = await supabase.rpc("delete_my_account"));
  // "not authenticated" from this function means the user is already gone: an earlier try worked.
  if (error && !/not authenticated/.test(error.message)) throw error;
  dropTicket();
  const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
  // The data is gone whatever happens to this request, so it must not be reported as a failure.
  if (signOutError) console.error("Deleted, but signing out reported an error", signOutError);
}

export function deletionMessage(err: unknown): string {
  const { code = "", message = "" } = (err ?? {}) as { code?: string; message?: string };
  if (message === WAITING) return WAITING;
  if (code === "40P01") return "Something else was changing one of your trips. Nothing was deleted. Try again.";
  return "We couldn't confirm that your data was deleted. Check your connection and try again.";
}

export function accountMessage(err: unknown): string {
  if (err instanceof CaptchaError) return err.message;
  const { code = "", message = "" } = (err ?? {}) as { code?: string; message?: string };
  if (code === "otp_expired") return "That code is wrong or has expired. Check it, or ask for a new one.";
  // Another device confirmed this address first, so this code can never work.
  if (/error confirm(ing)? /i.test(message)) return "That code can't be used any more. Ask for a new code.";
  if (/only request this after/i.test(message)) return "We just sent a code. Wait a minute before asking for another.";
  if (code.startsWith("over_")) return "Too many attempts. Wait a few minutes and try again.";
  if (code === "email_address_invalid" || code === "validation_failed") return "Enter a valid email address.";
  if (/error sending/i.test(message)) return "We couldn't send the email. Try again in a moment.";
  return "Something went wrong. Check your connection and try again.";
}
