-- trip_preview also tells a signed-in member that they are already in the trip,
-- so re-opening an invite link does not offer to rename them. The trip id is only
-- revealed to members of that trip.
drop function public.trip_preview(text);

create function public.trip_preview(p_code text)
returns table (name text, destination text, start_date date, end_date date, joined_trip_id uuid)
language sql security definer stable set search_path = public as $$
  select
    t.name,
    t.destination,
    t.start_date,
    t.end_date,
    case when public.is_trip_member(t.id) then t.id else null end
  from public.trips t
  where t.invite_code = p_code and t.status <> 'cancelled';
$$;

revoke execute on function public.trip_preview(text) from public;
grant execute on function public.trip_preview(text) to anon, authenticated;
