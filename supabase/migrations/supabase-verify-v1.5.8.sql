-- Spellbound Chess v1.5.8: checks to run right after supabase-update-v1.5.8.sql. Read-only except one health_watch()
-- run (which only adds an inbox note if a threshold is already crossed). Every row should say PASS.

create temp table v158 (n text, ok boolean, info text);

do $$
declare f text; src text;
begin
  -- who may run what
  foreach f in array array['puzzle_player(uuid,text,text,integer)', 'health_watch()', 'cfg(text,integer)'] loop
    insert into v158 values ('function ' || f || ': browsers may not',
      not has_function_privilege('anon', ('public.' || f)::regprocedure, 'execute')
      and not has_function_privilege('authenticated', ('public.' || f)::regprocedure, 'execute'), null);
  end loop;
  insert into v158 values ('function delete_player: browsers may (unchanged)',
    has_function_privilege('anon', 'public.delete_player(uuid,text,text)'::regprocedure, 'execute'), null);
  insert into v158 values ('function rewards_sync: browsers may (unchanged)',
    has_function_privilege('anon', 'public.rewards_sync(uuid,text,text,integer,jsonb,jsonb,text,text)'::regprocedure, 'execute'), null);
  -- the game-saving checks can't be bypassed (review finding H2, checked live on 13 Dec 2026; kept as a standing check)
  insert into v158 values ('function submit_game: browsers may not (only the Edge Function)',
    not has_function_privilege('anon', 'public.submit_game(uuid,text,text,integer,text,text,text,integer,text,integer,text,text)'::regprocedure, 'execute')
    and not has_function_privilege('authenticated', 'public.submit_game(uuid,text,text,integer,text,text,text,integer,text,integer,text,text)'::regprocedure, 'execute'), null);
  insert into v158 values ('function puzzle_start/puzzle_finish: browsers may not',
    not has_function_privilege('anon', 'public.puzzle_finish(uuid,text,integer,boolean,integer)'::regprocedure, 'execute')
    and not has_function_privilege('anon', 'public.puzzle_start(uuid,text,text,integer,integer,text)'::regprocedure, 'execute'), null);
  -- the limits are in place, and the duplicate check still comes first
  select pg_get_functiondef('public.rewards_sync(uuid,text,text,integer,jsonb,jsonb,text,text)'::regprocedure) into src;
  insert into v158 values ('rewards_sync has the v1.5.8 limits', position('v1.5.8: limits against scripted spam' in src) > 0, null);
  insert into v158 values ('rewards_sync answers a retried save before any limit',
    position('"duplicate": true' in src) > 0 and position('"duplicate": true' in src) < position('v1.5.8: limits against scripted spam' in src), null);
  insert into v158 values ('puzzle_player has the new-player brake',
    position('new_players_per_min' in pg_get_functiondef('public.puzzle_player(uuid,text,text,integer)'::regprocedure)) > 0, null);
  insert into v158 values ('delete_player caps tombstones for unknown ids',
    position('unknown_tombstones_per_hour' in pg_get_functiondef('public.delete_player(uuid,text,text)'::regprocedure)) > 0, null);
  insert into v158 values ('all ten settings present',
    (select count(*) from public.reward_config where key in ('new_players_per_min', 'new_players_per_day', 'sync_per_min_player',
      'sync_per_day_player', 'sync_per_hour_site', 'unknown_tombstones_per_hour', 'alert_db_mb', 'alert_new_players_day',
      'alert_syncs_day', 'alert_feedback_day')) = 10, null);
  -- the reward ledger was not pruned and nothing was deleted
  insert into v158 values ('reward ledger rows (compare with the count before)', true, (select count(*)::text from public.reward_txns));
  insert into v158 values ('players (compare with the count before)', true, (select count(*)::text from public.players));
  -- the health watch is scheduled and runs
  insert into v158 values ('health watch scheduled hourly',
    exists (select 1 from cron.job where jobname = 'spellbound-health-watch' and command like '%health_watch%'), null);
  insert into v158 values ('health watch runs', true, public.health_watch()::text);
end $$;

select case when ok then 'PASS' else 'FAIL' end as result, n as "check", info from v158 order by ok, n;
