import { describe, expect, it } from "vitest";
import { labelLeft, selectable } from "./members";

const rows = [
  { id: "a", display_name: "Maya", left_at: null },
  { id: "b", display_name: "Leo", left_at: "2026-12-25T00:00:00Z" },
];

describe("departed members", () => {
  it("labels only those who left", () => {
    expect(labelLeft(rows).map((m) => m.display_name)).toEqual(["Maya", "Leo (left)"]);
  });
  it("offers current people, plus anyone already chosen", () => {
    expect(selectable(rows).map((m) => m.id)).toEqual(["a"]);
    expect(selectable(rows, ["b"]).map((m) => m.id)).toEqual(["a", "b"]);
  });
});
