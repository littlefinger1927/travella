-- claim_guest_transfer locks the trip rows and then moves member rows. These four wrote rows that
-- point at a member without that lock, so they could deadlock with it. They now take the trip lock
-- first, then check again: the member, the poll or the item may have changed while waiting.

create or replace function public.set_availability(p_poll uuid, p_days date[], p_free boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_poll public.date_polls;
  v_member uuid;
begin
  select * into v_poll from public.date_polls where id = p_poll;
  if v_poll.id is null then raise exception 'not a member of this trip'; end if;
  perform public.member_of(v_poll.trip_id);
  perform 1 from public.trips where id = v_poll.trip_id for update;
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

create or replace function public.vote_date_option(p_option uuid, p_vote text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_member uuid;
begin
  select trip_id into v_trip from public.date_options where id = p_option;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  perform public.member_of(v_trip);
  perform 1 from public.trips where id = v_trip for update;
  if not exists (select 1 from public.date_options where id = p_option) then
    raise exception 'not a member of this trip';
  end if;
  v_member := public.member_of(v_trip);
  perform public.require_open_trip(v_trip);
  insert into public.date_option_votes (option_id, member_id, vote, trip_id)
    values (p_option, v_member, p_vote, v_trip)
    on conflict (option_id, member_id) do update set vote = excluded.vote, updated_at = now();
end $$;

create or replace function public.delete_date_option(p_option uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_creator uuid;
  v_member uuid;
begin
  select trip_id into v_trip from public.date_options where id = p_option;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  perform public.member_of(v_trip);
  perform 1 from public.trips where id = v_trip for update;
  select trip_id, created_by into v_trip, v_creator from public.date_options where id = p_option;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  if not public.is_trip_organizer(v_trip) and v_member <> v_creator then
    raise exception 'only the organizer or the person who added it can remove this';
  end if;
  perform public.require_open_trip(v_trip);
  delete from public.date_options where id = p_option;
end $$;

create or replace function public.delete_proposal(p_proposal uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_proposer uuid;
  v_member uuid;
begin
  select trip_id into v_trip from public.proposals where id = p_proposal;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  perform public.member_of(v_trip);
  perform 1 from public.trips where id = v_trip for update;
  select trip_id, proposed_by into v_trip, v_proposer from public.proposals where id = p_proposal;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  if not public.is_trip_organizer(v_trip) and v_member <> v_proposer then
    raise exception 'only the organizer or the person who proposed it can remove this';
  end if;
  perform public.require_open_trip(v_trip);
  delete from public.proposals where id = p_proposal;
end $$;
