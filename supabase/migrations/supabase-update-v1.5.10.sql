-- Spellbound Chess v1.5.10: harder-to-fake rated games and puzzle times, and rune colours in the shop.
-- Run once in Supabase -> SQL Editor, after supabase-update-v1.5.8.sql. Safe to run again. One transaction.
-- Rollback: supabase-rollback-v1.5.10.sql. Check: supabase-verify-v1.5.10.sql (every row should say PASS).
-- Then deploy the two Edge Functions from this release (submit-game, puzzle): they call the new *_v2 functions.
--
-- Why: tests/security showed that a made-up but legal checkmate could be sent as a rated win (+60 rating, best win
-- level 7) and that a script could "solve" the daily puzzle in 3.4 s for first place (13 Dec 2026). A browser game
-- can't be made cheat-proof, so these changes make cheating slow and cap what it can win:
--   * game tickets: the server hands out a ticket when a rated game starts (game_ticket). A game saved without a
--     valid, unused ticket for the same player, level and colour is still saved, but "not counted": no rating change,
--     no win on the boards. Old pages and games started offline have no ticket.
--   * a counted win or draw must have taken at least `win_min_seconds` and `win_ms_per_ply` per move since its ticket
--   * a win far above your rating (more than `implausible_gap` below the level's rating) is not counted
--   * rating gained per player per UTC day is capped at `rating_gain_per_day` (net)
--   * puzzle solves faster than `puzzle_floor_ms` (+ `puzzle_floor_per_move_ms` for each extra move) are solved,
--     but not ranked on the puzzle board
-- And: rune colour pairs as a new kind of shop item ('rune'), saved like stone and board styles.
-- The reward ledger is not touched. The old submit_game and puzzle_finish stay as they are (the rollback uses them).

begin;

insert into public.reward_config (key, value) values
  ('rating_gain_per_day', 200), ('win_min_seconds', 15), ('win_ms_per_ply', 500), ('implausible_gap', 800),
  ('tickets_per_hour_player', 60), ('tickets_per_hour_site', 3000),
  ('puzzle_floor_ms', 5000), ('puzzle_floor_per_move_ms', 2000)
on conflict (key) do nothing;

-- ---------- game tickets ----------
create table if not exists public.game_tickets (
  ticket     uuid primary key default gen_random_uuid(),
  player_id  uuid not null,
  level      smallint not null check (level between 1 and 7),
  color      text not null check (color in ('w', 'b')),
  created_at timestamptz not null default now(),
  used_at    timestamptz
);
create index if not exists game_tickets_player on public.game_tickets (player_id, created_at);
create index if not exists game_tickets_created on public.game_tickets (created_at);
alter table public.game_tickets enable row level security;
revoke all on public.game_tickets from public, anon, authenticated;

alter table public.games add column if not exists counted boolean not null default true;
alter table public.games add column if not exists not_counted_reason text;

create or replace function public.game_ticket(p_player_id uuid, p_secret text, p_level integer, p_color text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare t uuid;
begin
  if p_player_id is null then raise exception 'missing player'; end if;
  if p_level not between 1 and 7 then raise exception 'bad level'; end if;
  if p_color not in ('w', 'b') then raise exception 'bad colour'; end if;
  -- a player already on the server must prove it's them (someone else can't use up your tickets)
  if exists (select 1 from public.players where player_id = p_player_id)
     and not exists (select 1 from public.players where player_id = p_player_id and secret_hash is null)
     and not public.player_key_ok(p_player_id, p_secret) then
    raise exception 'this player belongs to another browser';
  end if;
  if (select count(*) from public.game_tickets where player_id = p_player_id and created_at > now() - interval '1 hour')
       >= public.cfg('tickets_per_hour_player', 60)
     or (select count(*) from public.game_tickets where created_at > now() - interval '1 hour')
       >= public.cfg('tickets_per_hour_site', 3000) then
    raise exception 'busy, try again in a moment';
  end if;
  delete from public.game_tickets where created_at < now() - interval '8 days';
  insert into public.game_tickets (player_id, level, color) values (p_player_id, p_level, p_color) returning ticket into t;
  return json_build_object('ticket', t);
end $$;
revoke all on function public.game_ticket(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.game_ticket(uuid, text, integer, text) to service_role;

-- ---------- submit_game_v2: submit_game (v1.0) + new-player brake + ticket, time, plausibility and daily cap ----------
create or replace function public.submit_game_v2(p_player_id uuid, p_secret text, p_handle text, p_level integer,
  p_player_color text, p_result text, p_termination text, p_ply_count integer, p_pgn text, p_start_rating integer,
  p_clock text, p_app_version text, p_ticket uuid)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare p record; t record; hash text; r_before real; r_after real; e real; s real; recent integer;
        v_counted boolean := true; v_why text := null; secs double precision; gain_today real; allowed real;
begin
  if public.bad_handle(p_handle) then raise exception 'please pick a different name'; end if;
  if p_secret is null or length(p_secret) < 24 then raise exception 'missing player secret'; end if;
  hash := encode(digest(p_secret, 'sha256'), 'hex');
  -- sanity checks the database can do without knowing chess
  if p_level not between 1 and 7 then raise exception 'bad level'; end if;
  if p_ply_count < 2 then raise exception 'game too short to rate'; end if;
  if p_termination = 'draw_agreed' and p_ply_count < 40 then raise exception 'draws need 20 moves'; end if;
  if p_termination = 'checkmate' and p_ply_count < 4 then raise exception 'impossible checkmate'; end if;
  -- the result has to fit the way the game ended
  if p_result not in ('W', 'D', 'L') then raise exception 'bad result'; end if;
  if p_termination = 'resign' and p_result <> 'L' then raise exception 'only you can resign'; end if;
  if p_termination in ('stalemate', 'threefold', 'fifty_move', 'insufficient', 'draw_agreed') and p_result <> 'D' then raise exception 'that ending is a draw'; end if;
  if p_termination = 'checkmate' and p_result = 'D' then raise exception 'checkmate is not a draw'; end if;
  if p_termination = 'timeout' then
    if p_clock is null then raise exception 'no clock, no timeout'; end if;
    if p_result = 'W' then raise exception 'the stones never run out of time'; end if;
  end if;
  if p_termination = 'checkmate' and p_result = 'W' and p_level >= 4 and p_ply_count < 20 then raise exception 'too quick a win to rate'; end if;
  if length(p_pgn) > p_ply_count * 9 + 40 then raise exception 'move list too long for the move count'; end if;
  -- rate limits: 3 games a minute, 60 an hour, per player; a site-wide brake
  select count(*) into recent from public.games where player_id = p_player_id and created_at > now() - interval '1 minute';
  if recent >= 3 then raise exception 'too many games, slow down'; end if;
  select count(*) into recent from public.games where player_id = p_player_id and created_at > now() - interval '1 hour';
  if recent >= 60 then raise exception 'hourly game limit reached'; end if;
  select count(*) into recent from public.games where created_at > now() - interval '1 minute';
  if recent >= 120 then raise exception 'the leaderboard is busy, try again in a minute'; end if;

  select * into p from public.players where player_id = p_player_id for update;
  if not found then
    if (select count(*) from public.players where created_at > now() - interval '1 minute') >= public.cfg('new_players_per_min', 30)
       or (select count(*) from public.players where created_at > now() - interval '1 day') >= public.cfg('new_players_per_day', 1000) then
      raise exception 'the leaderboard is busy, try again in a minute';
    end if;
    insert into public.players (player_id, secret_hash, handle, start_rating, rating)
    values (p_player_id, hash, p_handle,
            case when p_start_rating in (400, 800, 1200) then p_start_rating else 800 end,
            case when p_start_rating in (400, 800, 1200) then p_start_rating else 800 end)
    returning * into p;
  elsif p.secret_hash is null and now() < timestamptz '2027-01-01 00:00+00' then
    update public.players set secret_hash = hash where player_id = p_player_id returning * into p;  -- first claim of a pre-v0.5 player
  elsif not public.player_key_ok(p_player_id, p_secret) then
    raise exception 'this player belongs to another browser';
  end if;

  -- v1.5.10: does this game count?
  if p_ticket is null then
    v_counted := false; v_why := 'no_ticket';
  else
    select * into t from public.game_tickets where ticket = p_ticket for update;
    if not found or t.player_id <> p_player_id or t.level <> p_level or t.color <> p_player_color
       or t.used_at is not null or t.created_at < now() - interval '8 days' then
      v_counted := false; v_why := 'bad_ticket';
    else
      update public.game_tickets set used_at = now() where ticket = p_ticket;
      secs := extract(epoch from now() - t.created_at);
      if p_result in ('W', 'D') and secs < greatest(public.cfg('win_min_seconds', 15)::double precision,
                                                    p_ply_count * public.cfg('win_ms_per_ply', 500) / 1000.0) then
        v_counted := false; v_why := 'too_fast';
      end if;
    end if;
  end if;
  if v_counted and p_result = 'W' and p.rating < public.level_elo(p_level) - public.cfg('implausible_gap', 800) then
    v_counted := false; v_why := 'implausible';
  end if;

  r_before := p.rating;
  if v_counted then
    e := 1 / (1 + power(10, (public.level_elo(p_level) - r_before) / 400.0));
    s := case p_result when 'W' then 1 when 'D' then 0.5 else 0 end;
    r_after := greatest(100, r_before + public.k_factor(p.games) * (s - e));
    if r_after > r_before then
      select coalesce(sum(rating_after - rating_before), 0) into gain_today from public.games
       where player_id = p_player_id and counted
         and created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc');
      allowed := public.cfg('rating_gain_per_day', 200) - gain_today;
      if r_after - r_before > allowed then r_after := r_before + greatest(0, allowed); v_why := 'daily_cap'; end if;
    end if;
  else
    r_after := r_before;
  end if;

  insert into public.games (player_id, handle, level, engine_elo, player_color, result, termination, ply_count, pgn,
                            app_version, start_rating, clock, rating_before, rating_after, counted, not_counted_reason)
  values (p_player_id, p_handle, p_level, public.level_elo(p_level), p_player_color, p_result, p_termination, p_ply_count, p_pgn,
          left(p_app_version, 20), p.start_rating, p_clock, r_before, r_after, v_counted, v_why);

  if v_counted then
    update public.players set rating = r_after, games = games + 1, handle = p_handle,
      wins = wins + (p_result = 'W')::int, draws = draws + (p_result = 'D')::int, losses = losses + (p_result = 'L')::int,
      best_level = case when p_result = 'W' then greatest(best_level, p_level) else best_level end,
      reached_at = case when r_after > r_before then now() else reached_at end
    where player_id = p_player_id;
  else
    update public.players set handle = p_handle where player_id = p_player_id and handle is distinct from p_handle;
  end if;

  return json_build_object('rating_before', r_before, 'rating_after', r_after,
                           'games', p.games + case when v_counted then 1 else 0 end,
                           'counted', v_counted, 'reason', v_why);
end $$;
revoke all on function public.submit_game_v2(uuid, text, text, integer, text, text, text, integer, text, integer, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.submit_game_v2(uuid, text, text, integer, text, text, text, integer, text, integer, text, text, uuid)
  to service_role;

-- the Today board counts only counted games
create or replace view public.today_board as
 select g.player_id, p.handle, sum(g.rating_after - g.rating_before) as gain, count(*)::integer as games
   from public.games g join public.players p on p.player_id = g.player_id
  where g.created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc') and not p.hidden and g.counted
  group by g.player_id, p.handle;

-- ---------- puzzles: too-quick solves are solved but not ranked ----------
alter table public.puzzle_results add column if not exists ranked boolean not null default true;

create or replace view public.puzzle_board as
 select r.day, r.player_id, p.handle, r.ms, r.mistakes,
        rank() over (partition by r.day order by (r.mistakes = 0) desc, r.ms) as rank
   from public.puzzle_results r join public.players p on p.player_id = r.player_id
  where r.solved and not p.hidden and r.ranked;

create or replace function public.puzzle_finish_v2(p_player_id uuid, p_secret text, p_day integer, p_solved boolean,
  p_mistakes integer, p_player_moves integer)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare r record; place integer; total integer; floor_ms integer;
begin
  if p_secret is null or not public.player_key_ok(p_player_id, p_secret) then
    raise exception 'player not found or not yours';
  end if;
  if p_solved and exists (select 1 from public.puzzle_results where player_id = p_player_id and day = p_day
                          and finished_at is null and now() - started_at < interval '3 seconds') then
    raise exception 'that was too fast to be real';
  end if;
  floor_ms := public.cfg('puzzle_floor_ms', 5000)
              + greatest(0, least(coalesce(p_player_moves, 1), 10) - 1) * public.cfg('puzzle_floor_per_move_ms', 2000);
  update public.puzzle_results
     set finished_at = now(), solved = p_solved, mistakes = greatest(0, least(p_mistakes, 99)),
         ms = least(2147483647, (extract(epoch from now() - started_at) * 1000)::bigint)::int,
         ranked = not (p_solved and extract(epoch from now() - started_at) * 1000 < floor_ms)
   where player_id = p_player_id and day = p_day and finished_at is null;
  select * into r from public.puzzle_results where player_id = p_player_id and day = p_day;
  if not found then raise exception 'open the puzzle first'; end if;
  select rank, (select count(*) from public.puzzle_board where day = p_day) into place, total
    from public.puzzle_board where day = p_day and player_id = p_player_id;
  return json_build_object('solved', r.solved, 'ms', r.ms, 'mistakes', r.mistakes, 'rank', place, 'of', total,
                           'streak', public.puzzle_streak(p_player_id, p_day), 'ranked', r.ranked, 'floor_ms', floor_ms);
end $$;
revoke all on function public.puzzle_finish_v2(uuid, text, integer, boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.puzzle_finish_v2(uuid, text, integer, boolean, integer, integer) to service_role;

-- ---------- rune colours in the shop ----------
alter table public.reward_items drop constraint if exists reward_items_kind_check;
alter table public.reward_items add constraint reward_items_kind_check check (kind in ('ember', 'stone', 'board', 'rune'));
insert into public.reward_items (id, kind, price) values
  ('rune-frost', 'rune', 250), ('rune-violet', 'rune', 250), ('rune-jade', 'rune', 250)
on conflict (id) do update set kind = excluded.kind, price = excluded.price, active = true;

-- the chosen rune colours sync between devices like the stone and board styles
do $$
declare d text; old_line text := $q$jsonb_build_object('stone', left(b->'eq'->>'stone', 24), 'board', left(b->'eq'->>'board', 24),$q$;
        new_line text := $q$jsonb_build_object('stone', left(b->'eq'->>'stone', 24), 'board', left(b->'eq'->>'board', 24), 'rune', left(b->'eq'->>'rune', 24),$q$;
begin
  d := pg_get_functiondef('public.rewards_merge_extra(jsonb, jsonb)'::regprocedure);
  if position($q$'rune', left(b->'eq'->>'rune'$q$ in d) > 0 then return; end if;   -- already done
  if position(old_line in d) = 0 then raise exception 'rewards_merge_extra is not the expected version; nothing changed'; end if;
  execute replace(d, old_line, new_line);
end $$;

commit;
