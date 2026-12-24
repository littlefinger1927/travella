import { supabase } from "./supabase";
import { friendlyError } from "./friendlyError";
import type { Vote } from "./tally";

export type { Vote };
export { friendlyError };

export type DatePoll = {
  id: string;
  trip_id: string;
  window_start: string;
  window_end: string;
  nights: number;
  status: "open" | "closed";
};
export type DateOption = { id: string; start_date: string; end_date: string; created_by: string };
export type OptionVote = { id?: string; option_id: string; member_id: string; vote: Vote };
export type Proposal = {
  id: string;
  kind: "place" | "activity" | "stay" | "destination";
  title: string;
  url: string | null;
  note: string | null;
  status: "proposed" | "confirmed" | "rejected";
  proposed_by: string;
  /** Set when it was suggested from the Explore page (a sample catalog activity). */
  activity_id?: string | null;
  /** Set for a destination proposal (a sample catalog destination); its title comes from the server. */
  destination_id?: string | null;
  created_at?: string;
};
export type ProposalVote = { id?: string; proposal_id: string; member_id: string; vote: Vote; note: string | null };

export type DecideData = {
  poll: DatePoll | null;
  /** memberId -> ISO days the member is free (open poll only). */
  availability: Record<string, string[]>;
  options: DateOption[];
  optionVotes: OptionVote[];
  proposals: Proposal[];
  proposalVotes: ProposalVote[];
  /** Ids of every row loaded, so a realtime DELETE (which cannot be filtered by trip) can be matched. */
  rowIds: ReadonlySet<string>;
};

type Query<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

async function rows<T>(query: Query<T>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function loadDecideData(tripId: string): Promise<DecideData> {
  const [polls, options, proposals] = await Promise.all([
    rows<DatePoll>(
      supabase.from("date_polls").select("*").eq("trip_id", tripId).eq("status", "open").limit(1),
    ),
    rows<DateOption>(supabase.from("date_options").select("*").eq("trip_id", tripId).order("start_date")),
    rows<Proposal>(supabase.from("proposals").select("*").eq("trip_id", tripId).order("created_at")),
  ]);
  const poll = polls[0] ?? null;

  const [days, optionVotes, proposalVotes] = await Promise.all([
    poll
      ? rows<{ id: string; member_id: string; day: string }>(
          supabase.from("date_availability").select("id, member_id, day").eq("poll_id", poll.id),
        )
      : Promise.resolve([] as { id: string; member_id: string; day: string }[]),
    options.length
      ? rows<OptionVote>(
          supabase
            .from("date_option_votes")
            .select("id, option_id, member_id, vote")
            .in("option_id", options.map((o) => o.id)),
        )
      : Promise.resolve([] as OptionVote[]),
    proposals.length
      ? rows<ProposalVote>(
          supabase
            .from("proposal_votes")
            .select("id, proposal_id, member_id, vote, note")
            .in("proposal_id", proposals.map((p) => p.id)),
        )
      : Promise.resolve([] as ProposalVote[]),
  ]);

  const availability: Record<string, string[]> = {};
  for (const { member_id, day } of days) (availability[member_id] ??= []).push(day);

  const rowIds = new Set<string>();
  if (poll) rowIds.add(poll.id);
  for (const r of [...days, ...options, ...optionVotes, ...proposals, ...proposalVotes]) {
    if (r.id) rowIds.add(r.id);
  }

  return { poll, availability, options, optionVotes, proposals, proposalVotes, rowIds };
}

async function call(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
}

export const openDatePoll = (trip: string, start: string, end: string, nights: number) =>
  call("open_date_poll", { p_trip: trip, p_start: start, p_end: end, p_nights: nights });
export const closeDatePoll = (poll: string) => call("close_date_poll", { p_poll: poll });
export const setAvailability = (poll: string, days: string[], free: boolean) =>
  call("set_availability", { p_poll: poll, p_days: days, p_free: free });
export const proposeDateOption = (trip: string, start: string, end: string) =>
  call("propose_date_option", { p_trip: trip, p_start: start, p_end: end });
export const voteDateOption = (option: string, vote: Vote) =>
  call("vote_date_option", { p_option: option, p_vote: vote });
export const lockDates = (trip: string, start: string, end: string) =>
  call("lock_dates", { p_trip: trip, p_start: start, p_end: end });
export const proposePlace = (
  trip: string,
  kind: Proposal["kind"],
  title: string,
  url: string | null,
  note: string | null,
) => call("propose_place", { p_trip: trip, p_kind: kind, p_title: title, p_url: url, p_note: note });
export const voteProposal = (proposal: string, vote: Vote, note: string | null) =>
  call("vote_proposal", { p_proposal: proposal, p_vote: vote, p_note: note });
export const decideProposal = (proposal: string, status: Proposal["status"]) =>
  call("decide_proposal", { p_proposal: proposal, p_status: status });
export const deleteDateOption = (option: string) => call("delete_date_option", { p_option: option });
export const deleteProposal = (proposal: string) => call("delete_proposal", { p_proposal: proposal });
/** Any member: suggests one of the sample destinations. The title is taken from the server's catalog. */
export const suggestDestination = (trip: string, destinationId: string) =>
  call("suggest_destination", { p_trip: trip, p_destination_id: destinationId }) as Promise<string>;
