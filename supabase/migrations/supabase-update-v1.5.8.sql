-- Spellbound Chess v1.5.8: limits against scripted spam, and a daily health watch.
-- Run once in Supabase -> SQL Editor, after supabase-update-v1.5.0.sql. Safe to run again. One transaction.
-- Rollback: supabase-rollback-v1.5.8.sql. Check: supabase-verify-v1.5.8.sql (every row should say PASS).
--
-- Why: one script could create unlimited players and reward rows through rewards_sync / puzzle_player and fill the
-- Free plan's 500 MB database or take every good name (publish-readiness review, 13 Dec 2026, finding H1).
-- What changes:
--   * new players: at most `new_players_per_min` a minute and `new_players_per_day` a day, site-wide
--   * reward saves: at most `sync_per_min_player` a minute and `sync_per_day_player` a day per player, and
--     `sync_per_hour_site` an hour site-wide. A retry of a save that already landed (same transaction id) is answered
--     from the ledger BEFORE any limit, exactly as before: the reward ledger is never pruned, so a save is never
--     credited twice.
--   * delete_player: a tombstone for an id that was never a player is skipped when more than
--     `unknown_tombstones_per_hour` were written in the last hour (real deletions are never limited)
--   * health_watch(), hourly with pg_cron: database size and the day's new players, reward saves and feedback;
--     past a threshold it leaves one note a day per measure in the feedback inbox (where_from 'maintenance')
-- Every limit answers with the word "busy", which the game treats as "try again shortly" and keeps unsaved rewards.
-- All numbers live in reward_config and can be changed without a new release.

begin;

insert into public.reward_config (key, value) values
  ('new_players_per_min', 30), ('new_players_per_day', 1000),
  ('sync_per_min_player', 20), ('sync_per_day_player', 400), ('sync_per_hour_site', 3000),
  ('unknown_tombstones_per_hour', 200),
  ('alert_db_mb', 300), ('alert_new_players_day', 300), ('alert_syncs_day', 20000), ('alert_feedback_day', 200)
on conflict (key) do nothing;

create index if not exists players_created_at on public.players (created_at);
create index if not exists reward_txns_created on public.reward_txns (created_at);
create index if not exists deleted_players_at on public.deleted_players (deleted_at);

create or replace function public.cfg(p_key text, p_default integer)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.reward_config where key = p_key), p_default);
$$;
revoke all on function public.cfg(text, integer) from public, anon, authenticated;

-- puzzle_player (v1.5.0) + a site-wide brake on brand-new players. Existing players are never limited here.
create or replace function public.puzzle_player(p_player_id uuid, p_secret text, p_handle text, p_start_rating integer)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare p record; hash text;
begin
  if p_secret is null or length(p_secret) < 24 then raise exception 'missing player secret'; end if;
  hash := encode(digest(p_secret, 'sha256'), 'hex');
  select * into p from public.players where player_id = p_player_id;
  if not found then
    if public.bad_handle(p_handle) then raise exception 'please pick a different name'; end if;
    if (select count(*) from public.players where created_at > now() - interval '1 minute') >= public.cfg('new_players_per_min', 30)
       or (select count(*) from public.players where created_at > now() - interval '1 day') >= public.cfg('new_players_per_day', 1000) then
      raise exception 'the leaderboard is busy, try again in a minute';
    end if;
    insert into public.players (player_id, secret_hash, handle, start_rating, rating)
    values (p_player_id, hash, p_handle,
            case when p_start_rating in (400, 800, 1200) then p_start_rating else 800 end,
            case when p_start_rating in (400, 800, 1200) then p_start_rating else 800 end);
  elsif not public.player_key_ok(p_player_id, p_secret) then
    raise exception 'this player belongs to another browser';
  end if;
end $$;
revoke all on function public.puzzle_player(uuid, text, text, integer) from public, anon, authenticated;

-- rewards_sync: patched in place from the live definition. The limits go right AFTER the duplicate check, so a
-- retried save is still answered from the ledger and never refused or counted twice.
do $$
declare src text; marker text := E'    return (public.rewards_json(r)::jsonb || \'{"duplicate": true}\'::jsonb)::json;\n  end if;\n';
  brake text := E'  -- v1.5.8: limits against scripted spam (counted from the ledger, which is never pruned)\n'
    || E'  if p_txn is not null and (\n'
    || E'       (select count(*) from public.reward_txns where player_id = p_player_id and created_at > now() - interval \'1 minute\') >= public.cfg(\'sync_per_min_player\', 20)\n'
    || E'    or (select count(*) from public.reward_txns where player_id = p_player_id and created_at > now() - interval \'1 day\') >= public.cfg(\'sync_per_day_player\', 400)\n'
    || E'    or (select count(*) from public.reward_txns where created_at > now() - interval \'1 hour\') >= public.cfg(\'sync_per_hour_site\', 3000)) then\n'
    || E'    raise exception \'busy, try again in a moment\';\n'
    || E'  end if;\n';
begin
  select pg_get_functiondef(p.oid) into src from pg_proc p
   where p.proname = 'rewards_sync' and p.pronamespace = 'public'::regnamespace;
  if src is null then raise exception 'rewards_sync not found'; end if;
  if position('v1.5.8: limits against scripted spam' in src) > 0 then return; end if;   -- already patched
  if position(marker in src) = 0 then raise exception 'rewards_sync: duplicate check not found where expected; nothing changed'; end if;
  execute replace(src, marker, marker || brake);
end $$;

-- delete_player (v1.5.0) + a cap on tombstones for ids that were never players. Real deletions are unchanged.
create or replace function public.delete_player(p_player_id uuid, p_secret text, p_client_id text default null)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare p public.players;
begin
  select * into p from public.players where player_id = p_player_id for update;
  if found then
    if p.secret_hash is null or p_secret is null or length(p_secret) < 24 or p.secret_hash <> public.sha256_hex(p_secret) then
      raise exception 'player not found or not yours';                                -- the recovery code, never a device key
    end if;
    if exists (select 1 from public.player_accounts where player_id = p_player_id) then
      raise exception 'saved_to_account: delete it from the Account section';
    end if;
    perform public.player_purge(p_player_id);
    insert into public.deleted_players (player_id) values (p_player_id) on conflict do nothing;
  elsif (select count(*) from public.deleted_players where deleted_at > now() - interval '1 hour')
        < public.cfg('unknown_tombstones_per_hour', 200) then
    insert into public.deleted_players (player_id) values (p_player_id) on conflict do nothing;   -- never a player: best effort
  end if;
  if p_client_id is not null and length(p_client_id) between 8 and 64 then
    delete from public.feedback where client_id = p_client_id and (player_id is null or player_id = p_player_id)
       and coalesce(where_from, '') not in ('dispute', 'maintenance');               -- support items stay
  end if;
end $$;
revoke all on function public.delete_player(uuid, text, text) from public;
grant execute on function public.delete_player(uuid, text, text) to anon, authenticated;

-- health_watch: hourly. One note a day per measure in the feedback inbox when something looks like spam or the
-- database is filling up. Returns what it measured.
create or replace function public.health_watch()
returns json language plpgsql security definer set search_path = public as $$
declare m jsonb; k text; lim integer; val bigint; day text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD');
begin
  m := jsonb_build_object(
    'db_mb', (pg_database_size(current_database()) / 1048576),
    'new_players_day', (select count(*) from public.players where created_at > now() - interval '1 day'),
    'syncs_day', (select count(*) from public.reward_txns where created_at > now() - interval '1 day'),
    'feedback_day', (select count(*) from public.feedback where created_at > now() - interval '1 day' and coalesce(where_from, '') <> 'maintenance'));
  foreach k in array array['db_mb', 'new_players_day', 'syncs_day', 'feedback_day'] loop
    val := (m->>k)::bigint;
    lim := public.cfg('alert_' || k, case k when 'db_mb' then 300 when 'new_players_day' then 300 when 'syncs_day' then 20000 else 200 end);
    if val >= lim and not exists (select 1 from public.feedback where client_id = 'health-' || day || '-' || k) then
      insert into public.feedback (message, name, client_id, where_from, context)
      values (left(format('Health watch: %s is %s (alert at %s). If this is not real players, it may be a script: '
                          || 'see README, "Spam limits and the health watch".', k, val, lim), 1000),
              'maintenance', 'health-' || day || '-' || k, 'maintenance', m || jsonb_build_object('measure', k));
    end if;
  end loop;
  return m;
end $$;
revoke all on function public.health_watch() from public, anon, authenticated;

do $$ begin
  if to_regnamespace('cron') is null then                       -- pg_cron is already on since v1.5.0; this is a safety net
    create extension if not exists pg_cron with schema pg_catalog;
  end if;
end $$;
select cron.schedule('spellbound-health-watch', '41 * * * *', 'select public.health_watch()');

commit;
