import { describe, expect, it } from "vitest";
import { friendlyError } from "./friendlyError";

describe("friendlyError for the decision room", () => {
  it("explains closed voting, destinations and plan votes in plain words", () => {
    expect(friendlyError({ message: "voting is closed: this has already been decided" }, "x")).toBe(
      "Voting is closed because this has been decided. Ask the organizer to reopen it.",
    );
    expect(friendlyError({ message: "that destination is not in the catalog" }, "x")).toBe("That destination isn't in the catalog.");
    expect(friendlyError({ message: "that activity is not in the catalog" }, "x")).toBe("That activity isn't in the catalog.");
    expect(friendlyError({ message: "that plan has already been applied or dismissed" }, "x")).toBe("That plan has already been applied or dismissed.");
    expect(friendlyError({ message: "already suggested to the group" }, "x")).toBe("Already suggested to the group.");
    expect(friendlyError({ message: "choose interested, maybe or skip" }, "x")).toBe("Choose Interested, Maybe or Skip.");
    expect(friendlyError({ message: "boom" }, "fallback")).toBe("fallback");
  });
});

describe("friendlyError for departed members", () => {
  it("explains a split that includes someone who left", () => {
    expect(friendlyError({ message: "someone in this split has left the trip" }, "x")).toBe("Someone you picked has left the trip.");
  });
});
