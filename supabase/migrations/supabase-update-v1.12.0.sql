-- Spellbound Chess v1.12.0: notifications.
--
-- A phone that turns notifications on sends its Web Push subscription here (push_subscribe; push services of Google,
-- Mozilla, Apple and Microsoft only). The database decides who should hear about what and queues it in push_outbox:
--   * your move in a friend game (only if you've been away 3+ minutes, so not while you're playing back and forth),
--   * a friend challenged you, a friend accepted your challenge, a friend game ended by resignation or checkmate,
--   * once a day at 6 pm your time, if you have a streak of 2+ days and haven't played today.
-- The "push" Edge Function sends what's queued (it holds the private key; nothing secret is stored here) and drops
-- subscriptions the push service says are gone. Queued messages older than a day are discarded.
-- Nothing existing changes; the triggers on friend_games can never stop a move from saving.
-- Safe to run twice. Undo: supabase-rollback-v1.12.0.sql. Checks: supabase-verify-v1.12.0.sql.

create table if not exists public.push_subs (
  endpoint   text primary key check (length(endpoint) between 20 and 600),
  player_id  uuid not null references public.players (player_id) on delete cascade,
  p256dh     text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth       text not null check (auth ~ '^[A-Za-z0-9_-]{16,30}$'),
  prefs      jsonb not null default '{"move": true, "daily": true}',
  daily_day  date,
  fails      integer not null default 0,
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
create index if not exists push_subs_player on public.push_subs (player_id);
alter table public.push_subs enable row level security;
revoke all on public.push_subs from anon, authenticated;

create table if not exists public.push_outbox (
  id         bigserial primary key,
  player_id  uuid not null references public.players (player_id) on delete cascade,
  kind       text not null check (kind in ('move', 'daily')),
  title      text not null,
  body       text not null,
  url        text not null,
  tag        text not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at    timestamptz
);
create index if not exists push_outbox_waiting on public.push_outbox (created_at) where sent_at is null;
alter table public.push_outbox enable row level security;
revoke all on public.push_outbox from anon, authenticated;

-- the database asks the sender to go through Supabase's web-request extension (pg_net)
do $$ begin create extension if not exists pg_net; exception when others then raise notice 'pg_net not available: %', sqlerrm; end $$;

-- where the sender lives (public, like the rest of the site's configuration)
create table if not exists public.push_config (key text primary key, value text not null);
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;
insert into public.push_config (key, value) values
  ('send_url', 'https://tudopqkstyfvczkqznfr.supabase.co/functions/v1/push'),
  ('public_key', 'sb_publishable_zT-gV7iMkd6PRbAbU0WGGA_MJBMTk5K')
on conflict (key) do nothing;

-- a phone turns notifications on (or changes what it wants); at most 5 phones per player
create or replace function public.push_subscribe(p_player_id uuid, p_secret text, p_endpoint text, p_p256dh text, p_auth text,
                                                 p_prefs jsonb default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare pr jsonb;
begin
  perform public.puzzle_player(p_player_id, p_secret, null, 800);
  if p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/' then
    raise exception 'unknown push service';
  end if;
  pr := jsonb_build_object('move', coalesce((p_prefs->>'move')::boolean, true), 'daily', coalesce((p_prefs->>'daily')::boolean, true));
  insert into public.push_subs (endpoint, player_id, p256dh, auth, prefs) values (p_endpoint, p_player_id, p_p256dh, p_auth, pr)
  on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth, prefs = excluded.prefs, fails = 0;
  delete from public.push_subs where player_id = p_player_id and endpoint in (
    select endpoint from public.push_subs where player_id = p_player_id order by created_at desc offset 5);
  return json_build_object('ok', true, 'prefs', pr);
end $$;

create or replace function public.push_unsubscribe(p_player_id uuid, p_secret text, p_endpoint text)
returns json language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.puzzle_player(p_player_id, p_secret, null, 800);
  delete from public.push_subs where player_id = p_player_id and endpoint = p_endpoint;
  return json_build_object('ok', true);
end $$;

-- queue a message for a player who has a phone that wants this kind
create or replace function public.push_queue(p_player uuid, p_kind text, p_title text, p_body text, p_url text, p_tag text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_player is null or not exists (select 1 from public.push_subs where player_id = p_player and coalesce((prefs->>p_kind)::boolean, true)) then return; end if;
  insert into public.push_outbox (player_id, kind, title, body, url, tag) values (p_player, p_kind, p_title, p_body, p_url, p_tag);
end $$;

-- ask the sender to go now (when the database can make web requests; otherwise the 10-minute schedule picks it up)
create or replace function public.push_kick() returns void
language plpgsql security definer set search_path = public as $$
declare u text; k text;
begin
  if to_regproc('net.http_post') is null then return; end if;
  select value into u from public.push_config where key = 'send_url';
  select value into k from public.push_config where key = 'public_key';
  if u is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using u, '{}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'apikey', k);
end $$;

create or replace function public.push_after_queue() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin perform public.push_kick(); exception when others then raise warning 'push kick skipped: %', sqlerrm; end;
  return null;
end $$;
drop trigger if exists push_outbox_kick on public.push_outbox;
create trigger push_outbox_kick after insert on public.push_outbox for each statement execute function public.push_after_queue();

-- friend games: who should hear about this change?
create or replace function public.push_after_friend_game() returns trigger
language plpgsql security definer set search_path = public as $$
declare n_old integer; n_new integer; mover uuid; them uuid; who text; url text; tag text;
begin
  begin
    url := './?g=' || new.code; tag := 'game-' || new.id;
    n_old := coalesce(array_length(old.moves, 1), 0); n_new := coalesce(array_length(new.moves, 1), 0);
    if tg_op = 'INSERT' then
      if new.status = 'active' then                                        -- a challenge (it starts at once)
        them := case when new.white_id = new.creator_id then new.black_id else new.white_id end;
        select handle into who from public.players where player_id = new.creator_id;
        perform public.push_queue(them, 'move', '⚔️ ' || coalesce(who, 'A friend') || ' challenged you',
          case when new.white_id = them then 'You play White: your move.' else 'You play Black. Their first move is coming.' end, url, tag);
      end if;
    elsif old.status = 'waiting' and new.status = 'active' then             -- someone accepted my link
      them := case when new.white_id = new.creator_id then new.black_id else new.white_id end;
      select handle into who from public.players where player_id = them;
      perform public.push_queue(new.creator_id, 'move', '⚔️ ' || coalesce(who, 'Your friend') || ' accepted your challenge',
        case when new.white_id = new.creator_id then 'Your move.' else 'They play White: their move first.' end, url, tag);
    elsif old.status = 'active' and new.status = 'over' then                -- the game ended
      if n_new > n_old then mover := case when n_old % 2 = 0 then new.white_id else new.black_id end;
        them := case when mover = new.white_id then new.black_id else new.white_id end;
        select handle into who from public.players where player_id = mover;
        perform public.push_queue(them, 'move', 'Game over', coalesce(who, 'Your friend') ||
          case when new.result = '1/2-1/2' then ' drew the game.' else ' won by ' || replace(coalesce(new.termination, 'checkmate'), '_', ' ') || '.' end, url, tag);
      elsif new.termination = 'resign' then
        them := case when new.result = '1-0' then new.white_id else new.black_id end;           -- the winner
        mover := case when them = new.white_id then new.black_id else new.white_id end;
        select handle into who from public.players where player_id = mover;
        perform public.push_queue(them, 'move', '🏆 You won', coalesce(who, 'Your friend') || ' resigned.', url, tag);
      end if;
    elsif old.status = 'active' and new.status = 'active' and n_new > n_old then   -- a move: is the other player away?
      mover := case when n_old % 2 = 0 then new.white_id else new.black_id end;
      them := case when mover = new.white_id then new.black_id else new.white_id end;
      if coalesce(old.last_move_at, old.started_at, old.created_at) < now() - interval '3 minutes' then
        select handle into who from public.players where player_id = mover;
        perform public.push_queue(them, 'move', '⚔️ Your move', coalesce(who, 'Your friend') || ' has moved in your game.', url, tag);
      end if;
    end if;
  exception when others then raise warning 'notification skipped: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists friend_games_push on public.friend_games;
create trigger friend_games_push after insert or update of status, moves on public.friend_games
  for each row execute function public.push_after_friend_game();

-- 6 pm your time: keep your streak (once a day, players with a streak of 2+ who haven't played today)
create or replace function public.push_queue_daily() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0; today date;
begin
  for r in select distinct s.player_id, pr.streak, pr.tz, pr.last_day from public.push_subs s
             join public.player_rewards pr on pr.player_id = s.player_id
            where coalesce((s.prefs->>'daily')::boolean, true) and pr.streak >= 2 loop
    begin
      today := (now() at time zone coalesce(r.tz, 'UTC'))::date;
      continue when extract(hour from now() at time zone coalesce(r.tz, 'UTC')) <> 18;
      continue when r.last_day is not null and r.last_day >= today;
      continue when exists (select 1 from public.push_subs where player_id = r.player_id and daily_day = today);
      update public.push_subs set daily_day = today where player_id = r.player_id;
      perform public.push_queue(r.player_id, 'daily', '🔥 Keep your ' || r.streak || '-day streak',
        'One game or today''s puzzle keeps it going. It ends at midnight.', './?open=puzzle', 'daily');
      n := n + 1;
    exception when others then raise warning 'daily reminder skipped: %', sqlerrm;
    end;
  end loop;
  return n;
end $$;

-- the sender takes up to p_limit waiting messages with the phones to send them to (each message is taken once)
create or replace function public.push_claim(p_limit integer default 25)
returns json language plpgsql security definer set search_path = public as $$
declare out json;
begin
  delete from public.push_outbox where created_at < now() - interval '1 day';
  with c as (
    update public.push_outbox set claimed_at = now()
     where id in (select id from public.push_outbox where sent_at is null and (claimed_at is null or claimed_at < now() - interval '5 minutes')
                   order by id limit greatest(1, least(p_limit, 100)) for update skip locked)
    returning *)
  select coalesce(json_agg(json_build_object('id', c.id, 'title', c.title, 'body', c.body, 'url', c.url, 'tag', c.tag,
           'subs', (select coalesce(json_agg(json_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::json)
                      from public.push_subs s where s.player_id = c.player_id and coalesce((s.prefs->>c.kind)::boolean, true)))), '[]'::json)
    into out from c;
  return out;
end $$;

-- the sender reports back: sent; phones that are gone are forgotten, others that failed are counted (5 strikes)
create or replace function public.push_done(p_id bigint, p_gone text[] default '{}', p_failed text[] default '{}')
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.push_outbox set sent_at = now() where id = p_id;
  delete from public.push_subs where endpoint = any(coalesce(p_gone, '{}'));
  update public.push_subs set fails = fails + 1 where endpoint = any(coalesce(p_failed, '{}'));
  delete from public.push_subs where fails >= 5;
  update public.push_subs set sent_at = now(), fails = 0
   where player_id = (select player_id from public.push_outbox where id = p_id) and not (endpoint = any(coalesce(p_gone, '{}') || coalesce(p_failed, '{}')));
end $$;

-- every 10 minutes: daily reminders, and a nudge for anything still waiting
create or replace function public.push_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.push_queue_daily();
  if exists (select 1 from public.push_outbox where sent_at is null) then perform public.push_kick(); end if;
end $$;
do $$
begin
  if to_regproc('cron.schedule') is not null or exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('spellbound-push', '*/10 * * * *', 'select public.push_tick()');
  end if;
end $$;

revoke all on function public.push_queue(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.push_kick() from public, anon, authenticated;
revoke all on function public.push_after_queue() from public, anon, authenticated;
revoke all on function public.push_after_friend_game() from public, anon, authenticated;
revoke all on function public.push_queue_daily() from public, anon, authenticated;
revoke all on function public.push_tick() from public, anon, authenticated;
revoke all on function public.push_claim(integer) from public, anon, authenticated;
revoke all on function public.push_done(bigint, text[], text[]) from public, anon, authenticated;
grant execute on function public.push_claim(integer) to service_role;
grant execute on function public.push_done(bigint, text[], text[]) to service_role;
revoke all on function public.push_subscribe(uuid, text, text, text, text, jsonb) from public;
revoke all on function public.push_unsubscribe(uuid, text, text) from public;
grant execute on function public.push_subscribe(uuid, text, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.push_unsubscribe(uuid, text, text) to anon, authenticated;
