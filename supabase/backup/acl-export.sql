-- Spellbound Chess backup: writes SQL that sets every table, view, sequence and function in public back to exactly
-- the grants it has now (read-only; run at backup time, output saved as acl.sql and run last when restoring).
-- Needed because a new Supabase project adds its own default grants to tables created during the restore.
\pset format unaligned
\pset tuples_only on
\pset footer off
select '-- grants as they were at backup time';
select 'SET search_path = public, extensions;';
select format('REVOKE ALL ON %s %s FROM PUBLIC, anon, authenticated, service_role;',
              case c.relkind when 'S' then 'SEQUENCE' else 'TABLE' end, format('%I.%I', 'public', c.relname))
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'S', 'p') order by c.relname;
select format('GRANT %s ON %s %s TO %s;', a.privilege_type, case c.relkind when 'S' then 'SEQUENCE' else 'TABLE' end, format('%I.%I', 'public', c.relname),
              case when a.grantee = 0 then 'PUBLIC' else quote_ident(pg_get_userbyid(a.grantee)) end)
  from pg_class c, aclexplode(coalesce(c.relacl, acldefault(case c.relkind when 'S' then 's'::"char" else 'r'::"char" end, c.relowner))) a
 where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'S', 'p') and a.grantee <> c.relowner
 order by c.relname, a.grantee, a.privilege_type;
select format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated, service_role;', p.proname, pg_get_function_identity_arguments(p.oid))
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' order by 1;
select format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO %s;', p.proname, pg_get_function_identity_arguments(p.oid),
              case when a.grantee = 0 then 'PUBLIC' else quote_ident(pg_get_userbyid(a.grantee)) end)
  from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
 where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and a.grantee <> p.proowner order by 1;
