-- A schema-scoped revoke cannot remove PostgreSQL's global implicit default that lets
-- PUBLIC execute any new function. Remove it globally for functions created by postgres,
-- and keep anon out of public-schema defaults explicitly.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
