export type Vote = "up" | "maybe" | "down";

export type VoteLike = { member_id: string; vote: Vote };

export function tally(votes: { vote: Vote }[]): Record<Vote, number> {
  const t: Record<Vote, number> = { up: 0, maybe: 0, down: 0 };
  for (const v of votes) t[v.vote] += 1;
  return t;
}

export function votersOf(votes: VoteLike[], vote: Vote, names: Map<string, string>): string[] {
  return votes.filter((v) => v.vote === vote).map((v) => names.get(v.member_id) ?? "Someone");
}
