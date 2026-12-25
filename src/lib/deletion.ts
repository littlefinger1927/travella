/** What a deletion removes, in words, so the screen can say it before the confirming click. */

export type TripCounts = {
  ideas: number;
  itinerary: number;
  expenses: number;
  payments: number;
  costs: number;
  plans: number;
};

/** Everything that goes with a trip. `null` counts (they could not be read) still lists every kind. */
export function tripContents(counts: TripCounts | null): string[] {
  const some = (key: keyof TripCounts, one: string, many: string) =>
    counts ? `${counts[key]} ${counts[key] === 1 ? one : many}` : `All ${many}`;
  return [
    "Date options, free days and every vote",
    some("ideas", "idea", "ideas"),
    some("itinerary", "itinerary item", "itinerary items"),
    some("expenses", "expense", "expenses"),
    some("payments", "recorded payment", "recorded payments"),
    `${some("costs", "planned cost", "planned costs")}, the budget and spending limits`,
    `${some("plans", "saved plan", "saved plans")} and the planner answers`,
    "The member list and the invite link",
  ];
}

type PlanMember = { id: string; user_id: string | null; display_name: string; left_at: string | null; created_at: string };

/** One of the caller's current memberships, with everyone in that trip. */
export type Membership = { role: "organizer" | "member"; trips: { name: string; members: PlanMember[] } | null };

export type AccountDeletion = { deleted: string[]; passed: { trip: string; to: string }[]; left: string[] };

/** What `delete_my_account` will do to each trip. Keeps its rule for who takes over. */
export function planDeletion(memberships: readonly Membership[], userId: string): AccountDeletion {
  const plan: AccountDeletion = { deleted: [], passed: [], left: [] };
  for (const { role, trips } of memberships) {
    if (!trips) continue;
    if (role !== "organizer") {
      plan.left.push(trips.name);
      continue;
    }
    // The longest-standing current member who has a user: by joining time, then id.
    const [next] = trips.members
      .filter((m) => m.user_id && m.user_id !== userId && !m.left_at)
      .sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? -1 : 1) : a.created_at < b.created_at ? -1 : 1));
    if (next) plan.passed.push({ trip: trips.name, to: next.display_name });
    else plan.deleted.push(trips.name);
  }
  return plan;
}
