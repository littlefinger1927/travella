import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth } = vi.hoisted(() => ({ auth: { onAuthStateChange: vi.fn() } }));
vi.mock("./supabase", () => ({ supabase: { auth } }));

describe("the current session's user", () => {
  beforeEach(() => {
    vi.resetModules();
    auth.onAuthStateChange.mockReset();
  });

  async function start() {
    const store = await import("./sessionUser");
    const heard = vi.fn();
    const stop = store.subscribeSessionUser(heard);
    const emit = auth.onAuthStateChange.mock.calls[0][0] as (event: string, session: unknown) => void;
    return { store, heard, stop, emit };
  }
  const as = (id: string, email?: string) => ({ user: { id, email, is_anonymous: !email } });

  it("is undefined until known, then an id, or null with no session", async () => {
    const { store, emit } = await start();
    expect(store.sessionUserId()).toBeUndefined();
    emit("INITIAL_SESSION", null);
    expect(store.sessionUserId()).toBeNull();
    emit("SIGNED_IN", as("a"));
    expect(store.sessionUserId()).toBe("a");
  });

  it("keeps the same id when SIGNED_IN fires again on tab focus", async () => {
    const { store, emit } = await start();
    emit("INITIAL_SESSION", as("a"));
    const before = store.sessionUserId();
    emit("SIGNED_IN", as("a"));
    expect(Object.is(store.sessionUserId(), before)).toBe(true);
  });

  it("follows changes while no page is listening, so a page shown again is up to date", async () => {
    const { store, heard, stop, emit } = await start();
    emit("INITIAL_SESSION", as("a", "a@b.co"));
    expect(store.accountEmail()).toBe("a@b.co");
    stop();
    heard.mockClear();
    emit("SIGNED_OUT", null);
    expect(heard).not.toHaveBeenCalled();
    expect(store.sessionUserId()).toBeNull();
    expect(store.accountEmail()).toBeNull();
    store.subscribeSessionUser(heard);
    expect(auth.onAuthStateChange).toHaveBeenCalledTimes(1);
  });

  it("gives no email for a guest", async () => {
    const { store, emit } = await start();
    emit("INITIAL_SESSION", as("a"));
    expect(store.accountEmail()).toBeNull();
  });
});
