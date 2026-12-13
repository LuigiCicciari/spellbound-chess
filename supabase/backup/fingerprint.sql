-- Spellbound Chess backup fingerprint (read-only). Run on the source when backing up and on the restored copy;
-- the two outputs must be identical. One line per table (rows and a hash of every row), function, view, policy,
-- table setting and grant in public, plus the sign-in tables.
\pset format unaligned
\pset tuples_only on
\pset footer off
-- fixed output settings, so the same data always gives the same fingerprint (these are Supabase's defaults)
set timezone = 'UTC';
set extra_float_digits = 0;
select format('select %L || %L || count(*) || %L || md5(coalesce(string_agg(x::text, chr(10) order by x::text), %L)) from %s x',
              'table ' || schemaname || '.' || tablename, ' rows=', ' hash=', '', format('%I.%I', schemaname, tablename))
  from pg_tables where schemaname = 'public' or (schemaname = 'auth' and tablename in ('users', 'identities'))
 order by schemaname, tablename
\gexec
-- grants are compared as effective privileges (who may do what), sorted, so equivalent spellings match
select 'function ' || p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid)) || ' may run: ' ||
       coalesce((select string_agg(g, ',' order by g) from (select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end as g
                   from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a) z), '')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' order by 1;
select 'view ' || viewname || ' ' || md5(definition) from pg_views where schemaname = 'public' order by 1;
select 'relation ' || c.relname || ' kind=' || c.relkind::text || ' rls=' || c.relrowsecurity || ' grants: ' ||
       coalesce((select string_agg(g, ',' order by g) from (select (case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end) || ':' || a.privilege_type as g
                   from aclexplode(coalesce(c.relacl, acldefault(case c.relkind when 'S' then 's'::"char" else 'r'::"char" end, c.relowner))) a) z), '')
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'S') order by 1;
select 'policy ' || tablename || '.' || policyname || ' ' || cmd || ' ' || array_to_string(roles, ',') || ' ' || md5(coalesce(qual, '') || '|' || coalesce(with_check, ''))
  from pg_policies where schemaname = 'public' order by 1;
select 'trigger ' || c.relname || '.' || t.tgname || ' ' || md5(pg_get_triggerdef(t.oid))
  from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal order by 1;
select 'index ' || indexname || ' ' || md5(indexdef) from pg_indexes where schemaname = 'public' order by 1;
select 'constraint ' || conrelid::regclass::text || '.' || conname || ' ' || md5(pg_get_constraintdef(oid))
  from pg_constraint where connamespace = 'public'::regnamespace order by 1;
select 'schema public acl=' || coalesce(nspacl::text, 'default') from pg_namespace where nspname = 'public';
select 'default privileges for ' || pg_get_userbyid(d.defaclrole) || ' on ' || d.defaclobjtype::text || ': ' ||
       coalesce((select string_agg(g, ',' order by g) from (select (case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end) || ':' || a.privilege_type as g
                   from aclexplode(d.defaclacl) a) z), '')
  from pg_default_acl d where d.defaclnamespace = 'public'::regnamespace order by 1;
