-- Fails if any table or function in `public` is open to the public roles, now or by default later.
-- Run: supabase db query --remote -f supabase/tests/access.sql
do $$
declare
  problems text;
begin
  select string_agg(problem, E'\n') into problems from (
    select 'row level security is off: ' || c.relname as problem
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity
    union all
    select 'has a policy: ' || tablename || '.' || policyname from pg_policies where schemaname = 'public'
    union all
    select r.rolname || ' has rights on ' || c.relname
      from pg_class c cross join pg_roles r
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') and r.rolname in ('anon', 'authenticated')
        and has_table_privilege(r.oid, c.oid, 'select, insert, update, delete, truncate, references, trigger')
    union all
    select r.rolname || ' can run ' || p.proname
      from pg_proc p cross join pg_roles r
      where p.pronamespace = 'public'::regnamespace and r.rolname in ('anon', 'authenticated')
        and has_function_privilege(r.oid, p.oid, 'execute')
    union all
    select 'no fixed search_path: ' || p.proname
      from pg_proc p where p.pronamespace = 'public'::regnamespace
        and not coalesce(p.proconfig @> array['search_path=""'], false)
    union all
    -- Tables and functions that this role adds later. Without a row here, Postgres lets everyone run new functions.
    select 'new functions would be open to everyone'
      where not exists (select from pg_default_acl d
        where d.defaclrole = current_user::regrole and d.defaclnamespace = 0 and d.defaclobjtype = 'f'
          and not exists (select from aclexplode(d.defaclacl) a where a.grantee = 0))
    union all
    select 'new objects would be open to ' || a.grantee::regrole
      from pg_default_acl d cross join aclexplode(d.defaclacl) a
      where d.defaclrole = current_user::regrole and d.defaclnamespace = 'public'::regnamespace
        and a.grantee in ('anon'::regrole, 'authenticated'::regrole)
  ) found;
  if problems is not null then
    raise exception E'the database is open:\n%', problems;
  end if;
end $$;
select 'closed to anon and authenticated' as access;
