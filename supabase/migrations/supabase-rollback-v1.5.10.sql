-- Spellbound Chess: undo supabase-update-v1.5.10.sql. Safe to run again. One transaction. Keeps every row.
-- FIRST redeploy the v1.5.9 Edge Functions (submit-game and puzzle from the git tag before v1.5.10): they call the
-- original submit_game and puzzle_finish, which this release never changed.
--   * drops game_ticket, submit_game_v2 and puzzle_finish_v2 (the old functions stay as they were)
--   * the Today and puzzle boards go back to counting every game / every solve
--   * rune colours: the shop items are switched off (active = false), not deleted, so nobody's purchase disappears;
--     rewards_merge_extra goes back to keeping only stone and board choices
-- Kept, harmless: the game_tickets table, games.counted / not_counted_reason, puzzle_results.ranked and the settings.

begin;

drop function if exists public.game_ticket(uuid, text, integer, text);
drop function if exists public.submit_game_v2(uuid, text, text, integer, text, text, text, integer, text, integer, text, text, uuid);
drop function if exists public.puzzle_finish_v2(uuid, text, integer, boolean, integer, integer);

create or replace view public.today_board as
 select g.player_id, p.handle, sum(g.rating_after - g.rating_before) as gain, count(*)::integer as games
   from public.games g join public.players p on p.player_id = g.player_id
  where g.created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc') and not p.hidden
  group by g.player_id, p.handle;

create or replace view public.puzzle_board as
 select r.day, r.player_id, p.handle, r.ms, r.mistakes,
        rank() over (partition by r.day order by (r.mistakes = 0) desc, r.ms) as rank
   from public.puzzle_results r join public.players p on p.player_id = r.player_id
  where r.solved and not p.hidden;

update public.reward_items set active = false where kind = 'rune';

do $$
declare d text; new_line text := $q$jsonb_build_object('stone', left(b->'eq'->>'stone', 24), 'board', left(b->'eq'->>'board', 24), 'rune', left(b->'eq'->>'rune', 24),$q$;
        old_line text := $q$jsonb_build_object('stone', left(b->'eq'->>'stone', 24), 'board', left(b->'eq'->>'board', 24),$q$;
begin
  d := pg_get_functiondef('public.rewards_merge_extra(jsonb, jsonb)'::regprocedure);
  if position(new_line in d) > 0 then execute replace(d, new_line, old_line); end if;
end $$;

commit;
