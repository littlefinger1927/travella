import { describe, expect, it } from "vitest";
import { nextStep, type NextStepInput } from "./nextStep";

const base: NextStepInput = { status: "planning", hasPoll: false, isOrganizer: true, people: 3, myFreeDays: 0 };

describe("nextStep", () => {
  it("asks an organizer who is alone to invite friends first", () => {
    expect(nextStep({ ...base, people: 1 })).toBe("Next: invite your friends, then pick the dates");
  });
  it("asks the organizer to pick dates once others have joined", () => {
    expect(nextStep(base)).toBe("Next: pick the dates to choose from");
  });
  it("tells a member to wait for the organizer to open dates", () => {
    expect(nextStep({ ...base, isOrganizer: false })).toBe("Next: wait for the organizer to open the dates");
  });
  it("asks anyone with no free days to mark them", () => {
    expect(nextStep({ ...base, hasPoll: true })).toBe("Next: mark when you can go");
  });
  it("asks the organizer to lock once they have marked days", () => {
    expect(nextStep({ ...base, hasPoll: true, myFreeDays: 2 })).toBe("Next: lock the dates when the group is ready");
  });
  it("tells a member who has marked days to wait for the lock", () => {
    expect(nextStep({ ...base, hasPoll: true, myFreeDays: 2, isOrganizer: false })).toBe("Next: wait for the organizer to lock the dates");
  });
  it("points to activities once the dates are locked", () => {
    expect(nextStep({ ...base, status: "locked", hasPoll: true })).toBe("Next: suggest things to do in Activities");
  });
  it("says nothing for a trip that is no longer being planned", () => {
    expect(nextStep({ ...base, status: "completed" })).toBeNull();
  });
});
