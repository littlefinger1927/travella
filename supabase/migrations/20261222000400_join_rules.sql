-- Join rules: invite links to completed or cancelled trips are no longer valid.
-- Planning and locked trips still accept joins. group_size is an estimate, not a cap.

create or replace function public.join_trip(p_code text, p_display_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_trip_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into v_trip_id from public.trips
    where invite_code = p_code and status not in ('completed', 'cancelled');
  if v_trip_id is null then raise exception 'invalid invite code'; end if;
  insert into public.members (trip_id, user_id, display_name)
    values (v_trip_id, auth.uid(), btrim(p_display_name))
    on conflict (trip_id, user_id) do update set display_name = excluded.display_name;
  return v_trip_id;
end $$;

create or replace function public.trip_preview(p_code text)
returns table (name text, destination text, start_date date, end_date date, joined_trip_id uuid)
language sql security definer stable set search_path = public as $$
  select
    t.name,
    t.destination,
    t.start_date,
    t.end_date,
    case when public.is_trip_member(t.id) then t.id else null end
  from public.trips t
  where t.invite_code = p_code and t.status not in ('completed', 'cancelled');
$$;
