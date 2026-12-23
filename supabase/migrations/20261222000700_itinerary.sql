-- Plan 3: day-by-day itinerary. Same shape as the poll tables: clients can only read (row-level
-- security on trip membership); every write goes through a security definer function that derives
-- the caller's member row from auth.uid(). The primary key is an opaque uuid and trip_id is a
-- column, so realtime DELETE events (which reach every signed-in user) reveal nothing.

create table public.itinerary_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  day date not null check (day between date '2000-01-01' and date '2100-12-31'),
  start_time time,
  title text not null check (char_length(title) between 1 and 120),
  note text check (note is null or char_length(note) <= 500),
  url text check (url is null or (char_length(url) <= 500 and url ~* '^https?://')),
  added_by uuid not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index itinerary_items_trip_day_idx on public.itinerary_items (trip_id, day);
-- Supports the per-member cap.
create index itinerary_items_author_idx on public.itinerary_items (trip_id, added_by);

alter table public.itinerary_items enable row level security;

create policy itinerary_items_select on public.itinerary_items
  for select using (public.is_trip_member(trip_id));

revoke all on public.itinerary_items from anon, authenticated;
grant select on public.itinerary_items to authenticated;

-- Shared input checks (internal) ---------------------------------------------------------------------

create function public.clean_itinerary_link(p_url text) returns text
language plpgsql immutable set search_path = public as $$
declare v_url text := nullif(public.clean_text(p_url), '');
begin
  if v_url is not null and (
    v_url ~ '[[:space:][:cntrl:]\u00a0\u200b\ufeff\u3000]' or v_url !~* '^https?://[^\s/?#]+'
  ) then
    raise exception 'the link must be a web address with a host' using errcode = '23514';
  end if;
  return v_url;
end $$;
revoke execute on function public.clean_itinerary_link(text) from public, anon, authenticated;

-- Functions ----------------------------------------------------------------------------------------

create function public.add_itinerary_item(
  p_trip uuid, p_day date, p_title text, p_start_time time, p_note text, p_url text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_trip public.trips;
  v_id uuid;
  v_title text := public.clean_text(p_title);
  v_note text := nullif(public.clean_text(p_note), '');
  v_url text := public.clean_itinerary_link(p_url);
begin
  v_member := public.member_of(p_trip);
  perform public.require_open_trip(p_trip);
  -- Serialize writers per trip so the count caps cannot be raced past.
  select * into v_trip from public.trips where id = p_trip for update;
  if v_trip.status <> 'locked' or v_trip.start_date is null or v_trip.end_date is null then
    raise exception 'the itinerary opens once the dates are locked';
  end if;
  if p_day is null or p_day < v_trip.start_date or p_day > v_trip.end_date then
    raise exception 'that day is outside the trip dates';
  end if;
  if v_title is null or char_length(v_title) < 1 then
    raise exception 'a title is required' using errcode = '23514';
  end if;
  if (select count(*) from public.itinerary_items where trip_id = p_trip and day = p_day) >= 40 then
    raise exception 'this day is full: it can hold up to 40 items';
  end if;
  if (select count(*) from public.itinerary_items where trip_id = p_trip) >= 300 then
    raise exception 'the itinerary is full: a trip can hold up to 300 items';
  end if;
  if (select count(*) from public.itinerary_items where trip_id = p_trip and added_by = v_member) >= 150 then
    raise exception 'you have added the most itinerary items you can (150)';
  end if;
  insert into public.itinerary_items (trip_id, day, start_time, title, note, url, added_by)
    values (p_trip, p_day, date_trunc('minute', p_start_time), v_title, v_note, v_url, v_member)
    returning id into v_id;
  return v_id;
end $$;

create function public.update_itinerary_item(
  p_item uuid, p_title text, p_start_time time, p_note text, p_url text, p_day date
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_item public.itinerary_items;
  v_trip public.trips;
  v_member uuid;
  v_title text := public.clean_text(p_title);
  v_note text := nullif(public.clean_text(p_note), '');
  v_url text := public.clean_itinerary_link(p_url);
begin
  select * into v_item from public.itinerary_items where id = p_item;
  if v_item.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_item.trip_id);
  if not public.is_trip_organizer(v_item.trip_id) and v_member <> v_item.added_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  perform public.require_open_trip(v_item.trip_id);
  select * into v_trip from public.trips where id = v_item.trip_id for update;
  if v_trip.status <> 'locked' or v_trip.start_date is null or v_trip.end_date is null then
    raise exception 'the itinerary opens once the dates are locked';
  end if;
  if p_day is null or p_day < v_trip.start_date or p_day > v_trip.end_date then
    raise exception 'that day is outside the trip dates';
  end if;
  if v_title is null or char_length(v_title) < 1 then
    raise exception 'a title is required' using errcode = '23514';
  end if;
  if p_day <> v_item.day and
     (select count(*) from public.itinerary_items where trip_id = v_item.trip_id and day = p_day) >= 40 then
    raise exception 'this day is full: it can hold up to 40 items';
  end if;
  update public.itinerary_items
    set title = v_title, start_time = date_trunc('minute', p_start_time), note = v_note, url = v_url, day = p_day
    where id = p_item;
end $$;

create function public.delete_itinerary_item(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_author uuid;
  v_member uuid;
begin
  select trip_id, added_by into v_trip, v_author from public.itinerary_items where id = p_item;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  if not public.is_trip_organizer(v_trip) and v_member <> v_author then
    raise exception 'only the organizer or the person who added it can remove this';
  end if;
  perform public.require_open_trip(v_trip);
  delete from public.itinerary_items where id = p_item;
end $$;

revoke execute on function
  public.add_itinerary_item(uuid, date, text, time, text, text),
  public.update_itinerary_item(uuid, text, time, text, text, date),
  public.delete_itinerary_item(uuid)
from public, anon;
grant execute on function
  public.add_itinerary_item(uuid, date, text, time, text, text),
  public.update_itinerary_item(uuid, text, time, text, text, date),
  public.delete_itinerary_item(uuid)
to authenticated;

-- Live updates (RLS still applies to subscribers).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'itinerary_items'
     ) then
    alter publication supabase_realtime add table public.itinerary_items;
  end if;
end $$;
