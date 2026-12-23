-- Plan 5, milestone 2B: itinerary controls with compare-before-apply.
-- Same shape as the other tables: clients can only read; every write is a security definer function
-- that derives the caller from auth.uid().
--
-- WHAT THE CONTROLS MAY TOUCH: only itinerary items that came from a saved plan (plan_proposal_id is
-- set) and are not confirmed, and only for the organizer. Items people added by hand, and every
-- confirmed item, are never changed or removed by apply_itinerary_day_change. While an item is
-- confirmed, update_itinerary_item and delete_itinerary_item refuse too ("Unconfirm this item first").
-- WHAT IS WRITTEN: the title, an optional start time and the activity id come from the client; the
-- note is built here from a fixed template, so no free text ever lands in a note. One call runs in one
-- transaction: if any check fails nothing changes.
-- ACCESS NEEDS: the controls' access choices (step-free, low-walking) are used on the client only to
-- pick a suggestion; nothing here receives or stores them.

-- 1. Columns ---------------------------------------------------------------------------------------
alter table public.itinerary_items
  add column confirmed boolean not null default false,
  add column activity_id text check (activity_id is null or char_length(activity_id) <= 60);

-- 2. Confirmed items refuse edits and removal -------------------------------------------------------
create or replace function public.update_itinerary_item(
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
  -- Look at the row again now that the trip is locked, so a confirm cannot slip past.
  select * into v_item from public.itinerary_items where id = p_item for update;
  if v_item.id is null then raise exception 'not a member of this trip'; end if;
  if v_item.confirmed then raise exception 'Unconfirm this item first'; end if;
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

create or replace function public.delete_itinerary_item(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid;
  v_author uuid;
  v_member uuid;
  v_confirmed boolean;
begin
  select trip_id, added_by into v_trip, v_author from public.itinerary_items where id = p_item;
  if v_trip is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_trip);
  if not public.is_trip_organizer(v_trip) and v_member <> v_author then
    raise exception 'only the organizer or the person who added it can remove this';
  end if;
  perform public.require_open_trip(v_trip);
  perform 1 from public.trips where id = v_trip for update;
  select confirmed into v_confirmed from public.itinerary_items where id = p_item for update;
  if v_confirmed is null then raise exception 'not a member of this trip'; end if;
  if v_confirmed then raise exception 'Unconfirm this item first'; end if;
  delete from public.itinerary_items where id = p_item;
end $$;

-- 3. Confirm / unconfirm ---------------------------------------------------------------------------
create function public.confirm_itinerary_item(p_item uuid, p_confirmed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_item public.itinerary_items;
  v_member uuid;
begin
  if p_confirmed is null then raise exception 'choose confirm or unconfirm' using errcode = '23514'; end if;
  select * into v_item from public.itinerary_items where id = p_item;
  if v_item.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_item.trip_id);
  if not public.is_trip_organizer(v_item.trip_id) and v_member <> v_item.added_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  perform public.require_open_trip(v_item.trip_id);
  perform 1 from public.trips where id = v_item.trip_id for update;
  update public.itinerary_items set confirmed = p_confirmed where id = p_item;
end $$;

-- 4. apply_plan_proposal also stores each item's activity id ---------------------------------------
create or replace function public.apply_plan_proposal(p_proposal uuid, p_budget_minor bigint default null, p_budget_mode text default null) returns json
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
    insert into public.itinerary_items (trip_id, day, start_time, title, note, added_by, plan_proposal_id, activity_id)
      values (v_row.trip_id, v_day, v_time, v_title, v_note, v_member, p_proposal, v_item->>'activityId');
    v_added := v_added + 1;
  end loop;

  update public.plan_proposals set status = 'applied', applied_at = now() where id = p_proposal;
  return json_build_object('budget_items_added', v_budget_added, 'itinerary_items_added', v_added,
                           'itinerary_items_skipped', v_skipped, 'budget_set', v_budget_set);
end $$;


-- 5. The day change --------------------------------------------------------------------------------
-- p_remove: ids of planner items (not confirmed) on p_day. p_add: [{title, startTime, activityId}].
-- p_activities_delta_minor: the change in the group's activities cost, applied to the unsettled
-- "Planner estimate: Activities" line (never below zero). Organizer only; trip open and in USD.
create function public.apply_itinerary_day_change(
  p_trip uuid, p_day date, p_remove uuid[], p_add jsonb, p_activities_delta_minor bigint
) returns json language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_trip public.trips;
  v_remove uuid[];
  v_found int;
  v_add_n int := 0;
  v_e jsonb;
  v_title text;
  v_time_text text;
  v_activity text;
  v_proposal uuid;
  v_delta bigint := coalesce(p_activities_delta_minor, 0);
  v_budget public.budget_items;
  v_new bigint;
  v_adjusted bigint := 0;
  v_removed int := 0;
  v_note constant text := 'Suggested replacement from a saved plan (sample estimate)';
begin
  v_member := public.member_of(p_trip);
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can change planner items';
  end if;
  perform public.require_open_trip(p_trip);
  select * into v_trip from public.trips where id = p_trip for update;
  if v_trip.currency <> 'USD' then
    raise exception 'The planner controls are priced in US dollars; this trip uses another currency';
  end if;
  if v_trip.status <> 'locked' or v_trip.start_date is null or v_trip.end_date is null then
    raise exception 'the itinerary opens once the dates are locked';
  end if;
  if p_day is null or p_day < v_trip.start_date or p_day > v_trip.end_date then
    raise exception 'that day is outside the trip dates';
  end if;
  if v_delta < -100000000000 or v_delta > 100000000000 then
    raise exception 'that change is not valid: the cost change is out of range' using errcode = '23514';
  end if;

  -- Shape checks first, before anything is touched.
  v_remove := coalesce(p_remove, '{}'::uuid[]);
  if cardinality(v_remove) > 20 or array_position(v_remove, null) is not null then
    raise exception 'that change is not valid: remove at most 20 items' using errcode = '23514';
  end if;
  if p_add is null or jsonb_typeof(p_add) = 'null' then p_add := '[]'::jsonb; end if;
  if jsonb_typeof(p_add) is distinct from 'array' or jsonb_array_length(p_add) > 20 then
    raise exception 'that change is not valid: add at most 20 items' using errcode = '23514';
  end if;
  if cardinality(v_remove) = 0 and jsonb_array_length(p_add) = 0 then
    raise exception 'there is nothing to change';
  end if;
  for v_e in select value from jsonb_array_elements(p_add) loop
    if jsonb_typeof(v_e) is distinct from 'object' then
      raise exception 'that change is not valid: an added item is malformed' using errcode = '23514';
    end if;
    if jsonb_typeof(v_e->'title') is distinct from 'string'
       or char_length(public.clean_text(v_e->>'title')) not between 1 and 120
       or public.clean_text(v_e->>'title') ~ '[[:cntrl:]]' then
      raise exception 'that change is not valid: a title must be 1 to 120 characters' using errcode = '23514';
    end if;
    if v_e->'startTime' is not null and jsonb_typeof(v_e->'startTime') <> 'null' then
      if jsonb_typeof(v_e->'startTime') <> 'string' or (v_e->>'startTime') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception 'that change is not valid: a start time must look like 14:30' using errcode = '23514';
      end if;
    end if;
    if jsonb_typeof(v_e->'activityId') is distinct from 'string'
       or char_length(v_e->>'activityId') not between 1 and 60
       or (v_e->>'activityId') ~ '[[:cntrl:]]' then
      raise exception 'that change is not valid: an activity id must be 1 to 60 characters' using errcode = '23514';
    end if;
  end loop;

  -- Every id must be an unconfirmed planner item of this trip on this day. Lock them while checking.
  if cardinality(v_remove) > 0 then
    select count(*) into v_found from (
      select 1 from public.itinerary_items
        where id = any (v_remove) and trip_id = p_trip and day = p_day
          and plan_proposal_id is not null and confirmed = false
        for update
    ) t;
    if v_found <> (select count(distinct x) from unnest(v_remove) x) or v_found <> cardinality(v_remove) then
      raise exception 'only planner items on this day that are not confirmed can be changed';
    end if;
  end if;

  -- Which saved plan the new items belong to: the removed items' plan, else the day's other planner
  -- items, else the trip's most recently applied plan, else none.
  select plan_proposal_id into v_proposal from public.itinerary_items
    where id = any (v_remove) and plan_proposal_id is not null order by created_at, id limit 1;
  if v_proposal is null then
    select plan_proposal_id into v_proposal from public.itinerary_items
      where trip_id = p_trip and day = p_day and plan_proposal_id is not null order by created_at, id limit 1;
  end if;
  if v_proposal is null then
    select id into v_proposal from public.plan_proposals
      where trip_id = p_trip and status = 'applied' order by applied_at desc nulls last, id desc limit 1;
  end if;

  if cardinality(v_remove) > 0 then
    delete from public.itinerary_items where id = any (v_remove);
    get diagnostics v_removed = row_count;
  end if;

  for v_e in select value from jsonb_array_elements(p_add) loop
    v_title := public.clean_text(v_e->>'title');
    v_time_text := case when jsonb_typeof(v_e->'startTime') = 'string' then v_e->>'startTime' else null end;
    v_activity := v_e->>'activityId';
    if (select count(*) from public.itinerary_items where trip_id = p_trip and day = p_day) >= 40 then
      raise exception 'this day is full: it can hold up to 40 items';
    end if;
    if (select count(*) from public.itinerary_items where trip_id = p_trip) >= 300 then
      raise exception 'the itinerary is full: a trip can hold up to 300 items';
    end if;
    if (select count(*) from public.itinerary_items where trip_id = p_trip and added_by = v_member) >= 150 then
      raise exception 'you have added the most itinerary items you can (150)';
    end if;
    insert into public.itinerary_items (trip_id, day, start_time, title, note, added_by, plan_proposal_id, activity_id)
      values (p_trip, p_day, v_time_text::time, v_title, v_note, v_member, v_proposal, v_activity);
    v_add_n := v_add_n + 1;
  end loop;

  -- The cost change goes to the unsettled planner activities line only. A settled line is never touched.
  if v_delta <> 0 then
    select * into v_budget from public.budget_items
      where trip_id = p_trip and source = 'planner' and title = 'Planner estimate: Activities'
      order by (settled_by_expense_id is not null), created_at, id limit 1 for update;
    if v_budget.id is not null then
      if v_budget.settled_by_expense_id is null then
        v_new := v_budget.amount_minor + v_delta;
        if v_new > 100000000000 then
          raise exception 'the amount is out of range' using errcode = '23514';
        end if;
        if v_new <= 0 then
          -- Nothing is left to spend on activities: the line goes away rather than going below zero.
          delete from public.budget_items where id = v_budget.id;
          v_adjusted := -v_budget.amount_minor;
        else
          update public.budget_items set amount_minor = v_new where id = v_budget.id;
          v_adjusted := v_delta;
        end if;
      end if;
    elsif v_delta > 0 then
      perform public.check_budget_item_fields('activities', 'Planner estimate: Activities', v_delta, 'per_group');
      if (select count(*) from public.budget_items where trip_id = p_trip) >= 200 then
        raise exception 'the trip has the most planned costs it can hold (200)';
      end if;
      if (select count(*) from public.budget_items where trip_id = p_trip and created_by = v_member) >= 60 then
        raise exception 'you have added the most planned costs you can (60)';
      end if;
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, source, confidence, created_by, plan_proposal_id)
        values (p_trip, 'activities', 'Planner estimate: Activities', v_delta, 'per_group', 'planner', 'estimate', v_member, v_proposal);
      v_adjusted := v_delta;
    end if;
  end if;

  return json_build_object('removed', v_removed, 'added', v_add_n, 'budget_adjusted_minor', v_adjusted);
end $$;

revoke execute on function
  public.confirm_itinerary_item(uuid, boolean),
  public.apply_itinerary_day_change(uuid, date, uuid[], jsonb, bigint)
from public, anon;
grant execute on function
  public.confirm_itinerary_item(uuid, boolean),
  public.apply_itinerary_day_change(uuid, date, uuid[], jsonb, bigint)
to authenticated;
