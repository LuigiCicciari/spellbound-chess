-- Spellbound Chess v1.12.1 rollback: takes the per-network limit out again (the site-wide brake stays as before).
do $$
declare f text; src text;
  patched text := E'if public.new_player_gate() /* v1.12.1 per-network limit */ or (select count(*)';
  original text := E'if (select count(*)';
begin
  foreach f in array array['puzzle_player', 'submit_game_v2'] loop
    select pg_get_functiondef(p.oid) into src from pg_proc p where p.proname = f and p.pronamespace = 'public'::regnamespace;
    if src is not null and position(patched in src) > 0 then execute replace(src, patched, original); end if;
  end loop;
end $$;
drop function if exists public.new_player_gate();
drop function if exists public.new_player_net();
drop table if exists public.new_player_nets;
drop table if exists public.private_salt;
delete from public.reward_config where key in ('new_players_per_hour_net', 'new_players_per_day_net');
