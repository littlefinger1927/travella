import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auth, getCaptchaToken } = vi.hoisted(() => ({
  auth: { getSession: vi.fn(), signInAnonymously: vi.fn() },
  getCaptchaToken: vi.fn(),
}));
vi.mock("./supabase", () => ({ supabase: { auth } }));
vi.mock("./captcha", async (orig) => ({ ...(await orig<typeof import("./captcha")>()), getCaptchaToken }));

import { ensureGuestSession } from "./session";
import { CaptchaError } from "./captcha";

describe("ensureGuestSession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.getSession.mockResolvedValue({ data: { session: null } });
    auth.signInAnonymously.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reuses an existing session without any captcha", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "key");
    auth.getSession.mockResolvedValue({ data: { session: { user: { id: "existing" } } } });
    await expect(ensureGuestSession()).resolves.toBe("existing");
    expect(getCaptchaToken).not.toHaveBeenCalled();
    expect(auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it("throws a failed refresh instead of replacing the person with a new guest", async () => {
    auth.getSession.mockResolvedValue({ data: { session: null }, error: new Error("refresh failed") });
    await expect(ensureGuestSession()).rejects.toThrow("refresh failed");
    expect(auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it("signs in exactly as before when no site key is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    await expect(ensureGuestSession()).resolves.toBe("u1");
    expect(getCaptchaToken).not.toHaveBeenCalled();
    expect(auth.signInAnonymously).toHaveBeenCalledWith(undefined);
  });

  it("passes the Turnstile token to signInAnonymously when a site key is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
    getCaptchaToken.mockResolvedValue("tok");
    await expect(ensureGuestSession()).resolves.toBe("u1");
    expect(getCaptchaToken).toHaveBeenCalledWith("site-key");
    expect(auth.signInAnonymously).toHaveBeenCalledWith({ options: { captchaToken: "tok" } });
  });

  it("surfaces a failed token as a CaptchaError and does not sign in", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
    getCaptchaToken.mockRejectedValue(new CaptchaError());
    await expect(ensureGuestSession()).rejects.toBeInstanceOf(CaptchaError);
    expect(auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it("turns a server-side captcha rejection into the friendly error", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
    getCaptchaToken.mockResolvedValue("tok");
    auth.signInAnonymously.mockResolvedValue({ data: { user: null }, error: { message: "captcha verification process failed" } });
    await expect(ensureGuestSession()).rejects.toBeInstanceOf(CaptchaError);
  });
});
