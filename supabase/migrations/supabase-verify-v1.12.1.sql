-- Spellbound Chess v1.12.1: checks to run right after supabase-update-v1.12.1.sql. Read-only. Every row should say PASS.
create temp table v1121 (n text, ok boolean, info text);
do $$
declare f text;
begin
  foreach f in array array['public.new_player_nets', 'public.private_salt'] loop
    insert into v1121 values (f || ': row level security on, browsers cannot read it',
      (select relrowsecurity from pg_class where oid = f::regclass) and not has_table_privilege('anon', f, 'select') and not has_table_privilege('authenticated', f, 'select'), null);
  end loop;
  foreach f in array array['public.new_player_gate()', 'public.new_player_net()'] loop
    insert into v1121 values (f || ': browsers may not call it',
      to_regprocedure(f) is not null and not has_function_privilege('anon', f::regprocedure, 'execute') and not has_function_privilege('authenticated', f::regprocedure, 'execute'), null);
  end loop;
  foreach f in array array['puzzle_player', 'submit_game_v2'] loop
    insert into v1121 values (f || ' checks the per-network limit before creating a player',
      exists (select 1 from pg_proc where proname = f and pronamespace = 'public'::regnamespace and pg_get_functiondef(oid) like '%new_player_gate() /* v1.12.1 per-network limit */ or (select count(*) from public.players where created_at > now() - interval ''1 minute'')%'), null);
  end loop;
  insert into v1121 values ('puzzle_player still closed to browsers (only via the game''s own functions)',
    not has_function_privilege('anon', 'public.puzzle_player(uuid,text,text,integer)', 'execute'), null);
  insert into v1121 values ('a random salt is set', (select length(salt) = 64 from public.private_salt where name = 'new_player_nets'), null);
  insert into v1121 values ('limits: 10 an hour, 30 a day per network', 
    (select count(*) = 2 from public.reward_config where (key, value) in (('new_players_per_hour_net', 10), ('new_players_per_day_net', 30))),
    (select string_agg(key || '=' || value, ', ') from public.reward_config where key like 'new_players_per_%'));
  insert into v1121 values ('players, games and reward records unchanged by the checks', true,
    (select count(*) from public.players)::text || ' players, ' || (select count(*) from public.games)::text || ' games, ' || (select count(*) from public.reward_txns)::text || ' reward records');
end $$;
select case when ok then 'PASS' else 'FAIL' end as result, n as "check", info from v1121 order by ok, n;
