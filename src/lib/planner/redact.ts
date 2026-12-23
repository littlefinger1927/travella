/**
 * What gets saved to a trip is visible to everyone in it. Dietary and access answers can reveal health
 * or religion, so unless the person opted in, the plan that is SAVED carries no reminder items and no
 * wording about those needs. The plan SHOWN on /plan keeps full detail; only the saved copy is redacted.
 */
import type { TripPlan } from "./types";

/** Assumption lines the planner writes because of access needs (see itineraryBuilder). */
const ACCESS_ASSUMPTION = [/^Only sample activities marked /, /^Few sample activities meet those needs/, /^We can't filter sample activities for visual or hearing/];
export const NEUTRAL_FILTER_LINE = "Activities were filtered to your needs.";

export function redactPlanForSharing(plan: TripPlan, includeReminders: boolean): TripPlan {
  const hadAccessLine = plan.assumptions.some((a) => ACCESS_ASSUMPTION.some((re) => re.test(a)));
  const assumptions = plan.assumptions.filter((a) => !ACCESS_ASSUMPTION.some((re) => re.test(a)));
  if (includeReminders) {
    // Opted in: the food reminders stay, and the access wording becomes one neutral line.
    return { ...plan, assumptions: hadAccessLine ? [...assumptions, NEUTRAL_FILTER_LINE] : assumptions };
  }
  return { ...plan, itinerary: plan.itinerary.filter((i) => i.kind !== "meal_note"), assumptions };
}
