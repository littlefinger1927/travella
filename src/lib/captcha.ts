/**
 * Cloudflare Turnstile token helper for guest sign-ins.
 *
 * The browser and Cloudflare's script are injected through `CaptchaDeps` so the logic can be
 * unit-tested with fakes. `getCaptchaToken` never waits forever: it gives up after `timeoutMs`.
 */

export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
export const CAPTCHA_TIMEOUT_MS = 20_000;

export const CAPTCHA_FRIENDLY_MESSAGE =
  "We couldn't confirm you're not a robot. Check your connection, reload the page and try again.";

/** A captcha problem with a message that is safe to show to people. */
export class CaptchaError extends Error {
  constructor(message: string = CAPTCHA_FRIENDLY_MESSAGE) {
    super(message);
    this.name = "CaptchaError";
  }
}

export type TurnstileRenderOptions = {
  sitekey: string;
  appearance?: "always" | "execute" | "interaction-only";
  callback: (token: string) => void;
  "error-callback"?: (code?: string) => boolean | void;
  "timeout-callback"?: () => void;
  "before-interactive-callback"?: () => void;
  "after-interactive-callback"?: () => void;
};

export type TurnstileApi = {
  render: (container: unknown, options: TurnstileRenderOptions) => string | undefined;
  remove: (widgetId: string) => void;
};

export type CaptchaDeps = {
  /** The loaded `window.turnstile`, if any. */
  getTurnstile: () => TurnstileApi | undefined;
  /** Loads Cloudflare's script (once); rejects if it cannot load. */
  loadScript: () => Promise<void>;
  /** Creates the offscreen element the widget renders into. */
  createContainer: () => unknown;
  removeContainer: (container: unknown) => void;
  /** Brings the container on screen for the rare visible challenge, and hides it again. */
  showContainer: (container: unknown) => void;
  hideContainer: (container: unknown) => void;
};

/** Resolves with a Turnstile token, or rejects with a CaptchaError. Always cleans up the widget. */
export async function getCaptchaToken(
  siteKey: string,
  deps: CaptchaDeps = browserDeps(),
  timeoutMs: number = CAPTCHA_TIMEOUT_MS,
): Promise<string> {
  let container: unknown = null;
  let widgetId: string | undefined;
  let api: TurnstileApi | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;

  const work = (async () => {
    try {
      await deps.loadScript();
    } catch {
      throw new CaptchaError();
    }
    // Nothing may be created once the caller has already given up.
    if (finished) throw new CaptchaError();
    api = deps.getTurnstile();
    if (!api) throw new CaptchaError();
    const turnstile = api;
    container = deps.createContainer();
    return new Promise<string>((resolve, reject) => {
      try {
        widgetId = turnstile.render(container, {
          sitekey: siteKey,
          appearance: "interaction-only",
          callback: (token) => (token ? resolve(token) : reject(new CaptchaError())),
          "error-callback": () => reject(new CaptchaError()),
          "timeout-callback": () => reject(new CaptchaError()),
          "before-interactive-callback": () => deps.showContainer(container),
          "after-interactive-callback": () => deps.hideContainer(container),
        });
      } catch {
        reject(new CaptchaError());
      }
    });
  })();

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CaptchaError()), timeoutMs);
  });

  try {
    return await Promise.race([work, timeout]);
  } finally {
    finished = true;
    clearTimeout(timer);
    // `work` may still settle later (after a timeout); make sure that is never an unhandled rejection.
    work.catch(() => {});
    if (api && widgetId !== undefined) {
      try {
        api.remove(widgetId);
      } catch {
        // The widget is already gone.
      }
    }
    if (container) deps.removeContainer(container);
  }
}

type WindowWithTurnstile = Window & { turnstile?: TurnstileApi };

let scriptPromise: Promise<void> | null = null;

/** The real browser wiring: lazy script load and an offscreen container. */
export function browserDeps(): CaptchaDeps {
  return {
    getTurnstile: () => (window as WindowWithTurnstile).turnstile,
    loadScript: () => {
      if ((window as WindowWithTurnstile).turnstile) return Promise.resolve();
      scriptPromise ??= new Promise<void>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = TURNSTILE_SCRIPT_URL;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => {
          script.remove();
          scriptPromise = null; // allow a retry
          reject(new Error("Could not load the Turnstile script"));
        };
        document.head.appendChild(script);
      });
      return scriptPromise;
    },
    createContainer: () => {
      const el = document.createElement("div");
      el.setAttribute("aria-hidden", "true");
      Object.assign(el.style, { position: "fixed", left: "-10000px", top: "0" });
      document.body.appendChild(el);
      return el;
    },
    removeContainer: (c) => (c as HTMLElement).remove(),
    showContainer: (c) => {
      const el = c as HTMLElement;
      el.removeAttribute("aria-hidden");
      Object.assign(el.style, { left: "50%", top: "50%", transform: "translate(-50%, -50%)", zIndex: "2147483647" });
    },
    hideContainer: (c) => {
      const el = c as HTMLElement;
      el.setAttribute("aria-hidden", "true");
      Object.assign(el.style, { left: "-10000px", top: "0", transform: "" });
    },
  };
}
