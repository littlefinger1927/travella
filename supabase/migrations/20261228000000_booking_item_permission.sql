-- A booked booking takes the place of the planned cost it names, so naming one needs the same right as
-- settling it: the organizer, or whoever added that cost. A link that is already there stays through
-- later edits, and merging members does not touch it.
create function public.check_booking_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.budget_item_id is null or (tg_op = 'UPDATE' and new.budget_item_id is not distinct from old.budget_item_id) then
    return new;
  end if;
  if not public.is_trip_organizer(new.trip_id) and not exists (
    select 1 from public.budget_items where id = new.budget_item_id and created_by = public.member_of(new.trip_id)
  ) then
    raise exception 'only the organizer or the person who added that planned cost can book it';
  end if;
  return new;
end $$;

revoke execute on function public.check_booking_item() from public, anon, authenticated;

create trigger bookings_item_permission before insert or update of budget_item_id on public.bookings
  for each row execute function public.check_booking_item();
