-- Plan 2: date polls, date options and place/activity proposals with voting.
-- Clients can only read (row-level security on trip membership); every write goes through a
-- security definer function that derives the caller's member row from auth.uid().

create table public.date_polls (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  window_start date not null,
  window_end date not null,
  nights int not null check (nights between 1 and 60),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  check (window_end >= window_start),
  check (window_end - window_start <= 366)
);
create unique index date_polls_one_open_per_trip on public.date_polls (trip_id) where status = 'open';

create table public.date_availability (
  poll_id uuid not null references public.date_polls(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  day date not null,
  primary key (poll_id, member_id, day)
);

create table public.date_options (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  created_by uuid not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (end_date >= start_date),
  unique (trip_id, start_date, end_date)
);

create table public.date_option_votes (
  option_id uuid not null references public.date_options(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  vote text not null check (vote in ('up', 'maybe', 'down')),
  updated_at timestamptz not null default now(),
  primary key (option_id, member_id)
);

create table public.proposals (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  proposed_by uuid not null references public.members(id) on delete cascade,
  kind text not null check (kind in ('place', 'activity', 'stay')),
  title text not null check (char_length(title) between 1 and 120),
  url text check (url is null or (char_length(url) <= 500 and url ~* '^https?://')),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'proposed' check (status in ('proposed', 'confirmed', 'rejected')),
  created_at timestamptz not null default now()
);

create table public.proposal_votes (
  proposal_id uuid not null references public.proposals(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  vote text not null check (vote in ('up', 'maybe', 'down')),
  note text check (note is null or char_length(note) <= 200),
  updated_at timestamptz not null default now(),
  primary key (proposal_id, member_id)
);

create index date_options_trip_idx on public.date_options (trip_id);
create index proposals_trip_idx on public.proposals (trip_id);

-- Read access: members of the trip only. Writes are not granted at all.
alter table public.date_polls enable row level security;
alter table public.date_availability enable row level security;
alter table public.date_options enable row level security;
alter table public.date_option_votes enable row level security;
alter table public.proposals enable row level security;
alter table public.proposal_votes enable row level security;

create policy date_polls_select on public.date_polls
  for select using (public.is_trip_member(trip_id));
create policy date_options_select on public.date_options
  for select using (public.is_trip_member(trip_id));
create policy proposals_select on public.proposals
  for select using (public.is_trip_member(trip_id));
create policy date_availability_select on public.date_availability
  for select using (exists (
    select 1 from public.date_polls p where p.id = poll_id and public.is_trip_member(p.trip_id)));
create policy date_option_votes_select on public.date_option_votes
  for select using (exists (
    select 1 from public.date_options o where o.id = option_id and public.is_trip_member(o.trip_id)));
create policy proposal_votes_select on public.proposal_votes
  for select using (exists (
    select 1 from public.proposals p where p.id = proposal_id and public.is_trip_member(p.trip_id)));

revoke all on public.date_polls, public.date_availability, public.date_options,
  public.date_option_votes, public.proposals, public.proposal_votes from anon, authenticated;
grant select on public.date_polls, public.date_availability, public.date_options,
  public.date_option_votes, public.proposals, public.proposal_votes to authenticated;

-- Internal helpers (not callable by clients).
create function public.member_of(p_trip uuid) returns uuid
language plpgsql security definer stable set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.members where trip_id = p_trip and user_id = auth.uid();
  if v_id is null then raise exception 'not a member of this trip'; end if;
  return v_id;
end $$;

create function public.require_open_trip(p_trip uuid) returns void
language plpgsql security definer stable set search_path = public as $$
declare v_status text;
begin
  select status into v_status from public.trips where id = p_trip;
  if v_status is null then raise exception 'not a member of this trip'; end if;
  if v_status in ('completed', 'cancelled') then raise exception 'this trip is closed'; end if;
end $$;

revoke execute on function public.member_of(uuid), public.require_open_trip(uuid)
  from public, anon, authenticated;

-- Date poll ------------------------------------------------------------------------------

create function public.open_date_poll(p_trip uuid, p_start date, p_end date, p_nights int)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can open a date poll';
  end if;
  perform public.require_open_trip(p_trip);
  if exists (select 1 from public.date_polls where trip_id = p_trip and status = 'open') then
    raise exception 'a date poll is already open';
  end if;
  insert into public.date_polls (trip_id, window_start, window_end, nights)
    values (p_trip, p_start, p_end, p_nights) returning id into v_id;
  return v_id;
end $$;

create function public.close_date_poll(p_poll uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_trip uuid;
begin
  select trip_id into v_trip from public.date_polls where id = p_poll;
  if v_trip is null or not public.is_trip_organizer(v_trip) then
    raise exception 'only the organizer can close a date poll';
  end if;
  update public.date_polls set status = 'closed' where id = p_poll;
end $$;

create function public.set_availability(p_poll uuid, p_days date[], p_free boolean)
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
  if coalesce(array_length(p_days, 1), 0) not between 1 and 366 then
    raise exception 'send between 1 and 366 days';
  end if;
  if exists (
    select 1 from unnest(p_days) d where d < v_poll.window_start or d > v_poll.window_end
  ) then
    raise exception 'a day is outside the poll window';
  end if;
  if p_free then
    insert into public.date_availability (poll_id, member_id, day)
      select p_poll, v_member, d from (select distinct unnest(p_days) as d) s
      on conflict do nothing;
  else
    delete from public.date_availability
      where poll_id = p_poll and member_id = v_member and day = any (p_days);
  end if;
end $$;

-- Date options ---------------------------------------------------------------------------

create function public.propose_date_option(p_trip uuid, p_start date, p_end date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_id uuid;
begin
  v_member := public.member_of(p_trip);
  perform public.require_open_trip(p_trip);
  if p_end < p_start then raise exception 'the end date is before the start date'; end if;
  select id into v_id from public.date_options
    where trip_id = p_trip and start_date = p_start and end_date = p_end;
  if v_id is not null then return v_id; end if;
  if (select count(*) from public.date_options where trip_id = p_trip) >= 12 then
    raise exception 'too many date options';
  end if;
  insert into public.date_options (trip_id, start_date, end_date, created_by)
    values (p_trip, p_start, p_end, v_member) returning id into v_id;
  return v_id;
end $$;

create function public.vote_date_option(p_option uuid, p_vote text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_member uuid;
begin
  select trip_id into v_trip from public.date_options where id = p_option;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  perform public.require_open_trip(v_trip);
  insert into public.date_option_votes (option_id, member_id, vote)
    values (p_option, v_member, p_vote)
    on conflict (option_id, member_id) do update set vote = excluded.vote, updated_at = now();
end $$;

create function public.lock_dates(p_trip uuid, p_start date, p_end date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can lock the dates';
  end if;
  perform public.require_open_trip(p_trip);
  if p_end < p_start then raise exception 'the end date is before the start date'; end if;
  update public.trips set start_date = p_start, end_date = p_end, status = 'locked' where id = p_trip;
  update public.date_polls set status = 'closed' where trip_id = p_trip and status = 'open';
end $$;

-- Proposals ------------------------------------------------------------------------------

create function public.propose_place(p_trip uuid, p_kind text, p_title text, p_url text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_id uuid;
begin
  v_member := public.member_of(p_trip);
  perform public.require_open_trip(p_trip);
  if (select count(*) from public.proposals where trip_id = p_trip) >= 100 then
    raise exception 'too many proposals';
  end if;
  insert into public.proposals (trip_id, proposed_by, kind, title, url, note)
    values (p_trip, v_member, p_kind, btrim(p_title), nullif(btrim(p_url), ''), nullif(btrim(p_note), ''))
    returning id into v_id;
  return v_id;
end $$;

create function public.vote_proposal(p_proposal uuid, p_vote text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_member uuid;
begin
  select trip_id into v_trip from public.proposals where id = p_proposal;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  perform public.require_open_trip(v_trip);
  insert into public.proposal_votes (proposal_id, member_id, vote, note)
    values (p_proposal, v_member, p_vote, nullif(btrim(p_note), ''))
    on conflict (proposal_id, member_id)
    do update set vote = excluded.vote, note = excluded.note, updated_at = now();
end $$;

create function public.decide_proposal(p_proposal uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v_trip uuid;
begin
  select trip_id into v_trip from public.proposals where id = p_proposal;
  if v_trip is null or not public.is_trip_organizer(v_trip) then
    raise exception 'only the organizer can decide a proposal';
  end if;
  perform public.require_open_trip(v_trip);
  update public.proposals set status = p_status where id = p_proposal;
end $$;

-- Client-callable functions: authenticated only.
revoke execute on function
  public.open_date_poll(uuid, date, date, int),
  public.close_date_poll(uuid),
  public.set_availability(uuid, date[], boolean),
  public.propose_date_option(uuid, date, date),
  public.vote_date_option(uuid, text),
  public.lock_dates(uuid, date, date),
  public.propose_place(uuid, text, text, text, text),
  public.vote_proposal(uuid, text, text),
  public.decide_proposal(uuid, text)
from public, anon;
grant execute on function
  public.open_date_poll(uuid, date, date, int),
  public.close_date_poll(uuid),
  public.set_availability(uuid, date[], boolean),
  public.propose_date_option(uuid, date, date),
  public.vote_date_option(uuid, text),
  public.lock_dates(uuid, date, date),
  public.propose_place(uuid, text, text, text, text),
  public.vote_proposal(uuid, text, text),
  public.decide_proposal(uuid, text)
to authenticated;

-- Live updates: let Supabase realtime publish these tables (RLS still applies to subscribers).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.trips, public.members, public.date_polls, public.date_availability,
      public.date_options, public.date_option_votes, public.proposals, public.proposal_votes;
  end if;
end $$;
