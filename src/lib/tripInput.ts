export type TripInput = {
  name: string;
  destination: string;
  startDate: string;
  endDate: string;
  groupSize: string;
  displayName: string;
};

export type TripValue = {
  name: string;
  destination: string;
  startDate: string | null;
  endDate: string | null;
  groupSize: number | null;
  displayName: string;
};

export type TripInputResult =
  | { ok: true; value: TripValue }
  | { ok: false; errors: string[] };

export function validateTripInput(input: TripInput): TripInputResult {
  const errors: string[] = [];
  const name = input.name.trim();
  const destination = input.destination.trim();
  const displayName = input.displayName.trim();
  const startDate = input.startDate.trim() || null;
  const endDate = input.endDate.trim() || null;

  if (!name) errors.push("Trip name is required.");
  else if (name.length > 80) errors.push("Trip name must be 80 characters or fewer.");

  if (destination.length > 120) errors.push("Destination must be 120 characters or fewer.");

  if (!displayName) errors.push("Your name is required.");
  else if (displayName.length > 40) errors.push("Your name must be 40 characters or fewer.");

  if (startDate && endDate && endDate < startDate) {
    errors.push("End date must be on or after the start date.");
  }

  let groupSize: number | null = null;
  const rawSize = input.groupSize.trim();
  if (rawSize) {
    const n = Number(rawSize);
    if (!Number.isInteger(n) || n < 1 || n > 200) {
      errors.push("Group size must be a whole number from 1 to 200.");
    } else {
      groupSize = n;
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { name, destination, startDate, endDate, groupSize, displayName } };
}

/**
 * The organizer's edit form: a new trip's rules, minus the person's name. A locked trip keeps both
 * dates: without them it would stay locked with no itinerary and no way back to the date poll.
 */
export function validateTripSettings(input: Omit<TripInput, "displayName">, datesLocked = false) {
  const result = validateTripInput({ ...input, displayName: "-" });
  if (!result.ok) return result;
  const { name, destination, startDate, endDate, groupSize } = result.value;
  if (datesLocked && !(startDate && endDate)) {
    return { ok: false as const, errors: ["The dates are locked, so keep both a start and an end date."] };
  }
  return { ok: true as const, value: { name, destination, startDate, endDate, groupSize } };
}
