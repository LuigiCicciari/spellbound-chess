\set ON_ERROR_STOP 1
set role anon;
do $$
declare pid uuid := gen_random_uuid(); sec text := md5(random()::text) || md5(random()::text); ok int := 0; busy int := 0; i int; r json; dup text;
begin
  for i in 1..25 loop
    begin
      perform public.rewards_sync(pid, sec, 'lim' || substr(md5(pid::text), 1, 8), 800, null, '{"runes": 5, "earned": 5}'::jsonb, 'txn-' || lpad(i::text, 6, '0'), 'UTC');
      ok := ok + 1;
    exception when others then if sqlerrm like 'busy%' then busy := busy + 1; else raise; end if; end;
  end loop;
  -- a retry of a save that already landed is answered from the ledger, even while the limit is hit
  r := public.rewards_sync(pid, sec, null, 800, null, '{"runes": 5, "earned": 5}'::jsonb, 'txn-000001', 'UTC');
  dup := r->>'duplicate';
  raise notice 'R1 per-player minute limit: % saved, % busy (want 20 and 5); retry of txn 1 duplicate=% (want true); runes=% (want 100)', ok, busy, dup, r->>'runes';
end $$;
do $$
declare ok int := 0; busy int := 0; i int;
begin
  for i in 1..40 loop
    begin
      perform public.rewards_sync(gen_random_uuid(), md5(random()::text) || md5(random()::text), 'np' || substr(md5(random()::text), 1, 10), 800, null, null, 'init-' || substr(md5(random()::text), 1, 10), 'UTC');
      ok := ok + 1;
    exception when others then if sqlerrm like '%busy%' then busy := busy + 1; else raise; end if; end;
  end loop;
  raise notice 'P1 new players per minute: % created, % busy (want 29 or 30 created incl. R1 player, rest busy)', ok, busy;
end $$;
do $$
declare i int; before int; after int;
begin
  select count(*) into before from public.deleted_players;
  for i in 1..260 loop perform public.delete_player(gen_random_uuid(), null, null); end loop;
  reset role;
  select count(*) into after from public.deleted_players;
  raise notice 'D1 unknown-id tombstones: % written for 260 calls, no errors (want 200 minus any written this hour)', after - before;
end $$;
reset role;
update public.reward_config set value = 1 where key = 'alert_new_players_day';
select public.health_watch()::text as m1;
select public.health_watch()::text as m2;
select count(*) as health_notes from public.feedback where client_id like 'health-%new_players_day';
