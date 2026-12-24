-- Plan 5, milestone 3B: the group decision room.
-- 1. Votes on itinerary plans (plan_proposal_votes + vote_plan_proposal).
-- 2. Destination proposals (a read-only destination_catalog, kind 'destination', suggest_destination).
-- 3. Votes close once an item is decided (vote_proposal refuses; the organizer can reopen).
-- Same shape as the other tables: clients can only read; every write is a security definer function
-- that derives the caller from auth.uid().

-- 1. Votes on plans -------------------------------------------------------------------------------------
create table public.plan_proposal_votes (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  plan_proposal_id uuid not null references public.plan_proposals(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  vote text not null check (vote in ('up', 'maybe', 'down')),
  updated_at timestamptz not null default now(),
  unique (plan_proposal_id, member_id)
);
create index plan_proposal_votes_trip_idx on public.plan_proposal_votes (trip_id);

alter table public.plan_proposal_votes enable row level security;
create policy plan_proposal_votes_select on public.plan_proposal_votes
  for select using (public.is_trip_member(trip_id));
revoke all on public.plan_proposal_votes from anon, authenticated;
grant select on public.plan_proposal_votes to authenticated;

-- Member only, open trip, and only while the plan is still proposed (an applied or dismissed plan is
-- decided). Changing a vote is an upsert.
create function public.vote_plan_proposal(p_plan uuid, p_vote text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_plan public.plan_proposals;
  v_member uuid;
begin
  select * into v_plan from public.plan_proposals where id = p_plan;
  if v_plan.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_plan.trip_id);
  perform public.require_open_trip(v_plan.trip_id);
  if p_vote is null or p_vote not in ('up', 'maybe', 'down') then
    raise exception 'choose interested, maybe or skip' using errcode = '23514';
  end if;
  -- Serialize with apply and dismiss so a vote cannot land on a plan that was just decided.
  perform 1 from public.trips where id = v_plan.trip_id for update;
  select * into v_plan from public.plan_proposals where id = p_plan;
  if v_plan.id is null or v_plan.status <> 'proposed' then
    raise exception 'that plan has already been applied or dismissed';
  end if;
  insert into public.plan_proposal_votes (trip_id, plan_proposal_id, member_id, vote)
    values (v_plan.trip_id, p_plan, v_member, p_vote)
    on conflict (plan_proposal_id, member_id)
    do update set vote = excluded.vote, updated_at = now();
end $$;

-- A dismissed plan keeps an empty stub row (for the per-member cap), so its votes are removed here
-- explicitly; purging or deleting the row removes them through the foreign key.
create or replace function public.dismiss_plan_proposal(p_proposal uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row public.plan_proposals;
  v_member uuid;
begin
  select * into v_row from public.plan_proposals where id = p_proposal;
  if v_row.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_row.trip_id);
  if not public.is_trip_organizer(v_row.trip_id) and v_member <> v_row.created_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  perform public.require_open_trip(v_row.trip_id);
  perform 1 from public.trips where id = v_row.trip_id for update;
  update public.plan_proposals set status = 'dismissed', payload = '{}'::jsonb where id = p_proposal and status = 'proposed';
  if not found then raise exception 'only a plan that has not been applied can be dismissed'; end if;
  delete from public.plan_proposal_votes where plan_proposal_id = p_proposal;
end $$;

-- 2. Destinations -------------------------------------------------------------------------------------
-- A read-only mirror of the six sample destinations (src/lib/planner/sampleData.ts). A test fails if the
-- table and the sample data ever differ. Titles of destination proposals always come from here.
create table public.destination_catalog (
  id text primary key check (char_length(id) between 1 and 60),
  name text not null check (char_length(name) between 1 and 120),
  country text not null check (char_length(country) between 1 and 120),
  source text not null default 'sample' check (source = 'sample')
);
alter table public.destination_catalog enable row level security;
create policy destination_catalog_select on public.destination_catalog
  for select to authenticated using (true);
revoke all on public.destination_catalog from anon, authenticated;
grant select on public.destination_catalog to authenticated;

insert into public.destination_catalog (id, name, country) values
  ('bali', 'Bali', 'Indonesia'),
  ('mexico-city', 'Mexico City', 'Mexico'),
  ('cape-town', 'Cape Town', 'South Africa'),
  ('lisbon', 'Lisbon', 'Portugal'),
  ('tokyo', 'Tokyo', 'Japan'),
  ('reykjavik', 'Reykjavik', 'Iceland');

alter table public.proposals add column destination_id text references public.destination_catalog(id);
alter table public.proposals drop constraint proposals_kind_check;
alter table public.proposals add constraint proposals_kind_check
  check (kind in ('place', 'activity', 'stay', 'destination'));
-- A destination proposal always names a catalog destination, and nothing else may.
alter table public.proposals add constraint proposals_destination_kind_check
  check ((kind = 'destination') = (destination_id is not null));
create unique index proposals_trip_destination_idx on public.proposals (trip_id, destination_id)
  where destination_id is not null and status <> 'rejected';

create function public.suggest_destination(p_trip uuid, p_destination_id text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_dest public.destination_catalog;
  v_id uuid;
begin
  v_member := public.member_of(p_trip);
  perform public.require_open_trip(p_trip);
  select * into v_dest from public.destination_catalog where id = p_destination_id;
  if v_dest.id is null then
    raise exception 'that destination is not in the catalog' using errcode = '23514';
  end if;
  perform 1 from public.trips where id = p_trip for update;
  if exists (select 1 from public.proposals
             where trip_id = p_trip and destination_id = p_destination_id and status <> 'rejected') then
    raise exception 'already suggested to the group';
  end if;
  -- The same caps as propose_place.
  if (select count(*) from public.proposals where trip_id = p_trip and status <> 'rejected') >= 100 then
    raise exception 'too many proposals';
  end if;
  if (select count(*) from public.proposals
        where trip_id = p_trip and proposed_by = v_member and status <> 'rejected') >= 30 then
    raise exception 'too many proposals: you can have up to 30 open';
  end if;
  insert into public.proposals (trip_id, proposed_by, kind, title, destination_id)
    values (p_trip, v_member, 'destination', v_dest.name, v_dest.id)
    returning id into v_id;
  return v_id;
end $$;

-- 3. Votes close once an item is decided ---------------------------------------------------------------
-- Until now vote_proposal also accepted votes on confirmed and rejected items. Now a decided item is
-- closed; the organizer can reopen it (decide_proposal 'proposed') to let the group vote again.
create or replace function public.vote_proposal(p_proposal uuid, p_vote text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_status text;
  v_member uuid;
begin
  select trip_id into v_trip from public.proposals where id = p_proposal;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  perform public.require_open_trip(v_trip);
  perform 1 from public.trips where id = v_trip for update;
  select status into v_status from public.proposals where id = p_proposal;
  if v_status is null or v_status <> 'proposed' then
    raise exception 'voting is closed: this has already been decided';
  end if;
  insert into public.proposal_votes (proposal_id, member_id, vote, note, trip_id)
    values (p_proposal, v_member, p_vote, nullif(public.clean_text(p_note), ''), v_trip)
    on conflict (proposal_id, member_id)
    do update set vote = excluded.vote, note = excluded.note, updated_at = now();
end $$;

revoke execute on function public.vote_plan_proposal(uuid, text), public.suggest_destination(uuid, text)
  from public, anon;
grant execute on function public.vote_plan_proposal(uuid, text), public.suggest_destination(uuid, text)
  to authenticated;

-- 4. Live updates (RLS still applies to subscribers) -----------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'plan_proposal_votes'
     ) then
    alter publication supabase_realtime add table public.plan_proposal_votes;
  end if;
end $$;
