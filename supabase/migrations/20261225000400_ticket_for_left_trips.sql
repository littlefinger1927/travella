-- A guest cannot see the trips they have left (row level security), so the app cannot tell whether
-- there is anything to move. The ticket function can: it answers with no ticket only when the guest
-- has no member row at all. Left rows must move too, or they stay under a guest nobody can sign in as,
-- still showing a name and out of reach of "Delete my data".
create or replace function public.create_guest_transfer() returns text
language plpgsql security definer set search_path = public as $$
declare v_secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from auth.users where id = auth.uid() and is_anonymous) then
    raise exception 'only a guest can do this';
  end if;
  if not exists (select 1 from public.members where user_id = auth.uid()) then
    return null;
  end if;
  insert into public.guest_transfers (guest_user_id, secret_hash, expires_at)
    values (auth.uid(), encode(sha256(convert_to(v_secret, 'UTF8')), 'hex'), now() + interval '1 hour')
    on conflict (guest_user_id) do update
      set secret_hash = excluded.secret_hash, expires_at = excluded.expires_at;
  return v_secret;
end $$;
