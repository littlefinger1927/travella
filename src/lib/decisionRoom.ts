/**
 * Pure logic for the decision room (the Votes panel): what is open to vote on, in what order, and
 * what has been decided. No network and no React, so it is easy to test.
 */
import { tally, type VoteLike } from "./tally";

export const ROOM_KINDS = ["destination", "activity", "place", "stay", "plan"] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

/** Section headings, in the order the groups appear. */
export const ROOM_KIND_HEADING: Record<RoomKind, string> = {
  destination: "Destinations",
  activity: "Activities",
  place: "Places",
  stay: "Stays",
  plan: "Itinerary plans",
};

/** Singular, for the small label on an item. */
export const ROOM_KIND_LABEL: Record<RoomKind, string> = {
  destination: "Destination",
  activity: "Activity",
  place: "Place",
  stay: "Stay",
  plan: "Plan",
};

export type RoomStatus = "open" | "confirmed" | "rejected" | "applied";

export type RoomItem = {
  id: string;
  kind: RoomKind;
  title: string;
  status: RoomStatus;
  /** ISO timestamp the item was created. */
  createdAt: string;
  /** The member who suggested it, if known. */
  suggestedBy: string | null;
  votes: VoteLike[];
  /** Set for a destination, so the screen can name the sample destination. */
  destinationId?: string | null;
};

type ProposalIn = {
  id: string;
  kind: "place" | "activity" | "stay" | "destination";
  title: string;
  status: "proposed" | "confirmed" | "rejected";
  proposed_by: string;
  created_at?: string;
  destination_id?: string | null;
};
type PlanIn = {
  id: string;
  title: string;
  status: "proposed" | "applied" | "dismissed";
  created_by: string;
  created_at: string;
};
type ProposalVoteIn = VoteLike & { proposal_id: string };
type PlanVoteIn = VoteLike & { plan_proposal_id: string };

/** Everything the room shows, from the rows the trip page already loads. Dismissed plans are left out. */
export function buildRoomItems(
  proposals: ProposalIn[],
  proposalVotes: ProposalVoteIn[],
  plans: PlanIn[],
  planVotes: PlanVoteIn[],
): RoomItem[] {
  const items: RoomItem[] = [];
  for (const p of proposals) {
    items.push({
      id: p.id,
      kind: p.kind,
      title: p.title,
      status: p.status === "proposed" ? "open" : p.status,
      createdAt: p.created_at ?? "",
      suggestedBy: p.proposed_by,
      votes: proposalVotes.filter((v) => v.proposal_id === p.id),
      destinationId: p.destination_id ?? null,
    });
  }
  for (const p of plans) {
    if (p.status === "dismissed") continue;
    items.push({
      id: p.id,
      kind: "plan",
      title: p.title,
      status: p.status === "proposed" ? "open" : "applied",
      createdAt: p.created_at,
      suggestedBy: p.created_by,
      votes: planVotes.filter((v) => v.plan_proposal_id === p.id),
    });
  }
  return items;
}

/** Most Interested votes first, then the newest, then id so the order never flickers. */
export function compareOpen(a: RoomItem, b: RoomItem): number {
  const diff = tally(b.votes).up - tally(a.votes).up;
  if (diff !== 0) return diff;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export type RoomGroup = { kind: RoomKind; heading: string; items: RoomItem[] };

/** Open items grouped by kind (empty groups left out), each group sorted by `compareOpen`. */
export function groupOpenItems(items: RoomItem[]): RoomGroup[] {
  return ROOM_KINDS.map((kind) => ({
    kind,
    heading: ROOM_KIND_HEADING[kind],
    items: items.filter((i) => i.kind === kind && i.status === "open").sort(compareOpen),
  })).filter((g) => g.items.length > 0);
}

/** Confirmed and applied items first, then rejected; newest first inside each. */
export function decidedItems(items: RoomItem[]): RoomItem[] {
  const rank = (i: RoomItem) => (i.status === "rejected" ? 1 : 0);
  return items
    .filter((i) => i.status !== "open")
    .sort((a, b) => rank(a) - rank(b) || (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? -1 : 1));
}

/** The destination catalog ids that already have a live (not rejected) suggestion. */
export function suggestedDestinationIds(items: RoomItem[]): Set<string> {
  return new Set(
    items
      .filter((i) => i.kind === "destination" && i.status !== "rejected" && i.destinationId)
      .map((i) => i.destinationId as string),
  );
}
