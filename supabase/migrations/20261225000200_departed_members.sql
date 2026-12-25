-- supabase/migrations/20261225000200_departed_members.sql
-- Someone who leaves keeps their member row, so shared history stays correct. left_at ends their access.

alter table public.members add column left_at timestamptz;
alter table public.members alter column user_id drop not null;
alter table public.members drop constraint members_user_id_fkey;
alter table public.members add constraint members_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete set null;

-- Internal: a departed person's choices stop counting. Callers hold the trip lock, except the
-- user-deletion trigger below.
create function public.clear_member_choices(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.date_availability where member_id = p_member;
  delete from public.date_option_votes where member_id = p_member;
  delete from public.proposal_votes where member_id = p_member;
  delete from public.plan_proposal_votes where member_id = p_member;
  delete from public.member_spend_limits where member_id = p_member;
end $$;

-- Also covers a user deleted outside the app, where no function of ours runs.
create function public.mark_member_without_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.user_id is not null and new.user_id is null then
    new.left_at := coalesce(new.left_at, now());
    perform public.clear_member_choices(old.id);
  end if;
  return new;
end $$;
create trigger members_without_user before update of user_id on public.members
  for each row execute function public.mark_member_without_user();

create or replace function public.is_trip_member(p_trip uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.members where trip_id = p_trip and user_id = auth.uid() and left_at is null
  );
$$;

create or replace function public.is_trip_organizer(p_trip uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.members
    where trip_id = p_trip and user_id = auth.uid() and role = 'organizer' and left_at is null
  );
$$;

create or replace function public.member_of(p_trip uuid) returns uuid
language plpgsql security definer stable set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.members where trip_id = p_trip and user_id = auth.uid() and left_at is null;
  if v_id is null then raise exception 'not a member of this trip'; end if;
  return v_id;
end $$;

-- The one access rule that looks at members directly rather than through the helpers above.
alter policy member_spend_limits_select_own on public.member_spend_limits using (
  exists (
    select 1 from public.members m
    where m.id = member_spend_limits.member_id
      and m.trip_id = member_spend_limits.trip_id
      and m.user_id = auth.uid()
      and m.left_at is null
  )
);

create or replace function public.join_trip(p_code text, p_display_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_trip_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  -- Locked before the member row is written, as every writer of member rows does: rejoining updates
  -- an existing row, which would otherwise not wait for a leave, merge or deletion in progress.
  select id into v_trip_id from public.trips
    where invite_code = p_code and status not in ('completed', 'cancelled')
    for update;
  if v_trip_id is null then raise exception 'invalid invite code'; end if;
  insert into public.members (trip_id, user_id, display_name)
    values (v_trip_id, auth.uid(), btrim(p_display_name))
    on conflict (trip_id, user_id) do update set display_name = excluded.display_name, left_at = null;
  return v_trip_id;
end $$;

-- A vote, free day or limit for someone who has left is refused. The write functions hold the trip
-- lock by the time this runs, so it sees a departure that committed just before.
create function public.refuse_departed_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.members where id = new.member_id and left_at is not null) then
    raise exception 'not a member of this trip';
  end if;
  return new;
end $$;

create trigger refuse_departed before insert or update on public.date_availability
  for each row execute function public.refuse_departed_member();
create trigger refuse_departed before insert or update on public.date_option_votes
  for each row execute function public.refuse_departed_member();
create trigger refuse_departed before insert or update on public.proposal_votes
  for each row execute function public.refuse_departed_member();
create trigger refuse_departed before insert or update on public.plan_proposal_votes
  for each row execute function public.refuse_departed_member();
create trigger refuse_departed before insert or update on public.member_spend_limits
  for each row execute function public.refuse_departed_member();

-- Someone already on an expense stays on it; nobody who has left is added to one.
create function public.refuse_departed_split() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_before uuid[] := '{}';
begin
  if tg_op = 'UPDATE' then v_before := old.participants; end if;
  if exists (
    select 1 from public.members
    where id = any (new.participants) and not (id = any (v_before)) and left_at is not null
  ) then
    raise exception 'someone in this split has left the trip' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger refuse_departed before insert or update of participants on public.expenses
  for each row execute function public.refuse_departed_split();

revoke execute on function
  public.clear_member_choices(uuid), public.mark_member_without_user(), public.refuse_departed_member(), public.refuse_departed_split()
from public, anon, authenticated;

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
