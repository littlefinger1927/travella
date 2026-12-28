-- AI trip ideas: a plan may carry AI estimates, and they stay labelled as such. A plan saved or applied
-- before this is unchanged. Only build_plan_payload and apply_plan_proposal differ from their earlier
-- definitions: they accept priceConfidence "ai" and write the AI title, source and note for it.

alter table public.budget_items drop constraint budget_items_source_check;
alter table public.budget_items add constraint budget_items_source_check
  check (source in ('manual', 'sample', 'planner', 'ai_estimate', 'provider:getyourguide', 'provider:viator'));

create or replace function public.build_plan_payload(p jsonb) returns jsonb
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
  if coalesce(p->>'priceConfidence', '') not in ('sample', 'ai') then
    raise exception 'that plan is not valid: prices must be labelled as samples or AI estimates' using errcode = '23514';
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
    'priceConfidence', p->>'priceConfidence',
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
  v_ai boolean;
  v_prefix text;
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
  v_ai := v_plan->>'priceConfidence' = 'ai';
  v_prefix := case when v_ai then 'AI estimate: ' else 'Planner estimate: ' end;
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
      perform public.check_budget_item_fields(v_cat, v_prefix || v_label, v_amount, 'per_group');
      if (select count(*) from public.budget_items where trip_id = v_row.trip_id) >= 200 then
        raise exception 'the trip has the most planned costs it can hold (200)';
      end if;
      if (select count(*) from public.budget_items where trip_id = v_row.trip_id and created_by = v_member) >= 60 then
        raise exception 'you have added the most planned costs you can (60)';
      end if;
      insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, source, confidence, created_by, plan_proposal_id)
        values (v_row.trip_id, v_cat, v_prefix || v_label, v_amount, 'per_group', case when v_ai then 'ai_estimate' else 'planner' end, 'estimate', v_member, p_proposal);
      v_budget_added := v_budget_added + 1;
    end if;
  end loop;

  -- 3. Itinerary: activities and free time only, on days inside the locked dates, no duplicates.
  -- Only the title and the start time come from the plan. The note is built here from a fixed
  -- template, so no free text from a saved plan ever reaches the itinerary.
  v_note := left(format('From the plan "%s" saved by %s (%s)', v_row.title, coalesce(v_name, 'a member'),
    case when v_ai then 'AI estimate, not checked' else 'sample estimate' end), 500);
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
