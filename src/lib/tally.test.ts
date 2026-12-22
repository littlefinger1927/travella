import { describe, expect, it } from "vitest";
import { tally, votersOf } from "./tally";

const votes = [
  { member_id: "a", vote: "up" as const },
  { member_id: "b", vote: "up" as const },
  { member_id: "c", vote: "down" as const },
];

describe("tally", () => {
  it("counts each kind of vote", () => {
    expect(tally(votes)).toEqual({ up: 2, maybe: 0, down: 1 });
    expect(tally([])).toEqual({ up: 0, maybe: 0, down: 0 });
  });
});

describe("votersOf", () => {
  it("lists display names for one kind of vote, falling back for unknown members", () => {
    const names = new Map([
      ["a", "Maya"],
      ["b", "Leo"],
    ]);
    expect(votersOf(votes, "up", names)).toEqual(["Maya", "Leo"]);
    expect(votersOf(votes, "down", names)).toEqual(["Someone"]);
    expect(votersOf(votes, "maybe", names)).toEqual([]);
  });
});
