// src/lib/leaveNote.test.ts
import { describe, expect, it } from "vitest";
import { leaveNote } from "./leaveNote";

describe("leaveNote", () => {
  it("says what is unsettled, and nothing when square", () => {
    expect(leaveNote(0, "EUR")).toBeNull();
    expect(leaveNote(-500, "EUR")).toMatch(/^You still owe .*5\.00/);
    expect(leaveNote(500, "EUR")).toMatch(/^You are still owed .*5\.00/);
  });
});
