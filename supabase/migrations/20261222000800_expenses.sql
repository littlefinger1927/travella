-- Plan 4: expenses and settle-up. Money is only tracked here, never moved. Same shape as the
-- itinerary: clients can only read (row-level security on trip membership); every write goes
-- through a security definer function that derives the caller's member row from auth.uid().
-- The primary keys are opaque uuids and trip_id is a column, so realtime DELETE events (which
-- reach every signed-in user) reveal nothing.

-- One currency per trip. Clients cannot update it directly (the update grant on trips does not
-- include it); the organizer changes it through set_trip_currency while the trip has no money.
alter table public.trips
  add column currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$');

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  amount_minor bigint not null check (amount_minor between 1 and 100000000),
  paid_by uuid not null references public.members(id) on delete cascade,
  -- Member ids sharing the cost equally, stored in member order (created_at, then id).
  participants uuid[] not null check (cardinality(participants) between 1 and 50),
  spent_on date not null check (spent_on between date '2000-01-01' and date '2100-12-31'),
  created_by uuid not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index expenses_trip_idx on public.expenses (trip_id);
-- Supports the per-member cap.
create index expenses_creator_idx on public.expenses (trip_id, created_by);

create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  from_member uuid not null references public.members(id) on delete cascade,
  to_member uuid not null references public.members(id) on delete cascade,
  amount_minor bigint not null check (amount_minor between 1 and 100000000),
  created_by uuid not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (from_member <> to_member)
);
create index settlements_trip_idx on public.settlements (trip_id);

alter table public.expenses enable row level security;
alter table public.settlements enable row level security;

create policy expenses_select on public.expenses
  for select using (public.is_trip_member(trip_id));
create policy settlements_select on public.settlements
  for select using (public.is_trip_member(trip_id));

revoke all on public.expenses, public.settlements from anon, authenticated;
grant select on public.expenses, public.settlements to authenticated;

-- The equal-split rule ------------------------------------------------------------------------------
-- share = floor(amount / n); the remainder minor units go one each to the first `remainder`
-- participants in the order given (callers pass member order: created_at, then id). The client
-- (src/lib/money.ts splitEqual) implements the same rule; tests keep the two in step.

create function public.split_equal(p_amount bigint, p_members uuid[])
returns table (member_id uuid, share bigint)
language sql immutable set search_path = public as $$
  with ids as (
    select m, min(o) as o from unnest(p_members) with ordinality as t(m, o) group by m
  ),
  ranked as (
    select m, row_number() over (order by o) - 1 as i, count(*) over () as n from ids
  )
  select m, p_amount / n + case when i < p_amount % n then 1 else 0 end from ranked order by i
$$;
revoke execute on function public.split_equal(bigint, uuid[]) from public, anon;
grant execute on function public.split_equal(bigint, uuid[]) to authenticated;

-- Shared input checks (internal) ---------------------------------------------------------------------

-- Validates the payer and the people sharing, and returns the de-duplicated participants in
-- member order. Raises if anyone is not a member of the trip.
create function public.clean_expense_people(p_trip uuid, p_paid_by uuid, p_participants uuid[])
returns uuid[] language plpgsql stable set search_path = public as $$
declare
  v_distinct int;
  v_found uuid[];
begin
  if p_paid_by is null or not exists (select 1 from public.members where id = p_paid_by and trip_id = p_trip) then
    raise exception 'the person who paid must be a member of this trip' using errcode = '23514';
  end if;
  if p_participants is null or coalesce(array_ndims(p_participants), 0) <> 1 or cardinality(p_participants) = 0 then
    raise exception 'choose at least one person to split it between' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(p_participants) x where x is null) then
    raise exception 'everyone splitting it must be a member of this trip' using errcode = '23514';
  end if;
  select count(distinct x) into v_distinct from unnest(p_participants) x;
  select coalesce(array_agg(m.id order by m.created_at, m.id), '{}') into v_found
    from public.members m where m.trip_id = p_trip and m.id = any (p_participants);
  if cardinality(v_found) <> v_distinct then
    raise exception 'everyone splitting it must be a member of this trip' using errcode = '23514';
  end if;
  if v_distinct > 50 then
    raise exception 'an expense can be split between up to 50 people' using errcode = '23514';
  end if;
  return v_found;
end $$;
revoke execute on function public.clean_expense_people(uuid, uuid, uuid[]) from public, anon, authenticated;

create function public.check_expense_fields(p_title text, p_amount_minor bigint, p_spent_on date)
returns void language plpgsql immutable set search_path = public as $$
begin
  if public.clean_text(p_title) is null or char_length(public.clean_text(p_title)) < 1 then
    raise exception 'a title is required' using errcode = '23514';
  end if;
  if char_length(public.clean_text(p_title)) > 120 then
    raise exception 'a title is required: keep it to 120 characters' using errcode = '23514';
  end if;
  if p_amount_minor is null or p_amount_minor < 1 or p_amount_minor > 100000000 then
    raise exception 'the amount is out of range' using errcode = '23514';
  end if;
  if p_spent_on is not null and (p_spent_on < date '2000-01-01' or p_spent_on > date '2100-12-31') then
    raise exception 'dates must be between 2000 and 2100' using errcode = '23514';
  end if;
end $$;
revoke execute on function public.check_expense_fields(text, bigint, date) from public, anon, authenticated;

-- Functions ----------------------------------------------------------------------------------------
-- Money stays editable once a trip is completed (people settle up afterwards); only a cancelled
-- trip is read-only.

create function public.add_expense(
  p_trip uuid, p_title text, p_amount_minor bigint, p_paid_by uuid, p_participants uuid[], p_spent_on date
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_trip public.trips;
  v_id uuid;
  v_people uuid[];
begin
  v_member := public.member_of(p_trip);
  -- Serialize writers per trip so the count caps cannot be raced past.
  select * into v_trip from public.trips where id = p_trip for update;
  if v_trip.status = 'cancelled' then raise exception 'this trip is closed'; end if;
  perform public.check_expense_fields(p_title, p_amount_minor, p_spent_on);
  v_people := public.clean_expense_people(p_trip, p_paid_by, p_participants);
  if (select count(*) from public.expenses where trip_id = p_trip) >= 300 then
    raise exception 'the trip has the most expenses it can hold (300)';
  end if;
  if (select count(*) from public.expenses where trip_id = p_trip and created_by = v_member) >= 100 then
    raise exception 'you have added the most expenses you can (100)';
  end if;
  insert into public.expenses (trip_id, title, amount_minor, paid_by, participants, spent_on, created_by)
    values (p_trip, public.clean_text(p_title), p_amount_minor, p_paid_by, v_people,
            coalesce(p_spent_on, current_date), v_member)
    returning id into v_id;
  return v_id;
end $$;

create function public.update_expense(
  p_expense uuid, p_title text, p_amount_minor bigint, p_paid_by uuid, p_participants uuid[], p_spent_on date
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_exp public.expenses;
  v_trip public.trips;
  v_member uuid;
  v_people uuid[];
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
  v_people := public.clean_expense_people(v_exp.trip_id, p_paid_by, p_participants);
  update public.expenses
    set title = public.clean_text(p_title), amount_minor = p_amount_minor, paid_by = p_paid_by,
        participants = v_people, spent_on = coalesce(p_spent_on, spent_on)
    where id = p_expense;
end $$;

create function public.delete_expense(p_expense uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_exp public.expenses;
  v_member uuid;
  v_status text;
begin
  select * into v_exp from public.expenses where id = p_expense;
  if v_exp.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_exp.trip_id);
  if not public.is_trip_organizer(v_exp.trip_id) and v_member <> v_exp.created_by then
    raise exception 'only the organizer or the person who added it can remove this';
  end if;
  select status into v_status from public.trips where id = v_exp.trip_id for update;
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  delete from public.expenses where id = p_expense;
end $$;

create function public.add_settlement(p_trip uuid, p_from uuid, p_to uuid, p_amount_minor bigint)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_trip public.trips;
  v_id uuid;
begin
  v_member := public.member_of(p_trip);
  select * into v_trip from public.trips where id = p_trip for update;
  if v_trip.status = 'cancelled' then raise exception 'this trip is closed'; end if;
  if p_from is null or p_to is null
     or not exists (select 1 from public.members where id = p_from and trip_id = p_trip)
     or not exists (select 1 from public.members where id = p_to and trip_id = p_trip) then
    raise exception 'both people must be members of this trip' using errcode = '23514';
  end if;
  if p_from = p_to then
    raise exception 'a payment needs two different people' using errcode = '23514';
  end if;
  if p_amount_minor is null or p_amount_minor < 1 or p_amount_minor > 100000000 then
    raise exception 'the amount is out of range' using errcode = '23514';
  end if;
  if not public.is_trip_organizer(p_trip) and v_member <> p_from and v_member <> p_to then
    raise exception 'you can only record payments you sent or received';
  end if;
  if (select count(*) from public.settlements where trip_id = p_trip) >= 200 then
    raise exception 'the trip has the most payments it can hold (200)';
  end if;
  insert into public.settlements (trip_id, from_member, to_member, amount_minor, created_by)
    values (p_trip, p_from, p_to, p_amount_minor, v_member)
    returning id into v_id;
  return v_id;
end $$;

create function public.delete_settlement(p_settlement uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row public.settlements;
  v_member uuid;
  v_status text;
begin
  select * into v_row from public.settlements where id = p_settlement;
  if v_row.id is null then raise exception 'not a member of this trip'; end if;
  v_member := public.member_of(v_row.trip_id);
  if not public.is_trip_organizer(v_row.trip_id) and v_member <> v_row.created_by then
    raise exception 'only the organizer or the person who added it can remove this';
  end if;
  select status into v_status from public.trips where id = v_row.trip_id for update;
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  delete from public.settlements where id = p_settlement;
end $$;

create function public.set_trip_currency(p_trip uuid, p_currency text) returns void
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
     or exists (select 1 from public.settlements where trip_id = p_trip) then
    raise exception 'the currency cannot change once there are expenses or payments';
  end if;
  update public.trips set currency = p_currency where id = p_trip;
end $$;

revoke execute on function
  public.add_expense(uuid, text, bigint, uuid, uuid[], date),
  public.update_expense(uuid, text, bigint, uuid, uuid[], date),
  public.delete_expense(uuid),
  public.add_settlement(uuid, uuid, uuid, bigint),
  public.delete_settlement(uuid),
  public.set_trip_currency(uuid, text)
from public, anon;
grant execute on function
  public.add_expense(uuid, text, bigint, uuid, uuid[], date),
  public.update_expense(uuid, text, bigint, uuid, uuid[], date),
  public.delete_expense(uuid),
  public.add_settlement(uuid, uuid, uuid, bigint),
  public.delete_settlement(uuid),
  public.set_trip_currency(uuid, text)
to authenticated;

-- Live updates (RLS still applies to subscribers).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['expenses', 'settlements'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
