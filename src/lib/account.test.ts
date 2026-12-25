// src/lib/account.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth, rpc, ensureGuestSession } = vi.hoisted(() => ({
  auth: { getSession: vi.fn(), getUser: vi.fn(), updateUser: vi.fn(), signInWithOtp: vi.fn(), verifyOtp: vi.fn(), refreshSession: vi.fn(), signOut: vi.fn() },
  rpc: vi.fn(),
  ensureGuestSession: vi.fn(),
}));
vi.mock("./supabase", () => ({ supabase: { auth, rpc } }));
vi.mock("./session", () => ({ ensureGuestSession }));

import { accountMessage, claimPendingTransfer, confirmCode, deleteAccount, deletionMessage, isEmail, requestCode, signOut, TRANSFER_KEY } from "./account";
import { CaptchaError } from "./captcha";
import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

/** "u" is this browser's guest; "acct" is the account it signs in to. */
const session = (isAnonymous: boolean, id = isAnonymous ? "u" : "acct") =>
  auth.getSession.mockResolvedValue({ data: { session: { user: { id, email: "a@b.co", is_anonymous: isAnonymous } } }, error: null });
const signsInAs = (id: string) =>
  auth.verifyOtp.mockImplementation(async () => {
    session(false, id);
    return { data: { user: { id } }, error: null };
  });
const putTicket = (secret: string, guestId = "u") => store.set(TRANSFER_KEY, JSON.stringify({ secret, guestId }));
const ticket = () => JSON.parse(store.get(TRANSFER_KEY) ?? "null");

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  ensureGuestSession.mockResolvedValue("u");
  auth.getUser.mockResolvedValue({ data: { user: { id: "u", is_anonymous: true } }, error: null });
  auth.updateUser.mockResolvedValue({ data: { user: { id: "u", is_anonymous: true, new_email: "a@b.co" } }, error: null });
  auth.refreshSession.mockResolvedValue({ error: null });
  auth.signInWithOtp.mockResolvedValue({ error: null });
  signsInAs("u");
  auth.signOut.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ data: "secret", error: null });
  session(true);
});

describe("requestCode", () => {
  it("upgrades the guest for a new address, tidying case and spaces", async () => {
    await expect(requestCode("  New@Example.com ")).resolves.toBe("upgrade");
    expect(auth.updateUser).toHaveBeenCalledWith({ email: "new@example.com" });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("takes a transfer ticket before signing in to an existing account", async () => {
    auth.updateUser.mockResolvedValue({ error: { code: "email_exists" } });
    await expect(requestCode("a@b.co")).resolves.toBe("existing");
    expect(rpc).toHaveBeenCalledWith("create_guest_transfer");
    expect(ticket()).toEqual({ secret: "secret", guestId: "u" });
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: "a@b.co", options: { shouldCreateUser: false } });
  });

  it("takes the ticket before any code is sent, for a new address too", async () => {
    auth.updateUser.mockImplementation(async () => {
      expect(ticket()).toEqual({ secret: "secret", guestId: "u" });
      return { data: { user: { id: "u", is_anonymous: true } }, error: null };
    });
    await expect(requestCode("new@b.co")).resolves.toBe("upgrade");
    expect(rpc).toHaveBeenCalledWith("create_guest_transfer");
  });

  it("sends no code when the ticket cannot be taken", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    await expect(requestCode("a@b.co")).rejects.toBeTruthy();
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("takes no ticket when the guest has no trips, and clears an old one", async () => {
    putTicket("old", "earlier-guest");
    auth.updateUser.mockResolvedValue({ data: { user: null }, error: { code: "email_exists" } });
    rpc.mockResolvedValue({ data: null, error: null });
    await requestCode("a@b.co");
    expect(rpc).toHaveBeenCalledWith("create_guest_transfer");
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("is already signed in when the server confirmed this address but the reply was lost", async () => {
    auth.updateUser.mockResolvedValue({ data: { user: { id: "u", is_anonymous: false, email: "a@b.co" } }, error: null });
    await expect(requestCode("A@b.co")).resolves.toBe("signed-in");
    expect(auth.refreshSession).toHaveBeenCalled();
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("never starts an email change on a guest the server already made an account", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "u", is_anonymous: false, email: "first@b.co" } }, error: null });
    await expect(requestCode("second@b.co")).resolves.toBe("signed-in");
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(auth.refreshSession).toHaveBeenCalled();
  });

  it("throws other errors", async () => {
    auth.updateUser.mockResolvedValue({ error: { code: "over_email_send_rate_limit" } });
    await expect(requestCode("a@b.co")).rejects.toMatchObject({ code: "over_email_send_rate_limit" });
  });
});

describe("confirmCode and claiming", () => {
  it("still checks the code when this guest is already an account on the server", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "only a guest can do this" } });
    auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "Error confirm email" } });
    await expect(confirmCode("upgrade", "a@b.co", "123456")).rejects.toMatchObject({ message: "Error confirm email" });
  });

  it("replaces this guest's old ticket just before the code is checked, and claims with the new one", async () => {
    // The stored ticket can be dead on the server: expired, or replaced by a resend whose reply was lost.
    putTicket("dead");
    rpc.mockImplementation(async (name: string) => ({ data: name === "create_guest_transfer" ? "fresh" : 1, error: null }));
    signsInAs("acct");
    await expect(confirmCode("existing", "a@b.co", "123456")).resolves.toBe("moved");
    expect(rpc.mock.calls).toEqual([["create_guest_transfer"], ["claim_guest_transfer", { p_secret: "fresh" }]]);
  });

  it("verifies an upgrade and drops any stale ticket", async () => {
    putTicket("old");
    await expect(confirmCode("upgrade", "a@b.co", " 123456 ")).resolves.toBe("none");
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: "a@b.co", token: "123456", type: "email_change" });
    expect(store.has(TRANSFER_KEY)).toBe(false);
    expect(rpc).not.toHaveBeenCalledWith("claim_guest_transfer", expect.anything());
  });

  it("claims the ticket after signing in to an existing account", async () => {
    putTicket("s");
    signsInAs("acct");
    await expect(confirmCode("existing", "a@b.co", "123456")).resolves.toBe("moved");
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: "a@b.co", token: "123456", type: "email" });
    expect(rpc).toHaveBeenCalledWith("claim_guest_transfer", { p_secret: "secret" });
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("brings the trips along when an upgrade code signs in someone else", async () => {
    // Two devices asked for the same new address: the other device's code returns the other user.
    putTicket("s");
    signsInAs("other-device");
    await expect(confirmCode("upgrade", "a@b.co", "123456")).resolves.toBe("moved");
    expect(rpc).toHaveBeenCalledWith("claim_guest_transfer", { p_secret: "secret" });
  });

  it("takes a ticket at the last moment for a trip made after the code was sent", async () => {
    signsInAs("acct");
    await expect(confirmCode("existing", "a@b.co", "123456")).resolves.toBe("moved");
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["create_guest_transfer", "claim_guest_transfer"]);
  });

  it("does not replace the session when the current one cannot be read", async () => {
    auth.getSession.mockResolvedValue({ data: { session: null }, error: new AuthRetryableFetchError("offline", 0) });
    await expect(confirmCode("existing", "a@b.co", "123456")).rejects.toThrow("offline");
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it("reports failed, and keeps the ticket, when the session cannot be read", async () => {
    putTicket("s");
    auth.getSession.mockResolvedValue({ data: { session: null }, error: new AuthRetryableFetchError("offline", 0) });
    await expect(claimPendingTransfer()).resolves.toBe("failed");
    expect(ticket()).toEqual({ secret: "s", guestId: "u" });
  });

  it("drops a ticket that belongs to another guest, or to a guest who became this account", async () => {
    putTicket("s", "earlier-guest");
    await expect(claimPendingTransfer()).resolves.toBe("none");
    expect(store.has(TRANSFER_KEY)).toBe(false);
    putTicket("s", "acct");
    session(false);
    await expect(claimPendingTransfer()).resolves.toBe("none");
    expect(store.has(TRANSFER_KEY)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does nothing while still a guest", async () => {
    putTicket("s");
    await expect(claimPendingTransfer()).resolves.toBe("none");
    expect(ticket()).toEqual({ secret: "s", guestId: "u" });
  });

  it("forgets an expired ticket but keeps one that failed for another reason", async () => {
    session(false);
    putTicket("s");
    rpc.mockResolvedValue({ error: { message: "fetch failed" } });
    await expect(claimPendingTransfer()).resolves.toBe("failed");
    expect(ticket()).toEqual({ secret: "s", guestId: "u" });
    rpc.mockResolvedValue({ error: { message: "this transfer has expired" } });
    await expect(claimPendingTransfer()).resolves.toBe("expired");
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("shares one claim between callers that overlap, so the ticket is not spent twice", async () => {
    session(false);
    putTicket("s");
    await expect(Promise.all([claimPendingTransfer(), claimPendingTransfer()])).resolves.toEqual(["moved", "moved"]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("tries again once a failed claim has finished", async () => {
    session(false);
    putTicket("s");
    rpc.mockResolvedValueOnce({ error: { message: "fetch failed" } });
    await expect(claimPendingTransfer()).resolves.toBe("failed");
    await expect(claimPendingTransfer()).resolves.toBe("moved");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

});

describe("signOut", () => {
  beforeEach(() => session(false));

  it("moves waiting trips first, then signs out this browser only", async () => {
    putTicket("s");
    await expect(signOut()).resolves.toBe("done");
    expect(rpc).toHaveBeenCalledWith("claim_guest_transfer", { p_secret: "s" });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("stops when waiting trips still cannot move, until told to abandon them", async () => {
    putTicket("s");
    rpc.mockResolvedValue({ error: { message: "fetch failed" } });
    await expect(signOut()).resolves.toBe("trips-waiting");
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(ticket()).toEqual({ secret: "s", guestId: "u" });
    await expect(signOut(true)).resolves.toBe("done");
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("counts as signed out when only the network failed", async () => {
    putTicket("s");
    auth.signOut.mockImplementation(async () => {
      // The page looks signed out while this request is still running, so the ticket must be gone already.
      expect(store.has(TRANSFER_KEY)).toBe(false);
      return { error: new AuthRetryableFetchError("Failed to fetch", 0) };
    });
    await expect(signOut(true)).resolves.toBe("done");
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("drops the ticket even when signing out reports another error", async () => {
    putTicket("s");
    auth.signOut.mockResolvedValue({ error: new AuthApiError("nope", 400, "bad") });
    await expect(signOut(true)).rejects.toThrow("nope");
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });
});

describe("deleteAccount", () => {
  const deletes = () => rpc.mock.calls.filter((c) => c[0] === "delete_my_account").length;
  const deadlock = { data: null, error: { code: "40P01", message: "deadlock detected" } };
  beforeEach(() => rpc.mockResolvedValue({ data: null, error: null }));

  it("deletes, drops any ticket and signs this browser out", async () => {
    putTicket("s", "u");
    await deleteAccount();
    expect(rpc).toHaveBeenCalledWith("delete_my_account");
    expect(store.has(TRANSFER_KEY)).toBe(false);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("deletes nothing while trips are still waiting to move in", async () => {
    session(false);
    putTicket("s");
    rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    await expect(deleteAccount()).rejects.toThrow("trips are still waiting");
    expect(rpc).not.toHaveBeenCalledWith("delete_my_account");
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("tries once more after a database deadlock", async () => {
    rpc.mockResolvedValueOnce(deadlock);
    await deleteAccount();
    expect(deletes()).toBe(2);
    expect(auth.signOut).toHaveBeenCalled();
  });

  it("gives up after a second deadlock, and stays signed in", async () => {
    rpc.mockResolvedValue(deadlock);
    const failed = await deleteAccount().catch((e: unknown) => e);
    expect(deletes()).toBe(2);
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(deletionMessage(failed)).toContain("Nothing was deleted. Try again.");
  });

  it("finishes when an earlier attempt deleted the user but its reply was lost", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "not authenticated" } });
    await deleteAccount();
    expect(auth.signOut).toHaveBeenCalled();
  });

  it("does not claim nothing was deleted when the reply never came", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    const failed = await deleteAccount().catch((e: unknown) => e);
    expect(deletionMessage(failed)).toContain("couldn't confirm");
    expect(deletes()).toBe(1);
  });

  it("counts as done when only signing out fails", async () => {
    auth.signOut.mockResolvedValue({ error: new AuthApiError("nope", 500, "unexpected_failure") });
    await expect(deleteAccount()).resolves.toBeUndefined();
  });
});

describe("messages", () => {
  it("speaks plainly", () => {
    expect(accountMessage({ code: "otp_expired" })).toContain("wrong or has expired");
    expect(accountMessage({ code: "over_email_send_rate_limit" })).toContain("Too many attempts");
    expect(accountMessage({ code: "email_address_invalid" })).toContain("valid email");
    expect(accountMessage({ message: "Error sending magic link email" })).toContain("couldn't send");
    expect(accountMessage({ message: "Error confirm email" })).toContain("Ask for a new code");
    expect(accountMessage({ code: "over_email_send_rate_limit", message: "For security purposes, you can only request this after 42 seconds." })).toContain("Wait a minute");
    expect(accountMessage(new CaptchaError())).toContain("robot");
    expect(accountMessage(new Error("boom"))).toContain("Check your connection");
  });

  it("checks the shape of an address", () => {
    expect(isEmail(" a@b.co ")).toBe(true);
    expect(isEmail("a@b")).toBe(false);
    expect(isEmail("ab.co")).toBe(false);
  });
});
