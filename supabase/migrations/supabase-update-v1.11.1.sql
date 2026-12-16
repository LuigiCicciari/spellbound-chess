-- Spellbound Chess v1.11.1: fixes from the independent security review (15 Dec 2026). Functions only; no tables,
-- columns or data change. Safe to run twice. Undo: supabase-rollback-v1.11.1.sql (puts the v1.9.0 / v1.8.2 versions back).
--
-- 1. The inviter's monthly limit (10 rewards) now counts the reward ledger, which deleting a player does not erase.
--    Before, an inviter could delete the players they had invited to start counting again.
-- 2. Two invite rewards finishing at the same moment can no longer both slip under the limit (a lock per inviter).
-- 3. Challenge: if you already have a game going with that player, Challenge opens it instead of starting another.
--    Before, someone could fill a player's 20 game slots with challenges and lock them out of friend games.

create or replace function public.invite_reward(p_invitee uuid)
returns void language plpgsql security definer set search_path = public as $$
declare iv public.invites; n integer := public.cfg('invite_runes', 100); a integer := 0;
begin
  select * into iv from public.invites where invitee_id = p_invitee and rewarded_at is null for update;
  if not found then return; end if;
  if iv.inviter_id is not null then
    perform pg_advisory_xact_lock(hashtext('spellbound-invite:' || iv.inviter_id::text));
    if (select count(*) from public.reward_txns where player_id = iv.inviter_id and kind = 'invite' and txn_id like 'invite:%'
          and created_at >= date_trunc('month', now())) < public.cfg('invite_monthly_cap', 10) then
      if public.invite_grant(iv.inviter_id, n, 'invite:' || p_invitee) then a := n; end if;
    end if;
  end if;
  perform public.invite_grant(p_invitee, n, 'invited:' || p_invitee);
  update public.invites set rewarded_at = now(), inviter_runes = a, invitee_runes = n where invitee_id = p_invitee;
end $$;
revoke all on function public.invite_reward(uuid) from public, anon, authenticated;

-- the "left this month" figure uses the same ledger count
create or replace function public.invite_left(p_player uuid) returns integer
language sql stable security definer set search_path = public as $$
  select greatest(0, public.cfg('invite_monthly_cap', 10) - (select count(*) from public.reward_txns where player_id = p_player
         and kind = 'invite' and txn_id like 'invite:%' and created_at >= date_trunc('month', now())))::int;
$$;
revoke all on function public.invite_left(uuid) from public, anon, authenticated;

do $$
declare src text;
begin
  src := pg_get_functiondef('public.invite_status(uuid,text)'::regprocedure);
  if position('public.invite_left(p_player_id)' in src) = 0 then
    src := replace(src, $q$greatest(0, public.cfg('invite_monthly_cap', 10) - (select count(*) from public.invites
        where inviter_id = p_player_id and inviter_runes > 0 and rewarded_at >= date_trunc('month', now())))::int$q$,
        $q$public.invite_left(p_player_id)$q$);
    if position('public.invite_left(p_player_id)' in src) = 0 then raise exception 'invite_status is not the v1.9.0 version; stopping'; end if;
    execute src;
  end if;
end $$;

create or replace function public.friend_challenge(p_player_id uuid, p_secret text, p_handle text, p_start_rating integer,
                                                   p_with_game uuid, p_color text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare ref public.friend_games; g public.friend_games; opp uuid; c text; v_code text;
begin
  perform public.friend_player(p_player_id, p_secret, p_handle, p_start_rating);
  perform public.friend_expire(p_player_id);
  select * into ref from public.friend_games where id = p_with_game;
  if not found or not (ref.white_id = p_player_id or ref.black_id = p_player_id) or ref.status = 'waiting' then
    raise exception 'you can only challenge someone you have played';
  end if;
  opp := case when ref.white_id = p_player_id then ref.black_id else ref.white_id end;
  if opp is null or opp = p_player_id or not exists (select 1 from public.players where player_id = opp) then
    raise exception 'that player has left';
  end if;
  -- one game at a time between two players: a game already going (whoever started it) is opened instead
  select * into g from public.friend_games
   where status = 'active' and ((white_id = p_player_id and black_id = opp) or (black_id = p_player_id and white_id = opp))
   order by coalesce(last_move_at, started_at) desc limit 1;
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
