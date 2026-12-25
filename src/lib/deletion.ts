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
