import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();

describe("the code step kept for a reload", () => {
  beforeEach(() => {
    vi.resetModules();
    store.clear();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });

  it("survives a reload until it is cleared", async () => {
    (await import("./codeStep")).setCodeStep({ flow: "existing", email: "a@b.co" });
    vi.resetModules(); // a reload
    const after = await import("./codeStep");
    expect(after.codeStep()).toEqual({ flow: "existing", email: "a@b.co" });
    expect(after.codeStep()).toBe(after.codeStep());
    after.setCodeStep(null);
    expect(after.codeStep()).toBeNull();
    expect(store.size).toBe(0);
  });

  it("ignores anything it did not write", async () => {
    for (const bad of ["{", "null", '{"flow":"other","email":"a@b.co"}', '{"flow":"upgrade"}']) {
      vi.resetModules();
      store.set("travella:code-step", bad);
      expect((await import("./codeStep")).codeStep()).toBeNull();
    }
  });

  it("still works in memory when storage is blocked", async () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    });
    const m = await import("./codeStep");
    const heard = vi.fn();
    m.subscribeCodeStep(heard);
    m.setCodeStep({ flow: "upgrade", email: "a@b.co" });
    expect(m.codeStep()).toEqual({ flow: "upgrade", email: "a@b.co" });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
