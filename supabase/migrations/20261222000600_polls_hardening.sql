-- Plan 2 hardening: opaque primary keys and trip_id on the vote tables (realtime DELETE events
-- carry the primary key to every signed-in user, so it must reveal nothing), date range limits,
-- removal functions, race-safe caps, and stricter input cleaning.

-- 1. Opaque primary keys + trip_id -------------------------------------------------------------

alter table public.date_availability add column id uuid not null default gen_random_uuid();
alter table public.date_availability drop constraint date_availability_pkey;
alter table public.date_availability add primary key (id);
alter table public.date_availability
  add constraint date_availability_poll_member_day_key unique (poll_id, member_id, day);

alter table public.date_option_votes add column id uuid not null default gen_random_uuid();
alter table public.date_option_votes drop constraint date_option_votes_pkey;
alter table public.date_option_votes add primary key (id);
alter table public.date_option_votes
  add constraint date_option_votes_option_member_key unique (option_id, member_id);

alter table public.proposal_votes add column id uuid not null default gen_random_uuid();
alter table public.proposal_votes drop constraint proposal_votes_pkey;
alter table public.proposal_votes add primary key (id);
alter table public.proposal_votes
  add constraint proposal_votes_proposal_member_key unique (proposal_id, member_id);

alter table public.date_availability add column trip_id uuid;
update public.date_availability a set trip_id = p.trip_id from public.date_polls p where p.id = a.poll_id;
alter table public.date_availability alter column trip_id set not null;
alter table public.date_availability
  add constraint date_availability_trip_fk foreign key (trip_id) references public.trips(id) on delete cascade;

alter table public.date_option_votes add column trip_id uuid;
update public.date_option_votes v set trip_id = o.trip_id from public.date_options o where o.id = v.option_id;
alter table public.date_option_votes alter column trip_id set not null;
alter table public.date_option_votes
  add constraint date_option_votes_trip_fk foreign key (trip_id) references public.trips(id) on delete cascade;

alter table public.proposal_votes add column trip_id uuid;
update public.proposal_votes v set trip_id = p.trip_id from public.proposals p where p.id = v.proposal_id;
alter table public.proposal_votes alter column trip_id set not null;
alter table public.proposal_votes
  add constraint proposal_votes_trip_fk foreign key (trip_id) references public.trips(id) on delete cascade;

create index date_availability_trip_idx on public.date_availability (trip_id);
create index date_option_votes_trip_idx on public.date_option_votes (trip_id);
create index proposal_votes_trip_idx on public.proposal_votes (trip_id);
-- Supports the per-member caps.
create index date_options_creator_idx on public.date_options (trip_id, created_by);
create index proposals_proposer_idx on public.proposals (trip_id, proposed_by);

-- Select policies can now be a plain membership check.
drop policy date_availability_select on public.date_availability;
drop policy date_option_votes_select on public.date_option_votes;
drop policy proposal_votes_select on public.proposal_votes;
create policy date_availability_select on public.date_availability
  for select using (public.is_trip_member(trip_id));
create policy date_option_votes_select on public.date_option_votes
  for select using (public.is_trip_member(trip_id));
create policy proposal_votes_select on public.proposal_votes
  for select using (public.is_trip_member(trip_id));

-- Clients stay select-only (table-level grants cover the new columns).
revoke all on public.date_polls, public.date_availability, public.date_options,
  public.date_option_votes, public.proposals, public.proposal_votes from anon, authenticated;
grant select on public.date_polls, public.date_availability, public.date_options,
  public.date_option_votes, public.proposals, public.proposal_votes to authenticated;

-- 2. Date range limits ---------------------------------------------------------------------------

alter table public.date_polls
  add constraint date_polls_range_check
  check (window_start between date '2000-01-01' and date '2100-12-31'
     and window_end between date '2000-01-01' and date '2100-12-31');
alter table public.date_options
  add constraint date_options_range_check
  check (start_date between date '2000-01-01' and date '2100-12-31'
     and end_date between date '2000-01-01' and date '2100-12-31');

-- 3. Text cleaning helper (internal) -----------------------------------------------------------------
-- Trims whitespace, NBSP, zero-width space, BOM and ideographic space from both ends.

create function public.clean_text(p text) returns text
language sql immutable set search_path = public as $$
  select regexp_replace(p, '^[[:space:]\u00a0\u200b\ufeff\u3000]+|[[:space:]\u00a0\u200b\ufeff\u3000]+$', '', 'g')
$$;
revoke execute on function public.clean_text(text) from public, anon, authenticated;

-- 4. Functions -------------------------------------------------------------------------------------

create or replace function public.open_date_poll(p_trip uuid, p_start date, p_end date, p_nights int)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can open a date poll';
  end if;
  perform public.require_open_trip(p_trip);
  if p_start is null or p_end is null or p_nights is null then
    raise exception 'choose the first and last day and the number of nights';
  end if;
  if p_start < date '2000-01-01' or p_end > date '2100-12-31' then
    raise exception 'dates must be between 2000 and 2100';
  end if;
  if p_end < p_start then raise exception 'the end date is before the start date'; end if;
  if p_nights > p_end - p_start then
    raise exception 'the trip is longer than the window';
  end if;
  if exists (select 1 from public.date_polls where trip_id = p_trip and status = 'open') then
    raise exception 'a date poll is already open';
  end if;
  insert into public.date_polls (trip_id, window_start, window_end, nights)
    values (p_trip, p_start, p_end, p_nights) returning id into v_id;
  return v_id;
end $$;

create or replace function public.set_availability(p_poll uuid, p_days date[], p_free boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_poll public.date_polls;
  v_member uuid;
begin
  select * into v_poll from public.date_polls where id = p_poll;
  if v_poll.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_poll.trip_id);
  perform public.require_open_trip(v_poll.trip_id);
  if v_poll.status <> 'open' then raise exception 'this poll is closed'; end if;
  if p_free is null then raise exception 'say whether you are free'; end if;
  if coalesce(array_ndims(p_days), 0) <> 1 or cardinality(p_days) not between 1 and 366 then
    raise exception 'send between 1 and 366 days as a flat list';
  end if;
  if exists (select 1 from unnest(p_days) d where d is null) then
    raise exception 'every day must be a date';
  end if;
  if exists (
    select 1 from unnest(p_days) d where d < v_poll.window_start or d > v_poll.window_end
  ) then
    raise exception 'a day is outside the poll window';
  end if;
  if p_free then
    insert into public.date_availability (poll_id, member_id, day, trip_id)
      select p_poll, v_member, d, v_poll.trip_id from (select distinct unnest(p_days) as d) s
      on conflict (poll_id, member_id, day) do nothing;
  else
    delete from public.date_availability
      where poll_id = p_poll and member_id = v_member and day = any (p_days);
  end if;
end $$;

create or replace function public.propose_date_option(p_trip uuid, p_start date, p_end date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_id uuid;
begin
  v_member := public.member_of(p_trip);
  perform public.require_open_trip(p_trip);
  if p_start is null or p_end is null or p_end < p_start then
    raise exception 'the end date is before the start date';
  end if;
  if p_start < date '2000-01-01' or p_end > date '2100-12-31' then
    raise exception 'dates must be between 2000 and 2100';
  end if;
  -- Serialize writers per trip so the count caps cannot be raced past.
  perform 1 from public.trips where id = p_trip for update;
  select id into v_id from public.date_options
    where trip_id = p_trip and start_date = p_start and end_date = p_end;
  if v_id is not null then return v_id; end if;
  if (select count(*) from public.date_options where trip_id = p_trip) >= 12 then
    raise exception 'too many date options';
  end if;
  if (select count(*) from public.date_options where trip_id = p_trip and created_by = v_member) >= 4 then
    raise exception 'too many date options: you can add up to 4';
  end if;
  begin
    insert into public.date_options (trip_id, start_date, end_date, created_by)
      values (p_trip, p_start, p_end, v_member) returning id into v_id;
  exception when unique_violation then
    select id into v_id from public.date_options
      where trip_id = p_trip and start_date = p_start and end_date = p_end;
  end;
  return v_id;
end $$;

create or replace function public.vote_date_option(p_option uuid, p_vote text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_member uuid;
begin
  select trip_id into v_trip from public.date_options where id = p_option;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  perform public.require_open_trip(v_trip);
  insert into public.date_option_votes (option_id, member_id, vote, trip_id)
    values (p_option, v_member, p_vote, v_trip)
    on conflict (option_id, member_id) do update set vote = excluded.vote, updated_at = now();
end $$;

create or replace function public.lock_dates(p_trip uuid, p_start date, p_end date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can lock the dates';
  end if;
  perform public.require_open_trip(p_trip);
  if p_start is null or p_end is null or p_end < p_start then
    raise exception 'the end date is before the start date';
  end if;
  if p_start < date '2000-01-01' or p_end > date '2100-12-31' then
    raise exception 'dates must be between 2000 and 2100';
  end if;
  update public.trips set start_date = p_start, end_date = p_end, status = 'locked' where id = p_trip;
  update public.date_polls set status = 'closed' where trip_id = p_trip and status = 'open';
end $$;

create or replace function public.propose_place(p_trip uuid, p_kind text, p_title text, p_url text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_id uuid;
  v_title text := public.clean_text(p_title);
  v_url text := nullif(public.clean_text(p_url), '');
  v_note text := nullif(public.clean_text(p_note), '');
begin
  v_member := public.member_of(p_trip);
  perform public.require_open_trip(p_trip);
  if v_title is null or char_length(v_title) < 1 then
    raise exception 'a title is required' using errcode = '23514';
  end if;
  if v_url is not null and (
    v_url ~ '[[:space:][:cntrl:]\u00a0\u200b\ufeff\u3000]' or v_url !~* '^https?://[^\s/?#]+'
  ) then
    raise exception 'the link must be a web address with a host' using errcode = '23514';
  end if;
  perform 1 from public.trips where id = p_trip for update;
  if (select count(*) from public.proposals where trip_id = p_trip and status <> 'rejected') >= 100 then
    raise exception 'too many proposals';
  end if;
  if (select count(*) from public.proposals
        where trip_id = p_trip and proposed_by = v_member and status <> 'rejected') >= 30 then
    raise exception 'too many proposals: you can have up to 30 open';
  end if;
  insert into public.proposals (trip_id, proposed_by, kind, title, url, note)
    values (p_trip, v_member, p_kind, v_title, v_url, v_note)
    returning id into v_id;
  return v_id;
end $$;

create or replace function public.vote_proposal(p_proposal uuid, p_vote text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_member uuid;
begin
  select trip_id into v_trip from public.proposals where id = p_proposal;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  perform public.require_open_trip(v_trip);
  insert into public.proposal_votes (proposal_id, member_id, vote, note, trip_id)
    values (p_proposal, v_member, p_vote, nullif(public.clean_text(p_note), ''), v_trip)
    on conflict (proposal_id, member_id)
    do update set vote = excluded.vote, note = excluded.note, updated_at = now();
end $$;

create function public.delete_date_option(p_option uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_creator uuid;
  v_member uuid;
begin
  select trip_id, created_by into v_trip, v_creator from public.date_options where id = p_option;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  if not public.is_trip_organizer(v_trip) and v_member <> v_creator then
    raise exception 'only the organizer or the person who added it can remove this';
  end if;
  perform public.require_open_trip(v_trip);
  delete from public.date_options where id = p_option;
end $$;

create function public.delete_proposal(p_proposal uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_proposer uuid;
  v_member uuid;
begin
  select trip_id, proposed_by into v_trip, v_proposer from public.proposals where id = p_proposal;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  if not public.is_trip_organizer(v_trip) and v_member <> v_proposer then
    raise exception 'only the organizer or the person who proposed it can remove this';
  end if;
  perform public.require_open_trip(v_trip);
  delete from public.proposals where id = p_proposal;
end $$;

revoke execute on function public.delete_date_option(uuid), public.delete_proposal(uuid) from public, anon;
grant execute on function public.delete_date_option(uuid), public.delete_proposal(uuid) to authenticated;

-- 5. Realtime: make sure every table is published exactly once (idempotent).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['trips', 'members', 'date_polls', 'date_availability',
                             'date_options', 'date_option_votes', 'proposals', 'proposal_votes'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
