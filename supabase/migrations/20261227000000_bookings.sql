-- Booking records for things booked outside Travella. Same shape as expenses and budget items: members
-- read (row-level security on trip membership) and every write is a security definer function that takes
-- the caller from auth.uid(). No payment details are stored.
--
-- Budget rule (see src/lib/budget.ts): one amount counts, in the order expense, booking, estimate. A
-- booking counts only while its status is 'booked'.

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  category text not null check (category in ('flights', 'accommodation', 'food', 'activities', 'transport', 'other')),
  title text not null check (char_length(title) between 1 and 120),
  status text not null check (status in ('planned', 'selected', 'pending', 'booked', 'cancelled')),
  provider text check (char_length(provider) <= 80),
  reference text check (char_length(reference) <= 80),
  url text check (char_length(url) <= 500 and url ~* '^https?://'),
  booked_on date,
  -- The whole booking, in the trip's one currency. Null: not known yet.
  amount_minor bigint check (amount_minor between 1 and 100000000000),
  cancel_by date,
  notes text check (char_length(notes) <= 500),
  responsible_id uuid references public.members(id) on delete set null,
  budget_item_id uuid references public.budget_items(id) on delete set null,
  expense_id uuid references public.expenses(id) on delete set null,
  created_by uuid not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index bookings_trip_idx on public.bookings (trip_id);
create unique index bookings_item_idx on public.bookings (budget_item_id) where budget_item_id is not null and status <> 'cancelled';
create unique index bookings_expense_idx on public.bookings (expense_id) where expense_id is not null and status <> 'cancelled';

alter table public.bookings enable row level security;
create policy bookings_select on public.bookings for select using (public.is_trip_member(trip_id));
revoke all on public.bookings from anon, authenticated;
grant select on public.bookings to authenticated;

-- Internal: cleans and checks one booking's fields. Returns the row to write (ids not set).
create function public.booking_row(
  p_trip uuid, p_category text, p_title text, p_status text, p_provider text, p_reference text, p_url text,
  p_booked_on date, p_amount_minor bigint, p_cancel_by date, p_notes text, p_responsible uuid, p_item uuid, p_expense uuid
) returns public.bookings language plpgsql stable security definer set search_path = public as $$
declare r public.bookings;
begin
  r.trip_id := p_trip;
  r.category := p_category;
  r.title := public.clean_text(p_title);
  r.status := p_status;
  r.provider := nullif(public.clean_text(p_provider), '');
  r.reference := nullif(public.clean_text(p_reference), '');
  r.url := nullif(public.clean_text(p_url), '');
  r.booked_on := p_booked_on;
  r.amount_minor := p_amount_minor;
  r.cancel_by := p_cancel_by;
  r.notes := nullif(public.clean_text(p_notes), '');
  r.responsible_id := p_responsible;
  r.budget_item_id := p_item;
  r.expense_id := p_expense;
  if r.category is null or r.category not in ('flights', 'accommodation', 'food', 'activities', 'transport', 'other') then
    raise exception 'choose a valid category' using errcode = '23514';
  end if;
  if r.title is null or char_length(r.title) not between 1 and 120 then
    raise exception 'a title is required: keep it to 120 characters' using errcode = '23514';
  end if;
  if r.status is null or r.status not in ('planned', 'selected', 'pending', 'booked', 'cancelled') then
    raise exception 'choose a valid status' using errcode = '23514';
  end if;
  if char_length(r.provider) > 80 or char_length(r.reference) > 80 or char_length(r.notes) > 500 then
    raise exception 'some of the text is too long' using errcode = '23514';
  end if;
  if r.url is not null and (char_length(r.url) > 500 or r.url !~* '^https?://') then
    raise exception 'the link must start with http:// or https://' using errcode = '23514';
  end if;
  if r.amount_minor is not null and r.amount_minor not between 1 and 100000000000 then
    raise exception 'the amount is out of range' using errcode = '23514';
  end if;
  if (r.booked_on is not null and r.booked_on not between date '2000-01-01' and date '2100-12-31')
     or (r.cancel_by is not null and r.cancel_by not between date '2000-01-01' and date '2100-12-31') then
    raise exception 'dates must be between 2000 and 2100' using errcode = '23514';
  end if;
  if p_responsible is not null
     and not exists (select 1 from public.members where id = p_responsible and trip_id = p_trip) then
    raise exception 'the person must be a member of this trip' using errcode = '23514';
  end if;
  if p_item is not null and not exists (select 1 from public.budget_items where id = p_item and trip_id = p_trip) then
    raise exception 'that planned cost is not on this trip' using errcode = '23514';
  end if;
  if p_expense is not null and not exists (select 1 from public.expenses where id = p_expense and trip_id = p_trip) then
    raise exception 'that expense is not on this trip' using errcode = '23514';
  end if;
  return r;
end $$;
revoke execute on function public.booking_row(uuid, text, text, text, text, text, text, date, bigint, date, text, uuid, uuid, uuid)
  from public, anon, authenticated;

create function public.add_booking(
  p_trip uuid, p_category text, p_title text, p_status text, p_provider text, p_reference text, p_url text,
  p_booked_on date, p_amount_minor bigint, p_cancel_by date, p_notes text, p_responsible uuid, p_item uuid, p_expense uuid
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member uuid;
  v_status text;
  r public.bookings;
begin
  perform public.member_of(p_trip);
  -- Serialize writers per trip so the cap cannot be raced past.
  select status into v_status from public.trips where id = p_trip for update;
  v_member := public.member_of(p_trip);
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  r := public.booking_row(p_trip, p_category, p_title, p_status, p_provider, p_reference, p_url,
                          p_booked_on, p_amount_minor, p_cancel_by, p_notes, p_responsible, p_item, p_expense);
  if (select count(*) from public.bookings where trip_id = p_trip) >= 200 then
    raise exception 'the trip has the most bookings it can hold (200)';
  end if;
  r.id := gen_random_uuid();
  r.created_by := v_member;
  r.created_at := now();
  begin
    insert into public.bookings values (r.*);
  exception when unique_violation then
    raise exception 'another booking already covers that planned cost or expense' using errcode = '23505';
  end;
  return r.id;
end $$;

create function public.update_booking(
  p_booking uuid, p_category text, p_title text, p_status text, p_provider text, p_reference text, p_url text,
  p_booked_on date, p_amount_minor bigint, p_cancel_by date, p_notes text, p_responsible uuid, p_item uuid, p_expense uuid
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_old public.bookings;
  v_member uuid;
  v_status text;
  r public.bookings;
begin
  select * into v_old from public.bookings where id = p_booking;
  if v_old.id is null then raise exception 'not a member of this trip'; end if;
  perform public.member_of(v_old.trip_id);
  select status into v_status from public.trips where id = v_old.trip_id for update;
  v_member := public.member_of(v_old.trip_id);
  if not public.is_trip_organizer(v_old.trip_id) and v_member <> v_old.created_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  r := public.booking_row(v_old.trip_id, p_category, p_title, p_status, p_provider, p_reference, p_url,
                          p_booked_on, p_amount_minor, p_cancel_by, p_notes, p_responsible, p_item, p_expense);
  begin
    update public.bookings set
      category = r.category, title = r.title, status = r.status, provider = r.provider, reference = r.reference,
      url = r.url, booked_on = r.booked_on, amount_minor = r.amount_minor, cancel_by = r.cancel_by,
      notes = r.notes, responsible_id = r.responsible_id, budget_item_id = r.budget_item_id, expense_id = r.expense_id
    where id = p_booking;
  exception when unique_violation then
    raise exception 'another booking already covers that planned cost or expense' using errcode = '23505';
  end;
end $$;

create function public.delete_booking(p_booking uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_old public.bookings;
  v_member uuid;
  v_status text;
begin
  select * into v_old from public.bookings where id = p_booking;
  if v_old.id is null then raise exception 'not a member of this trip'; end if;
  perform public.member_of(v_old.trip_id);
  select status into v_status from public.trips where id = v_old.trip_id for update;
  v_member := public.member_of(v_old.trip_id);
  if not public.is_trip_organizer(v_old.trip_id) and v_member <> v_old.created_by then
    raise exception 'only the organizer or the person who added it can change this';
  end if;
  if v_status = 'cancelled' then raise exception 'this trip is closed'; end if;
  delete from public.bookings where id = p_booking;
end $$;

revoke execute on function
  public.add_booking(uuid, text, text, text, text, text, text, date, bigint, date, text, uuid, uuid, uuid),
  public.update_booking(uuid, text, text, text, text, text, text, date, bigint, date, text, uuid, uuid, uuid),
  public.delete_booking(uuid)
from public, anon;
grant execute on function
  public.add_booking(uuid, text, text, text, text, text, text, date, bigint, date, text, uuid, uuid, uuid),
  public.update_booking(uuid, text, text, text, text, text, text, date, bigint, date, text, uuid, uuid, uuid),
  public.delete_booking(uuid)
to authenticated;

-- An amount on a booking fixes the currency, like an expense does.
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
     or exists (select 1 from public.bookings where trip_id = p_trip and amount_minor is not null)
     or v_trip.budget_minor is not null then
    raise exception 'the currency cannot change once there are expenses, payments or a budget';
  end if;
  update public.trips set currency = p_currency where id = p_trip;
end $$;

-- A merged member's bookings move with them; without this they would be deleted with the old row.
create or replace function public.merge_member(p_from uuid, p_into uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_left timestamptz;
begin
  -- The survivor is current if either entry was. It is held current while rows move, because the
  -- guards above refuse rows moving into a departed entry.
  select case when bool_and(left_at is not null) then max(left_at) end into v_left
    from public.members where id in (p_from, p_into);
  update public.members set left_at = null where id = p_into;

  delete from public.date_availability f using public.date_availability t
    where f.member_id = p_from and t.member_id = p_into and f.poll_id = t.poll_id and f.day = t.day;
  update public.date_availability set member_id = p_into where member_id = p_from;

  delete from public.date_option_votes f using public.date_option_votes t
    where f.member_id = p_from and t.member_id = p_into and f.option_id = t.option_id;
  update public.date_option_votes set member_id = p_into where member_id = p_from;

  delete from public.proposal_votes f using public.proposal_votes t
    where f.member_id = p_from and t.member_id = p_into and f.proposal_id = t.proposal_id;
  update public.proposal_votes set member_id = p_into where member_id = p_from;

  delete from public.plan_proposal_votes f using public.plan_proposal_votes t
    where f.member_id = p_from and t.member_id = p_into and f.plan_proposal_id = t.plan_proposal_id;
  update public.plan_proposal_votes set member_id = p_into where member_id = p_from;

  delete from public.member_spend_limits f using public.member_spend_limits t
    where f.member_id = p_from and t.member_id = p_into and f.trip_id = t.trip_id;
  update public.member_spend_limits set member_id = p_into where member_id = p_from;
  update public.member_spend_limit_changes set member_id = p_into where member_id = p_from;

  update public.date_options set created_by = p_into where created_by = p_from;
  update public.proposals set proposed_by = p_into where proposed_by = p_from;
  update public.itinerary_items set added_by = p_into where added_by = p_from;
  update public.budget_items set member_id = p_into where member_id = p_from;
  update public.budget_items set created_by = p_into where created_by = p_from;
  update public.trip_preferences set updated_by = p_into where updated_by = p_from;
  update public.plan_proposals set created_by = p_into where created_by = p_from;

  -- Participants stay in member order, with the double entry removed. participants has no foreign
  -- key, so a left join keeps any id without a member row rather than silently dropping a share.
  update public.expenses e set participants = (
      select array_agg(p.id order by m.created_at, m.id, p.id)
      from (select distinct unnest(array_replace(e.participants, p_from, p_into)) as id) p
      left join public.members m on m.id = p.id)
    where p_from = any (e.participants);
  update public.bookings set responsible_id = p_into where responsible_id = p_from;
  update public.bookings set created_by = p_into where created_by = p_from;
  update public.expenses set paid_by = p_into where paid_by = p_from;
  update public.expenses set created_by = p_into where created_by = p_from;

  -- A payment between the two entries is now a payment to yourself.
  delete from public.settlements
    where (from_member = p_from and to_member = p_into) or (from_member = p_into and to_member = p_from);
  update public.settlements set from_member = p_into where from_member = p_from;
  update public.settlements set to_member = p_into where to_member = p_from;
  update public.settlements set created_by = p_into where created_by = p_from;

  update public.members set role = 'organizer'
    where id = p_into and exists (select 1 from public.members where id = p_from and role = 'organizer');
  delete from public.members where id = p_from;
  update public.members set left_at = v_left where id = p_into;
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.bookings;
  end if;
end $$;
