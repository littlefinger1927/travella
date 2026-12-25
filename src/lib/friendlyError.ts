/** Turns the messages our database functions raise into short, kind sentences for the UI. */

const RULES: [needle: string, text: string][] = [
  ["already suggested to the group", "Already suggested to the group."],
  ["proposals_trip_activity_idx", "Already suggested to the group."],
  ["that activity is already in this trip", "That activity is already in this trip."],
  ["that destination is not in the catalog", "That destination isn't in the catalog."],
  ["voting is closed: this has already been decided", "Voting is closed because this has been decided. Ask the organizer to reopen it."],
  ["choose interested, maybe or skip", "Choose Interested, Maybe or Skip."],
  ["not in the catalog", "That activity isn't in the catalog."],
  ["only the organizer can add an activity", "Only the organizer can add an activity to the trip."],
  ["activity prices are in us dollars", "Activity prices are in US dollars, so adding is unavailable for this trip."],
  ["the start time must be hh:mm", "The start time must look like 14:30."],
  ["unconfirm this item first", "Unconfirm this item first."],
  ["only the organizer can change planner items", "Only the organizer can change planner items."],
  ["planner controls are priced in us dollars", "These controls are priced in US dollars; this trip uses another currency."],
  ["only planner items on this day that are not confirmed", "Something on this day changed since you looked, so nothing was changed. Review the day and try again."],
  ["that change is not valid", "That change could not be applied. Please try the suggestion again."],
  ["there is nothing to change", "There is nothing to change."],
  ["opens once the dates are locked", "The itinerary opens once the dates are locked."],
  ["outside the trip dates", "That day is outside the trip dates."],
  ["this day is full", "That day is full. Remove something or use another day."],
  ["the itinerary is full", "The itinerary is full. Remove something first."],
  ["most itinerary items you can", "You've added as many itinerary items as you can. Remove one first."],
  ["only the organizer or the person who added it can change", "Only the organizer or the person who added it can change this."],
  ["a title is required", "Give it a title (up to 120 characters)."],
  ["the person who paid must be a member", "The person who paid must be a member of this trip."],
  ["choose at least one person", "Choose at least one person to split it between."],
  ["everyone splitting it", "Everyone splitting it must be a member of this trip."],
  ["amount is out of range", "That amount is out of range."],
  ["most expenses you can", "You've added as many expenses as you can. Remove one first."],
  ["most expenses it can hold", "This trip already has the most expenses it can hold. Remove one first."],
  ["most payments", "This trip already has the most payments it can hold. Remove one first."],
  ["two different people", "A payment needs two different people."],
  ["both people must be members", "Both people must be members of this trip."],
  ["you can only record payments", "You can only record payments you sent or received."],
  ["currency cannot change", "The currency can't change once there are expenses, payments or a budget."],
  ["that plan is not valid", "That plan could not be saved. Please generate it again."],
  ["most plans it can hold", "This trip already has the most plans it can hold. Dismissed plans don't count, and some room is kept for the organizer."],
  ["only the organizer can clear", "Only the organizer can clear dismissed plans."],
  ["saved the most plans you can", "You've saved as many plans as you can for this trip (12, including dismissed ones)."],
  ["priced in us dollars", "This plan is priced in US dollars; this trip uses another currency."],
  ["only the organizer can apply", "Only the organizer can apply a plan."],
  ["already been applied or dismissed", "That plan has already been applied or dismissed."],
  ["has not been applied can be dismissed", "Only a plan that hasn't been applied can be dismissed."],
  ["only the organizer can set the budget", "Only the organizer can set the budget."],
  ["choose a valid category", "Choose a category."],
  ["the person must be a member", "That person must be a member of this trip."],
  ["price must be per person or per group", "Choose whether the price is per person or per group."],
  ["budget must be a total or per person", "Choose a total or per person budget."],
  ["most planned costs it can hold", "This trip already has the most planned costs it can hold. Remove one first."],
  ["most planned costs you can", "You've added as many planned costs as you can. Remove one first."],
  ["already settled by an expense", "That planned cost is already marked as spent. Undo it first."],
  ["already settles another", "That expense is already linked to another planned cost."],
  ["expense must be one from this trip", "Choose an expense from this trip."],
  ["up to 5 times a day", "You can change your limit up to 5 times a day. Try again tomorrow."],
  ["only the organizer can change the currency", "Only the organizer can change the currency."],
  ["must be a web address", "Links must start with http:// or https://."],
  ["this trip is closed", "This trip is closed, so it can't be changed."],
  ["you can add up to", "You've added as many date options as you can. Remove one first."],
  ["too many date options", "This trip already has the most date options it can hold. Remove one first."],
  ["you can have up to", "You have as many open ideas as you can. Remove or finish one first."],
  ["too many proposals", "This trip already has the most ideas it can hold. Remove one first."],
  ["only the organizer or the person", "Only the organizer or the person who added it can remove this."],
  ["only the organizer", "Only the organizer can do that."],
  ["has left the trip", "Someone you picked has left the trip."],
  ["not a member", "You're not a member of this trip."],
  ["outside the poll window", "That day is outside the poll's window."],
  ["already open", "A date poll is already open for this trip."],
  ["longer than the window", "The trip is longer than the window you chose."],
  ["between 2000 and 2100", "Dates must be between the years 2000 and 2100."],
  ["poll is closed", "This poll is closed."],
];

function messageOf(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) {
    const m = (err as { message?: unknown }).message;
    if (typeof m === "string") return m;
  }
  return "";
}

/** Friendly text for a known server message, otherwise `fallback`. */
export function friendlyError(err: unknown, fallback: string): string {
  const message = messageOf(err).toLowerCase();
  if (!message) return fallback;
  for (const [needle, text] of RULES) if (message.includes(needle)) return text;
  return fallback;
}
