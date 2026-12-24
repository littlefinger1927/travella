import { describe, expect, it } from "vitest";
import { ALL_FAILED_SENTENCE, NO_PARTNERS_SENTENCE, PARTIAL_SENTENCE, describeStatus } from "./status";
import type { ProviderStatusEntry } from "./types";

const gyg = (status: ProviderStatusEntry["status"], count = 0, reason?: ProviderStatusEntry["reason"]): ProviderStatusEntry => ({ id: "getyourguide", label: "GetYourGuide", status, count, reason });
const via = (status: ProviderStatusEntry["status"], count = 0, reason?: ProviderStatusEntry["reason"]): ProviderStatusEntry => ({ id: "viator", label: "Viator", status, count, reason });

describe("describeStatus", () => {
  it("says plainly that nothing is connected", () => {
    const d = describeStatus([gyg("not_configured"), via("not_configured")]);
    expect(d).toMatchObject({ noneConfigured: true, headline: NO_PARTNERS_SENTENCE, lines: [] });
    expect(NO_PARTNERS_SENTENCE).toBe("No booking partners are connected, so you are seeing sample activities only.");
  });
  it("is quiet when everything answered with items", () => {
    expect(describeStatus([gyg("ok", 3), via("ok", 2)])).toMatchObject({ headline: null, lines: [], partial: false, allFailed: false, anyAnswered: true });
  });
  it("names a partial failure and the provider that failed", () => {
    const d = describeStatus([gyg("ok", 3), via("unavailable")]);
    expect(d.partial).toBe(true);
    expect(d.headline).toBe(PARTIAL_SENTENCE);
    expect(d.lines).toEqual([{ id: "viator", problem: true, text: "Viator didn't answer in time, so its activities are left out." }]);
  });
  it("reports every failure as a sentence for each status", () => {
    const text = (s: ProviderStatusEntry["status"]) => describeStatus([gyg(s), via("ok", 1)]).lines[0].text;
    expect(text("rate_limited")).toBe("GetYourGuide is limiting requests right now. Try again in a minute.");
    expect(text("bad_response")).toBe("GetYourGuide sent something we couldn't read, so its activities are left out.");
    expect(text("bad_credentials")).toBe("GetYourGuide declined our connection. The site owner needs to check the partner access.");
  });
  it("says when every configured partner failed, ignoring unconfigured ones", () => {
    const d = describeStatus([gyg("rate_limited"), via("not_configured")]);
    expect(d).toMatchObject({ allFailed: true, partial: false, headline: ALL_FAILED_SENTENCE, noneConfigured: false });
  });
  it("explains an empty ok result and does not call it a problem", () => {
    const d = describeStatus([gyg("ok", 0, "destination_not_mapped"), via("ok", 0, "no_results")]);
    expect(d.lines).toEqual([
      { id: "getyourguide", problem: false, text: "GetYourGuide isn't searched for this destination yet." },
      { id: "viator", problem: false, text: "Viator had no activities for this search." },
    ]);
    expect(d.partial).toBe(false);
    expect(d.allFailed).toBe(false);
  });
});
