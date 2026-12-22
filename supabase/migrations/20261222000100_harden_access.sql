-- Hardening: tighten grants, stronger invite codes, trimmed display names.

-- 1. Grants. Supabase default privileges grant EXECUTE to anon directly, so the
--    earlier "revoke ... from public" did not remove it.
revoke execute on function
  public.create_trip(text, text, date, date, int, text),
  public.join_trip(text, text),
  public.rotate_invite_code(uuid)
from anon;

revoke truncate, trigger, references on public.trips, public.members from anon, authenticated;

alter default privileges for role postgres in schema public revoke execute on functions from public, anon;
alter default privileges for role postgres in schema public revoke truncate, trigger, references on tables from anon, authenticated;

-- RLS policies call these as the querying role; trip_preview is the public invite preview.
grant execute on function public.is_trip_member(uuid), public.is_trip_organizer(uuid) to anon, authenticated;
grant execute on function public.trip_preview(text) to anon, authenticated;

-- 2. Stronger invite codes: 96 bits from a CSPRNG, 24 hex characters.
alter table public.trips
  alter column invite_code set default encode(extensions.gen_random_bytes(12), 'hex');

create or replace function public.rotate_invite_code(p_trip uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text;
begin
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can rotate the invite code';
  end if;
  v_code := encode(extensions.gen_random_bytes(12), 'hex');
  update public.trips set invite_code = v_code where id = p_trip;
  return v_code;
end $$;

-- 3. Display names: reject whitespace-only, trim on write.
alter table public.members drop constraint members_display_name_check;
alter table public.members add constraint members_display_name_check
  check (char_length(btrim(display_name)) between 1 and 40);

create or replace function public.create_trip(
  p_name text, p_destination text, p_start date, p_end date, p_size int, p_display_name text
) returns public.trips
language plpgsql security definer set search_path = public as $$
declare v_trip public.trips;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into public.trips (organizer_id, name, destination, start_date, end_date, group_size)
    values (auth.uid(), btrim(p_name), coalesce(p_destination, ''), p_start, p_end, p_size)
    returning * into v_trip;
  insert into public.members (trip_id, user_id, display_name, role)
    values (v_trip.id, auth.uid(), btrim(p_display_name), 'organizer');
  return v_trip;
end $$;

create or replace function public.join_trip(p_code text, p_display_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_trip_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into v_trip_id from public.trips
    where invite_code = p_code and status <> 'cancelled';
  if v_trip_id is null then raise exception 'invalid invite code'; end if;
  insert into public.members (trip_id, user_id, display_name)
    values (v_trip_id, auth.uid(), btrim(p_display_name))
    on conflict (trip_id, user_id) do update set display_name = excluded.display_name;
  return v_trip_id;
end $$;
