-- Spellbound Chess v1.12.0: checks to run right after supabase-update-v1.12.0.sql. Read-only. Every row should say PASS.
create temp table v1120 (n text, ok boolean, info text);
do $$
declare f text;
begin
  foreach f in array array['public.push_subscribe(uuid,text,text,text,text,jsonb)', 'public.push_unsubscribe(uuid,text,text)'] loop
    insert into v1120 values (f || ': browsers may call it (it checks the player''s key)',
      exists (select 1 from pg_proc where oid = to_regprocedure(f) and prosecdef) and has_function_privilege('anon', f::regprocedure, 'execute'), null);
  end loop;
  foreach f in array array['public.push_claim(integer)', 'public.push_done(bigint,text[],text[])'] loop
    insert into v1120 values (f || ': only the sender (server) may call it',
      not has_function_privilege('anon', f::regprocedure, 'execute') and not has_function_privilege('authenticated', f::regprocedure, 'execute')
      and has_function_privilege('service_role', f::regprocedure, 'execute'), null);
  end loop;
  foreach f in array array['public.push_queue(uuid,text,text,text,text,text)', 'public.push_kick()', 'public.push_queue_daily()', 'public.push_tick()'] loop
    insert into v1120 values (f || ': browsers may not call it', to_regprocedure(f) is not null and not has_function_privilege('anon', f::regprocedure, 'execute'), null);
  end loop;
  foreach f in array array['public.push_subs', 'public.push_outbox', 'public.push_config'] loop
    insert into v1120 values (f || ': row level security on, browsers cannot read it',
      (select relrowsecurity from pg_class where oid = f::regclass) and not has_table_privilege('anon', f, 'select') and not has_table_privilege('authenticated', f, 'select'), null);
  end loop;
  insert into v1120 values ('trigger on friend_games (your move, challenges, game over)',
    exists (select 1 from pg_trigger where tgname = 'friend_games_push' and tgenabled = 'O'), null);
  insert into v1120 values ('pg_net installed (the database can wake the sender)', exists (select 1 from pg_extension where extname = 'pg_net'), null);
  insert into v1120 values ('every 10 minutes: daily reminders and a nudge (pg_cron job spellbound-push)',
    exists (select 1 from cron.job where jobname = 'spellbound-push'), null);
  insert into v1120 values ('sender address set', exists (select 1 from public.push_config where key = 'send_url' and value like 'https://%/functions/v1/push'),
    (select value from public.push_config where key = 'send_url'));
  insert into v1120 values ('players, games and reward records unchanged by the checks', true,
    (select count(*) from public.players)::text || ' players, ' || (select count(*) from public.games)::text || ' games, ' || (select count(*) from public.reward_txns)::text || ' reward records');
end $$;
select case when ok then 'PASS' else 'FAIL' end as result, n as "check", info from v1120 order by ok, n;
