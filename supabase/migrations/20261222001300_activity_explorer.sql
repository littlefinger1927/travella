-- Plan 5, milestone 3A: the activity explorer.
-- A read-only mirror of the sample activity catalog (src/lib/planner/sampleData.ts) so the server,
-- not the client, supplies every title and price. A test fails if the table and the sample data ever
-- differ. Two writes use it: suggest_activity (any member, becomes a normal place proposal) and
-- add_activity_to_trip (organizer only: a budget estimate plus an optional itinerary item).
-- Same shape as the other tables: clients can only read, every write is a security definer function
-- that derives the caller from auth.uid().

-- 1. The catalog -----------------------------------------------------------------------------------
create table public.activity_catalog (
  id text primary key check (char_length(id) between 1 and 60),
  destination_id text not null check (char_length(destination_id) between 1 and 60),
  title text not null check (char_length(title) between 1 and 120),
  category text not null
    check (category in ('food', 'culture', 'nature', 'adventure', 'nightlife', 'relaxing', 'shopping', 'family')),
  duration_minutes int not null check (duration_minutes between 1 and 1440),
  price_minor bigint not null check (price_minor >= 0),
  pricing_unit text not null check (pricing_unit in ('per_person', 'per_group')),
  group_min int check (group_min is null or group_min >= 1),
  group_max int check (group_max is null or group_max >= 1),
  step_free boolean not null,
  limited_walking boolean not null,
  time_of_day text not null check (time_of_day in ('morning', 'afternoon', 'evening')),
  source text not null default 'sample' check (source = 'sample'),
  currency text not null default 'USD' check (currency = 'USD'),
  check (group_min is null or group_max is null or group_min <= group_max)
);

alter table public.activity_catalog enable row level security;
create policy activity_catalog_select on public.activity_catalog
  for select to authenticated using (true);
-- Nobody can write to it, not even a signed-in user. It is not part of the realtime publication.
revoke all on public.activity_catalog from anon, authenticated;
grant select on public.activity_catalog to authenticated;

insert into public.activity_catalog
  (id, destination_id, title, category, duration_minutes, price_minor, pricing_unit, group_min, group_max, step_free, limited_walking, time_of_day)
values
  ('bali-waterfalls-driver', 'bali', 'Private driver to waterfalls and rice terraces', 'nature', 480, 65000, 'per_group', 1, 5, false, false, 'morning'),
  ('bali-temple-guide', 'bali', 'Temple visit with a local guide', 'culture', 150, 2000, 'per_person', null, null, false, false, 'morning'),
  ('bali-cooking-class', 'bali', 'Balinese cooking class', 'food', 240, 3500, 'per_person', null, null, true, true, 'morning'),
  ('bali-beach-sunset', 'bali', 'Beach sunset by the water', 'relaxing', 180, 0, 'per_person', null, null, true, true, 'afternoon'),
  ('bali-surf-lesson', 'bali', 'Beginner surf lesson', 'adventure', 120, 3500, 'per_person', null, null, false, false, 'morning'),
  ('bali-volcano-hike', 'bali', 'Volcano sunrise hike', 'adventure', 480, 5500, 'per_person', null, null, false, false, 'morning'),
  ('bali-spa-massage', 'bali', 'Traditional spa massage', 'relaxing', 90, 2500, 'per_person', null, null, true, true, 'afternoon'),
  ('bali-art-market', 'bali', 'Art market browse', 'shopping', 120, 0, 'per_person', null, null, false, true, 'afternoon'),
  ('mexico-city-taco-crawl', 'mexico-city', 'Taco crawl through Roma and Condesa', 'food', 150, 4500, 'per_person', null, null, false, false, 'evening'),
  ('mexico-city-anthropology-museum', 'mexico-city', 'Anthropology museum visit', 'culture', 180, 2500, 'per_person', null, null, true, true, 'morning'),
  ('mexico-city-boat-ride', 'mexico-city', 'Canal boat ride', 'relaxing', 150, 12000, 'per_group', 1, 12, false, true, 'afternoon'),
  ('mexico-city-wrestling-night', 'mexico-city', 'Wrestling night', 'nightlife', 150, 3500, 'per_person', null, null, true, true, 'evening'),
  ('mexico-city-pyramids-trip', 'mexico-city', 'Pyramids day trip', 'adventure', 420, 6500, 'per_person', null, null, false, false, 'morning'),
  ('mexico-city-castle-park', 'mexico-city', 'Park and hilltop castle', 'nature', 180, 1500, 'per_person', null, null, true, false, 'afternoon'),
  ('mexico-city-market-browse', 'mexico-city', 'Neighbourhood market browse', 'shopping', 120, 0, 'per_person', null, null, false, false, 'afternoon'),
  ('mexico-city-market-cooking', 'mexico-city', 'Market visit and cooking class', 'food', 210, 7500, 'per_person', null, null, true, true, 'morning'),
  ('cape-town-cable-car', 'cape-town', 'Table Mountain cable car', 'nature', 180, 3500, 'per_person', null, null, true, false, 'morning'),
  ('cape-town-winelands', 'cape-town', 'Winelands tasting day', 'food', 360, 6500, 'per_person', null, null, true, false, 'morning'),
  ('cape-town-penguin-beach', 'cape-town', 'Penguin beach visit', 'family', 120, 1500, 'per_person', null, null, true, true, 'afternoon'),
  ('cape-town-island-museum', 'cape-town', 'Island museum tour', 'culture', 270, 4500, 'per_person', null, null, true, false, 'morning'),
  ('cape-town-shark-dive', 'cape-town', 'Shark cage dive', 'adventure', 300, 12500, 'per_person', null, null, false, false, 'morning'),
  ('cape-town-old-quarter-walk', 'cape-town', 'Old quarter walk', 'culture', 120, 2000, 'per_person', null, null, false, false, 'morning'),
  ('cape-town-sundowner-music', 'cape-town', 'Waterfront sundowner and live music', 'nightlife', 150, 2500, 'per_person', null, null, true, true, 'evening'),
  ('cape-town-cape-drive', 'cape-town', 'Scenic drive to the cape', 'nature', 360, 90000, 'per_group', 1, 6, true, true, 'afternoon'),
  ('lisbon-pastry-walk', 'lisbon', 'Custard tart tasting walk', 'food', 120, 3500, 'per_person', null, null, false, false, 'morning'),
  ('lisbon-old-town-walk', 'lisbon', 'Old town walk', 'culture', 150, 2500, 'per_person', null, null, false, false, 'morning'),
  ('lisbon-tile-museum', 'lisbon', 'Tile museum visit', 'culture', 90, 1000, 'per_person', null, null, true, true, 'afternoon'),
  ('lisbon-fado-evening', 'lisbon', 'Fado evening with dinner', 'nightlife', 150, 6500, 'per_person', null, null, true, true, 'evening'),
  ('lisbon-hill-town-trip', 'lisbon', 'Hill town day trip by train', 'nature', 360, 4500, 'per_person', null, null, false, false, 'morning'),
  ('lisbon-riverside-picnic', 'lisbon', 'Riverside park picnic', 'relaxing', 120, 0, 'per_person', null, null, true, true, 'afternoon'),
  ('lisbon-factory-market', 'lisbon', 'Creative market browse', 'shopping', 120, 0, 'per_person', null, null, true, true, 'afternoon'),
  ('lisbon-coast-kayak', 'lisbon', 'Coastal kayak outing', 'adventure', 180, 5500, 'per_person', null, null, false, false, 'morning'),
  ('tokyo-street-food-tour', 'tokyo', 'Street food tour', 'food', 150, 6000, 'per_person', null, null, false, false, 'morning'),
  ('tokyo-old-temple-walk', 'tokyo', 'Old temple district walk', 'culture', 150, 0, 'per_person', null, null, true, false, 'morning'),
  ('tokyo-digital-art-museum', 'tokyo', 'Digital art museum', 'culture', 120, 4000, 'per_person', null, null, true, true, 'afternoon'),
  ('tokyo-izakaya-evening', 'tokyo', 'Izakaya evening', 'nightlife', 150, 5500, 'per_person', null, null, false, false, 'evening'),
  ('tokyo-shrine-forest-path', 'tokyo', 'Shrine and forest path', 'nature', 120, 0, 'per_person', null, null, true, false, 'morning'),
  ('tokyo-bathhouse-soak', 'tokyo', 'Public bathhouse soak', 'relaxing', 120, 2500, 'per_person', null, null, false, true, 'afternoon'),
  ('tokyo-shopping-stroll', 'tokyo', 'Fashion district shopping stroll', 'shopping', 180, 0, 'per_person', null, null, false, false, 'afternoon'),
  ('tokyo-mountain-hike', 'tokyo', 'Mountain day hike', 'adventure', 420, 1500, 'per_person', null, null, false, false, 'morning'),
  ('reykjavik-golden-circle', 'reykjavik', 'Small-group Golden Circle tour', 'nature', 540, 12000, 'per_person', null, null, false, false, 'morning'),
  ('reykjavik-lagoon-soak', 'reykjavik', 'Geothermal lagoon soak', 'relaxing', 180, 8500, 'per_person', null, null, true, true, 'afternoon'),
  ('reykjavik-whale-watch', 'reykjavik', 'Whale watching boat trip', 'adventure', 210, 9500, 'per_person', null, null, false, false, 'morning'),
  ('reykjavik-glacier-walk', 'reykjavik', 'Guided glacier walk', 'adventure', 360, 15000, 'per_person', null, null, false, false, 'morning'),
  ('reykjavik-harbour-museum', 'reykjavik', 'Harbour museum visit', 'culture', 90, 2500, 'per_person', null, null, true, true, 'afternoon'),
  ('reykjavik-northern-lights', 'reykjavik', 'Northern lights evening tour', 'nature', 240, 10500, 'per_person', null, null, false, true, 'evening'),
  ('reykjavik-harbour-seafood', 'reykjavik', 'Seafood dinner on the harbour', 'food', 120, 7500, 'per_person', null, null, true, true, 'evening'),
  ('reykjavik-swimming-pool', 'reykjavik', 'Local swimming pool and hot tubs', 'family', 120, 1000, 'per_person', null, null, true, true, 'afternoon');

-- 2. Links from the places a catalog activity can end up ---------------------------------------------
-- itinerary_items.activity_id already exists (M2B). It has no foreign key on purpose: planner items
-- also use ids such as 'free-time' that are not catalog rows.
alter table public.proposals add column activity_id text references public.activity_catalog(id);
alter table public.budget_items add column activity_id text references public.activity_catalog(id);

-- At most one live suggestion per activity in a trip (a rejected one makes room for a new one), and
-- at most one budget line per activity in a trip (the double counting guard).
create unique index proposals_trip_activity_idx on public.proposals (trip_id, activity_id)
  where activity_id is not null and status <> 'rejected';
create unique index budget_items_trip_activity_idx on public.budget_items (trip_id, activity_id)
  where activity_id is not null;

-- 3. Suggest an activity to the group ----------------------------------------------------------------
-- Any member of an open trip. It is a normal proposal, so votes, decide_proposal, realtime and
-- row-level security apply unchanged. The title always comes from the catalog.
create function public.suggest_activity(p_trip uuid, p_activity_id text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_act public.activity_catalog;
  v_note text := left(nullif(public.clean_text(p_note), ''), 200);
  v_id uuid;
begin
  v_member := public.member_of(p_trip);
  perform public.require_open_trip(p_trip);
  select * into v_act from public.activity_catalog where id = p_activity_id;
  if v_act.id is null then
    raise exception 'that activity is not in the catalog' using errcode = '23514';
  end if;
  -- Serialize writers per trip so the caps and the duplicate check cannot be raced past.
  perform 1 from public.trips where id = p_trip for update;
  if exists (select 1 from public.proposals
             where trip_id = p_trip and activity_id = p_activity_id and status <> 'rejected') then
    raise exception 'already suggested to the group';
  end if;
  -- The same caps as propose_place.
  if (select count(*) from public.proposals where trip_id = p_trip and status <> 'rejected') >= 100 then
    raise exception 'too many proposals';
  end if;
  if (select count(*) from public.proposals
        where trip_id = p_trip and proposed_by = v_member and status <> 'rejected') >= 30 then
    raise exception 'too many proposals: you can have up to 30 open';
  end if;
  insert into public.proposals (trip_id, proposed_by, kind, title, url, note, activity_id)
    values (p_trip, v_member, 'activity', v_act.title, null, v_note, v_act.id)
    returning id into v_id;
  return v_id;
end $$;

-- 4. Add an activity to the trip (organizer only) ------------------------------------------------------
-- A paid activity becomes a budget estimate that keeps its unit (per person stays per person, so the
-- budget maths multiplies it by the group). A free one adds no budget line (an estimate must be at
-- least 1). With p_day it also becomes an itinerary item on that day, added by hand (no
-- plan_proposal_id), so the planner's day controls never change it. One call is one transaction: if
-- any check fails nothing is created.
create function public.add_activity_to_trip(
  p_trip uuid, p_activity_id text, p_day date default null, p_start_time text default null
) returns json language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_trip public.trips;
  v_act public.activity_catalog;
  v_time time;
  v_budget uuid;
  v_item uuid;
begin
  v_member := public.member_of(p_trip);
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can add an activity to the trip';
  end if;
  perform public.require_open_trip(p_trip);
  -- Serialize with every other writer on this trip.
  select * into v_trip from public.trips where id = p_trip for update;
  if v_trip.currency <> 'USD' then
    raise exception 'activity prices are in us dollars; this trip uses another currency';
  end if;
  select * into v_act from public.activity_catalog where id = p_activity_id;
  if v_act.id is null then
    raise exception 'that activity is not in the catalog' using errcode = '23514';
  end if;
  if exists (select 1 from public.budget_items where trip_id = p_trip and activity_id = p_activity_id)
     or exists (select 1 from public.itinerary_items where trip_id = p_trip and activity_id = p_activity_id) then
    raise exception 'that activity is already in this trip';
  end if;
  if p_start_time is not null then
    if p_start_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'the start time must be HH:MM' using errcode = '23514';
    end if;
    v_time := p_start_time::time;
  end if;
  if p_day is not null then
    if v_trip.status <> 'locked' or v_trip.start_date is null or v_trip.end_date is null then
      raise exception 'the itinerary opens once the dates are locked';
    end if;
    if p_day < v_trip.start_date or p_day > v_trip.end_date then
      raise exception 'that day is outside the trip dates';
    end if;
  end if;

  if v_act.price_minor > 0 then
    perform public.check_budget_item_fields('activities', 'Activity: ' || v_act.title, v_act.price_minor, v_act.pricing_unit);
    if (select count(*) from public.budget_items where trip_id = p_trip) >= 200 then
      raise exception 'the trip has the most planned costs it can hold (200)';
    end if;
    if (select count(*) from public.budget_items where trip_id = p_trip and created_by = v_member) >= 60 then
      raise exception 'you have added the most planned costs you can (60)';
    end if;
    insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, source, confidence, created_by, activity_id)
      values (p_trip, 'activities', 'Activity: ' || v_act.title, v_act.price_minor, v_act.pricing_unit, 'sample', 'sample', v_member, v_act.id)
      returning id into v_budget;
  end if;

  if p_day is not null then
    if (select count(*) from public.itinerary_items where trip_id = p_trip and day = p_day) >= 40 then
      raise exception 'this day is full: it can hold up to 40 items';
    end if;
    if (select count(*) from public.itinerary_items where trip_id = p_trip) >= 300 then
      raise exception 'the itinerary is full: a trip can hold up to 300 items';
    end if;
    if (select count(*) from public.itinerary_items where trip_id = p_trip and added_by = v_member) >= 150 then
      raise exception 'you have added the most itinerary items you can (150)';
    end if;
    insert into public.itinerary_items (trip_id, day, start_time, title, note, added_by, activity_id)
      values (p_trip, p_day, v_time, v_act.title, 'Added from Explore (sample estimate)', v_member, v_act.id)
      returning id into v_item;
  end if;

  return json_build_object('budget_item_id', v_budget, 'itinerary_item_id', v_item, 'free', v_act.price_minor = 0);
end $$;

revoke execute on function public.suggest_activity(uuid, text, text),
  public.add_activity_to_trip(uuid, text, date, text) from public, anon;
grant execute on function public.suggest_activity(uuid, text, text),
  public.add_activity_to_trip(uuid, text, date, text) to authenticated;
