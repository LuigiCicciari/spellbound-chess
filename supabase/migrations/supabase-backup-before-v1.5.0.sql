-- Spellbound Chess: copy of the database taken right before supabase-update-v1.5.0.sql.
-- The project is on the Free plan, which has no scheduled backups, so this is the backup. Run it first, in the SQL
-- editor. It only adds a schema called backup_v141 (not reachable from the game) and changes nothing else.
-- For an off-site copy as well, export each table from the Table Editor (… → Export to CSV) after running this.
--
-- To restore one table later (example):  truncate public.players cascade; insert into public.players select * from backup_v141.players;
-- To restore one function's old code:     select def from backup_v141.functions where name = 'submit_game';  (then run that text)
-- Drop it once v1.5.0 has been stable for a month:  drop schema backup_v141 cascade;

begin;
create schema if not exists backup_v141;
revoke all on schema backup_v141 from public, anon, authenticated;

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' order by tablename loop
    execute format('drop table if exists backup_v141.%I', t);
    execute format('create table backup_v141.%I as table public.%I', t, t);
    execute format('revoke all on backup_v141.%I from public, anon, authenticated', t);
  end loop;
end $$;

drop table if exists backup_v141.functions;
create table backup_v141.functions as
  select p.proname as name, p.oid::regprocedure::text as signature, pg_get_functiondef(p.oid) as def, p.proacl::text as acl, now() as taken_at
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f';
revoke all on backup_v141.functions from public, anon, authenticated;
commit;

-- what was copied (compare the row counts with the Table Editor)
select c.relname as copied_table, c.reltuples::bigint as approx_rows
  from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'backup_v141' and c.relkind = 'r' order by 1;
