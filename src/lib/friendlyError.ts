/** Turns the messages our database functions raise into short, kind sentences for the UI. */

const RULES: [needle: string, text: string][] = [
  ["this trip is closed", "This trip is closed, so it can't be changed."],
  ["you can add up to", "You've added as many date options as you can. Remove one first."],
  ["too many date options", "This trip already has the most date options it can hold. Remove one first."],
  ["you can have up to", "You have as many open ideas as you can. Remove or finish one first."],
  ["too many proposals", "This trip already has the most ideas it can hold. Remove one first."],
  ["only the organizer or the person", "Only the organizer or the person who added it can remove this."],
  ["only the organizer", "Only the organizer can do that."],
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
