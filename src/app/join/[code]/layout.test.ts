import { describe, expect, it } from "vitest";
import { metadata } from "./layout";

const TITLE = "You're invited to a trip on Travella";

describe("invite link preview", () => {
  it("reads as an invitation in chat apps and on the tab", () => {
    expect(metadata.title).toBe(TITLE);
    expect(metadata.openGraph?.title).toBe(TITLE);
    expect(metadata.twitter?.title).toBe(TITLE);
  });

  // Next replaces openGraph and twitter whole, so the picture has to be repeated here.
  it("keeps the picture", () => {
    expect(metadata.openGraph?.images).toBeTruthy();
    expect(metadata.twitter?.images).toBeTruthy();
  });
});
