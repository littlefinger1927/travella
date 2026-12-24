export type Vote = "up" | "maybe" | "down";

/** Storage stays up | maybe | down; this is what people read. One source of truth for every voting surface. */
export const VOTE_LABEL: Record<Vote, string> = { up: "Interested", maybe: "Maybe", down: "Skip" };

/** Accessible name of a vote button: "Vote interested on <subject>". */
export function voteButtonName(vote: Vote, subject: string): string {
  return `Vote ${VOTE_LABEL[vote].toLowerCase()} on ${subject}`;
}

/** The counts as one line of text: "Interested 2 · Maybe 0 · Skip 1". */
export function tallyLine(t: Record<Vote, number>): string {
  return `${VOTE_LABEL.up} ${t.up} · ${VOTE_LABEL.maybe} ${t.maybe} · ${VOTE_LABEL.down} ${t.down}`;
}

export type VoteLike = { member_id: string; vote: Vote };

export function tally(votes: { vote: Vote }[]): Record<Vote, number> {
  const t: Record<Vote, number> = { up: 0, maybe: 0, down: 0 };
  for (const v of votes) t[v.vote] += 1;
  return t;
}

export function votersOf(votes: VoteLike[], vote: Vote, names: Map<string, string>): string[] {
  return votes.filter((v) => v.vote === vote).map((v) => names.get(v.member_id) ?? "Someone");
}
