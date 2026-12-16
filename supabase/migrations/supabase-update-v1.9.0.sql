-- Spellbound Chess v1.9.0: invite a friend, you both get runes.
--
-- * Every named player can have a short invite code (invite_code). Links with ?i=CODE, and friend-challenge links,
--   count as invites. A NEW player (named in the last 48 hours, no game finished yet) who arrives through one records
--   it once (invite_claim). Nobody can invite themselves.
-- * When that new player finishes a first real game (a counted rated game, or a friend game of at least 20 half-moves),
--   both get `invite_runes` (100) runes. The inviter's reward counts toward `invite_monthly_cap` (10 a month); the new
--   player's reward always comes. Runes go straight into the server balance and the reward ledger (reward_txns, kind
--   'invite', one row per person per invite), so they are granted exactly once even if a game is saved twice.
-- * invite_status tells the page your code, who you invited, and any new rewards to announce (once).
-- * The reward runs from triggers on games and friend_games. If it ever fails, the game still saves (the error is
--   only logged).
-- Nothing existing changes except one widened check: reward_txns.kind may now also be 'invite'.
-- Safe to run twice. Undo: supabase-rollback-v1.9.0.sql. Checks: supabase-verify-v1.9.0.sql.

create table if not exists public.invite_codes (
  player_id  uuid primary key references public.players (player_id) on delete cascade,
  code       text not null unique check (code ~ '^[A-Za-z0-9]{8}$'),
  created_at timestamptz not null default now()
);
alter table public.invite_codes enable row level security;
revoke all on public.invite_codes from anon, authenticated;

create table if not exists public.invites (
  invitee_id    uuid primary key references public.players (player_id) on delete cascade,
  inviter_id    uuid references public.players (player_id) on delete set null,
  via           text not null check (via in ('link', 'game')),
  created_at    timestamptz not null default now(),
  rewarded_at   timestamptz,
  inviter_runes integer not null default 0,
  invitee_runes integer not null default 0,
  inviter_seen  boolean not null default false,
  invitee_seen  boolean not null default false
);
create index if not exists invites_inviter on public.invites (inviter_id, rewarded_at);
alter table public.invites enable row level security;
revoke all on public.invites from anon, authenticated;

alter table public.reward_txns drop constraint if exists reward_txns_kind_check;
alter table public.reward_txns add constraint reward_txns_kind_check check (kind in ('sync', 'buy', 'invite'));

insert into public.reward_config (key, value) values
  ('invite_runes', 100), ('invite_monthly_cap', 10), ('invite_new_hours', 48), ('invite_friend_plies', 20)
on conflict (key) do nothing;

-- runes into a player's balance, once per ledger id
create or replace function public.invite_grant(p_player uuid, p_runes integer, p_txn text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_runes <= 0 or not exists (select 1 from public.players where player_id = p_player) then return false; end if;
  insert into public.player_rewards (player_id) values (p_player) on conflict do nothing;
  insert into public.reward_txns (player_id, txn_id, kind, runes, result)
  values (p_player, p_txn, 'invite', p_runes, jsonb_build_object('invite', p_runes))
  on conflict do nothing;
  if not found then return false; end if;                       -- already granted
  update public.player_rewards set runes = runes + p_runes, earned = earned + p_runes where player_id = p_player;
  return true;
end $$;

-- the new player finished a first real game: reward both (once)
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

create or replace function public.invite_after_game() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.counted and new.player_id is not null and exists (select 1 from public.invites where invitee_id = new.player_id and rewarded_at is null) then
    begin perform public.invite_reward(new.player_id);
    exception when others then raise warning 'invite reward skipped: %', sqlerrm; end;
  end if;
  return null;
end $$;
drop trigger if exists games_invite_reward on public.games;
create trigger games_invite_reward after insert on public.games for each row execute function public.invite_after_game();

create or replace function public.invite_after_friend_game() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'over' and old.status is distinct from 'over'
     and coalesce(array_length(new.moves, 1), 0) >= public.cfg('invite_friend_plies', 20) then
    begin
      if new.white_id is not null then perform public.invite_reward(new.white_id); end if;
      if new.black_id is not null then perform public.invite_reward(new.black_id); end if;
    exception when others then raise warning 'invite reward skipped: %', sqlerrm; end;
  end if;
  return null;
end $$;
drop trigger if exists friend_games_invite_reward on public.friend_games;
create trigger friend_games_invite_reward after update of status on public.friend_games for each row execute function public.invite_after_friend_game();

-- your invite code (made the first time you ask; named players only)
create or replace function public.invite_code(p_player_id uuid, p_secret text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare c text;
begin
  perform public.puzzle_player(p_player_id, p_secret, null, 800);
  select code into c from public.invite_codes where player_id = p_player_id;
  if c is null then
    loop
      c := substr(translate(encode(gen_random_bytes(9), 'base64'), '+/=', 'xyz'), 1, 8);
      exit when not exists (select 1 from public.invite_codes where code = c);
    end loop;
    insert into public.invite_codes (player_id, code) values (p_player_id, c) on conflict (player_id) do nothing;
    select code into c from public.invite_codes where player_id = p_player_id;
  end if;
  return json_build_object('code', c, 'runes', public.cfg('invite_runes', 100));
end $$;

-- who sent this invite (shown to the visitor): the name only
create or replace function public.invite_peek(p_code text)
returns json language sql stable security definer set search_path = public as $$
  select case when p_code ~ '^[A-Za-z0-9]{8}$' then
    (select json_build_object('handle', p.handle, 'runes', public.cfg('invite_runes', 100))
       from public.invite_codes c join public.players p on p.player_id = c.player_id
      where c.code = p_code and coalesce(p.handle, '') <> '' and not coalesce(p.hidden, false))
  end;
$$;

-- a new player records who invited them (once): by invite code, or by the friend game they joined
create or replace function public.invite_claim(p_player_id uuid, p_secret text, p_handle text, p_start_rating integer,
                                               p_code text default null, p_game_code text default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare inv uuid; v text; me public.players; who text;
begin
  perform public.puzzle_player(p_player_id, p_secret, p_handle, p_start_rating);
  if exists (select 1 from public.invites where invitee_id = p_player_id) then return json_build_object('status', 'already'); end if;
  if p_code ~ '^[A-Za-z0-9]{8}$' then
    select player_id into inv from public.invite_codes where code = p_code; v := 'link';
  elsif p_game_code ~ '^[A-Za-z0-9]{4,16}$' then
    select creator_id into inv from public.friend_games where code = p_game_code; v := 'game';
  end if;
  if inv is null then return json_build_object('status', 'unknown'); end if;
  if inv = p_player_id then return json_build_object('status', 'self'); end if;
  select * into me from public.players where player_id = p_player_id;
  if me.created_at < now() - make_interval(hours => public.cfg('invite_new_hours', 48))
     or exists (select 1 from public.games where player_id = p_player_id and counted)
     or exists (select 1 from public.friend_games where status = 'over' and (white_id = p_player_id or black_id = p_player_id)
                  and coalesce(array_length(moves, 1), 0) >= public.cfg('invite_friend_plies', 20)) then
    return json_build_object('status', 'not_new');
  end if;
  insert into public.invites (invitee_id, inviter_id, via) values (p_player_id, inv, v) on conflict do nothing;
  select handle into who from public.players where player_id = inv;
  return json_build_object('status', 'ok', 'inviter', who, 'runes', public.cfg('invite_runes', 100));
end $$;

-- your code, the people you invited, and new rewards to announce (each announced once)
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

revoke all on function public.invite_grant(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.invite_reward(uuid) from public, anon, authenticated;
revoke all on function public.invite_after_game() from public, anon, authenticated;
revoke all on function public.invite_after_friend_game() from public, anon, authenticated;
revoke all on function public.invite_code(uuid, text) from public;
revoke all on function public.invite_peek(text) from public;
revoke all on function public.invite_claim(uuid, text, text, integer, text, text) from public;
revoke all on function public.invite_status(uuid, text) from public;
grant execute on function public.invite_code(uuid, text) to anon, authenticated;
grant execute on function public.invite_peek(text) to anon, authenticated;
grant execute on function public.invite_claim(uuid, text, text, integer, text, text) to anon, authenticated;
grant execute on function public.invite_status(uuid, text) to anon, authenticated;
