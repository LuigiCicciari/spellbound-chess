-- Spellbound Chess v1.2.1: friend-game fixes. Run once in Supabase → SQL Editor, after supabase-update-v1.2.0.sql. Safe to run again.
--  1. One rematch per game: pressing Rematch twice, or both players pressing it, opens the same game.
--  2. A game in which nobody ever moved just expires after 14 days (no winner), instead of counting as a loss for
--     the player who had White. (A rematch starts at once, so a friend who never saw it would otherwise lose.)

create unique index if not exists friend_games_one_rematch on public.friend_games (rematch_of) where rematch_of is not null;

create or replace function public.friend_expire(p_player_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.friend_games set status = 'over', termination = 'expired', ended_at = now()
   where status = 'waiting' and created_at < now() - interval '7 days'
     and (creator_id = p_player_id or p_player_id is null);
  update public.friend_games set status = 'over', termination = 'expired', ended_at = now()
   where status = 'active' and coalesce(array_length(moves, 1), 0) = 0 and started_at < now() - interval '14 days'
     and (white_id = p_player_id or black_id = p_player_id or p_player_id is null);
  update public.friend_games
     set status = 'over', termination = 'abandoned', ended_at = now(),
         result = case when coalesce(array_length(moves, 1), 0) % 2 = 0 then '0-1' else '1-0' end
   where status = 'active' and coalesce(array_length(moves, 1), 0) > 0 and coalesce(last_move_at, started_at) < now() - interval '14 days'
     and (white_id = p_player_id or black_id = p_player_id or p_player_id is null);
$$;

create or replace function public.friend_create(p_player_id uuid, p_secret text, p_handle text, p_start_rating integer,
                                                p_color text, p_rematch_of uuid default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare g public.friend_games; old public.friend_games; c text; v_code text; opp uuid;
begin
  perform public.friend_player(p_player_id, p_secret, p_handle, p_start_rating);
  perform public.friend_expire(p_player_id);
  if p_rematch_of is not null then
    select * into old from public.friend_games where id = p_rematch_of for update;   -- one rematch at a time per game
    if not found or old.status <> 'over' or not (old.white_id = p_player_id or old.black_id = p_player_id) then
      raise exception 'that game cannot be rematched';
    end if;
    select * into g from public.friend_games where rematch_of = old.id;
    if found then return public.friend_json(g, p_player_id); end if;               -- already made: open it
  end if;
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

revoke all on function public.friend_expire(uuid) from public, anon, authenticated;
grant execute on function public.friend_expire(uuid) to service_role;
revoke all on function public.friend_create(uuid, text, text, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.friend_create(uuid, text, text, integer, text, uuid) to service_role;
