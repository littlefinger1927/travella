-- Plan 5, milestone 1: budget setup and dashboard. Same shape as expenses: clients can only read
-- (row-level security on trip membership); every write goes through a security definer function
-- that derives the caller from auth.uid(). Primary keys are opaque uuids and trip_id is a column,
-- so realtime DELETE events (which reach every signed-in user) reveal nothing.
--
-- PRIVACY: member_spend_limits holds a private comfortable limit. A member can read only their own
-- row, the table is NOT in the realtime publication, and the group only ever sees the aggregate
-- from budget_guidance (below): one coarse "typical" value (the median rounded to one significant
-- figure), returned only when at least 5 members have responded and at least 3 of them are not
-- sharing; an individual amount is listed only if that member ticked "share". Changing or clearing
-- your own limit is rate limited (5 times per trip per 24 hours).

-- 1. Trip budget -----------------------------------------------------------------------------------
-- Clients cannot update these directly (the update grant on trips does not include them); the
-- organizer uses set_trip_budget.
alter table public.trips
  add column budget_minor bigint check (budget_minor is null or budget_minor between 0 and 1000000000000),
  add column budget_mode text not null default 'total' check (budget_mode in ('total', 'per_person'));

-- 2. Expense categories ----------------------------------------------------------------------------
alter table public.expenses
  add column category text not null default 'other'
  check (category in ('flights', 'accommodation', 'food', 'activities', 'transport', 'other'));

-- Re-create add_expense / update_expense with a trailing p_category. The old signatures are
-- dropped so a six-argument call resolves to the new function (the new parameter has a default).
drop function public.add_expense(uuid, text, bigint, uuid, uuid[], date);
drop function public.update_expense(uuid, text, bigint, uuid, uuid[], date);

create function public.check_expense_category(p_category text) returns text
language plpgsql immutable set search_path = public as $$
begin
  if p_category is null then return 'other'; end if;
  if p_category not in ('flights', 'accommodation', 'food', 'activities', 'transport', 'other') then
    raise exception 'choose a valid category' using errcode = '23514';
  end if;
  return p_category;
end $$;
revoke execute on function public.check_expense_category(text) from public, anon, authenticated;

create function public.add_expense(
  p_trip uuid, p_title text, p_amount_minor bigint, p_paid_by uuid, p_participants uuid[], p_spent_on date,
  p_category text default 'other'
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_trip public.trips;
  v_id uuid;
  v_people uuid[];
  v_category text;
begin
  v_member := public.member_of(p_trip);
  -- Serialize writers per trip so the count caps cannot be raced past.
  select * into v_trip from public.trips where id = p_trip for update;
  if v_trip.status = 'cancelled' then raise exception 'this trip is closed'; end if;
  perform public.check_expense_fields(p_title, p_amount_minor, p_spent_on);
  v_category := public.check_expense_category(p_category);
  v_people := public.clean_expense_people(p_trip, p_paid_by, p_participants);
  if (select count(*) from public.expenses where trip_id = p_trip) >= 300 then
    raise exception 'the trip has the most expenses it can hold (300)';
  end if;
  if (select count(*) from public.expenses where trip_id = p_trip and created_by = v_member) >= 100 then
    raise exception 'you have added the most expenses you can (100)';
  end if;
  insert into public.expenses (trip_id, title, amount_minor, paid_by, participants, spent_on, created_by, category)
    values (p_trip, public.clean_text(p_title), p_amount_minor, p_paid_by, v_people,
            coalesce(p_spent_on, current_date), v_member, v_category)
    returning id into v_id;
  return v_id;
end $$;

-- p_category null keeps the expense's current category (so a caller that does not know about
-- categories never resets one).
create function public.update_expense(
  p_expense uuid, p_title text, p_amount_minor bigint, p_paid_by uuid, p_participants uuid[], p_spent_on date,
  p_category text default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_exp public.expenses;
  v_trip public.trips;
  v_member uuid;
  v_people uuid[];
  v_category text;
begin
  select * into v_exp from public.expenses where id = p_expense;
  if v_exp.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_exp.trip_id);
  if not public.is_trip_organizer(v_exp.trip_id) and v_member <> v_exp.created_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  select * into v_trip from public.trips where id = v_exp.trip_id for update;
  if v_trip.status = 'cancelled' then raise exception 'this trip is closed'; end if;
  perform public.check_expense_fields(p_title, p_amount_minor, p_spent_on);
  v_category := case when p_category is null then v_exp.category else public.check_expense_category(p_category) end;
  v_people := public.clean_expense_people(v_exp.trip_id, p_paid_by, p_participants);
  update public.expenses
    set title = public.clean_text(p_title), amount_minor = p_amount_minor, paid_by = p_paid_by,
        participants = v_people, spent_on = coalesce(p_spent_on, spent_on), category = v_category
    where id = p_expense;
end $$;

revoke execute on function
  public.add_expense(uuid, text, bigint, uuid, uuid[], date, text),
  public.update_expense(uuid, text, bigint, uuid, uuid[], date, text)
from public, anon;
grant execute on function
  public.add_expense(uuid, text, bigint, uuid, uuid[], date, text),
  public.update_expense(uuid, text, bigint, uuid, uuid[], date, text)
to authenticated;

-- 3. Planned costs (estimates) ---------------------------------------------------------------------
create table public.budget_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  category text not null
    check (category in ('flights', 'accommodation', 'food', 'activities', 'transport', 'other', 'reserve')),
  title text not null check (char_length(title) between 1 and 120),
  amount_minor bigint not null check (amount_minor between 1 and 100000000000),
  pricing_unit text not null check (pricing_unit in ('per_person', 'per_group')),
  -- null = shared by the group; set = an individual cost for that one member.
  member_id uuid references public.members(id) on delete cascade,
  source text not null default 'manual' check (source in ('manual', 'sample', 'provider:getyourguide', 'provider:viator')),
  confidence text not null default 'estimate' check (confidence in ('estimate', 'verified', 'sample')),
  -- When an expense has been recorded for this estimate, the estimate stops counting (no double
  -- counting). Deleting the expense clears the link, so the estimate counts again.
  settled_by_expense_id uuid references public.expenses(id) on delete set null,
  created_by uuid not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index budget_items_trip_idx on public.budget_items (trip_id);
-- Supports the per-member cap.
create index budget_items_creator_idx on public.budget_items (trip_id, created_by);
-- One expense settles at most one estimate.
create unique index budget_items_settled_idx on public.budget_items (settled_by_expense_id)
  where settled_by_expense_id is not null;

alter table public.budget_items enable row level security;
create policy budget_items_select on public.budget_items
  for select using (public.is_trip_member(trip_id));
revoke all on public.budget_items from anon, authenticated;
grant select on public.budget_items to authenticated;

-- 4. Private comfortable limits --------------------------------------------------------------------
create table public.member_spend_limits (
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  comfortable_minor bigint not null check (comfortable_minor between 1 and 1000000000000),
  share boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (trip_id, member_id)
);

alter table public.member_spend_limits enable row level security;
-- A member can read only their own row. No other client access: no insert, update or delete grant.
create policy member_spend_limits_select_own on public.member_spend_limits
  for select using (
    exists (
      select 1 from public.members m
      where m.id = member_spend_limits.member_id
        and m.trip_id = member_spend_limits.trip_id
        and m.user_id = auth.uid()
    )
  );
revoke all on public.member_spend_limits from anon, authenticated;
grant select on public.member_spend_limits to authenticated;

-- Rate limiting for limit changes: one row per set or clear. No client access at all (row-level
-- security on, no policy, no grants) and not published to realtime.
create table public.member_spend_limit_changes (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  changed_at timestamptz not null default now()
);
create index member_spend_limit_changes_idx on public.member_spend_limit_changes (trip_id, member_id, changed_at);
alter table public.member_spend_limit_changes enable row level security;
revoke all on public.member_spend_limit_changes from anon, authenticated;

-- Internal: records a change. Changes that raise exposure (p_enforce) are refused once the member
-- has made 5 in 24 hours; changes that only reduce exposure (clearing, or unsharing an unchanged
-- amount) are never refused but are still recorded, so a clear then set cycle cannot be used to probe.
create function public.note_spend_limit_change(p_trip uuid, p_member uuid, p_enforce boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_recent int;
begin
  -- Housekeeping is scoped to this member and trip (index: trip_id, member_id, changed_at).
  delete from public.member_spend_limit_changes
    where trip_id = p_trip and member_id = p_member and changed_at < now() - interval '24 hours';
  select count(*) into v_recent from public.member_spend_limit_changes
    where trip_id = p_trip and member_id = p_member and changed_at >= now() - interval '24 hours';
  if p_enforce and v_recent >= 5 then
    raise exception 'you can change your limit up to 5 times a day';
  end if;
  -- Five rows already refuse every further exposure-raising change, so once the allowance is used
  -- up nothing more is recorded: the log cannot be grown by repeated calls.
  if v_recent < 5 then
    insert into public.member_spend_limit_changes (trip_id, member_id) values (p_trip, p_member);
  end if;
end $$;
revoke execute on function public.note_spend_limit_change(uuid, uuid, boolean) from public, anon, authenticated;

-- 5. Functions -------------------------------------------------------------------------------------
-- Money stays editable once a trip is completed; only a cancelled trip is read-only.

create function public.set_trip_budget(p_trip uuid, p_amount bigint, p_mode text) returns void
language plpgsql security definer set search_path = public as $$
declare v_trip public.trips;
begin
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can set the budget';
  end if;
  select * into v_trip from public.trips where id = p_trip for update;
  if v_trip.status = 'cancelled' then raise exception 'this trip is closed'; end if;
  if p_mode is null or p_mode not in ('total', 'per_person') then
    raise exception 'the budget must be a total or per person' using errcode = '23514';
  end if;
  if p_amount is not null and (p_amount < 0 or p_amount > 1000000000000) then
    raise exception 'the amount is out of range' using errcode = '23514';
  end if;
  update public.trips set budget_minor = p_amount, budget_mode = p_mode where id = p_trip;
end $$;

create function public.check_budget_item_fields(p_category text, p_title text, p_amount_minor bigint, p_unit text)
returns void language plpgsql immutable set search_path = public as $$
begin
  if p_category is null or p_category not in
     ('flights', 'accommodation', 'food', 'activities', 'transport', 'other', 'reserve') then
    raise exception 'choose a valid category' using errcode = '23514';
  end if;
  if public.clean_text(p_title) is null or char_length(public.clean_text(p_title)) < 1 then
    raise exception 'a title is required' using errcode = '23514';
  end if;
  if char_length(public.clean_text(p_title)) > 120 then
    raise exception 'a title is required: keep it to 120 characters' using errcode = '23514';
  end if;
  if p_amount_minor is null or p_amount_minor < 1 or p_amount_minor > 100000000000 then
    raise exception 'the amount is out of range' using errcode = '23514';
  end if;
  if p_unit is null or p_unit not in ('per_person', 'per_group') then
    raise exception 'the price must be per person or per group' using errcode = '23514';
  end if;
end $$;
revoke execute on function public.check_budget_item_fields(text, text, bigint, text) from public, anon, authenticated;

create function public.check_budget_item_member(p_trip uuid, p_member uuid) returns void
language plpgsql stable set search_path = public as $$
begin
  if p_member is not null
     and not exists (select 1 from public.members where id = p_member and trip_id = p_trip) then
    raise exception 'the person must be a member of this trip' using errcode = '23514';
  end if;
end $$;
revoke execute on function public.check_budget_item_member(uuid, uuid) from public, anon, authenticated;

create function public.add_budget_item(
  p_trip uuid, p_category text, p_title text, p_amount_minor bigint, p_pricing_unit text, p_member_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_trip public.trips;
  v_id uuid;
begin
  v_member := public.member_of(p_trip);
  -- Serialize writers per trip so the count caps cannot be raced past.
  select * into v_trip from public.trips where id = p_trip for update;
  if v_trip.status = 'cancelled' then raise exception 'this trip is closed'; end if;
  perform public.check_budget_item_fields(p_category, p_title, p_amount_minor, p_pricing_unit);
  perform public.check_budget_item_member(p_trip, p_member_id);
  if (select count(*) from public.budget_items where trip_id = p_trip) >= 200 then
    raise exception 'the trip has the most planned costs it can hold (200)';
  end if;
  if (select count(*) from public.budget_items where trip_id = p_trip and created_by = v_member) >= 60 then
    raise exception 'you have added the most planned costs you can (60)';
  end if;
  insert into public.budget_items (trip_id, category, title, amount_minor, pricing_unit, member_id, created_by)
    values (p_trip, p_category, public.clean_text(p_title), p_amount_minor, p_pricing_unit, p_member_id, v_member)
    returning id into v_id;
  return v_id;
end $$;

create function public.update_budget_item(
  p_item uuid, p_category text, p_title text, p_amount_minor bigint, p_pricing_unit text, p_member_id uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_item public.budget_items;
  v_trip public.trips;
  v_member uuid;
begin
  select * into v_item from public.budget_items where id = p_item;
  if v_item.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_item.trip_id);
  if not public.is_trip_organizer(v_item.trip_id) and v_member <> v_item.created_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  select * into v_trip from public.trips where id = v_item.trip_id for update;
  if v_trip.status = 'cancelled' then raise exception 'this trip is closed'; end if;
  perform public.check_budget_item_fields(p_category, p_title, p_amount_minor, p_pricing_unit);
  perform public.check_budget_item_member(v_item.trip_id, p_member_id);
  update public.budget_items
    set category = p_category, title = public.clean_text(p_title), amount_minor = p_amount_minor,
        pricing_unit = p_pricing_unit, member_id = p_member_id
    where id = p_item;
end $$;

create function public.delete_budget_item(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_item public.budget_items;
  v_member uuid;
  v_status text;
begin
  select * into v_item from public.budget_items where id = p_item;
  if v_item.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_item.trip_id);
  if not public.is_trip_organizer(v_item.trip_id) and v_member <> v_item.created_by then
    raise exception 'only the organizer or the person who added it can remove this';
  end if;
  select status into v_status from public.trips where id = v_item.trip_id for update;
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  delete from public.budget_items where id = p_item;
end $$;

-- Link an estimate to the expense that replaced it. The expense must be in the same trip and not
-- already linked to another estimate; an estimate that is already settled must be undone first.
create function public.settle_budget_item(p_item uuid, p_expense uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_item public.budget_items;
  v_member uuid;
  v_status text;
begin
  select * into v_item from public.budget_items where id = p_item;
  if v_item.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_item.trip_id);
  if not public.is_trip_organizer(v_item.trip_id) and v_member <> v_item.created_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  select status into v_status from public.trips where id = v_item.trip_id for update;
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  if v_item.settled_by_expense_id is not null then
    raise exception 'this planned cost is already settled by an expense';
  end if;
  if p_expense is null or not exists (select 1 from public.expenses where id = p_expense and trip_id = v_item.trip_id) then
    raise exception 'the expense must be one from this trip' using errcode = '23514';
  end if;
  if exists (select 1 from public.budget_items where settled_by_expense_id = p_expense) then
    raise exception 'that expense already settles another planned cost';
  end if;
  update public.budget_items set settled_by_expense_id = p_expense where id = p_item;
end $$;

create function public.unsettle_budget_item(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_item public.budget_items;
  v_member uuid;
  v_status text;
begin
  select * into v_item from public.budget_items where id = p_item;
  if v_item.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_item.trip_id);
  if not public.is_trip_organizer(v_item.trip_id) and v_member <> v_item.created_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  select status into v_status from public.trips where id = v_item.trip_id for update;
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  update public.budget_items set settled_by_expense_id = null where id = p_item;
end $$;

-- Private limits: writes only for your own row, derived from auth.uid().
create function public.set_my_spend_limit(p_trip uuid, p_amount bigint, p_share boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_status text;
begin
  v_member := public.member_of(p_trip);
  select status into v_status from public.trips where id = p_trip for update;
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  if p_amount is null or p_amount < 1 or p_amount > 1000000000000 then
    raise exception 'the amount is out of range' using errcode = '23514';
  end if;
  -- Unsharing without changing the amount only reduces exposure: never refused.
  perform public.note_spend_limit_change(p_trip, v_member, not exists (
    select 1 from public.member_spend_limits
    where trip_id = p_trip and member_id = v_member and comfortable_minor = p_amount
      and share and not coalesce(p_share, false)));
  insert into public.member_spend_limits (trip_id, member_id, comfortable_minor, share, updated_at)
    values (p_trip, v_member, p_amount, coalesce(p_share, false), now())
    on conflict (trip_id, member_id)
    do update set comfortable_minor = excluded.comfortable_minor, share = excluded.share, updated_at = now();
end $$;

create function public.clear_my_spend_limit(p_trip uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_status text;
  v_rows int;
begin
  v_member := public.member_of(p_trip);
  select status into v_status from public.trips where id = p_trip for update;
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  delete from public.member_spend_limits where trip_id = p_trip and member_id = v_member;
  get diagnostics v_rows = row_count;
  -- Clearing only reduces exposure: always allowed. It is recorded (so clear then set cannot be
  -- used to probe) only if something was actually removed.
  if v_rows > 0 then
    perform public.note_spend_limit_change(p_trip, v_member, false);
  end if;
end $$;

-- The only way the group learns anything about the private limits.
--   responders     how many members have set a limit (a count, no names)
--   typical_minor  the median of all limits (for an even count the lower middle value), rounded to
--                  ONE significant figure, half up, in integer minor units: 438000 -> 400000,
--                  450000 -> 500000, 7 -> 7. Null unless at least 5 members have responded AND at
--                  least 3 of them are not sharing, so the figure is never built from a handful of
--                  values and never mostly from amounts people chose to show.
--   shared         [{member_id, amount_minor}] for members who ticked "share" and nobody else
-- A non-sharer's exact amount is never returned anywhere.
create function public.budget_guidance(p_trip uuid) returns json
language plpgsql security definer stable set search_path = public as $$
declare
  v_responders int;
  v_private int;
  v_median bigint;
  v_typical bigint;
  v_unit bigint;
  v_shared json;
begin
  perform public.member_of(p_trip);
  select count(*), count(*) filter (where not share) into v_responders, v_private
    from public.member_spend_limits where trip_id = p_trip;
  if v_responders >= 5 and v_private >= 3 then
    select comfortable_minor into v_median from public.member_spend_limits
      where trip_id = p_trip order by comfortable_minor offset ((v_responders - 1) / 2) limit 1;
    v_unit := power(10, char_length(v_median::text) - 1)::bigint;
    v_typical := ((2 * v_median + v_unit) / (2 * v_unit)) * v_unit;
  end if;
  select coalesce(json_agg(json_build_object('member_id', l.member_id, 'amount_minor', l.comfortable_minor)
                           order by m.created_at, m.id), '[]'::json)
    into v_shared
    from public.member_spend_limits l join public.members m on m.id = l.member_id
    where l.trip_id = p_trip and l.share;
  return json_build_object('responders', v_responders, 'typical_minor', v_typical, 'shared', v_shared);
end $$;

-- The currency is also fixed once the trip has a budget or planned costs.
create or replace function public.set_trip_currency(p_trip uuid, p_currency text) returns void
language plpgsql security definer set search_path = public as $$
declare v_trip public.trips;
begin
  if not public.is_trip_organizer(p_trip) then
    raise exception 'only the organizer can change the currency';
  end if;
  select * into v_trip from public.trips where id = p_trip for update;
  if v_trip.status = 'cancelled' then raise exception 'this trip is closed'; end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' then
    raise exception 'the currency must be a three-letter code' using errcode = '23514';
  end if;
  if exists (select 1 from public.expenses where trip_id = p_trip)
     or exists (select 1 from public.settlements where trip_id = p_trip)
     or exists (select 1 from public.budget_items where trip_id = p_trip)
     or v_trip.budget_minor is not null then
    raise exception 'the currency cannot change once there are expenses, payments or a budget';
  end if;
  update public.trips set currency = p_currency where id = p_trip;
end $$;

revoke execute on function
  public.set_trip_budget(uuid, bigint, text),
  public.add_budget_item(uuid, text, text, bigint, text, uuid),
  public.update_budget_item(uuid, text, text, bigint, text, uuid),
  public.delete_budget_item(uuid),
  public.settle_budget_item(uuid, uuid),
  public.unsettle_budget_item(uuid),
  public.set_my_spend_limit(uuid, bigint, boolean),
  public.clear_my_spend_limit(uuid),
  public.budget_guidance(uuid)
from public, anon;
grant execute on function
  public.set_trip_budget(uuid, bigint, text),
  public.add_budget_item(uuid, text, text, bigint, text, uuid),
  public.update_budget_item(uuid, text, text, bigint, text, uuid),
  public.delete_budget_item(uuid),
  public.settle_budget_item(uuid, uuid),
  public.unsettle_budget_item(uuid),
  public.set_my_spend_limit(uuid, bigint, boolean),
  public.clear_my_spend_limit(uuid),
  public.budget_guidance(uuid)
to authenticated;

-- 6. Live updates (RLS still applies to subscribers). member_spend_limits is deliberately NOT
-- published.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'budget_items'
     ) then
    alter publication supabase_realtime add table public.budget_items;
  end if;
end $$;
