import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAPTCHA_FRIENDLY_MESSAGE, CaptchaError, getCaptchaToken, type CaptchaDeps, type TurnstileApi, type TurnstileRenderOptions } from "./captcha";

function setup(opts: { turnstile?: boolean; loadFails?: boolean; loadNever?: boolean } = {}) {
  const { turnstile = true, loadFails = false, loadNever = false } = opts;
  const renders: { container: unknown; options: TurnstileRenderOptions }[] = [];
  const removed: string[] = [];
  const containers: unknown[] = [];
  const removedContainers: unknown[] = [];
  const api: TurnstileApi = {
    render: (container, options) => {
      renders.push({ container, options });
      return `widget-${renders.length}`;
    },
    remove: (id) => void removed.push(id),
  };
  const deps: CaptchaDeps = {
    getTurnstile: () => (turnstile ? api : undefined),
    loadScript: () => (loadNever ? new Promise<void>(() => {}) : loadFails ? Promise.reject(new Error("offline")) : Promise.resolve()),
    createContainer: () => {
      const c = { id: containers.length };
      containers.push(c);
      return c;
    },
    removeContainer: (c) => void removedContainers.push(c),
    showContainer: vi.fn(),
    hideContainer: vi.fn(),
  };
  return { deps, renders, removed, containers, removedContainers };
}

describe("getCaptchaToken", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("renders a widget for the site key and resolves with its token, then cleans up", async () => {
    const s = setup();
    const p = getCaptchaToken("site-key", s.deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.renders).toHaveLength(1);
    expect(s.renders[0].options.sitekey).toBe("site-key");
    expect(s.renders[0].container).toBe(s.containers[0]);
    s.renders[0].options.callback("tok-123");
    await expect(p).resolves.toBe("tok-123");
    expect(s.removed).toEqual(["widget-1"]);
    expect(s.removedContainers).toEqual([s.containers[0]]);
  });

  it("shows the container only for a visible challenge", async () => {
    const s = setup();
    const p = getCaptchaToken("k", s.deps);
    await vi.advanceTimersByTimeAsync(0);
    s.renders[0].options["before-interactive-callback"]?.();
    expect(s.deps.showContainer).toHaveBeenCalledWith(s.containers[0]);
    s.renders[0].options["after-interactive-callback"]?.();
    expect(s.deps.hideContainer).toHaveBeenCalledWith(s.containers[0]);
    s.renders[0].options.callback("t");
    await p;
  });

  it("rejects with a friendly error when the widget reports an error, and cleans up", async () => {
    const s = setup();
    const p = getCaptchaToken("k", s.deps);
    const assertion = expect(p).rejects.toThrow(CaptchaError);
    await vi.advanceTimersByTimeAsync(0);
    s.renders[0].options["error-callback"]?.("300030");
    await assertion;
    await expect(p).rejects.toThrow(CAPTCHA_FRIENDLY_MESSAGE);
    expect(s.removed).toEqual(["widget-1"]);
    expect(s.removedContainers).toHaveLength(1);
  });

  it("rejects when the script cannot be loaded", async () => {
    const s = setup({ loadFails: true });
    await expect(getCaptchaToken("k", s.deps)).rejects.toThrow(CaptchaError);
    expect(s.renders).toHaveLength(0);
    expect(s.containers).toHaveLength(0);
  });

  it("rejects when the script loaded but window.turnstile is missing", async () => {
    const s = setup({ turnstile: false });
    await expect(getCaptchaToken("k", s.deps)).rejects.toThrow(CaptchaError);
  });

  it("times out instead of hanging when no token ever arrives", async () => {
    const s = setup();
    const p = getCaptchaToken("k", s.deps, 20_000);
    const assertion = expect(p).rejects.toThrow(CaptchaError);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(s.removed).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    await assertion;
    expect(s.removed).toEqual(["widget-1"]);
    expect(s.removedContainers).toHaveLength(1);
  });

  it("times out when the script never finishes loading, and creates nothing later", async () => {
    const s = setup({ loadNever: true });
    const p = getCaptchaToken("k", s.deps, 1000);
    const assertion = expect(p).rejects.toThrow(CaptchaError);
    await vi.advanceTimersByTimeAsync(1001);
    await assertion;
    await vi.advanceTimersByTimeAsync(10);
    expect(s.containers).toHaveLength(0);
  });

  it("uses the default 20 second timeout", async () => {
    const s = setup();
    const p = getCaptchaToken("k", s.deps);
    const assertion = expect(p).rejects.toThrow(CaptchaError);
    await vi.advanceTimersByTimeAsync(20_001);
    await assertion;
  });
});
