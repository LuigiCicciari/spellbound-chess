-- Spellbound Chess v1.8.2: your friends, all time.
-- Two new functions, nothing else changes (no tables, no columns, no data):
--   friend_people     everyone you have played a friend game with: your all-time score against them, the game you have
--                     going (if any), and a reference to your last game together. Opponents' player ids are not sent.
--   friend_challenge  start a game straight away with someone you have played before, colour of your choice
--                     (White, Black or Random). No link needed; it appears in their list.
-- Like every friend function, only the friend Edge Function (service role) may call them.
-- Safe to run twice. Undo with supabase-rollback-v1.8.2.sql.

create or replace function public.friend_people(p_player_id uuid, p_secret text)
returns json language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.friend_player(p_player_id, p_secret, null, 800);
  perform public.friend_expire(p_player_id);
  return coalesce((
    with mine as (
      select g.*, case when g.white_id = p_player_id then 'w' else 'b' end as my_color,
             case when g.white_id = p_player_id then g.black_id else g.white_id end as opp_id,
             coalesce(g.last_move_at, g.ended_at, g.started_at, g.created_at) as at
        from public.friend_games g
       where (g.white_id = p_player_id or g.black_id = p_player_id) and g.status in ('active', 'over')
    ), per as (
      select m.opp_id,
             count(*) filter (where (m.result = '1-0' and m.my_color = 'w') or (m.result = '0-1' and m.my_color = 'b')) as wins,
             count(*) filter (where (m.result = '0-1' and m.my_color = 'w') or (m.result = '1-0' and m.my_color = 'b')) as losses,
             count(*) filter (where m.result = '1/2-1/2') as draws,
             max(m.at) as last_at,
             (select a.id from mine a where a.opp_id = m.opp_id and a.status = 'active'
               order by (coalesce(array_length(a.moves, 1), 0) % 2 = case when a.my_color = 'w' then 0 else 1 end) desc, a.at desc limit 1) as active_id,
             (select r.id from mine r where r.opp_id = m.opp_id order by r.at desc limit 1) as ref_id
        from mine m
       where m.opp_id is not null
       group by m.opp_id
    )
    select json_agg(json_build_object(
             'handle', p.handle, 'wins', per.wins, 'losses', per.losses, 'draws', per.draws, 'last_at', per.last_at,
             'ref', per.ref_id, 'active', case when g.id is null then null else public.friend_json(g, p_player_id) end)
           order by (g.id is not null) desc, per.last_at desc)
      from per
      join public.players p on p.player_id = per.opp_id and coalesce(p.handle, '') <> ''
      left join public.friend_games g on g.id = per.active_id
     where per.wins + per.losses + per.draws > 0 or per.active_id is not null
  ), '[]'::json);
end $$;

create or replace function public.friend_challenge(p_player_id uuid, p_secret text, p_handle text, p_start_rating integer,
                                                   p_with_game uuid, p_color text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare ref public.friend_games; g public.friend_games; opp uuid; c text; v_code text;
begin
  perform public.friend_player(p_player_id, p_secret, p_handle, p_start_rating);
  perform public.friend_expire(p_player_id);
  -- only someone you have already played (named by a game you were both in)
  select * into ref from public.friend_games where id = p_with_game;
  if not found or not (ref.white_id = p_player_id or ref.black_id = p_player_id) or ref.status = 'waiting' then
    raise exception 'you can only challenge someone you have played';
  end if;
  opp := case when ref.white_id = p_player_id then ref.black_id else ref.white_id end;
  if opp is null or opp = p_player_id or not exists (select 1 from public.players where player_id = opp) then
    raise exception 'that player has left';
  end if;
  -- a double tap opens the game just made instead of making a second one (a challenge starts when it is created;
  -- a link game starts later, when the friend joins, so it never matches)
  select * into g from public.friend_games
   where creator_id = p_player_id and status = 'active' and started_at > now() - interval '1 minute'
     and started_at = created_at and coalesce(array_length(moves, 1), 0) = 0 and rematch_of is null
     and ((white_id = p_player_id and black_id = opp) or (black_id = p_player_id and white_id = opp))
   order by started_at desc limit 1;
  if found then return public.friend_json(g, p_player_id); end if;
  if public.friend_active_count(p_player_id) >= 20 then raise exception 'you already have 20 games going; finish one first'; end if;
  if public.friend_active_count(opp) >= 20 then raise exception 'your friend has 20 games going'; end if;
  if (select count(*) from public.friend_games where created_at > now() - interval '1 minute') >= 120 then
    raise exception 'too many new games right now, try again in a minute';
  end if;
  loop
    v_code := substr(translate(encode(gen_random_bytes(9), 'base64'), '+/=', 'xyz'), 1, 8);
    exit when not exists (select 1 from public.friend_games f where f.code = v_code);
  end loop;
  c := case when p_color in ('w', 'b') then p_color when random() < 0.5 then 'w' else 'b' end;
  insert into public.friend_games (code, creator_id, white_id, black_id, status, started_at)
  values (v_code, p_player_id, case when c = 'w' then p_player_id else opp end, case when c = 'b' then p_player_id else opp end, 'active', now())
  returning * into g;
  return public.friend_json(g, p_player_id);
end $$;

revoke all on function public.friend_people(uuid, text) from public, anon, authenticated;
grant execute on function public.friend_people(uuid, text) to service_role;
revoke all on function public.friend_challenge(uuid, text, text, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.friend_challenge(uuid, text, text, integer, uuid, text) to service_role;
