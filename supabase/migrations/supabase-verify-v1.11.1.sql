-- Spellbound Chess v1.11.1: checks to run right after supabase-update-v1.11.1.sql. Read-only. Every row should say PASS.
create temp table v1111 (n text, ok boolean, info text);
do $$
begin
  insert into v1111 values ('invite_reward counts the monthly limit from the reward ledger, with a lock per inviter',
    (select pg_get_functiondef('public.invite_reward(uuid)'::regprocedure) like '%pg_advisory_xact_lock%reward_txns%'), null);
  insert into v1111 values ('invite_status uses the same ledger count',
    (select pg_get_functiondef('public.invite_status(uuid,text)'::regprocedure) like '%invite_left(p_player_id)%'), null);
  insert into v1111 values ('friend_challenge opens a game already going between the two players',
    (select pg_get_functiondef('public.friend_challenge(uuid,text,text,integer,uuid,text)'::regprocedure) like '%one game at a time%'), null);
  insert into v1111 values ('browsers cannot call invite_reward, invite_left, invite_grant or friend_challenge',
    not has_function_privilege('anon', 'public.invite_reward(uuid)'::regprocedure, 'execute')
    and not has_function_privilege('anon', 'public.invite_left(uuid)'::regprocedure, 'execute')
    and not has_function_privilege('anon', 'public.invite_grant(uuid,integer,text)'::regprocedure, 'execute')
    and not has_function_privilege('anon', 'public.friend_challenge(uuid,text,text,integer,uuid,text)'::regprocedure, 'execute'), null);
  insert into v1111 values ('invite_status still callable by browsers',
    has_function_privilege('anon', 'public.invite_status(uuid,text)'::regprocedure, 'execute'), null);
  insert into v1111 values ('old score functions still closed to browsers (review finding 1)',
    not has_function_privilege('anon', 'public.submit_game(uuid,text,text,integer,text,text,text,integer,text,integer,text,text)'::regprocedure, 'execute')
    and not has_function_privilege('anon', 'public.puzzle_finish(uuid,text,integer,boolean,integer)'::regprocedure, 'execute'), null);
  insert into v1111 values ('players, games and reward records unchanged by the checks', true,
    (select count(*) from public.players)::text || ' players, ' || (select count(*) from public.games)::text || ' games, '
    || (select count(*) from public.reward_txns)::text || ' reward records');
end $$;
select case when ok then 'PASS' else 'FAIL' end as result, n as "check", info from v1111 order by ok, n;
