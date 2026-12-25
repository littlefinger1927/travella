// src/lib/account.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth, rpc, from, ensureGuestSession } = vi.hoisted(() => ({
  auth: { getSession: vi.fn(), updateUser: vi.fn(), signInWithOtp: vi.fn(), verifyOtp: vi.fn(), refreshSession: vi.fn(), signOut: vi.fn() },
  rpc: vi.fn(),
  from: vi.fn(),
  ensureGuestSession: vi.fn(),
}));
vi.mock("./supabase", () => ({ supabase: { auth, rpc, from } }));
vi.mock("./session", () => ({ ensureGuestSession }));

import { accountMessage, claimPendingTransfer, confirmCode, isEmail, requestCode, signOut, TRANSFER_KEY } from "./account";
import { CaptchaError } from "./captcha";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const memberCount = (count: number) => from.mockReturnValue({ select: () => ({ eq: () => Promise.resolve({ count, error: null }) }) });
const session = (isAnonymous: boolean) =>
  auth.getSession.mockResolvedValue({ data: { session: { user: { id: "u", email: "a@b.co", is_anonymous: isAnonymous } } } });

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  ensureGuestSession.mockResolvedValue("u");
  auth.updateUser.mockResolvedValue({ error: null });
  auth.signInWithOtp.mockResolvedValue({ error: null });
  auth.verifyOtp.mockResolvedValue({ error: null });
  auth.signOut.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ data: "secret", error: null });
  memberCount(1);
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
    expect(store.get(TRANSFER_KEY)).toBe("secret");
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: "a@b.co", options: { shouldCreateUser: false } });
  });

  it("takes no ticket when the guest has no trips", async () => {
    auth.updateUser.mockResolvedValue({ error: { code: "email_exists" } });
    memberCount(0);
    await requestCode("a@b.co");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("throws other errors", async () => {
    auth.updateUser.mockResolvedValue({ error: { code: "over_email_send_rate_limit" } });
    await expect(requestCode("a@b.co")).rejects.toMatchObject({ code: "over_email_send_rate_limit" });
  });
});

describe("confirmCode and claiming", () => {
  it("verifies an upgrade and drops any stale ticket", async () => {
    store.set(TRANSFER_KEY, "old");
    await expect(confirmCode("upgrade", "a@b.co", " 123456 ")).resolves.toBe("none");
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: "a@b.co", token: "123456", type: "email_change" });
    expect(store.has(TRANSFER_KEY)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("claims the ticket after signing in to an existing account", async () => {
    store.set(TRANSFER_KEY, "s");
    session(false);
    await expect(confirmCode("existing", "a@b.co", "123456")).resolves.toBe("moved");
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: "a@b.co", token: "123456", type: "email" });
    expect(rpc).toHaveBeenCalledWith("claim_guest_transfer", { p_secret: "s" });
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("does nothing while still a guest", async () => {
    store.set(TRANSFER_KEY, "s");
    await expect(claimPendingTransfer()).resolves.toBe("none");
    expect(store.get(TRANSFER_KEY)).toBe("s");
  });

  it("forgets an expired ticket but keeps one that failed for another reason", async () => {
    session(false);
    store.set(TRANSFER_KEY, "s");
    rpc.mockResolvedValue({ error: { message: "fetch failed" } });
    await expect(claimPendingTransfer()).resolves.toBe("failed");
    expect(store.get(TRANSFER_KEY)).toBe("s");
    rpc.mockResolvedValue({ error: { message: "this transfer has expired" } });
    await expect(claimPendingTransfer()).resolves.toBe("expired");
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });

  it("shares one claim between callers that overlap, so the ticket is not spent twice", async () => {
    session(false);
    store.set(TRANSFER_KEY, "s");
    await expect(Promise.all([claimPendingTransfer(), claimPendingTransfer()])).resolves.toEqual(["moved", "moved"]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("tries again once a failed claim has finished", async () => {
    session(false);
    store.set(TRANSFER_KEY, "s");
    rpc.mockResolvedValueOnce({ error: { message: "fetch failed" } });
    await expect(claimPendingTransfer()).resolves.toBe("failed");
    await expect(claimPendingTransfer()).resolves.toBe("moved");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("signs out this browser only and drops the ticket", async () => {
    store.set(TRANSFER_KEY, "s");
    await signOut();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(store.has(TRANSFER_KEY)).toBe(false);
  });
});

describe("messages", () => {
  it("speaks plainly", () => {
    expect(accountMessage({ code: "otp_expired" })).toContain("wrong or has expired");
    expect(accountMessage({ code: "over_email_send_rate_limit" })).toContain("Too many attempts");
    expect(accountMessage({ code: "email_address_invalid" })).toContain("valid email");
    expect(accountMessage({ message: "Error sending magic link email" })).toContain("couldn't send");
    expect(accountMessage(new CaptchaError())).toContain("robot");
    expect(accountMessage(new Error("boom"))).toContain("Check your connection");
  });

  it("checks the shape of an address", () => {
    expect(isEmail(" a@b.co ")).toBe(true);
    expect(isEmail("a@b")).toBe(false);
    expect(isEmail("ab.co")).toBe(false);
  });
});
