export type NextStepInput = {
  status: string;
  hasPoll: boolean;
  isOrganizer: boolean;
  /** People currently on the trip. */
  people: number;
  myFreeDays: number;
};

/** The one thing to do now on a trip, or null once there is nothing left to plan. */
export function nextStep({ status, hasPoll, isOrganizer, people, myFreeDays }: NextStepInput): string | null {
  if (status === "locked") return "Next: suggest things to do in Activities";
  if (status !== "planning") return null;
  if (!hasPoll) {
    if (!isOrganizer) return "Next: wait for the organizer to open the dates";
    return people < 2 ? "Next: invite your friends, then pick the dates" : "Next: pick the dates to choose from";
  }
  if (myFreeDays === 0) return "Next: mark when you can go";
  return isOrganizer ? "Next: lock the dates when the group is ready" : "Next: wait for the organizer to lock the dates";
}
