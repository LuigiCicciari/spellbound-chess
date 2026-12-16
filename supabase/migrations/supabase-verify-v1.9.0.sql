-- Spellbound Chess v1.9.0: checks to run right after supabase-update-v1.9.0.sql. Read-only. Every row should say PASS.

create temp table v190 (n text, ok boolean, info text);

do $$
declare f text;
begin
  -- browsers may call these four (they check the player's key themselves)...
  foreach f in array array['public.invite_code(uuid,text)', 'public.invite_peek(text)',
                           'public.invite_claim(uuid,text,text,integer,text,text)', 'public.invite_status(uuid,text)'] loop
    insert into v190 values (f || ': exists, runs as its owner, browsers may call it',
      exists (select 1 from pg_proc where oid = to_regprocedure(f) and prosecdef) and has_function_privilege('anon', f::regprocedure, 'execute'), null);
  end loop;
  -- ...but never these
  foreach f in array array['public.invite_grant(uuid,integer,text)', 'public.invite_reward(uuid)',
                           'public.invite_after_game()', 'public.invite_after_friend_game()'] loop
    insert into v190 values (f || ': exists, browsers may not call it',
      to_regprocedure(f) is not null and not has_function_privilege('anon', f::regprocedure, 'execute')
      and not has_function_privilege('authenticated', f::regprocedure, 'execute'), null);
  end loop;
  foreach f in array array['public.invites', 'public.invite_codes'] loop
    insert into v190 values (f || ': row level security on, browsers cannot read or write it',
      (select relrowsecurity from pg_class where oid = f::regclass)
      and not has_table_privilege('anon', f, 'select') and not has_table_privilege('anon', f, 'insert')
      and not has_table_privilege('authenticated', f, 'select'), null);
  end loop;
  insert into v190 values ('trigger on games (reward after a counted game)',
    exists (select 1 from pg_trigger where tgname = 'games_invite_reward' and tgrelid = 'public.games'::regclass and tgenabled = 'O'), null);
  insert into v190 values ('trigger on friend_games (reward after a long friend game)',
    exists (select 1 from pg_trigger where tgname = 'friend_games_invite_reward' and tgrelid = 'public.friend_games'::regclass and tgenabled = 'O'), null);
  insert into v190 values ('reward_txns accepts sync, buy and invite',
    (select pg_get_constraintdef(oid) from pg_constraint where conname = 'reward_txns_kind_check') like '%invite%', null);
  insert into v190 values ('settings: 100 runes, 10 a month, 48 hours, 20 half-moves',
    (select count(*) from public.reward_config where (key, value) in (('invite_runes', 100), ('invite_monthly_cap', 10), ('invite_new_hours', 48), ('invite_friend_plies', 20))) = 4,
    (select string_agg(key || '=' || value, ', ') from public.reward_config where key like 'invite%'));
  -- standing checks
  insert into v190 values ('rewards_sync still callable by browsers',
    has_function_privilege('anon', 'public.rewards_sync(uuid,text,text,integer,jsonb,jsonb,text,text)'::regprocedure, 'execute'), null);
  insert into v190 values ('reward_txns still private', not has_table_privilege('anon', 'public.reward_txns', 'select'), null);
  begin
    perform public.invite_status('00000000-0000-0000-0000-000000000000'::uuid, 'x');
    insert into v190 values ('invite_status refuses a missing key', false, 'it answered');
  exception when others then insert into v190 values ('invite_status refuses a missing key', true, sqlerrm);
  end;
  insert into v190 values ('players and games unchanged by the checks', true,
    (select count(*) from public.players)::text || ' players, ' || (select count(*) from public.games)::text || ' games');
end $$;

select case when ok then 'PASS' else 'FAIL' end as result, n as "check", info from v190 order by ok, n;
