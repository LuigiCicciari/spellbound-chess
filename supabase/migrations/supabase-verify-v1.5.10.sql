-- Spellbound Chess v1.5.10: checks to run right after supabase-update-v1.5.10.sql. Read-only. Every row should say PASS.

create temp table v1510 (n text, ok boolean, info text);

do $$
declare sg text := 'public.submit_game_v2(uuid,text,text,integer,text,text,text,integer,text,integer,text,text,uuid)';
        pf text := 'public.puzzle_finish_v2(uuid,text,integer,boolean,integer,integer)';
        gt text := 'public.game_ticket(uuid,text,integer,text)';
        f text; src text;
begin
  -- only the Edge Functions (service role) may run the new functions
  foreach f in array array[sg, pf, gt] loop
    insert into v1510 values (f || ': browsers may not, the server may',
      not has_function_privilege('anon', f::regprocedure, 'execute')
      and not has_function_privilege('authenticated', f::regprocedure, 'execute')
      and has_function_privilege('service_role', f::regprocedure, 'execute'), null);
  end loop;
  -- standing checks from earlier releases
  insert into v1510 values ('submit_game (old) still closed to browsers',
    not has_function_privilege('anon', 'public.submit_game(uuid,text,text,integer,text,text,text,integer,text,integer,text,text)'::regprocedure, 'execute'), null);
  insert into v1510 values ('puzzle_finish (old) still closed to browsers',
    not has_function_privilege('anon', 'public.puzzle_finish(uuid,text,integer,boolean,integer)'::regprocedure, 'execute'), null);
  -- tickets are private
  insert into v1510 values ('game_tickets: browsers cannot read or write it',
    not has_table_privilege('anon', 'public.game_tickets', 'select') and not has_table_privilege('anon', 'public.game_tickets', 'insert')
    and not has_table_privilege('authenticated', 'public.game_tickets', 'select'), null);
  insert into v1510 values ('game_tickets has row level security on',
    (select relrowsecurity from pg_class where oid = 'public.game_tickets'::regclass), null);
  -- the boards can see the new columns
  insert into v1510 values ('browsers can read games.counted (Levels board filter)',
    has_column_privilege('anon', 'public.games', 'counted', 'select'), null);
  insert into v1510 values ('every existing game still counts',
    not exists (select 1 from public.games where counted is not true and created_at < now() - interval '10 minutes'),
    (select count(*)::text from public.games));
  insert into v1510 values ('every existing puzzle solve is still ranked',
    not exists (select 1 from public.puzzle_results where ranked is not true and finished_at < now() - interval '10 minutes'), null);
  -- the rules are in the new save function
  select pg_get_functiondef(sg::regprocedure) into src;
  insert into v1510 values ('submit_game_v2 checks the ticket, the time, plausibility and the daily cap',
    position('bad_ticket' in src) > 0 and position('too_fast' in src) > 0 and position('implausible' in src) > 0
    and position('rating_gain_per_day' in src) > 0 and position('new_players_per_min' in src) > 0, null);
  insert into v1510 values ('puzzle_board ranks only ranked solves',
    position('ranked' in pg_get_viewdef('public.puzzle_board'::regclass)) > 0, null);
  insert into v1510 values ('today_board counts only counted games',
    position('counted' in pg_get_viewdef('public.today_board'::regclass)) > 0, null);
  insert into v1510 values ('all eight new settings present',
    (select count(*) from public.reward_config where key in ('rating_gain_per_day', 'win_min_seconds', 'win_ms_per_ply',
      'implausible_gap', 'tickets_per_hour_player', 'tickets_per_hour_site', 'puzzle_floor_ms', 'puzzle_floor_per_move_ms')) = 8, null);
  -- rune colours
  insert into v1510 values ('three rune colour pairs in the shop',
    (select count(*) from public.reward_items where kind = 'rune' and active) = 3, null);
  insert into v1510 values ('rune colour choice syncs (rewards_merge_extra keeps eq.rune)',
    (public.rewards_merge_extra('{}'::jsonb, '{"eq": {"stone": "stone-classic", "board": "board-classic", "rune": "rune-frost", "t": 1}}'::jsonb)
      -> 'eq' ->> 'rune') = 'rune-frost', null);
  insert into v1510 values ('stone and board choices still sync',
    (public.rewards_merge_extra('{}'::jsonb, '{"eq": {"stone": "stone-jade", "board": "board-moss", "t": 1}}'::jsonb)
      -> 'eq' ->> 'stone') = 'stone-jade', null);
  -- nothing was lost
  insert into v1510 values ('reward ledger rows (compare with the count before)', true, (select count(*)::text from public.reward_txns));
  insert into v1510 values ('players (compare with the count before)', true, (select count(*)::text from public.players));
  insert into v1510 values ('games (compare with the count before)', true, (select count(*)::text from public.games));
end $$;

select case when ok then 'PASS' else 'FAIL' end as result, n as check, info from v1510 order by ok, n;
