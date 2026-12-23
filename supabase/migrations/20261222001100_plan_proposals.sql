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
-- ROWS ARE CAPPED REGARDLESS OF STATUS (30 per trip, 12 per member), so save-dismiss-save cannot grow
-- the table without bound; a dismissed proposal keeps its row (so the caps hold) but its payload is
-- replaced with an empty object to free the storage.
-- trip_preferences is informational only: it never drives a write. The organizer chooses any budget
-- explicitly when applying a plan.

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

-- 3. Internal check of one plan's shape (used by save and again by apply) ---------------------------
create function public.check_plan_payload(p jsonb) returns void
language plpgsql immutable set search_path = public as $$
declare
  v_item jsonb;
  v_cat text;
  v_sum numeric := 0;
  v_total numeric;
begin
  if p is null or jsonb_typeof(p) is distinct from 'object' then
    raise exception 'that plan is not valid' using errcode = '23514';
  end if;
  if jsonb_typeof(p->'title') is distinct from 'string' or coalesce(char_length(public.clean_text(p->>'title')), 0) not between 1 and 120
     or jsonb_typeof(p->'destination') is distinct from 'string' or coalesce(char_length(public.clean_text(p->>'destination')), 0) not between 1 and 120 then
    raise exception 'that plan is not valid: it needs a title and a destination' using errcode = '23514';
  end if;
  if jsonb_typeof(p->'totalMinor') is distinct from 'number' or (p->>'totalMinor') !~ '^[0-9]{1,13}$' or (p->>'totalMinor')::numeric > 1000000000000 then
    raise exception 'that plan is not valid: the total is out of range' using errcode = '23514';
  end if;
  v_total := (p->>'totalMinor')::numeric;
  if p->>'currency' is distinct from 'USD' then
    raise exception 'that plan is not valid: plans are priced in US dollars' using errcode = '23514';
  end if;
  if p->>'priceConfidence' is distinct from 'sample' then
    raise exception 'that plan is not valid: prices must be labelled as samples' using errcode = '23514';
  end if;
  if jsonb_typeof(p->'budgetBreakdown') is distinct from 'object' then
    raise exception 'that plan is not valid: it has no cost breakdown' using errcode = '23514';
  end if;
  foreach v_cat in array array['flights', 'accommodation', 'food', 'activities', 'transport', 'other', 'reserve'] loop
    if jsonb_typeof(p->'budgetBreakdown'->v_cat) is distinct from 'number' or (p->'budgetBreakdown'->>v_cat) !~ '^[0-9]{1,13}$' then
      raise exception 'that plan is not valid: the cost breakdown is incomplete' using errcode = '23514';
    end if;
    v_sum := v_sum + (p->'budgetBreakdown'->>v_cat)::numeric;
  end loop;
  if v_sum <> v_total then
    raise exception 'that plan is not valid: the costs do not add up' using errcode = '23514';
  end if;
  if jsonb_typeof(p->'itinerary') is distinct from 'array' or jsonb_array_length(p->'itinerary') > 400 then
    raise exception 'that plan is not valid: the itinerary is missing or too long' using errcode = '23514';
  end if;
  for v_item in select value from jsonb_array_elements(p->'itinerary') loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or jsonb_typeof(v_item->'title') is distinct from 'string'
       or coalesce(char_length(public.clean_text(v_item->>'title')), 0) not between 1 and 120
       or jsonb_typeof(v_item->'priceMinor') is distinct from 'number'
       or (v_item->>'priceMinor') !~ '^[0-9]{1,12}$'
       or (v_item->>'priceMinor')::numeric > 100000000000 then
      raise exception 'that plan is not valid: an itinerary item is malformed' using errcode = '23514';
    end if;
  end loop;
end $$;
revoke execute on function public.check_plan_payload(jsonb) from public, anon, authenticated;

-- 4. Functions ------------------------------------------------------------------------------------

create function public.save_plan_proposals(p_trip uuid, p_preferences jsonb, p_plans jsonb) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_trip public.trips;
  v_plan jsonb;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_prefs jsonb;
begin
  v_member := public.member_of(p_trip);
  perform public.require_open_trip(p_trip);
  select * into v_trip from public.trips where id = p_trip for update;
  if p_plans is null or jsonb_typeof(p_plans) is distinct from 'array' or jsonb_array_length(p_plans) not between 1 and 3 then
    raise exception 'that plan is not valid: save one to three plans at a time' using errcode = '23514';
  end if;
  for v_plan in select value from jsonb_array_elements(p_plans) loop
    perform public.check_plan_payload(v_plan);
  end loop;
  -- Both caps count every row whatever its status, and run while the trip row is locked.
  if (select count(*) from public.plan_proposals where trip_id = p_trip) + jsonb_array_length(p_plans) > 30 then
    raise exception 'the trip has the most plans it can hold (30)';
  end if;
  if (select count(*) from public.plan_proposals where trip_id = p_trip and created_by = v_member)
       + jsonb_array_length(p_plans) > 12 then
    raise exception 'you have saved the most plans you can (12)';
  end if;

  if p_preferences is not null and jsonb_typeof(p_preferences) is distinct from 'null' then
    if jsonb_typeof(p_preferences) is distinct from 'object' or pg_column_size(p_preferences) > 20000
       or (p_preferences->>'budgetMinor') is null or (p_preferences->>'budgetMinor') !~ '^[0-9]{1,13}$'
       or (p_preferences->>'budgetMinor')::numeric not between 1 and 1000000000000
       or coalesce(p_preferences->>'budgetMode', '') not in ('total', 'per_person') then
      raise exception 'that plan is not valid: the saved answers are malformed' using errcode = '23514';
    end if;
    -- The free-text departure city is display only and is never stored.
    v_prefs := p_preferences - 'departureCity';
    if not exists (select 1 from public.trip_preferences where trip_id = p_trip) then
      insert into public.trip_preferences (trip_id, payload, updated_by) values (p_trip, v_prefs, v_member);
    elsif public.is_trip_organizer(p_trip) then
      update public.trip_preferences set payload = v_prefs, updated_by = v_member, updated_at = now() where trip_id = p_trip;
    end if;
    -- A member cannot overwrite answers that already exist: they are kept as they are.
  end if;

  for v_plan in select value from jsonb_array_elements(p_plans) loop
    insert into public.plan_proposals (trip_id, title, destination, payload, total_minor, created_by)
      values (p_trip, public.clean_text(v_plan->>'title'), public.clean_text(v_plan->>'destination'), v_plan,
              (v_plan->>'totalMinor')::bigint, v_member)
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
  -- The row stays (the caps count it) but the plan itself is dropped to free the storage.
  update public.plan_proposals set status = 'dismissed', payload = '{}'::jsonb where id = p_proposal and status = 'proposed';
  if not found then raise exception 'only a plan that has not been applied can be dismissed'; end if;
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
  v_day_index int;
  v_title text;
  v_note text;
  v_extra text;
  v_time time;
  v_added int := 0;
  v_skipped int := 0;
  v_noted int[] := '{}';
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
  v_plan := v_row.payload;
  perform public.check_plan_payload(v_plan);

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
  v_dates := v_trip.status = 'locked' and v_trip.start_date is not null and v_trip.end_date is not null;
  for v_item in
    select value from jsonb_array_elements(v_plan->'itinerary') with ordinality as t(value, n)
      where value->>'kind' in ('activity', 'free_time')
      order by case when (value->>'dayIndex') ~ '^[0-9]{1,3}$' then (value->>'dayIndex')::int else 0 end,
               coalesce(value->>'startTime', ''), n
  loop
    v_day := null;
    v_day_index := case when (v_item->>'dayIndex') ~ '^[0-9]{1,3}$' then (v_item->>'dayIndex')::int else null end;
    if v_dates and v_day_index is not null and v_day_index >= 1 then
      if (v_item->>'day') ~ '^\d{4}-\d{2}-\d{2}$' then
        begin v_day := (v_item->>'day')::date; exception when others then v_day := null; end;
      else
        v_day := v_trip.start_date + (v_day_index - 1);
      end if;
    end if;
    v_title := public.clean_text(v_item->>'title');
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
    v_note := nullif(public.clean_text(case when jsonb_typeof(v_item->'note') = 'string' then v_item->>'note' else '' end), '');
    -- Arrival, departure and food reminders ride along in the note of the day's first item.
    if not (v_day_index = any (v_noted)) then
      select string_agg(public.clean_text(e->>'title'), ' ') into v_extra
        from jsonb_array_elements(v_plan->'itinerary') e
        where e->>'kind' in ('arrival', 'departure', 'meal_note') and (e->>'dayIndex') = v_day_index::text
          and jsonb_typeof(e->'title') = 'string';
      if v_extra is not null then v_note := left(concat_ws(' ', v_note, v_extra), 500); end if;
      v_noted := v_noted || v_day_index;
    end if;
    v_time := case when (v_item->>'startTime') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (v_item->>'startTime')::time else null end;
    insert into public.itinerary_items (trip_id, day, start_time, title, note, added_by, plan_proposal_id)
      values (v_row.trip_id, v_day, v_time, v_title, left(v_note, 500), v_member, p_proposal);
    v_added := v_added + 1;
  end loop;

  update public.plan_proposals set status = 'applied', applied_at = now() where id = p_proposal;
  return json_build_object('budget_items_added', v_budget_added, 'itinerary_items_added', v_added,
                           'itinerary_items_skipped', v_skipped, 'budget_set', v_budget_set);
end $$;

revoke execute on function
  public.save_plan_proposals(uuid, jsonb, jsonb),
  public.dismiss_plan_proposal(uuid),
  public.apply_plan_proposal(uuid, bigint, text)
from public, anon;
grant execute on function
  public.save_plan_proposals(uuid, jsonb, jsonb),
  public.dismiss_plan_proposal(uuid),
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
