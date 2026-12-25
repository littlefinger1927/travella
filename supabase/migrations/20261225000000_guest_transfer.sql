-- supabase/migrations/20261225000000_guest_transfer.sql
-- Moving a guest's trips into an account. The guest takes a one-time secret, signs in to the account,
-- and the account claims it. Possession of the secret is the proof that both sides are this browser.

create table public.guest_transfers (
  guest_user_id uuid primary key references auth.users(id) on delete cascade,
  secret_hash text not null unique,
  expires_at timestamptz not null
);
alter table public.guest_transfers enable row level security;
revoke all on public.guest_transfers from anon, authenticated;

create function public.create_guest_transfer() returns text
language plpgsql security definer set search_path = public as $$
declare v_secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from auth.users where id = auth.uid() and is_anonymous) then
    raise exception 'only a guest can do this';
  end if;
  insert into public.guest_transfers (guest_user_id, secret_hash, expires_at)
    values (auth.uid(), encode(sha256(convert_to(v_secret, 'UTF8')), 'hex'), now() + interval '1 hour')
    on conflict (guest_user_id) do update
      set secret_hash = excluded.secret_hash, expires_at = excluded.expires_at;
  return v_secret;
end $$;

-- Internal: fold one member row of a trip into another. The surviving row keeps its name; where both
-- have a vote, a free day or a spending limit, the survivor's wins.
create function public.merge_member(p_from uuid, p_into uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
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
end $$;

create function public.claim_guest_transfer(p_secret text) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_guest uuid;
  g public.members;
  v_mine uuid;
  v_moved int := 0;
begin
  if not exists (select 1 from auth.users where id = v_uid and not is_anonymous) then
    raise exception 'sign in to your account first';
  end if;
  delete from public.guest_transfers
    where secret_hash = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex') and expires_at > now()
    returning guest_user_id into v_guest;
  -- The row lock holds until the guest is deleted: the guest cannot become an account or join
  -- another trip (the foreign key check waits) in between.
  perform 1 from auth.users where id = v_guest and is_anonymous for update;
  if not found then raise exception 'this transfer has expired'; end if;
  -- Block other writers on these trips while rows move.
  perform 1 from public.trips
    where id in (select trip_id from public.members where user_id = v_guest) order by id for update;
  for g in select * from public.members where user_id = v_guest order by trip_id loop
    select id into v_mine from public.members where trip_id = g.trip_id and user_id = v_uid;
    if v_mine is null then
      update public.members set user_id = v_uid where id = g.id;
    else
      perform public.merge_member(g.id, v_mine);
    end if;
    -- Before the guest user goes: trips.organizer_id cascades on delete.
    update public.trips set organizer_id = v_uid where id = g.trip_id and organizer_id = v_guest;
    v_moved := v_moved + 1;
  end loop;
  delete from auth.users where id = v_guest;
  return v_moved;
end $$;

revoke execute on function public.merge_member(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.create_guest_transfer(), public.claim_guest_transfer(text) from public, anon;
grant execute on function public.create_guest_transfer(), public.claim_guest_transfer(text) to authenticated;
