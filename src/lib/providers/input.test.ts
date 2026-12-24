import { describe, expect, it } from "vitest";
import { MAX_TEXT_LENGTH, parseSearchParams } from "./input";

const parse = (qs: string) => parseSearchParams(new URLSearchParams(qs));

describe("parseSearchParams", () => {
  it("accepts a destination alone", () => {
    expect(parse("destination=lisbon")).toEqual({ ok: true, query: { destinationId: "lisbon", category: null, text: null } });
  });
  it("accepts category and trimmed, collapsed text", () => {
    expect(parse("destination=bali&category=food&q=%20%20sunset%20%20%20walk%20")).toEqual({ ok: true, query: { destinationId: "bali", category: "food", text: "sunset walk" } });
  });
  it("treats blank text and blank category as absent", () => {
    expect(parse("destination=bali&category=&q=%20%20")).toEqual({ ok: true, query: { destinationId: "bali", category: null, text: null } });
  });
  it("requires one of the six known destinations", () => {
    for (const qs of ["", "destination=", "destination=paris", "destination=LISBON", "destination=lisbon%20", "destination=../etc", "q=hello"]) expect(parse(qs).ok, qs).toBe(false);
    for (const id of ["bali", "mexico-city", "cape-town", "lisbon", "tokyo", "reykjavik"]) expect(parse(`destination=${id}`).ok).toBe(true);
  });
  it("rejects unknown categories", () => {
    expect(parse("destination=lisbon&category=gambling").ok).toBe(false);
  });
  it("caps text length and rejects control characters", () => {
    expect(parse(`destination=lisbon&q=${"a".repeat(MAX_TEXT_LENGTH)}`).ok).toBe(true);
    expect(parse(`destination=lisbon&q=${"a".repeat(MAX_TEXT_LENGTH + 1)}`).ok).toBe(false);
    expect(parse("destination=lisbon&q=a%00b").ok).toBe(false);
    expect(parse("destination=lisbon&q=a%0Ab").ok).toBe(false);
    expect(parse("destination=lisbon&q=a%1Bb").ok).toBe(false);
    expect(parse("destination=lisbon&q=a%E2%80%A8b").ok).toBe(false);
  });
  it("never forwards a URL: a url parameter is simply ignored", () => {
    const r = parse("destination=lisbon&url=https://evil.example");
    expect(r).toEqual({ ok: true, query: { destinationId: "lisbon", category: null, text: null } });
  });
});
