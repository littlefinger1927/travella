import { describe, expect, it } from "vitest";
import { VOTE_LABEL, tally, tallyLine, voteButtonName, votersOf } from "./tally";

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

describe("vote labels", () => {
  it("shows Interested, Maybe and Skip while storage stays up, maybe, down", () => {
    expect(VOTE_LABEL).toEqual({ up: "Interested", maybe: "Maybe", down: "Skip" });
    expect(voteButtonName("up", "Castle")).toBe("Vote interested on Castle");
    expect(voteButtonName("down", "Castle")).toBe("Vote skip on Castle");
    expect(voteButtonName("maybe", "Castle")).toBe("Vote maybe on Castle");
  });
  it("writes the counts as one line", () => {
    expect(tallyLine({ up: 2, maybe: 0, down: 1 })).toBe("Interested 2 · Maybe 0 · Skip 1");
  });
});
