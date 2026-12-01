-- Spellbound Chess v1.2.0: Play a friend (turn-based games by link).
-- Run once in Supabase → SQL Editor, after supabase-update-v1.1.10.sql. Safe to run again.
--
-- Browsers never touch these tables. Every action goes through the `friend` Edge Function, which checks each move
-- with the game's own rules (replaying the whole game) and then calls these functions with the server key.
-- A player is the same player as on the leaderboard: player ID + private key, a name is required.
--
-- Rules (agreed 30 Nov 2026): not rated; a challenge link expires after 7 days; an active game with no move for
-- 14 days ends and the player who was waiting wins; at most 20 waiting/active games per player; 60 moves a minute
-- per player, 300 a minute site-wide.

create table if not exists public.friend_games (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,
  creator_id    uuid not null,
  white_id      uuid,
  black_id      uuid,
  status        text not null default 'waiting' check (status in ('waiting', 'active', 'over')),
  moves         text[] not null default '{}',
  result        text check (result in ('1-0', '0-1', '1/2-1/2')),
  termination   text,
  draw_offer_by uuid,
  rematch_of    uuid,
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  last_move_at  timestamptz,
  ended_at      timestamptz
);
create index if not exists friend_games_white on public.friend_games (white_id);
create index if not exists friend_games_black on public.friend_games (black_id);
create index if not exists friend_games_creator on public.friend_games (creator_id);

create table if not exists public.friend_moves (
  id         bigserial primary key,
  game_id    uuid not null,
  ply        integer not null,
  player_id  uuid not null,
  uci        text not null,
  created_at timestamptz not null default now()
);
create index if not exists friend_moves_player_time on public.friend_moves (player_id, created_at);
create index if not exists friend_moves_time on public.friend_moves (created_at);

alter table public.friend_games enable row level security;
alter table public.friend_moves enable row level security;
revoke all on public.friend_games, public.friend_moves from anon, authenticated;
grant select, insert, update, delete on public.friend_games, public.friend_moves to service_role;
grant usage, select on sequence public.friend_moves_id_seq to service_role;

-- the player must exist with a name and this private key (creates them, like the puzzle does, if new)
create or replace function public.friend_player(p_player_id uuid, p_secret text, p_handle text, p_start_rating integer)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  if p_handle is null and not exists (select 1 from public.players where player_id = p_player_id) then
    raise exception 'player not found; pick a name first';
  end if;
  perform public.puzzle_player(p_player_id, p_secret, p_handle, p_start_rating);
  select handle into h from public.players where player_id = p_player_id;
  if h is null or h = '' then raise exception 'pick a name first'; end if;
end $$;

-- lazy clean-up: old challenge links expire, quiet games end (the player who was waiting wins)
create or replace function public.friend_expire(p_player_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.friend_games set status = 'over', termination = 'expired', ended_at = now()
   where status = 'waiting' and created_at < now() - interval '7 days'
     and (creator_id = p_player_id or p_player_id is null);
  update public.friend_games
     set status = 'over', termination = 'abandoned', ended_at = now(),
         result = case when coalesce(array_length(moves, 1), 0) % 2 = 0 then '0-1' else '1-0' end
   where status = 'active' and coalesce(last_move_at, started_at) < now() - interval '14 days'
     and (white_id = p_player_id or black_id = p_player_id or p_player_id is null);
$$;

-- one game as the viewer sees it
create or replace function public.friend_json(g public.friend_games, p_viewer uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'id', g.id, 'code', g.code, 'status', g.status, 'moves', g.moves,
    'ply', coalesce(array_length(g.moves, 1), 0),
    'my_color', case when g.white_id = p_viewer then 'w' when g.black_id = p_viewer then 'b' end,
    'white', case when g.white_id is null then null else coalesce((select handle from public.players where player_id = g.white_id), 'a player who left') end,
    'black', case when g.black_id is null then null else coalesce((select handle from public.players where player_id = g.black_id), 'a player who left') end,
    'my_turn', g.status = 'active' and (
               (coalesce(array_length(g.moves, 1), 0) % 2 = 0 and g.white_id = p_viewer) or
               (coalesce(array_length(g.moves, 1), 0) % 2 = 1 and g.black_id = p_viewer)),
    'result', g.result, 'termination', g.termination,
    'draw_offer', case when g.draw_offer_by is null then null when g.draw_offer_by = p_viewer then 'mine' else 'theirs' end,
    'creator', g.creator_id = p_viewer,
    'created_at', g.created_at, 'last_move_at', g.last_move_at, 'ended_at', g.ended_at);
$$;

create or replace function public.friend_active_count(p_player_id uuid)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.friend_games
   where status in ('waiting', 'active') and (creator_id = p_player_id or white_id = p_player_id or black_id = p_player_id);
$$;

-- a new challenge (or a rematch of a finished game, which seats both players at once with colours swapped)
create or replace function public.friend_create(p_player_id uuid, p_secret text, p_handle text, p_start_rating integer,
                                                p_color text, p_rematch_of uuid default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare g public.friend_games; old public.friend_games; c text; v_code text; opp uuid;
begin
  perform public.friend_player(p_player_id, p_secret, p_handle, p_start_rating);
  perform public.friend_expire(p_player_id);
  if public.friend_active_count(p_player_id) >= 20 then
    raise exception 'you already have 20 games going; finish one first';
  end if;
  if (select count(*) from public.friend_games where created_at > now() - interval '1 minute') >= 120 then
    raise exception 'too many new games right now, try again in a minute';
  end if;
  loop
    v_code := substr(translate(encode(gen_random_bytes(9), 'base64'), '+/=', 'xyz'), 1, 8);
    exit when not exists (select 1 from public.friend_games f where f.code = v_code);
  end loop;
  if p_rematch_of is not null then
    select * into old from public.friend_games where id = p_rematch_of;
    if not found or old.status <> 'over' or not (old.white_id = p_player_id or old.black_id = p_player_id) then
      raise exception 'that game cannot be rematched';
    end if;
    opp := case when old.white_id = p_player_id then old.black_id else old.white_id end;
    if opp is null or not exists (select 1 from public.players where player_id = opp) then
      raise exception 'that player has left';
    end if;
    if public.friend_active_count(opp) >= 20 then raise exception 'your friend has 20 games going'; end if;
    insert into public.friend_games (code, creator_id, white_id, black_id, status, rematch_of, started_at)
    values (v_code, p_player_id, old.black_id, old.white_id, 'active', old.id, now())   -- colours swap
    returning * into g;
  else
    c := case when p_color in ('w', 'b') then p_color when random() < 0.5 then 'w' else 'b' end;
    insert into public.friend_games (code, creator_id, white_id, black_id)
    values (v_code, p_player_id, case when c = 'w' then p_player_id end, case when c = 'b' then p_player_id end)
    returning * into g;
  end if;
  return public.friend_json(g, p_player_id);
end $$;

-- who sent this link? (shown before accepting, so a newcomer sees "Filippo challenges you"; no key needed)
create or replace function public.friend_peek(p_code text)
returns json language plpgsql security definer set search_path = public as $$
declare g public.friend_games;
begin
  select * into g from public.friend_games where code = p_code;
  if not found then raise exception 'that challenge link is not valid'; end if;
  if g.status = 'waiting' and g.created_at < now() - interval '7 days' then
    update public.friend_games set status = 'over', termination = 'expired', ended_at = now() where id = g.id returning * into g;
  end if;
  return json_build_object('status', g.status, 'termination', g.termination,
    'from', (select handle from public.players where player_id = g.creator_id),
    'their_color', case when g.white_id = g.creator_id then 'w' else 'b' end);
end $$;

create or replace function public.friend_join(p_player_id uuid, p_secret text, p_handle text, p_start_rating integer, p_code text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare g public.friend_games;
begin
  perform public.friend_player(p_player_id, p_secret, p_handle, p_start_rating);
  select * into g from public.friend_games where code = p_code for update;
  if not found then raise exception 'that challenge link is not valid'; end if;
  if g.creator_id = p_player_id or g.white_id = p_player_id or g.black_id = p_player_id then
    return public.friend_json(g, p_player_id);                       -- your own game: just open it
  end if;
  if g.status = 'waiting' and g.created_at < now() - interval '7 days' then
    update public.friend_games set status = 'over', termination = 'expired', ended_at = now() where id = g.id;
    raise exception 'that challenge has expired; ask for a new link';
  end if;
  if g.status <> 'waiting' then raise exception 'this game already has two players'; end if;
  if public.friend_active_count(p_player_id) >= 20 then raise exception 'you already have 20 games going; finish one first'; end if;
  update public.friend_games
     set white_id = coalesce(white_id, p_player_id), black_id = coalesce(black_id, p_player_id),
         status = 'active', started_at = now()
   where id = g.id returning * into g;
  return public.friend_json(g, p_player_id);
end $$;

create or replace function public.friend_list(p_player_id uuid, p_secret text)
returns json language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.friend_player(p_player_id, p_secret, null, 800);
  perform public.friend_expire(p_player_id);
  return coalesce((
    select json_agg(public.friend_json(g, p_player_id)
                    order by (g.status = 'active') desc, coalesce(g.last_move_at, g.started_at, g.created_at) desc)
      from public.friend_games g
     where (g.creator_id = p_player_id or g.white_id = p_player_id or g.black_id = p_player_id)
       and (g.status <> 'over' or g.ended_at > now() - interval '30 days')), '[]'::json);
end $$;

create or replace function public.friend_get(p_player_id uuid, p_secret text, p_game_id uuid)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare g public.friend_games;
begin
  perform public.friend_player(p_player_id, p_secret, null, 800);
  perform public.friend_expire(p_player_id);
  select * into g from public.friend_games where id = p_game_id
     and (creator_id = p_player_id or white_id = p_player_id or black_id = p_player_id);
  if not found then raise exception 'game not found'; end if;
  return public.friend_json(g, p_player_id);
end $$;

-- the Edge Function has already replayed the game and checked the move is legal and how the game stands after it
create or replace function public.friend_move(p_player_id uuid, p_secret text, p_game_id uuid, p_ply integer, p_uci text,
                                              p_result text default null, p_termination text default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare g public.friend_games; n integer; mine text;
begin
  perform public.friend_player(p_player_id, p_secret, null, 800);
  perform public.friend_expire(p_player_id);
  select * into g from public.friend_games where id = p_game_id for update;
  if not found or not (g.white_id = p_player_id or g.black_id = p_player_id) then raise exception 'game not found'; end if;
  if g.status <> 'active' then raise exception 'this game is over'; end if;
  n := coalesce(array_length(g.moves, 1), 0);
  if p_ply <> n then raise exception 'the game moved on; reload it'; end if;
  mine := case when g.white_id = p_player_id then 'w' else 'b' end;
  if (n % 2 = 0) <> (mine = 'w') then raise exception 'it is not your turn'; end if;
  if p_uci !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' then raise exception 'bad move'; end if;
  if (select count(*) from public.friend_moves where player_id = p_player_id and created_at > now() - interval '1 minute') >= 60
     or (select count(*) from public.friend_moves where created_at > now() - interval '1 minute') >= 300 then
    raise exception 'too many moves right now, try again in a minute';
  end if;
  insert into public.friend_moves (game_id, ply, player_id, uci) values (g.id, n, p_player_id, p_uci);
  update public.friend_games
     set moves = moves || p_uci, last_move_at = now(),
         draw_offer_by = case when draw_offer_by = p_player_id then draw_offer_by end,   -- playing on declines their offer; yours stands
         status = case when p_result is not null then 'over' else 'active' end,
         result = p_result, termination = p_termination,
         ended_at = case when p_result is not null then now() end
   where id = g.id returning * into g;
  return public.friend_json(g, p_player_id);
end $$;

-- resign (an active game) or cancel (your own challenge nobody has accepted yet)
create or replace function public.friend_resign(p_player_id uuid, p_secret text, p_game_id uuid)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare g public.friend_games;
begin
  perform public.friend_player(p_player_id, p_secret, null, 800);
  select * into g from public.friend_games where id = p_game_id for update;
  if not found or not (g.creator_id = p_player_id or g.white_id = p_player_id or g.black_id = p_player_id) then raise exception 'game not found'; end if;
  if g.status = 'waiting' then
    update public.friend_games set status = 'over', termination = 'cancelled', ended_at = now() where id = g.id returning * into g;
  elsif g.status = 'active' then
    update public.friend_games set status = 'over', termination = 'resign', ended_at = now(), draw_offer_by = null,
           result = case when g.white_id = p_player_id then '0-1' else '1-0' end
     where id = g.id returning * into g;
  end if;
  return public.friend_json(g, p_player_id);
end $$;

-- offer, accept or decline a draw
create or replace function public.friend_draw(p_player_id uuid, p_secret text, p_game_id uuid, p_action text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare g public.friend_games;
begin
  perform public.friend_player(p_player_id, p_secret, null, 800);
  select * into g from public.friend_games where id = p_game_id for update;
  if not found or not (g.white_id = p_player_id or g.black_id = p_player_id) then raise exception 'game not found'; end if;
  if g.status <> 'active' then raise exception 'this game is over'; end if;
  if p_action = 'offer' and g.draw_offer_by is not null and g.draw_offer_by <> p_player_id then p_action := 'accept'; end if;
  if p_action = 'offer' then
    update public.friend_games set draw_offer_by = p_player_id where id = g.id returning * into g;
  elsif p_action = 'accept' then
    if g.draw_offer_by is null or g.draw_offer_by = p_player_id then raise exception 'there is no draw offer to accept'; end if;
    update public.friend_games set status = 'over', result = '1/2-1/2', termination = 'draw_agreed', ended_at = now(), draw_offer_by = null
     where id = g.id returning * into g;
  elsif p_action = 'decline' then
    update public.friend_games set draw_offer_by = null where id = g.id returning * into g;
  else
    raise exception 'unknown draw action';
  end if;
  return public.friend_json(g, p_player_id);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'friend_player(uuid, text, text, integer)', 'friend_expire(uuid)', 'friend_json(public.friend_games, uuid)',
    'friend_active_count(uuid)', 'friend_create(uuid, text, text, integer, text, uuid)', 'friend_peek(text)',
    'friend_join(uuid, text, text, integer, text)', 'friend_list(uuid, text)', 'friend_get(uuid, text, uuid)',
    'friend_move(uuid, text, uuid, integer, text, text, text)', 'friend_resign(uuid, text, uuid)',
    'friend_draw(uuid, text, uuid, text)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Delete my data also covers friend games: active games end ("left"), the other player wins; unaccepted
-- challenges disappear; the player's seat in finished games is emptied, so the friend keeps their history.
create or replace function public.delete_player(p_player_id uuid, p_secret text, p_client_id text default null)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  p public.players;
begin
  select * into p from public.players where player_id = p_player_id for update;
  if found then
    if p.secret_hash is null or p_secret is null or length(p_secret) < 24
       or p.secret_hash <> encode(digest(p_secret, 'sha256'), 'hex') then
      raise exception 'player not found or not yours';
    end if;
    delete from public.puzzle_results where player_id = p_player_id;
    delete from public.games where player_id = p_player_id;
    delete from public.feedback where player_id = p_player_id;
    delete from public.friend_games where status = 'waiting' and creator_id = p_player_id;
    update public.friend_games
       set status = 'over', termination = 'left', ended_at = now(), draw_offer_by = null,
           result = case when white_id = p_player_id then '0-1' else '1-0' end
     where status = 'active' and (white_id = p_player_id or black_id = p_player_id);
    update public.friend_games set white_id = null where white_id = p_player_id;
    update public.friend_games set black_id = null where black_id = p_player_id;
    update public.friend_games set creator_id = '00000000-0000-0000-0000-000000000000' where creator_id = p_player_id;
    update public.friend_games set draw_offer_by = null where draw_offer_by = p_player_id;
    delete from public.friend_moves where player_id = p_player_id;
    delete from public.players where player_id = p_player_id;
  end if;
  insert into public.deleted_players (player_id) values (p_player_id) on conflict do nothing;
  if p_client_id is not null and length(p_client_id) between 8 and 64 then
    delete from public.feedback where client_id = p_client_id and (player_id is null or player_id = p_player_id);
  end if;
end $$;

revoke all on function public.delete_player(uuid, text, text) from public;
grant execute on function public.delete_player(uuid, text, text) to anon, authenticated;
