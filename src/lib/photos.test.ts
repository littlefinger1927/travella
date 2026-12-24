import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { destinationPhoto, PHOTOS, PHOTO_LIST } from "./photos";
import { DESTINATIONS } from "./planner/sampleData";

describe("photos registry", () => {
  const entries = Object.entries(PHOTOS);

  it("has every file on disk", () => {
    for (const [, p] of entries) expect(existsSync(path.join(process.cwd(), "public", p.src)), p.src).toBe(true);
  });

  it("has every credit field and a non-empty alt", () => {
    for (const [key, p] of entries) {
      expect(p.src, key).toBe(`/photos/${key}.jpg`);
      expect(p.width, key).toBeGreaterThan(0);
      expect(p.height, key).toBeGreaterThan(0);
      expect(p.alt.trim().length, key).toBeGreaterThan(10);
      expect(p.creator.trim(), key).not.toBe("");
      expect(p.sourceUrl, key).toMatch(/^https:\/\/unsplash\.com\/photos\/.+/);
      expect(p.licenseName).toBe("Unsplash License");
      expect(p.licenseUrl).toBe("https://unsplash.com/license");
    }
  });

  it("lists every photo on the credits page", () => {
    expect(PHOTO_LIST.map((e) => e.key).sort()).toEqual(Object.keys(PHOTOS).sort());
  });

  it("gives every sample destination its own photo", () => {
    const seen = new Set<string>();
    for (const d of DESTINATIONS) {
      const p = destinationPhoto(d.id);
      expect(p, d.id).not.toBeNull();
      expect(seen.has(p!.src), `${d.id} shares a photo`).toBe(false);
      seen.add(p!.src);
    }
  });

  it("returns null for unknown ids", () => {
    expect(destinationPhoto("atlantis")).toBeNull();
    expect(destinationPhoto("")).toBeNull();
    expect(destinationPhoto(null)).toBeNull();
    expect(destinationPhoto("toString")).toBeNull();
  });
});
