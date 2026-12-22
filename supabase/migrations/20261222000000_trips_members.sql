-- Trips and members, with row-level security keyed on membership.

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  destination text not null default '' check (char_length(destination) <= 120),
  start_date date,
  end_date date,
  group_size int check (group_size is null or group_size between 1 and 200),
  visibility text not null default 'private' check (visibility in ('private', 'published')),
  status text not null default 'planning' check (status in ('planning', 'locked', 'completed', 'cancelled')),
  invite_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  created_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  role text not null default 'member' check (role in ('organizer', 'member')),
  created_at timestamptz not null default now(),
  unique (trip_id, user_id)
);

create index members_user_id_idx on public.members (user_id);

-- Membership helpers. security definer so policies can call them without recursion.
create function public.is_trip_member(p_trip uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.members where trip_id = p_trip and user_id = auth.uid()
  );
$$;

create function public.is_trip_organizer(p_trip uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.members
    where trip_id = p_trip and user_id = auth.uid() and role = 'organizer'
  );
$$;

alter table public.trips enable row level security;
alter table public.members enable row level security;

create policy trips_select on public.trips
  for select using (public.is_trip_member(id));

create policy trips_update on public.trips
  for update using (public.is_trip_organizer(id)) with check (public.is_trip_organizer(id));

create policy members_select on public.members
  for select using (public.is_trip_member(trip_id));

-- No direct inserts or deletes: everything goes through the functions below.
revoke insert, delete on public.trips, public.members from anon, authenticated;
-- Updates only on safe trip columns; invite_code, organizer_id, visibility stay protected.
revoke update on public.trips from anon, authenticated;
grant update (name, destination, start_date, end_date, group_size, status)
  on public.trips to authenticated;
revoke update on public.members from anon, authenticated;

-- Create a trip and make the caller its organizer, atomically.
create function public.create_trip(
  p_name text, p_destination text, p_start date, p_end date, p_size int, p_display_name text
) returns public.trips
language plpgsql security definer set search_path = public as $$
declare v_trip public.trips;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into public.trips (organizer_id, name, destination, start_date, end_date, group_size)
    values (auth.uid(), p_name, coalesce(p_destination, ''), p_start, p_end, p_size)
    returning * into v_trip;
  insert into public.members (trip_id, user_id, display_name, role)
    values (v_trip.id, auth.uid(), p_display_name, 'organizer');
  return v_trip;
end $$;

-- Join (or rename yourself in) a trip using its invite code. Returns the trip id.
create function public.join_trip(p_code text, p_display_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_trip_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into v_trip_id from public.trips
    where invite_code = p_code and status <> 'cancelled';
  if v_trip_id is null then raise exception 'invalid invite code'; end if;
  insert into public.members (trip_id, user_id, display_name)
    values (v_trip_id, auth.uid(), p_display_name)
    on conflict (trip_id, user_id) do update set display_name = excluded.display_name;
  return v_trip_id;
end $$;

-- Replace the invite code. Organizer only.
create function public.rotate_invite_code(p_trip uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text;
begin
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can rotate the invite code';
  end if;
  v_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  update public.trips set invite_code = v_code where id = p_trip;
  return v_code;
end $$;

-- What a visitor with an invite link may see before joining.
create function public.trip_preview(p_code text)
returns table (name text, destination text, start_date date, end_date date)
language sql security definer stable set search_path = public as $$
  select t.name, t.destination, t.start_date, t.end_date
  from public.trips t
  where t.invite_code = p_code and t.status <> 'cancelled';
$$;

revoke execute on function
  public.create_trip(text, text, date, date, int, text),
  public.join_trip(text, text),
  public.rotate_invite_code(uuid),
  public.trip_preview(text)
from public;
grant execute on function public.create_trip(text, text, date, date, int, text) to authenticated;
grant execute on function public.join_trip(text, text) to authenticated;
grant execute on function public.rotate_invite_code(uuid) to authenticated;
grant execute on function public.trip_preview(text) to anon, authenticated;
