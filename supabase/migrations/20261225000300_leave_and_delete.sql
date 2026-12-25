-- supabase/migrations/20261225000300_leave_and_delete.sql

-- Internal: what leaving does to one member row. Callers hold the trip lock.
create function public.depart_member(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.date_availability where member_id = p_member;
  delete from public.date_option_votes where member_id = p_member;
  delete from public.proposal_votes where member_id = p_member;
  delete from public.plan_proposal_votes where member_id = p_member;
  delete from public.member_spend_limits where member_id = p_member;
  update public.members set left_at = coalesce(left_at, now()), role = 'member' where id = p_member;
end $$;

create function public.leave_trip(p_trip uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_member uuid;
begin
  perform public.member_of(p_trip);
  perform 1 from public.trips where id = p_trip for update;
  v_member := public.member_of(p_trip);
  if public.is_trip_organizer(p_trip) then
    raise exception 'the organizer deletes the trip instead';
  end if;
  perform public.depart_member(v_member);
end $$;

create function public.delete_trip(p_trip uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.trips where id = p_trip for update;
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can delete this trip';
  end if;
  delete from public.trips where id = p_trip;
end $$;

create function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  m public.members;
  v_next public.members;
begin
  -- Held until the user is gone, so they cannot join another trip in between.
  perform 1 from auth.users where id = v_uid for update;
  if not found then raise exception 'not authenticated'; end if;
  perform 1 from public.trips
    where id in (select trip_id from public.members where user_id = v_uid) order by id for update;
  for m in select * from public.members where user_id = v_uid order by trip_id loop
    if m.role = 'organizer' then
      select * into v_next from public.members
        where trip_id = m.trip_id and id <> m.id and left_at is null and user_id is not null
        order by created_at, id limit 1;
      if not found then
        delete from public.trips where id = m.trip_id;
        continue;
      end if;
      update public.members set role = 'organizer' where id = v_next.id;
      -- Before the user goes: trips.organizer_id cascades on delete.
      update public.trips set organizer_id = v_next.user_id where id = m.trip_id;
    end if;
    perform public.depart_member(m.id);
    update public.members set display_name = 'Former member', user_id = null where id = m.id;
  end loop;
  delete from auth.users where id = v_uid;
end $$;

revoke execute on function public.depart_member(uuid) from public, anon, authenticated;
revoke execute on function public.leave_trip(uuid), public.delete_trip(uuid), public.delete_my_account() from public, anon;
grant execute on function public.leave_trip(uuid), public.delete_trip(uuid), public.delete_my_account() to authenticated;
