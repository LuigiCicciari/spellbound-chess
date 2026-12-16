-- Spellbound Chess: undo supabase-update-v1.11.1.sql. Puts back invite_reward and invite_status from v1.9.0 and
-- friend_challenge from v1.8.2, and removes invite_left. No data was changed by the update.

create or replace function public.invite_reward(p_invitee uuid)
returns void language plpgsql security definer set search_path = public as $$
declare iv public.invites; n integer := public.cfg('invite_runes', 100); a integer := 0;
begin
  select * into iv from public.invites where invitee_id = p_invitee and rewarded_at is null for update;
  if not found then return; end if;
  if iv.inviter_id is not null
     and (select count(*) from public.invites where inviter_id = iv.inviter_id and inviter_runes > 0
           and rewarded_at >= date_trunc('month', now())) < public.cfg('invite_monthly_cap', 10) then
    if public.invite_grant(iv.inviter_id, n, 'invite:' || p_invitee) then a := n; end if;
  end if;
  perform public.invite_grant(p_invitee, n, 'invited:' || p_invitee);
  update public.invites set rewarded_at = now(), inviter_runes = a, invitee_runes = n where invitee_id = p_invitee;
end $$;
revoke all on function public.invite_reward(uuid) from public, anon, authenticated;

create or replace function public.invite_status(p_player_id uuid, p_secret text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare out json;
begin
  perform public.puzzle_player(p_player_id, p_secret, null, 800);
  select json_build_object(
    'code', (select code from public.invite_codes where player_id = p_player_id),
    'runes', public.cfg('invite_runes', 100),
    'left_this_month', greatest(0, public.cfg('invite_monthly_cap', 10) - (select count(*) from public.invites
        where inviter_id = p_player_id and inviter_runes > 0 and rewarded_at >= date_trunc('month', now())))::int,
    'invited', coalesce((select json_agg(json_build_object('handle', p.handle, 'rewarded', i.rewarded_at is not null, 'runes', i.inviter_runes)
                                        order by i.created_at desc)
                           from (select * from public.invites where inviter_id = p_player_id order by created_at desc limit 50) i
                           join public.players p on p.player_id = i.invitee_id), '[]'::json),
    'invited_by', (select json_build_object('handle', p.handle, 'rewarded', i.rewarded_at is not null)
                     from public.invites i left join public.players p on p.player_id = i.inviter_id where i.invitee_id = p_player_id),
    'news', coalesce((select json_agg(x) from (
        select json_build_object('as', 'inviter', 'handle', p.handle, 'runes', i.inviter_runes) x
          from public.invites i join public.players p on p.player_id = i.invitee_id
         where i.inviter_id = p_player_id and i.rewarded_at is not null and not i.inviter_seen
        union all
        select json_build_object('as', 'invitee', 'handle', p.handle, 'runes', i.invitee_runes)
          from public.invites i left join public.players p on p.player_id = i.inviter_id
         where i.invitee_id = p_player_id and i.rewarded_at is not null and not i.invitee_seen) s), '[]'::json))
  into out;
  update public.invites set inviter_seen = true where inviter_id = p_player_id and rewarded_at is not null and not inviter_seen;
  update public.invites set invitee_seen = true where invitee_id = p_player_id and rewarded_at is not null and not invitee_seen;
  return out;
end $$;
revoke all on function public.invite_status(uuid, text) from public;
grant execute on function public.invite_status(uuid, text) to anon, authenticated;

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
revoke all on function public.friend_challenge(uuid, text, text, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.friend_challenge(uuid, text, text, integer, uuid, text) to service_role;

drop function if exists public.invite_left(uuid);
