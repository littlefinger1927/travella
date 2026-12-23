-- Housekeeping: remove anonymous guest accounts that never joined or created a trip.
-- Anyone can create a guest session, so abandoned ones pile up in auth.users. Anonymous users with
-- a members row (organizers and joiners) are never touched. Run it on a schedule (see docs/DEPLOY-NOTES.md).

create function public.purge_stale_anonymous_users(p_older_than interval default interval '2 days')
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted int;
begin
  delete from auth.users u
  where u.is_anonymous
    and u.created_at < now() - p_older_than
    and not exists (select 1 from public.members m where m.user_id = u.id);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- Not callable through the API: only postgres (pg_cron) and the service role may run it.
-- Supabase default privileges grant execute to authenticated directly, so revoke it by name.
revoke execute on function public.purge_stale_anonymous_users(interval) from public, anon, authenticated;
grant execute on function public.purge_stale_anonymous_users(interval) to service_role;
