-- Plan 5, milestone 2A: saved plan proposals from the smart trip builder.
-- Same shape as the other tables: clients can only read (row-level security on trip membership);
-- every write is a security definer function that derives the caller from auth.uid(). Primary keys
-- are opaque uuids and trip_id is a column, so realtime DELETE events reveal nothing.
--
-- HONESTY: every plan is a labelled SAMPLE estimate in US dollars. The database re-checks the shape
-- of what it is given (currency USD, price confidence "sample", numbers that add up) but computes
-- nothing itself. Applying a plan only ever ADDS rows (planner estimates and itinerary items); it
-- never updates or deletes an existing budget item, expense, itinerary item or vote, and it runs in
-- one transaction, so a failure part-way leaves nothing applied.
--
-- The client's plan id (a hash of the answers) is never stored: the row's own uuid identifies a plan.
-- WHAT IS STORED IS REBUILT, NEVER THE RAW CLIENT JSON: build_plan_payload validates every field the
-- screen reads and returns a new whitelisted object (unknown keys are dropped).
-- QUOTAS: 30 proposed/applied plans per trip, of which 6 are reserved for the organizer (members stop
-- at 24); 12 rows per member of any status (a dismissed plan keeps a small stub row so the per-member
-- cap holds, with its payload cleared). The organizer can hard-delete dismissed stubs to recover room.
-- trip_preferences is informational only (and holds no dietary or access answers): it never drives a
-- write. The organizer chooses any budget explicitly when applying a plan.
-- Applying writes only the title, the start time and a note the SERVER builds from a fixed template.

-- 1. Planner estimates are told apart from manual ones --------------------------------------------
alter table public.budget_items drop constraint budget_items_source_check;
alter table public.budget_items add constraint budget_items_source_check
  check (source in ('manual', 'sample', 'planner', 'provider:getyourguide', 'provider:viator'));

-- 2. Tables ---------------------------------------------------------------------------------------
create table public.trip_preferences (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null unique references public.trips(id) on delete cascade,
  -- The validated planner answers minus the free-text departure city (never stored).
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 20000),
  updated_by uuid not null references public.members(id) on delete cascade,
  updated_at timestamptz not null default now()
);

create table public.plan_proposals (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  destination text not null check (char_length(destination) between 1 and 120),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 100000),
  total_minor bigint not null check (total_minor between 0 and 1000000000000),
  status text not null default 'proposed' check (status in ('proposed', 'applied', 'dismissed')),
  created_by uuid not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  applied_at timestamptz
);
create index plan_proposals_trip_idx on public.plan_proposals (trip_id);

alter table public.budget_items
  add column plan_proposal_id uuid references public.plan_proposals(id) on delete set null;
alter table public.itinerary_items
  add column plan_proposal_id uuid references public.plan_proposals(id) on delete set null;

alter table public.trip_preferences enable row level security;
alter table public.plan_proposals enable row level security;
create policy trip_preferences_select on public.trip_preferences for select using (public.is_trip_member(trip_id));
create policy plan_proposals_select on public.plan_proposals for select using (public.is_trip_member(trip_id));
revoke all on public.trip_preferences, public.plan_proposals from anon, authenticated;
grant select on public.trip_preferences, public.plan_proposals to authenticated;

-- 3. Validation helpers and the rebuilt, whitelisted payload ---------------------------------------
create function public.plan_text(p jsonb, k text, lo int, hi int) returns text
language plpgsql immutable set search_path = public as $$
declare v text;
begin
  if jsonb_typeof(p->k) is distinct from 'string' then
    raise exception 'that plan is not valid: % must be text', k using errcode = '23514';
  end if;
  v := public.clean_text(p->>k);
  if char_length(v) not between lo and hi or v ~ '[[:cntrl:]]' then
    raise exception 'that plan is not valid: % has the wrong length or odd characters', k using errcode = '23514';
  end if;
  return v;
end $$;

-- Null (or absent) is allowed and returns null.
create function public.plan_text_or_null(p jsonb, k text, hi int) returns text
language plpgsql immutable set search_path = public as $$
begin
  if p->k is null or jsonb_typeof(p->k) = 'null' then return null; end if;
  return public.plan_text(p, k, 0, hi);
end $$;

create function public.plan_int(p jsonb, k text, lo bigint, hi bigint) returns bigint
language plpgsql immutable set search_path = public as $$
begin
  if jsonb_typeof(p->k) is distinct from 'number' or (p->>k) !~ '^-?[0-9]{1,15}$'
     or (p->>k)::bigint not between lo and hi then
    raise exception 'that plan is not valid: % is out of range', k using errcode = '23514';
  end if;
  return (p->>k)::bigint;
end $$;

create function public.plan_enum(p jsonb, k text, allowed text[]) returns text
language plpgsql immutable set search_path = public as $$
begin
  if jsonb_typeof(p->k) is distinct from 'string' or not ((p->>k) = any (allowed)) then
    raise exception 'that plan is not valid: % is not a known value', k using errcode = '23514';
  end if;
  return p->>k;
end $$;

-- A real calendar day between 2000 and 2100, or null.
create function public.plan_day_or_null(p jsonb, k text) returns date
language plpgsql immutable set search_path = public as $$
declare v date;
begin
  if p->k is null or jsonb_typeof(p->k) = 'null' then return null; end if;
  if jsonb_typeof(p->k) is distinct from 'string' or (p->>k) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'that plan is not valid: % is not a date', k using errcode = '23514';
  end if;
  begin
    v := (p->>k)::date;
  exception when others then
    raise exception 'that plan is not valid: % is not a real date', k using errcode = '23514';
  end;
  if v < date '2000-01-01' or v > date '2100-12-31' then
    raise exception 'that plan is not valid: % is out of range', k using errcode = '23514';
  end if;
  return v;
end $$;

create function public.plan_text_array(p jsonb, k text, max_items int, max_len int) returns jsonb
language plpgsql immutable set search_path = public as $$
declare v_out jsonb := '[]'::jsonb; v_e jsonb;
begin
  if jsonb_typeof(p->k) is distinct from 'array' or jsonb_array_length(p->k) > max_items then
    raise exception 'that plan is not valid: % is missing or too long', k using errcode = '23514';
  end if;
  for v_e in select value from jsonb_array_elements(p->k) loop
    if jsonb_typeof(v_e) is distinct from 'string' then
      raise exception 'that plan is not valid: % must be text', k using errcode = '23514';
    end if;
    v_out := v_out || to_jsonb(public.plan_text(jsonb_build_object('v', v_e), 'v', 1, max_len));
  end loop;
  return v_out;
end $$;

create function public.build_plan_payload(p jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare
  v_cat text;
  v_bd jsonb := '{}'::jsonb;
  v_n bigint;
  v_sum bigint := 0;
  v_total bigint;
  v_items jsonb := '[]'::jsonb;
  v_item jsonb;
  v_time text;
  v_out jsonb;
begin
  if p is null or jsonb_typeof(p) is distinct from 'object' then
    raise exception 'that plan is not valid' using errcode = '23514';
  end if;
  v_total := public.plan_int(p, 'totalMinor', 0, 1000000000000);
  if p->>'currency' is distinct from 'USD' then
    raise exception 'that plan is not valid: plans are priced in US dollars' using errcode = '23514';
  end if;
  if p->>'priceConfidence' is distinct from 'sample' then
    raise exception 'that plan is not valid: prices must be labelled as samples' using errcode = '23514';
  end if;
  if jsonb_typeof(p->'budgetBreakdown') is distinct from 'object'
     or (select count(*) from jsonb_object_keys(p->'budgetBreakdown')) <> 7 then
    raise exception 'that plan is not valid: the cost breakdown is incomplete' using errcode = '23514';
  end if;
  foreach v_cat in array array['flights', 'accommodation', 'food', 'activities', 'transport', 'other', 'reserve'] loop
    v_n := public.plan_int(p->'budgetBreakdown', v_cat, 0, 1000000000000);
    v_bd := v_bd || jsonb_build_object(v_cat, v_n);
    v_sum := v_sum + v_n;
  end loop;
  if v_sum <> v_total then
    raise exception 'that plan is not valid: the costs do not add up' using errcode = '23514';
  end if;
  if jsonb_typeof(p->'itinerary') is distinct from 'array' or jsonb_array_length(p->'itinerary') > 400 then
    raise exception 'that plan is not valid: the itinerary is missing or too long' using errcode = '23514';
  end if;
  for v_item in select value from jsonb_array_elements(p->'itinerary') loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'that plan is not valid: an itinerary item is malformed' using errcode = '23514';
    end if;
    v_time := public.plan_text_or_null(v_item, 'startTime', 5);
    if v_time is not null and v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'that plan is not valid: an itinerary time is malformed' using errcode = '23514';
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'dayIndex', public.plan_int(v_item, 'dayIndex', 1, 61),
      'day', public.plan_day_or_null(v_item, 'day'),
      'startTime', v_time,
      'title', public.plan_text(v_item, 'title', 1, 120),
      'note', public.plan_text_or_null(v_item, 'note', 500),
      'kind', public.plan_enum(v_item, 'kind', array['activity', 'free_time', 'arrival', 'departure', 'meal_note']),
      'pricingUnit', public.plan_enum(v_item, 'pricingUnit', array['per_person', 'per_group']),
      'priceMinor', public.plan_int(v_item, 'priceMinor', 0, 100000000000),
      'activityId', public.plan_text_or_null(v_item, 'activityId', 60)
    ));
  end loop;
  v_out := jsonb_build_object(
    'title', public.plan_text(p, 'title', 1, 120),
    'destination', public.plan_text(p, 'destination', 1, 120),
    'destinationId', public.plan_text(p, 'destinationId', 1, 40),
    'variant', case when p->'variant' is null or jsonb_typeof(p->'variant') = 'null' then null
                    else public.plan_enum(p, 'variant', array['lean', 'balanced', 'comfortable']) end,
    'summary', public.plan_text(p, 'summary', 1, 500),
    'style', public.plan_enum(p, 'style', array['budget', 'balanced', 'premium']),
    'nights', public.plan_int(p, 'nights', 1, 60),
    'people', public.plan_int(p, 'people', 1, 200),
    'startDate', public.plan_day_or_null(p, 'startDate'),
    'currency', 'USD',
    'totalMinor', v_total,
    'perPersonMinor', public.plan_int(p, 'perPersonMinor', 0, 1000000000000),
    'budgetMinor', public.plan_int(p, 'budgetMinor', 0, 1000000000000),
    'budgetMode', public.plan_enum(p, 'budgetMode', array['total', 'per_person']),
    'budgetTotalMinor', public.plan_int(p, 'budgetTotalMinor', 0, 1000000000000),
    'budgetBreakdown', v_bd,
    'fitsBudget', case when jsonb_typeof(p->'fitsBudget') = 'boolean' then (p->>'fitsBudget')::boolean
                       else null end,
    'overBudgetMinor', public.plan_int(p, 'overBudgetMinor', 0, 1000000000000),
    'budgetUsedPercent', public.plan_int(p, 'budgetUsedPercent', 0, 1000000000000),
    'itinerary', v_items,
    'assumptions', public.plan_text_array(p, 'assumptions', 20, 300),
    'priceConfidence', 'sample',
    'notes', public.plan_text_array(p, 'notes', 20, 300)
  );
  if (v_out->>'fitsBudget') is null then
    raise exception 'that plan is not valid: fitsBudget must be true or false' using errcode = '23514';
  end if;
  if pg_column_size(v_out) > 100000 then
    raise exception 'that plan is not valid: it is too large' using errcode = '23514';
  end if;
  return v_out;
end $$;

-- The saved answers keep only what the plan needs. Dietary and access answers (which can reveal
-- health or religion) and the departure city are never stored.
create function public.build_preferences_payload(p jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare v_interests jsonb := '[]'::jsonb; v_e jsonb;
begin
  if p is null or jsonb_typeof(p) is distinct from 'object' or pg_column_size(p) > 20000 then
    raise exception 'that plan is not valid: the saved answers are malformed' using errcode = '23514';
  end if;
  if jsonb_typeof(p->'interests') is distinct from 'array' or jsonb_array_length(p->'interests') > 8 then
    raise exception 'that plan is not valid: the saved answers are malformed' using errcode = '23514';
  end if;
  for v_e in select value from jsonb_array_elements(p->'interests') loop
    if jsonb_typeof(v_e) is distinct from 'string'
       or not ((v_e #>> '{}') = any (array['food', 'culture', 'nature', 'adventure', 'nightlife', 'relaxing', 'shopping', 'family'])) then
      raise exception 'that plan is not valid: the saved answers are malformed' using errcode = '23514';
    end if;
    v_interests := v_interests || v_e;
  end loop;
  if jsonb_typeof(p->'includeFlights') is distinct from 'boolean' then
    raise exception 'that plan is not valid: the saved answers are malformed' using errcode = '23514';
  end if;
  return jsonb_build_object(
    'budgetMinor', public.plan_int(p, 'budgetMinor', 1, 1000000000000),
    'budgetMode', public.plan_enum(p, 'budgetMode', array['total', 'per_person']),
    'people', public.plan_int(p, 'people', 1, 200),
    'nights', public.plan_int(p, 'nights', 1, 60),
    'startDate', public.plan_day_or_null(p, 'startDate'),
    'interests', v_interests,
    'style', public.plan_enum(p, 'style', array['budget', 'balanced', 'premium']),
    'accommodation', public.plan_enum(p, 'accommodation', array['hotel', 'apartment', 'hostel', 'no_preference']),
    'includeFlights', (p->>'includeFlights')::boolean,
    'destinationMode', public.plan_enum(p, 'destinationMode', array['known', 'pick_for_us']),
    'destinationId', public.plan_text_or_null(p, 'destinationId', 40)
  );
end $$;

revoke execute on function
  public.plan_text(jsonb, text, int, int), public.plan_text_or_null(jsonb, text, int),
  public.plan_int(jsonb, text, bigint, bigint), public.plan_enum(jsonb, text, text[]),
  public.plan_day_or_null(jsonb, text), public.plan_text_array(jsonb, text, int, int),
  public.build_plan_payload(jsonb), public.build_preferences_payload(jsonb)
from public, anon, authenticated;

-- 4. Functions ------------------------------------------------------------------------------------

create function public.save_plan_proposals(p_trip uuid, p_preferences jsonb, p_plans jsonb) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_is_org boolean;
  v_trip public.trips;
  v_plan jsonb;
  v_clean jsonb;
  v_cleaned jsonb[] := '{}';
  v_id uuid;
  v_ids uuid[] := '{}';
  v_prefs jsonb;
  v_live int;
  v_n int;
begin
  v_member := public.member_of(p_trip);
  perform public.require_open_trip(p_trip);
  select * into v_trip from public.trips where id = p_trip for update;
  if p_plans is null or jsonb_typeof(p_plans) is distinct from 'array' or jsonb_array_length(p_plans) not between 1 and 3 then
    raise exception 'that plan is not valid: save one to three plans at a time' using errcode = '23514';
  end if;
  v_n := jsonb_array_length(p_plans);
  -- Validate everything and keep only the rebuilt, whitelisted objects.
  for v_plan in select value from jsonb_array_elements(p_plans) loop
    v_cleaned := v_cleaned || public.build_plan_payload(v_plan);
  end loop;
  if p_preferences is not null and jsonb_typeof(p_preferences) is distinct from 'null' then
    v_prefs := public.build_preferences_payload(p_preferences);
  end if;

  -- Quotas, checked while the trip row is locked. Dismissed stubs do not count towards the trip's 30
  -- (so they cannot lock anyone out), 6 of the 30 are kept for the organizer, and each member may
  -- hold at most 12 rows of any status.
  v_is_org := public.is_trip_organizer(p_trip);
  select count(*) into v_live from public.plan_proposals where trip_id = p_trip and status in ('proposed', 'applied');
  if v_live + v_n > 30 then
    raise exception 'the trip has the most plans it can hold (30)';
  end if;
  if not v_is_org and v_live + v_n > 24 then
    raise exception 'the trip has the most plans it can hold for members (24); the rest is kept for the organizer';
  end if;
  if (select count(*) from public.plan_proposals where trip_id = p_trip and created_by = v_member) + v_n > 12 then
    raise exception 'you have saved the most plans you can (12)';
  end if;

  if v_prefs is not null then
    if not exists (select 1 from public.trip_preferences where trip_id = p_trip) then
      insert into public.trip_preferences (trip_id, payload, updated_by) values (p_trip, v_prefs, v_member);
    elsif v_is_org then
      update public.trip_preferences set payload = v_prefs, updated_by = v_member, updated_at = now() where trip_id = p_trip;
    end if;
    -- A member cannot overwrite answers that already exist: they are kept as they are.
  end if;

  foreach v_clean in array v_cleaned loop
    insert into public.plan_proposals (trip_id, title, destination, payload, total_minor, created_by)
      values (p_trip, v_clean->>'title', v_clean->>'destination', v_clean, (v_clean->>'totalMinor')::bigint, v_member)
      returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return v_ids;
end $$;

create function public.dismiss_plan_proposal(p_proposal uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row public.plan_proposals;
  v_member uuid;
begin
  select * into v_row from public.plan_proposals where id = p_proposal;
  if v_row.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_row.trip_id);
  if not public.is_trip_organizer(v_row.trip_id) and v_member <> v_row.created_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  perform public.require_open_trip(v_row.trip_id);
  perform 1 from public.trips where id = v_row.trip_id for update;
  -- The row stays (the per-member cap counts it) but the plan itself is dropped to free the storage.
  update public.plan_proposals set status = 'dismissed', payload = '{}'::jsonb where id = p_proposal and status = 'proposed';
  if not found then raise exception 'only a plan that has not been applied can be dismissed'; end if;
end $$;

-- Organizer only: hard-delete dismissed stubs (never proposed or applied plans). Returns the count.
create function public.purge_dismissed_plans(p_trip uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  perform public.member_of(p_trip);
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can clear dismissed plans';
  end if;
  perform public.require_open_trip(p_trip);
  perform 1 from public.trips where id = p_trip for update;
  delete from public.plan_proposals where trip_id = p_trip and status = 'dismissed';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.apply_plan_proposal(p_proposal uuid, p_budget_minor bigint default null, p_budget_mode text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_row public.plan_proposals;
  v_trip public.trips;
  v_member uuid;
  v_plan jsonb;
  v_cat text;
  v_label text;
  v_amount bigint;
  v_budget_added int := 0;
  v_budget_set boolean := false;
  v_item jsonb;
  v_day date;
  v_title text;
  v_note text;
  v_name text;
  v_time time;
  v_added int := 0;
  v_skipped int := 0;
  v_dates boolean;
begin
  select * into v_row from public.plan_proposals where id = p_proposal;
  if v_row.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_row.trip_id);
  if not public.is_trip_organizer(v_row.trip_id) then
    raise exception 'only the organizer can apply a plan';
  end if;
  perform public.require_open_trip(v_row.trip_id);
  -- Serialize with every other writer on this trip, then look at the proposal again.
  select * into v_trip from public.trips where id = v_row.trip_id for update;
  select * into v_row from public.plan_proposals where id = p_proposal for update;
  if v_row.status <> 'proposed' then raise exception 'that plan has already been applied or dismissed'; end if;
  if v_trip.currency <> 'USD' then
    raise exception 'This plan is priced in US dollars; this trip uses another currency';
  end if;
  v_plan := public.build_plan_payload(v_row.payload);
  select display_name into v_name from public.members where id = v_row.created_by;

  -- 1. The budget: only when the organizer chose an exact amount and mode, and only when the trip
  -- has none. An existing budget is never overwritten. Nothing here reads trip_preferences.
  if p_budget_minor is not null then
    if p_budget_minor < 1 or p_budget_minor > 1000000000000 then
      raise exception 'the amount is out of range' using errcode = '23514';
    end if;
    if p_budget_mode is null or p_budget_mode not in ('total', 'per_person') then
      raise exception 'the budget must be a total or per person' using errcode = '23514';
    end if;
    if v_trip.budget_minor is null then
      update public.trips set budget_minor = p_budget_minor, budget_mode = p_budget_mode where id = v_row.trip_id;
      v_budget_set := true;
    end if;
  end if;

  -- 2. One planned estimate per non-zero category. Existing items are never touched.
  foreach v_cat in array array['flights', 'accommodation', 'food', 'activities', 'transport', 'other', 'reserve'] loop
    v_amount := (v_plan->'budgetBreakdown'->>v_cat)::bigint;
    if v_amount > 0 then
      v_label := upper(left(v_cat, 1)) || substr(v_cat, 2);
      perform public.check_budget_item_fields(v_cat, 'Planner estimate: ' || v_label, v_amount, 'per_group');
      if (select count(*) from public.budget_items where trip_id = v_row.trip_id) >= 200 then
        raise exception 'the trip has the most planned costs it can hold (200)';
      end if;
      if (select count(*) from public.budget_items where trip_id = v_row.trip_id and created_by = v_member) >= 60 then
        raise exception 'you have added the most planned costs you can (60)';
      end if;
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, source, confidence, created_by, plan_proposal_id)
        values (v_row.trip_id, v_cat, 'Planner estimate: ' || v_label, v_amount, 'per_group', 'planner', 'estimate', v_member, p_proposal);
      v_budget_added := v_budget_added + 1;
    end if;
  end loop;

  -- 3. Itinerary: activities and free time only, on days inside the locked dates, no duplicates.
  -- Only the title and the start time come from the plan. The note is built here from a fixed
  -- template, so no free text from a saved plan ever reaches the itinerary.
  v_note := left(format('From the plan "%s" saved by %s (sample estimate)', v_row.title, coalesce(v_name, 'a member')), 500);
  v_dates := v_trip.status = 'locked' and v_trip.start_date is not null and v_trip.end_date is not null;
  for v_item in
    select value from jsonb_array_elements(v_plan->'itinerary') with ordinality as t(value, n)
      where value->>'kind' in ('activity', 'free_time')
      order by (value->>'dayIndex')::int, coalesce(value->>'startTime', ''), n
  loop
    v_day := null;
    if v_dates then
      v_day := case when jsonb_typeof(v_item->'day') = 'string' then (v_item->>'day')::date
                    else v_trip.start_date + ((v_item->>'dayIndex')::int - 1) end;
    end if;
    v_title := v_item->>'title';
    if v_day is null or v_day < v_trip.start_date or v_day > v_trip.end_date then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    if exists (select 1 from public.itinerary_items where trip_id = v_row.trip_id and day = v_day and lower(title) = lower(v_title)) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    if (select count(*) from public.itinerary_items where trip_id = v_row.trip_id and day = v_day) >= 40 then
      raise exception 'this day is full: it can hold up to 40 items';
    end if;
    if (select count(*) from public.itinerary_items where trip_id = v_row.trip_id) >= 300 then
      raise exception 'the itinerary is full: a trip can hold up to 300 items';
    end if;
    if (select count(*) from public.itinerary_items where trip_id = v_row.trip_id and added_by = v_member) >= 150 then
      raise exception 'you have added the most itinerary items you can (150)';
    end if;
    v_time := case when jsonb_typeof(v_item->'startTime') = 'string' then (v_item->>'startTime')::time else null end;
    insert into public.itinerary_items (trip_id, day, start_time, title, note, added_by, plan_proposal_id)
      values (v_row.trip_id, v_day, v_time, v_title, v_note, v_member, p_proposal);
    v_added := v_added + 1;
  end loop;

  update public.plan_proposals set status = 'applied', applied_at = now() where id = p_proposal;
  return json_build_object('budget_items_added', v_budget_added, 'itinerary_items_added', v_added,
                           'itinerary_items_skipped', v_skipped, 'budget_set', v_budget_set);
end $$;

revoke execute on function
  public.save_plan_proposals(uuid, jsonb, jsonb),
  public.dismiss_plan_proposal(uuid),
  public.purge_dismissed_plans(uuid),
  public.apply_plan_proposal(uuid, bigint, text)
from public, anon;
grant execute on function
  public.save_plan_proposals(uuid, jsonb, jsonb),
  public.dismiss_plan_proposal(uuid),
  public.purge_dismissed_plans(uuid),
  public.apply_plan_proposal(uuid, bigint, text)
to authenticated;

-- 5. Live updates (RLS still applies to subscribers). trip_preferences is not published: nothing
-- on screen needs it live, and the proposals arriving already prompt a reload.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'plan_proposals'
     ) then
    alter publication supabase_realtime add table public.plan_proposals;
  end if;
end $$;
