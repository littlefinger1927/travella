import { describe, expect, it } from "vitest";
import { buildRoomItems, compareOpen, decidedItems, groupOpenItems, suggestedDestinationIds, type RoomItem } from "./decisionRoom";

const item = (over: Partial<RoomItem> & { id: string }): RoomItem => ({
  kind: "place",
  title: over.id,
  status: "open",
  createdAt: "2027-01-01T00:00:00Z",
  suggestedBy: "m1",
  votes: [],
  ...over,
});
const up = (n: number) => Array.from({ length: n }, (_, i) => ({ member_id: `m${i}`, vote: "up" as const }));

describe("compareOpen", () => {
  it("puts the most Interested first, then the newest", () => {
    const a = item({ id: "a", votes: up(1), createdAt: "2027-01-03T00:00:00Z" });
    const b = item({ id: "b", votes: up(2), createdAt: "2027-01-01T00:00:00Z" });
    const c = item({ id: "c", votes: up(1), createdAt: "2027-01-04T00:00:00Z" });
    const d = item({ id: "d", votes: [{ member_id: "x", vote: "down" }, { member_id: "y", vote: "maybe" }] });
    expect([a, b, c, d].sort(compareOpen).map((i) => i.id)).toEqual(["b", "c", "a", "d"]);
  });
  it("is stable for identical items", () => {
    const x = item({ id: "x" });
    const y = item({ id: "y" });
    expect([y, x].sort(compareOpen).map((i) => i.id)).toEqual(["x", "y"]);
  });
});

describe("groupOpenItems", () => {
  it("groups open items by kind in a fixed order and drops empty groups and decided items", () => {
    const groups = groupOpenItems([
      item({ id: "p1", kind: "plan" }),
      item({ id: "a1", kind: "activity" }),
      item({ id: "d1", kind: "destination" }),
      item({ id: "a2", kind: "activity", votes: up(2) }),
      item({ id: "done", kind: "stay", status: "confirmed" }),
    ]);
    expect(groups.map((g) => g.heading)).toEqual(["Destinations", "Activities", "Itinerary plans"]);
    expect(groups[1].items.map((i) => i.id)).toEqual(["a2", "a1"]);
  });
  it("is empty when nothing is open", () => {
    expect(groupOpenItems([])).toEqual([]);
    expect(groupOpenItems([item({ id: "r", status: "rejected" })])).toEqual([]);
  });
});

describe("decidedItems", () => {
  it("lists confirmed and applied before rejected, newest first", () => {
    const list = decidedItems([
      item({ id: "r", status: "rejected", createdAt: "2027-01-09T00:00:00Z" }),
      item({ id: "c1", status: "confirmed", createdAt: "2027-01-01T00:00:00Z" }),
      item({ id: "c2", status: "applied", kind: "plan", createdAt: "2027-01-02T00:00:00Z" }),
      item({ id: "open" }),
    ]);
    expect(list.map((i) => i.id)).toEqual(["c2", "c1", "r"]);
  });
});

describe("buildRoomItems", () => {
  it("joins votes to proposals and plans, maps statuses and leaves dismissed plans out", () => {
    const items = buildRoomItems(
      [
        { id: "p1", kind: "destination", title: "Lisbon", status: "proposed", proposed_by: "m1", created_at: "t1", destination_id: "lisbon" },
        { id: "p2", kind: "activity", title: "Walk", status: "confirmed", proposed_by: "m2", created_at: "t2" },
      ],
      [{ proposal_id: "p1", member_id: "m1", vote: "up" }],
      [
        { id: "x1", title: "Plan A", status: "proposed", created_by: "m1", created_at: "t3" },
        { id: "x2", title: "Plan B", status: "applied", created_by: "m1", created_at: "t4" },
        { id: "x3", title: "Plan C", status: "dismissed", created_by: "m1", created_at: "t5" },
      ],
      [{ plan_proposal_id: "x1", member_id: "m2", vote: "maybe" }],
    );
    expect(items.map((i) => [i.id, i.kind, i.status])).toEqual([
      ["p1", "destination", "open"],
      ["p2", "activity", "confirmed"],
      ["x1", "plan", "open"],
      ["x2", "plan", "applied"],
    ]);
    expect(items[0].votes).toHaveLength(1);
    expect(items[2].votes).toEqual([{ plan_proposal_id: "x1", member_id: "m2", vote: "maybe" }]);
    expect(items[1].votes).toEqual([]);
  });
});

describe("suggestedDestinationIds", () => {
  it("lists destinations with a live suggestion; a rejected one can be suggested again", () => {
    const ids = suggestedDestinationIds([
      item({ id: "1", kind: "destination", destinationId: "lisbon" }),
      item({ id: "2", kind: "destination", destinationId: "bali", status: "confirmed" }),
      item({ id: "3", kind: "destination", destinationId: "tokyo", status: "rejected" }),
      item({ id: "4", kind: "place", destinationId: null }),
    ]);
    expect([...ids].sort()).toEqual(["bali", "lisbon"]);
  });
});
