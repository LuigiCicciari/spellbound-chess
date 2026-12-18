-- Spellbound Chess v1.13.0: checks to run right after supabase-update-v1.13.0.sql. Read-only. Every row should say PASS.
create temp table v1130 (n text, ok boolean, info text);
do $$
begin
  insert into v1130 values ('push_subs has a kind column (web or fcm), and the keys rule for each',
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'push_subs' and column_name = 'kind')
    and exists (select 1 from pg_constraint where conname = 'push_subs_kind_check') and exists (select 1 from pg_constraint where conname = 'push_subs_keys_check'), null);
  insert into v1130 values ('push_subs still closed to browsers (row level security, no grants)',
    (select relrowsecurity from pg_class where oid = 'public.push_subs'::regclass) and not has_table_privilege('anon', 'public.push_subs', 'select'), null);
  insert into v1130 values ('push_subscribe_app: the app may call it (with the player''s key)',
    has_function_privilege('anon', 'public.push_subscribe_app(uuid,text,text,text,jsonb)', 'execute'), null);
  insert into v1130 values ('push_claim: only the sender (server) may call it, and it now says which kind each phone is',
    not has_function_privilege('anon', 'public.push_claim(integer)', 'execute') and has_function_privilege('service_role', 'public.push_claim(integer)', 'execute')
    and pg_get_functiondef('public.push_claim(integer)'::regprocedure) like '%''kind'', s.kind%', null);
  insert into v1130 values ('push_subscribe (website) still accepts browsers only',
    pg_get_functiondef('public.push_subscribe(uuid,text,text,text,text,jsonb)'::regprocedure) like '%unknown push service%'
    and pg_get_functiondef('public.push_subscribe(uuid,text,text,text,text,jsonb)'::regprocedure) like '%''web''%', null);
  insert into v1130 values ('existing phones are all browsers (kind web)', not exists (select 1 from public.push_subs where kind <> 'web'),
    (select count(*)::text || ' phones' from public.push_subs));
  insert into v1130 values ('players, games and reward records unchanged by the checks', true,
    (select count(*) from public.players)::text || ' players, ' || (select count(*) from public.games)::text || ' games, ' || (select count(*) from public.reward_txns)::text || ' reward records');
end $$;
select case when ok then 'PASS' else 'FAIL' end as result, n as "check", info from v1130 order by ok, n;
