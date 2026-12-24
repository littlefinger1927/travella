import { describe, expect, it } from "vitest";
import { cleanText, currencyExponent, safeHttpsUrl, toMinor, validCurrency } from "./sanitize";

describe("cleanText", () => {
  it("strips tags, decodes a few entities and collapses whitespace", () => {
    expect(cleanText("<p>Hello&nbsp;<b>world</b> &amp; friends</p><br><br>Bye", 200)).toBe("Hello world & friends Bye");
  });
  it("removes script and style content entirely", () => {
    expect(cleanText("Hi<script>alert(1)</script><style>x{}</style> there", 200)).toBe("Hi there");
  });
  it("leaves no angle brackets behind", () => {
    expect(cleanText("a < b > c <img src=x onerror=alert(1)>", 200)).not.toMatch(/[<>]/);
  });
  it("returns null for non-strings, empty results and control-only text", () => {
    expect(cleanText(42, 10)).toBeNull();
    expect(cleanText("<p> </p>", 10)).toBeNull();
    expect(cleanText("\u0000\u0007", 10)).toBeNull();
  });
  it("returns null when the cleaned text is longer than the limit (the caller drops it)", () => {
    expect(cleanText("x".repeat(11), 10)).toBeNull();
    expect(cleanText("x".repeat(10), 10)).toBe("x".repeat(10));
  });
});

describe("safeHttpsUrl", () => {
  const hosts = ["www.viator.com", "viator.com"];
  it("accepts https on an allow-listed host", () => {
    expect(safeHttpsUrl("https://www.viator.com/tours/x?pid=1", hosts)).toBe("https://www.viator.com/tours/x?pid=1");
  });
  it("rejects http, other schemes, other hosts, look-alikes and credentials", () => {
    for (const bad of [
      "http://www.viator.com/x",
      "javascript:alert(1)",
      "data:text/html,hi",
      "//www.viator.com/x",
      "https://evil.example/x",
      "https://www.viator.com.evil.example/x",
      "https://evilviator.com/x",
      "https://user:pw@www.viator.com/x",
      "https://www.viator.com:8443/x",
      "not a url",
      "",
    ]) {
      expect(safeHttpsUrl(bad, hosts), bad).toBeNull();
    }
    expect(safeHttpsUrl(12, hosts)).toBeNull();
    expect(safeHttpsUrl("https://www.viator.com/" + "a".repeat(2100), hosts)).toBeNull();
  });
});

describe("currency and minor units", () => {
  it("validates three-letter upper-case codes that Intl knows", () => {
    expect(validCurrency("USD")).toBe("USD");
    expect(validCurrency("usd")).toBeNull();
    expect(validCurrency("US")).toBeNull();
    expect(validCurrency("US$")).toBeNull();
    expect(validCurrency(5)).toBeNull();
    expect(validCurrency("ABCD")).toBeNull();
  });
  it("knows the exponent", () => {
    expect(currencyExponent("USD")).toBe(2);
    expect(currencyExponent("JPY")).toBe(0);
  });
  it("converts a major amount to integer minor units", () => {
    expect(toMinor(15.15, "USD")).toBe(1515);
    expect(toMinor(0.1 + 0.2, "USD")).toBe(30);
    expect(toMinor(990, "USD")).toBe(99000);
    expect(toMinor(1500, "JPY")).toBe(1500);
    expect(toMinor(0, "USD")).toBe(0);
  });
  it("rejects negative, non-finite, non-number and absurd amounts", () => {
    for (const bad of [-1, -0.01, Number.NaN, Infinity, "12", null, undefined, 1e12]) expect(toMinor(bad, "USD"), String(bad)).toBeNull();
  });
});
