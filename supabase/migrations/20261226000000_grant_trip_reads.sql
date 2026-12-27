-- Trips and members were readable only because the local stack grants SELECT on new tables by default.
-- A hosted project with that switched off grants nothing, so the trip page could not load there.
-- Row level security still decides which rows each person sees.
grant select on public.trips, public.members to authenticated;
revoke select on public.trips, public.members from anon;
