// tests/rls/account-auth.test.ts
import { describe, expect, it } from "vitest";
import { guest, visitor } from "./helpers";
import { clearMail, uniqueEmail, waitForCode } from "../helpers/mail";

describe("email sign-in on the local stack", () => {
  it("upgrades a guest in place, only after the code", async () => {
    const c = await guest();
    const id = (await c.auth.getUser()).data.user!.id;
    const email = uniqueEmail("upgrade");
    expect((await c.auth.updateUser({ email })).error).toBeNull();
    // Nothing changes until the code proves the address is theirs.
    expect((await c.auth.getUser()).data.user!.is_anonymous).toBe(true);
    const { data, error } = await c.auth.verifyOtp({ email, token: await waitForCode(email), type: "email_change" });
    expect(error).toBeNull();
    expect(data.user!.id).toBe(id);
    expect(data.user!.is_anonymous).toBe(false);
    expect(data.user!.email).toBe(email);
  });

  it("says email_exists for a taken address, and signs that account in by code", async () => {
    const first = await guest();
    const email = uniqueEmail("existing");
    await first.auth.updateUser({ email });
    const { data: made } = await first.auth.verifyOtp({ email, token: await waitForCode(email), type: "email_change" });

    const other = await guest();
    const taken = await other.auth.updateUser({ email });
    expect(taken.error?.code).toBe("email_exists");

    await clearMail(email);
    await new Promise((r) => setTimeout(r, 1100)); // auth.email.max_frequency
    const again = visitor();
    expect((await again.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })).error).toBeNull();
    const { data, error } = await again.auth.verifyOtp({ email, token: await waitForCode(email), type: "email" });
    expect(error).toBeNull();
    expect(data.user!.id).toBe(made.user!.id);
  });

  it("rejects a wrong code", async () => {
    const c = await guest();
    const email = uniqueEmail("wrong");
    await c.auth.updateUser({ email });
    const real = await waitForCode(email);
    const wrong = real === "000000" ? "111111" : "000000";
    const { error } = await c.auth.verifyOtp({ email, token: wrong, type: "email_change" });
    expect(error?.code).toBe("otp_expired");
  });
});

// What the app relies on when two devices ask for the same new address (see confirmCode).
describe("two guests ask for the same new address", () => {
  async function bothAsk() {
    const [a, b] = [await guest(), await guest()];
    const email = uniqueEmail("cross");
    expect((await a.auth.updateUser({ email })).error).toBeNull();
    const codeA = await waitForCode(email);
    await clearMail(email);
    await new Promise((r) => setTimeout(r, 1100)); // auth.email.max_frequency
    expect((await b.auth.updateUser({ email })).error).toBeNull();
    return { a, b, email, codeA, codeB: await waitForCode(email) };
  }

  it("signs in the guest the code was made for, whoever types it", async () => {
    const { a, b, email, codeB } = await bothAsk();
    const idB = (await b.auth.getUser()).data.user!.id;
    const { data, error } = await a.auth.verifyOtp({ email, token: codeB, type: "email_change" });
    expect(error).toBeNull();
    expect(data.user!.id).toBe(idB);
  });

  it("answers the second confirmation with the error the app maps to a new code", async () => {
    const { a, b, email, codeA, codeB } = await bothAsk();
    expect((await a.auth.verifyOtp({ email, token: codeA, type: "email_change" })).error).toBeNull();
    const { error } = await b.auth.verifyOtp({ email, token: codeB, type: "email_change" });
    expect(error?.message).toMatch(/error confirm/i);
    expect((await b.auth.updateUser({ email })).error?.code).toBe("email_exists");
  });
});
