-- Spellbound Chess v1.5.0: optional accounts and cross-device recovery.
-- Run once in Supabase → SQL Editor, after supabase-update-v1.4.1.sql. Safe to run again.
-- Rollback: supabase-rollback-v1.5.0.sql. Design: "Spellbound Chess v1.5.0: accounts and cross-device recovery".
--
-- What this does
--  * An account (a Supabase Auth user) points at one existing player_id. No player data moves or merges.
--  * Each signed-in device gets its own revocable key. player_key_ok() accepts the recovery secret or an active key;
--    the 5 functions that compared secret_hash call it instead. Nothing else in them changes, nor their arguments.
--  * Account steps need a session created by an email code in the last 10 minutes ("fresh"). Replacing the backup
--    code, signing out other devices and deleting the account need a code typed after the step was requested.
--    Token refresh never counts: freshness comes from auth.sessions.created_at and the token's amr time.
--  * Notices tell every device of a player about links, new devices and replaced codes. Past codes can dispute.
--  * Deletion: the player data and the Auth user are deleted in one transaction. If the Auth delete fails, the job
--    row (account_deletions) keeps the error and later calls retry it; no Edge Function is involved.
--  * Deletion and credential changes are refused only under an admin hold (never automatically). Disputes are kept
--    when a player is deleted, so the evidence survives for support.
--  * Unlinking a player (admin, or the Auth user deleted any way) revokes every device key of that link.
-- Existing players, games, ratings, friends, runes, embers, badges, streaks and purchases are untouched.
-- The whole file runs as one transaction: if any statement fails, nothing is changed.

begin;

-- ---------------------------------------------------------------- tables
alter table public.players add column if not exists secret_replaced_at timestamptz;

create table if not exists public.player_accounts (
  user_id              uuid primary key references auth.users (id) on delete cascade,
  player_id            uuid not null unique references public.players (player_id) on delete cascade,
  linked_at            timestamptz not null default now(),
  link_method          text not null check (link_method in ('recovery_code', 'this_device')),
  request_id           text not null,
  result               jsonb,
  sessions_valid_after timestamptz,
  hold_until           timestamptz,
  hold_reason          text
);

create table if not exists public.player_keys (
  key_id         uuid primary key,
  player_id      uuid not null references public.players (player_id) on delete cascade,
  key_hash       text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  user_id        uuid,
  session_id     uuid,
  label          text check (length(label) <= 60),
  created_at     timestamptz not null default now(),
  last_used_at   timestamptz not null default now(),
  revoked_at     timestamptz,
  revoked_reason text
);
create index if not exists player_keys_lookup on public.player_keys (player_id, key_hash) where revoked_at is null;

create table if not exists public.player_secret_history (
  id          bigserial primary key,
  player_id   uuid not null references public.players (player_id) on delete cascade,
  secret_hash text not null,
  valid_from  timestamptz,
  valid_to    timestamptz not null default now(),
  replaced_by uuid,
  reason      text
);
create index if not exists player_secret_history_player on public.player_secret_history (player_id, secret_hash);

create table if not exists public.player_notices (
  id        bigserial primary key,
  player_id uuid not null references public.players (player_id) on delete cascade,
  kind      text not null check (kind in ('linked', 'new_device', 'code_replaced', 'devices_signed_out', 'dispute_filed', 'unlinked')),
  at        timestamptz not null default now(),
  detail    jsonb not null default '{}'
);
create index if not exists player_notices_player on public.player_notices (player_id, at);

create table if not exists public.link_disputes (
  id           bigserial primary key,
  player_id    uuid not null,                       -- no foreign key: a dispute outlives the player's deletion
  filed_at     timestamptz not null default now(),
  code_version text not null,                       -- which credential filed it: 'code:<hash prefix>' or 'key:<key id>'
  contact      text not null check (length(contact) between 3 and 120),
  note         text check (length(note) <= 1000),
  status       text not null default 'open' check (status in ('open', 'upheld', 'rejected')),
  resolution   text,
  resolved_at  timestamptz                          -- set when status leaves 'open'; kept 365 days after
);
alter table public.link_disputes add column if not exists resolved_at timestamptz;
create index if not exists link_disputes_player on public.link_disputes (player_id, filed_at);

create table if not exists public.account_actions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null,
  kind              text not null check (kind in ('new_backup_code', 'sign_out_others', 'delete_account')),
  requested_at      timestamptz not null default clock_timestamp(),
  requested_session uuid,
  expires_at        timestamptz not null default clock_timestamp() + interval '15 minutes',
  confirmed_at      timestamptz,
  confirmed_session uuid,
  request_id        text,
  result            jsonb,
  auth_signout_at   timestamptz
);
create index if not exists account_actions_user on public.account_actions (user_id, requested_at);

create table if not exists public.account_events (
  id         bigserial primary key,
  player_id  uuid,
  user_id    uuid,
  session_id uuid,
  kind       text not null,
  at         timestamptz not null default now(),
  detail     jsonb not null default '{}'
);
create index if not exists account_events_player on public.account_events (player_id, at);
create index if not exists account_events_user on public.account_events (user_id, at);

create table if not exists public.account_deletions (
  user_id           uuid primary key,
  player_id         uuid,
  requested_at      timestamptz not null default now(),
  player_deleted_at timestamptz,
  auth_deleted_at   timestamptz,
  attempts          integer not null default 0,
  last_error        text,
  last_attempt_at   timestamptz,
  alerted_at        timestamptz                     -- when a person was told about it (feedback inbox)
);
alter table public.account_deletions add column if not exists last_attempt_at timestamptz;
alter table public.account_deletions add column if not exists alerted_at timestamptz;

-- one row per maintenance run, so it can be seen working (kept 30 days)
create table if not exists public.maintenance_runs (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  summary jsonb not null
);
create index if not exists maintenance_runs_at on public.maintenance_runs (at);
create index if not exists player_notices_at on public.player_notices (at);
create index if not exists account_events_at on public.account_events (at);
create index if not exists account_actions_expiry on public.account_actions (expires_at);
create index if not exists player_keys_revoked on public.player_keys (revoked_at) where revoked_at is not null;
create index if not exists player_keys_idle on public.player_keys (last_used_at) where revoked_at is null;
create index if not exists player_secret_history_valid_to on public.player_secret_history (valid_to);

create table if not exists public.account_diag (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  op          text not null,
  outcome     text not null,
  category    text,
  app_version text,
  platform    text,
  ms          integer
);
create index if not exists account_diag_at on public.account_diag (at);

do $$ declare t text; begin
  foreach t in array array['player_accounts', 'player_keys', 'player_secret_history', 'player_notices', 'link_disputes',
                           'account_actions', 'account_events', 'account_deletions', 'account_diag', 'maintenance_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- housekeeping: Supabase's default extra grants, not usable through the API
revoke truncate, references, trigger on public.games, public.today_board, public.puzzle_board, public.puzzle_history from anon, authenticated;

-- ---------------------------------------------------------------- shared helpers
create or replace function public.sha256_hex(p text) returns text
language sql immutable set search_path = public, extensions as $$ select encode(digest(p, 'sha256'), 'hex') $$;

-- true when p_secret is this player's current recovery secret or an active device key
create or replace function public.player_key_ok(p_player_id uuid, p_secret text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  if p_player_id is null or p_secret is null or length(p_secret) < 24 or length(p_secret) > 200 then return false; end if;
  h := public.sha256_hex(p_secret);
  if exists (select 1 from public.players where player_id = p_player_id and secret_hash = h) then return true; end if;
  update public.player_keys set last_used_at = now()
   where player_id = p_player_id and key_hash = h and revoked_at is null
     and last_used_at < now() - interval '1 hour' and last_used_at > now() - interval '180 days';   -- an expired key stays expired
  return exists (select 1 from public.player_keys
                  where player_id = p_player_id and key_hash = h and revoked_at is null
                    and last_used_at > now() - interval '180 days');
end $$;

-- true when this player's code was once valid (a replaced code): notices and disputes only
create or replace function public.player_past_code(p_player_id uuid, p_secret text)
returns bigint language sql stable security definer set search_path = public, extensions as $$
  select max(id) from public.player_secret_history
   where player_id = p_player_id and p_secret is not null and secret_hash = public.sha256_hex(p_secret);
$$;

create or replace function public.mask_email(e text) returns text language sql immutable as $$
  select case when e is null or position('@' in e) < 2 then null
              else left(e, 1) || '•••@' || left(split_part(e, '@', 2), 1) || '•••.' || regexp_replace(split_part(e, '@', 2), '^.*\.', '') end;
$$;

create or replace function public.account_event(p_player uuid, p_user uuid, p_session uuid, p_kind text, p_detail jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into public.account_events (player_id, user_id, session_id, kind, detail) values (p_player, p_user, p_session, p_kind, coalesce(p_detail, '{}'));
$$;

-- true while an admin hold is on this player: no credential changes, no deletion. Only an admin sets it.
create or replace function public.player_held(p_player_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.player_accounts where player_id = p_player_id and hold_until > now());
$$;

-- The signed-in caller. p_need: 'any' (not cut off) or 'fresh' (a session made by an email code in the last 10
-- minutes). Raises an error whose message is the category the game shows. Token refresh never makes a session
-- fresh: auth.sessions.created_at and the amr time are both set at sign-in only.
create or replace function public.account_ctx(p_need text default 'any')
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare v_uid uuid; claims jsonb; sid uuid; v_created timestamptz; cut timestamptz; amr_at timestamptz; fresh boolean;
begin
  v_uid := auth.uid();
  claims := coalesce(auth.jwt(), '{}'::jsonb);
  if v_uid is null or coalesce((claims->>'is_anonymous')::boolean, false) then raise exception 'not_signed_in'; end if;
  -- an account being deleted can't link, restore or change anything while its deletion is finished
  if exists (select 1 from public.account_deletions where user_id = v_uid) then raise exception 'deleted'; end if;
  begin sid := (claims->>'session_id')::uuid; exception when others then sid := null; end;
  if sid is null then raise exception 'session_ended'; end if;
  select s.created_at into v_created from auth.sessions s where s.id = sid and s.user_id = v_uid;
  if not found then raise exception 'session_ended'; end if;
  select sessions_valid_after into cut from public.player_accounts where user_id = v_uid;
  if cut is not null and v_created < cut then raise exception 'session_cut_off'; end if;
  select max(to_timestamp((e->>'timestamp')::double precision)) into amr_at
    from jsonb_array_elements(case when jsonb_typeof(claims->'amr') = 'array' then claims->'amr' else '[]'::jsonb end) e
   where e->>'method' in ('otp', 'magiclink', 'email/signup');
  fresh := v_created > now() - interval '10 minutes' and amr_at is not null and amr_at > now() - interval '10 minutes';
  if p_need = 'fresh' and not fresh then raise exception 'not_fresh'; end if;
  return jsonb_build_object('uid', v_uid, 'sid', sid, 'created', v_created, 'fresh', fresh);
end $$;

-- issue (or re-issue, idempotently) a device key
create or replace function public.account_issue_key(p_player_id uuid, p_user uuid, p_session uuid, p_key_id uuid, p_key_hash text, p_label text)
returns text language plpgsql security definer set search_path = public as $$
declare k public.player_keys; lru uuid;
begin
  if p_key_id is null or p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' or length(coalesce(p_label, '')) > 60 then raise exception 'bad_request'; end if;
  select * into k from public.player_keys where key_id = p_key_id;
  if found then
    if k.player_id = p_player_id and k.key_hash = p_key_hash and k.revoked_at is null then return 'existing'; end if;
    raise exception 'bad_request';
  end if;
  if (select count(*) from public.player_keys where player_id = p_player_id and revoked_at is null) >= 20 then
    select key_id into lru from public.player_keys where player_id = p_player_id and revoked_at is null order by last_used_at limit 1;
    update public.player_keys set revoked_at = now(), revoked_reason = 'limit' where key_id = lru;
  end if;
  begin
    insert into public.player_keys (key_id, player_id, key_hash, user_id, session_id, label)
    values (p_key_id, p_player_id, p_key_hash, p_user, p_session, nullif(left(p_label, 60), ''));
  exception when unique_violation then                       -- the same key sent twice at the same moment
    if exists (select 1 from public.player_keys where key_id = p_key_id and player_id = p_player_id and key_hash = p_key_hash and revoked_at is null) then
      return 'existing';
    end if;
    raise exception 'bad_request';
  end;
  return 'new';
end $$;

create or replace function public.account_player_json(p_player_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('player_id', player_id, 'handle', handle, 'rating', round(rating), 'games', games, 'start_rating', start_rating)
    from public.players where player_id = p_player_id;
$$;

-- ---------------------------------------------------------------- the 5 functions that check a secret
-- (bodies as in production v1.4.1; only the secret comparison changes to player_key_ok)
create or replace function public.puzzle_player(p_player_id uuid, p_secret text, p_handle text, p_start_rating integer)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare p record; hash text;
begin
  if p_secret is null or length(p_secret) < 24 then raise exception 'missing player secret'; end if;
  hash := encode(digest(p_secret, 'sha256'), 'hex');
  select * into p from public.players where player_id = p_player_id;
  if not found then
    if public.bad_handle(p_handle) then raise exception 'please pick a different name'; end if;
    insert into public.players (player_id, secret_hash, handle, start_rating, rating)
    values (p_player_id, hash, p_handle,
            case when p_start_rating in (400, 800, 1200) then p_start_rating else 800 end,
            case when p_start_rating in (400, 800, 1200) then p_start_rating else 800 end);
  elsif not public.player_key_ok(p_player_id, p_secret) then
    raise exception 'this player belongs to another browser';
  end if;
end $$;

create or replace function public.puzzle_finish(p_player_id uuid, p_secret text, p_day integer, p_solved boolean, p_mistakes integer)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare r record; place integer; total integer;
begin
  if p_secret is null or not public.player_key_ok(p_player_id, p_secret) then
    raise exception 'player not found or not yours';
  end if;
  if p_solved and exists (select 1 from public.puzzle_results where player_id = p_player_id and day = p_day
                          and finished_at is null and now() - started_at < interval '3 seconds') then
    raise exception 'that was too fast to be real';
  end if;
  update public.puzzle_results
     set finished_at = now(), solved = p_solved, mistakes = greatest(0, least(p_mistakes, 99)),
         ms = least(2147483647, (extract(epoch from now() - started_at) * 1000)::bigint)::int
   where player_id = p_player_id and day = p_day and finished_at is null;
  select * into r from public.puzzle_results where player_id = p_player_id and day = p_day;
  if not found then raise exception 'open the puzzle first'; end if;
  select rank, (select count(*) from public.puzzle_board where day = p_day) into place, total
    from public.puzzle_board where day = p_day and player_id = p_player_id;
  return json_build_object('solved', r.solved, 'ms', r.ms, 'mistakes', r.mistakes, 'rank', place, 'of', total,
                           'streak', public.puzzle_streak(p_player_id, p_day));
end $$;

create or replace function public.rename_player(p_player_id uuid, p_secret text, p_handle text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.bad_handle(p_handle) then raise exception 'please pick a different name'; end if;
  if not public.player_key_ok(p_player_id, p_secret) then raise exception 'player not found or not yours'; end if;
  update public.players set handle = p_handle where player_id = p_player_id;
  if not found then raise exception 'player not found or not yours'; end if;
end $$;

-- everything delete_player removes, without the ownership check (used by delete_player and account deletion)
create or replace function public.player_purge(p_player_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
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
  delete from public.account_events where player_id = p_player_id;
  delete from public.players where player_id = p_player_id;   -- cascades: rewards, ledger, keys, link, notices, history (disputes stay)
  insert into public.deleted_players (player_id) values (p_player_id) on conflict do nothing;
end $$;

-- A player saved to an account is deleted from the account (code re-checked), never with a device credential alone.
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
  end if;
  insert into public.deleted_players (player_id) values (p_player_id) on conflict do nothing;
  if p_client_id is not null and length(p_client_id) between 8 and 64 then
    delete from public.feedback where client_id = p_client_id and (player_id is null or player_id = p_player_id)
       and coalesce(where_from, '') not in ('dispute', 'maintenance');               -- support items stay
  end if;
end $$;

-- submit_game: patched in place from the live definition (only its secret comparison changes)
do $$
declare src text;
begin
  select pg_get_functiondef(p.oid) into src from pg_proc p
   where p.proname = 'submit_game' and p.pronamespace = 'public'::regnamespace;
  if src is null then raise exception 'submit_game not found'; end if;
  if position('elsif p.secret_hash is null or p.secret_hash <> hash then' in src) > 0 then
    src := replace(src, 'elsif p.secret_hash is null or p.secret_hash <> hash then',
                        'elsif not public.player_key_ok(p_player_id, p_secret) then');
    execute src;
  elsif position('player_key_ok' in src) = 0 then
    raise exception 'submit_game has an unexpected shape; not patched';
  end if;
end $$;

-- ---------------------------------------------------------------- account functions (signed-in session)
create or replace function public.account_status(p_key_id uuid default null)
returns json language plpgsql security definer set search_path = public, auth as $$
declare c jsonb; a public.player_accounts; email text;
begin
  c := public.account_ctx('any');
  select u.email into email from auth.users u where u.id = (c->>'uid')::uuid;
  select * into a from public.player_accounts where user_id = (c->>'uid')::uuid;
  if not found then
    return json_build_object('email', email, 'fresh', c->'fresh', 'player', null);
  end if;
  return json_build_object(
    'email', email, 'fresh', c->'fresh', 'player', public.account_player_json(a.player_id), 'linked_at', a.linked_at,
    'hold', case when a.hold_until > now() then json_build_object('until', a.hold_until) end,
    'devices', coalesce((select json_agg(json_build_object('key_id', key_id, 'label', label, 'created_at', created_at,
                         'last_used_at', last_used_at, 'current', key_id = p_key_id) order by last_used_at desc)
                         from public.player_keys where player_id = a.player_id and revoked_at is null), '[]'),
    'disputes', (select count(*) from public.link_disputes where player_id = a.player_id and status = 'open'));
end $$;

-- link an existing player to this account; proof = its CURRENT recovery secret. Refusals are answered (and logged),
-- not raised, so the log survives.
create or replace function public.account_link(p_request_id text, p_player_id uuid, p_recovery_secret text,
                                               p_key_id uuid, p_key_hash text, p_label text, p_method text default 'recovery_code')
returns json language plpgsql security definer set search_path = public, auth, extensions as $$
declare c jsonb; v_uid uuid; v_sid uuid; a public.player_accounts; p public.players; res jsonb; email text;
begin
  c := public.account_ctx('fresh'); v_uid := (c->>'uid')::uuid; v_sid := (c->>'sid')::uuid;
  if p_request_id is null or length(p_request_id) not between 8 and 64 or p_player_id is null then raise exception 'bad_request'; end if;
  if (select count(*) from public.account_events where user_id = v_uid and kind = 'link_refused' and at > now() - interval '1 hour') >= 10 then
    return json_build_object('error', 'rate_limited');
  end if;
  select * into a from public.player_accounts where user_id = v_uid for update;
  if found then
    if a.request_id = p_request_id then return a.result; end if;                    -- a resend: the same answer
    if a.player_id = p_player_id then                                               -- already linked here: a restore
      if (a.hold_until > now()) then return json_build_object('error', 'held'); end if;
      perform public.account_issue_key(p_player_id, v_uid, v_sid, p_key_id, p_key_hash, p_label);
      perform public.account_event(p_player_id, v_uid, v_sid, 'restore', jsonb_build_object('key_id', p_key_id, 'label', p_label));
      return (public.account_player_json(p_player_id) || jsonb_build_object('key_id', p_key_id, 'already_linked', true))::json;
    end if;
    perform public.account_event(p_player_id, v_uid, v_sid, 'link_refused', '{"reason":"account_has_player"}');
    return json_build_object('error', 'account_has_player');
  end if;
  if exists (select 1 from public.deleted_players where player_id = p_player_id) then
    perform public.account_event(p_player_id, v_uid, v_sid, 'link_refused', '{"reason":"deleted"}');
    return json_build_object('error', 'deleted');
  end if;
  select * into p from public.players where player_id = p_player_id for update;
  if not found or p.secret_hash is null or p_recovery_secret is null or length(p_recovery_secret) < 24
     or p.secret_hash <> public.sha256_hex(p_recovery_secret) then
    perform public.account_event(case when found then p_player_id end, v_uid, v_sid, 'link_refused', '{"reason":"recovery_invalid"}');
    return json_build_object('error', 'recovery_invalid');
  end if;
  if p.handle is null or length(p.handle) = 0 then return json_build_object('error', 'needs_name'); end if;
  if exists (select 1 from public.player_accounts where player_id = p_player_id) then
    perform public.account_event(p_player_id, v_uid, v_sid, 'link_refused', '{"reason":"already_linked_other"}');
    insert into public.player_notices (player_id, kind, detail) values (p_player_id, 'linked', jsonb_build_object('attempt', true, 'label', left(p_label, 60)));
    return json_build_object('error', 'already_linked_other');
  end if;
  res := public.account_player_json(p_player_id) || jsonb_build_object('key_id', p_key_id);
  begin
    insert into public.player_accounts (user_id, player_id, link_method, request_id, result)
    values (v_uid, p_player_id, case when p_method = 'this_device' then 'this_device' else 'recovery_code' end, p_request_id, res);
  exception when unique_violation then                                               -- a simultaneous link won
    return json_build_object('error', case when exists (select 1 from public.player_accounts where user_id = v_uid)
                                            then 'account_has_player' else 'already_linked_other' end);
  end;
  perform public.account_issue_key(p_player_id, v_uid, v_sid, p_key_id, p_key_hash, p_label);
  select u.email into email from auth.users u where u.id = v_uid;
  insert into public.player_notices (player_id, kind, detail)
  values (p_player_id, 'linked', jsonb_build_object('email', public.mask_email(email), 'label', left(p_label, 60)));
  perform public.account_event(p_player_id, v_uid, v_sid, 'linked', jsonb_build_object('key_id', p_key_id, 'label', p_label, 'method', p_method));
  return res::json;
end $$;

create or replace function public.account_restore(p_key_id uuid, p_key_hash text, p_label text)
returns json language plpgsql security definer set search_path = public as $$
declare c jsonb; v_uid uuid; v_sid uuid; a public.player_accounts; issued text;
begin
  c := public.account_ctx('fresh'); v_uid := (c->>'uid')::uuid; v_sid := (c->>'sid')::uuid;
  select * into a from public.player_accounts where user_id = v_uid;
  if not found then return json_build_object('error', 'no_player'); end if;
  if a.hold_until > now() then return json_build_object('error', 'held'); end if;
  issued := public.account_issue_key(a.player_id, v_uid, v_sid, p_key_id, p_key_hash, p_label);
  if issued = 'new' then
    insert into public.player_notices (player_id, kind, detail) values (a.player_id, 'new_device', jsonb_build_object('label', left(p_label, 60)));
    perform public.account_event(a.player_id, v_uid, v_sid, 'restore', jsonb_build_object('key_id', p_key_id, 'label', p_label));
  end if;
  return (public.account_player_json(a.player_id) || jsonb_build_object('key_id', p_key_id))::json;
end $$;

create or replace function public.account_revoke_key(p_key_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare c jsonb; v_uid uuid; a public.player_accounts;
begin
  c := public.account_ctx('fresh'); v_uid := (c->>'uid')::uuid;
  select * into a from public.player_accounts where user_id = v_uid;
  if not found then return json_build_object('error', 'no_player'); end if;
  update public.player_keys set revoked_at = coalesce(revoked_at, now()), revoked_reason = coalesce(revoked_reason, 'revoked')
   where key_id = p_key_id and player_id = a.player_id;
  if not found then return json_build_object('error', 'bad_request'); end if;
  perform public.account_event(a.player_id, v_uid, (c->>'sid')::uuid, 'key_revoked', jsonb_build_object('key_id', p_key_id));
  return json_build_object('ok', true);
end $$;

-- start a high-risk step; the game then asks for a new email code and confirms with the new session
create or replace function public.account_begin(p_kind text)
returns json language plpgsql security definer set search_path = public as $$
declare c jsonb; v_uid uuid; r public.account_actions;
begin
  c := public.account_ctx('any'); v_uid := (c->>'uid')::uuid;
  if p_kind not in ('new_backup_code', 'sign_out_others', 'delete_account') then raise exception 'bad_request'; end if;
  if public.player_held((select player_id from public.player_accounts where user_id = v_uid)) then
    return json_build_object('error', 'held');
  end if;
  if (select count(*) from public.account_actions where user_id = v_uid and requested_at > now() - interval '1 hour') >= 10 then
    return json_build_object('error', 'rate_limited');
  end if;
  insert into public.account_actions (user_id, kind, requested_session) values (v_uid, p_kind, (c->>'sid')::uuid) returning * into r;
  return json_build_object('action_id', r.id, 'kind', r.kind, 'requested_at', r.requested_at, 'expires_at', r.expires_at);
end $$;

-- run a high-risk step. The session must be fresh, NEWER than the request and not the requesting session.
-- p_new_recovery_hash: sha256 of the new code the device made (new_backup_code, sign_out_others).
-- p_keep_key_id: this device's key, kept by sign_out_others.
create or replace function public.account_confirm(p_action_id uuid, p_request_id text, p_new_recovery_hash text default null, p_keep_key_id uuid default null)
returns json language plpgsql security definer set search_path = public, auth as $$
declare c jsonb; v_uid uuid; v_sid uuid; r public.account_actions; a public.player_accounts; old_hash text; res jsonb; d public.account_deletions;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into r from public.account_actions where id = p_action_id and user_id = v_uid for update;
  if not found then raise exception 'bad_request'; end if;
  if r.confirmed_at is not null then                                                 -- a resend: the same answer
    if r.kind <> 'delete_account' then perform public.account_ctx('any'); end if;
    if r.kind = 'delete_account' then
      perform public.account_delete_auth(v_uid);
      select * into d from public.account_deletions where user_id = v_uid;
      return (r.result || jsonb_build_object('auth_deleted', d.auth_deleted_at is not null))::json;
    end if;
    return r.result::json;
  end if;
  c := public.account_ctx('fresh'); v_sid := (c->>'sid')::uuid;
  if r.expires_at < now() then return json_build_object('error', 'expired'); end if;
  if v_sid = r.requested_session or (c->>'created')::timestamptz <= r.requested_at then
    return json_build_object('error', 'not_reverified');
  end if;
  select * into a from public.player_accounts where user_id = v_uid for update;
  if r.kind <> 'delete_account' then
    if not found then return json_build_object('error', 'no_player'); end if;
    if public.player_held(a.player_id) then return json_build_object('error', 'held'); end if;
    if p_new_recovery_hash is null or p_new_recovery_hash !~ '^[0-9a-f]{64}$' then raise exception 'bad_request'; end if;
    select secret_hash into old_hash from public.players where player_id = a.player_id for update;
    if old_hash is not null and old_hash <> p_new_recovery_hash then
      insert into public.player_secret_history (player_id, secret_hash, valid_from, replaced_by, reason)
      select a.player_id, old_hash, coalesce(secret_replaced_at, created_at), v_uid, r.kind from public.players where player_id = a.player_id;
    end if;
    update public.players set secret_hash = p_new_recovery_hash, secret_replaced_at = now() where player_id = a.player_id;
    if r.kind = 'sign_out_others' then
      update public.player_keys set revoked_at = now(), revoked_reason = 'signed_out_others'
       where player_id = a.player_id and revoked_at is null and key_id is distinct from p_keep_key_id;
      update public.player_accounts set sessions_valid_after = (c->>'created')::timestamptz where user_id = v_uid;
      insert into public.player_notices (player_id, kind) values (a.player_id, 'devices_signed_out');
    else
      insert into public.player_notices (player_id, kind) values (a.player_id, 'code_replaced');
    end if;
    perform public.account_event(a.player_id, v_uid, v_sid, r.kind, jsonb_build_object('action_id', r.id));
    res := jsonb_build_object('ok', true, 'kind', r.kind);
  else
    if a.player_id is not null and public.player_held(a.player_id) then return json_build_object('error', 'held'); end if;
    insert into public.account_deletions (user_id, player_id) values (v_uid, a.player_id) on conflict (user_id) do nothing;
    if a.player_id is not null then perform public.player_purge(a.player_id); end if;
    delete from public.account_events where user_id = v_uid;                     -- the account's log
    delete from public.account_actions where user_id = v_uid and id <> r.id;     -- its other requests (this one goes with the job)
    update public.account_deletions set player_deleted_at = coalesce(player_deleted_at, now()) where user_id = v_uid;
    res := jsonb_build_object('ok', true, 'kind', r.kind);
  end if;
  update public.account_actions set confirmed_at = now(), confirmed_session = v_sid, request_id = p_request_id, result = res where id = r.id;
  if r.kind = 'delete_account' then
    perform public.account_delete_auth(v_uid);
    select * into d from public.account_deletions where user_id = v_uid;
    res := res || jsonb_build_object('auth_deleted', d.auth_deleted_at is not null);
  end if;
  return res::json;
end $$;

-- step B of a deletion: remove the Auth user, in the same transaction. On failure the job row keeps last_error and
-- account_maintenance() retries it (backing off, up to 10 attempts; then it is reported as exhausted).
-- Never deletes an Auth user that has a player linked (account_ctx refuses linking while a job exists, so this is a guard).
create or replace function public.account_delete_auth(p_user uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  update public.account_deletions set attempts = attempts + 1, last_attempt_at = now()
   where user_id = p_user and auth_deleted_at is null;
  if not found then return; end if;
  if exists (select 1 from public.player_accounts where user_id = p_user) then
    update public.account_deletions set last_error = 'has_player: not deleted; needs a person to look' where user_id = p_user;
    return;
  end if;
  begin
    delete from auth.users where id = p_user;
    update public.account_deletions set auth_deleted_at = now(), last_error = null where user_id = p_user;
  exception when others then
    update public.account_deletions set last_error = left(sqlerrm, 200) where user_id = p_user;
  end;
end $$;

create or replace function public.account_action_done(p_action_id uuid, p_step text)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_step <> 'auth_signout' then raise exception 'bad_request'; end if;
  update public.account_actions set auth_signout_at = coalesce(auth_signout_at, now())
   where id = p_action_id and user_id = auth.uid() and confirmed_at is not null;
  return json_build_object('ok', found);
end $$;

-- ---------------------------------------------------------------- device functions (public key + own credential)
create or replace function public.device_sign_out(p_player_id uuid, p_key_secret text)
returns json language plpgsql security definer set search_path = public as $$
begin
  if p_key_secret is null or length(p_key_secret) < 24 then return json_build_object('ok', true); end if;
  update public.player_keys set revoked_at = now(), revoked_reason = 'signed_out'
   where player_id = p_player_id and key_hash = public.sha256_hex(p_key_secret) and revoked_at is null;
  if found then perform public.account_event(p_player_id, null, null, 'device_signed_out', '{}'); end if;
  return json_build_object('ok', true);
end $$;

create or replace function public.player_notices(p_player_id uuid, p_secret text)
returns json language plpgsql security definer set search_path = public as $$
declare current_ok boolean; past bigint; revoked boolean;
begin
  current_ok := public.player_key_ok(p_player_id, p_secret);
  past := case when current_ok then null else public.player_past_code(p_player_id, p_secret) end;
  revoked := not current_ok and exists (select 1 from public.player_keys where player_id = p_player_id
                                          and key_hash = public.sha256_hex(coalesce(p_secret, ''))
                                          and (revoked_at is not null or last_used_at <= now() - interval '180 days'));
  if not current_ok and past is null and not revoked then
    return json_build_object('state', case when exists (select 1 from public.deleted_players where player_id = p_player_id) then 'deleted' else 'unknown' end);
  end if;
  if not current_ok then                                -- a past code or a signed-out key learns only that, never details
    return json_build_object('state', case when revoked then 'revoked' else 'replaced' end);
  end if;
  return json_build_object(
    'state', 'ok',
    'linked', exists (select 1 from public.player_accounts where player_id = p_player_id),
    'notices', coalesce((select json_agg(json_build_object('id', id, 'kind', kind, 'at', at, 'detail', detail) order by at desc)
                          from public.player_notices where player_id = p_player_id and at > now() - interval '90 days'), '[]'));
end $$;

create or replace function public.link_dispute(p_player_id uuid, p_secret text, p_contact text, p_note text)
returns json language plpgsql security definer set search_path = public as $$
declare h text; version text; past public.player_secret_history; k uuid; did bigint;
begin
  if p_contact is null or length(trim(p_contact)) not between 3 and 120 or length(coalesce(p_note, '')) > 1000 then raise exception 'bad_request'; end if;
  if p_secret is null or length(p_secret) < 24 then return json_build_object('error', 'recovery_invalid'); end if;
  -- one report at a time per player, so the limits below hold under simultaneous submissions
  perform pg_advisory_xact_lock(hashtextextended('link_dispute:' || p_player_id::text, 0));
  h := public.sha256_hex(p_secret);
  -- which credential is filing: each recovery code (current or past) and each device key has its own limit
  if exists (select 1 from public.players where player_id = p_player_id and secret_hash = h) then
    version := 'code:' || left(h, 16);
  else
    select key_id into k from public.player_keys where player_id = p_player_id and key_hash = h and revoked_at is null
       and last_used_at > now() - interval '180 days';
    if k is not null then version := 'key:' || k::text;
    else
      select * into past from public.player_secret_history where player_id = p_player_id and secret_hash = h order by id desc limit 1;
      if found and past.valid_to >= now() - interval '180 days' then version := 'code:' || left(h, 16); end if;
    end if;                                       -- a code replaced more than 180 days ago can no longer report
  end if;
  if version is null then return json_build_object('error', 'recovery_invalid'); end if;
  if (select count(*) from public.link_disputes where player_id = p_player_id and code_version = version and filed_at > now() - interval '1 day') >= 3
     or (select count(*) from public.link_disputes where player_id = p_player_id and filed_at > now() - interval '1 day') >= 10 then
    return json_build_object('error', 'rate_limited');
  end if;
  insert into public.link_disputes (player_id, code_version, contact, note) values (p_player_id, version, trim(p_contact), p_note) returning id into did;
  insert into public.player_notices (player_id, kind) values (p_player_id, 'dispute_filed');
  perform public.account_event(p_player_id, null, null, 'dispute_filed', jsonb_build_object('dispute_id', did));
  insert into public.feedback (message, name, client_id, player_id, where_from, app_version, context)
  values (left('Link dispute #' || did || ': ' || coalesce(nullif(p_note, ''), '(no note)'), 1000), left(trim(p_contact), 40),
          'dispute-' || did, null, 'dispute', null,           -- not tied to the player row, so deleting the player keeps it
          jsonb_build_object('dispute_id', did, 'player_id', p_player_id));
  return json_build_object('ok', true);
end $$;

create or replace function public.account_diag_log(p_op text, p_outcome text, p_category text, p_app_version text, p_platform text, p_ms integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_op not in ('sign_in', 'verify', 'link', 'restore', 'revoke', 'new_backup_code', 'sign_out_others', 'delete', 'sign_out', 'notices', 'dispute', 'switch')
     or p_outcome not in ('started', 'succeeded', 'failed')
     or (p_category is not null and p_category !~ '^[a-z_]{1,32}$')
     or (p_platform is not null and p_platform not in ('web', 'tableau', 'android', 'ios'))
     or (p_app_version is not null and p_app_version !~ '^[0-9.]{1,12}$') then
    raise exception 'bad_request';
  end if;
  -- flood caps: far above real traffic, and low enough that the table can never fill the database (Free plan: 500 MB)
  if (select count(*) from public.account_diag where at > now() - interval '1 minute') >= 300
     or (select count(*) from (select 1 from public.account_diag where at > now() - interval '1 day' limit 5000) x) >= 5000 then return; end if;
  insert into public.account_diag (op, outcome, category, app_version, platform, ms)
  values (p_op, p_outcome, p_category, p_app_version, p_platform, least(greatest(coalesce(p_ms, 0), 0), 600000));
end $$;

-- ---------------------------------------------------------------- admin (SQL editor only; no grants)
create or replace function public.admin_unlink(p_player_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.player_accounts;
begin
  select * into a from public.player_accounts where player_id = p_player_id for update;
  if not found then raise exception 'not linked'; end if;
  update public.player_keys set revoked_at = now(), revoked_reason = 'admin_unlink' where player_id = p_player_id and user_id = a.user_id and revoked_at is null;
  delete from public.player_accounts where player_id = p_player_id;
  insert into public.player_notices (player_id, kind) values (p_player_id, 'unlinked');
  perform public.account_event(p_player_id, a.user_id, null, 'admin_unlink', jsonb_build_object('reason', p_reason));
end $$;

create or replace function public.admin_restore_code(p_player_id uuid, p_history_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare h public.player_secret_history; cur text;
begin
  select * into h from public.player_secret_history where id = p_history_id and player_id = p_player_id;
  if not found then raise exception 'no such code'; end if;
  select secret_hash into cur from public.players where player_id = p_player_id for update;
  insert into public.player_secret_history (player_id, secret_hash, valid_from, reason) values (p_player_id, cur, null, 'admin_restore');
  update public.players set secret_hash = h.secret_hash, secret_replaced_at = now() where player_id = p_player_id;
  insert into public.player_notices (player_id, kind) values (p_player_id, 'code_replaced');
  perform public.account_event(p_player_id, null, null, 'admin_restore_code', jsonb_build_object('history_id', p_history_id));
end $$;

create or replace function public.admin_hold(p_player_id uuid, p_until timestamptz, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.player_accounts set hold_until = p_until, hold_reason = p_reason where player_id = p_player_id;
  if not found then raise exception 'not linked'; end if;
  perform public.account_event(p_player_id, null, null, 'admin_hold', jsonb_build_object('until', p_until, 'reason', p_reason));
end $$;

create or replace function public.admin_release_hold(p_player_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.player_accounts set hold_until = null, hold_reason = null where player_id = p_player_id;
  perform public.account_event(p_player_id, null, null, 'admin_release_hold', '{}');
end $$;

-- revoke every device key of a player (a lost device after a rollback, or support)
create or replace function public.admin_revoke_keys(p_player_id uuid, p_reason text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.player_keys set revoked_at = now(), revoked_reason = left('admin: ' || coalesce(p_reason, ''), 60)
   where player_id = p_player_id and revoked_at is null;
  get diagnostics n = row_count;
  perform public.account_event(p_player_id, null, null, 'admin_revoke_keys', jsonb_build_object('reason', p_reason, 'keys', n));
  return n;
end $$;

-- a link removed any way (admin_unlink, or the Auth user deleted from the dashboard): its device keys stop working
create or replace function public.player_accounts_unlinked()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.player_keys set revoked_at = now(), revoked_reason = 'unlinked'
   where player_id = old.player_id and revoked_at is null;
  return old;
end $$;
drop trigger if exists player_accounts_unlinked on public.player_accounts;
create trigger player_accounts_unlinked after delete on public.player_accounts
  for each row execute function public.player_accounts_unlinked();

-- ---------------------------------------------------------------- maintenance
-- Runs on a schedule (pg_cron, below), independent of anyone playing. Each part is bounded per run; a backlog is
-- worked off over several runs. Every run leaves a row in maintenance_runs. Kept by the rollback.
create or replace function public.account_maintenance(p_batch integer default 1000)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare n integer; out jsonb := '{}'; uid uuid;
begin
  -- retention (see the privacy policy and the README table)
  delete from public.account_diag where id in (select id from public.account_diag where at < now() - interval '30 days' limit p_batch);
  get diagnostics n = row_count; out := out || jsonb_build_object('diag', n);
  delete from public.player_notices where id in (select id from public.player_notices where at < now() - interval '90 days' limit p_batch);
  get diagnostics n = row_count; out := out || jsonb_build_object('notices', n);
  delete from public.account_actions where id in (select id from public.account_actions
    where ((confirmed_at is null and expires_at < now() - interval '1 day') or confirmed_at < now() - interval '30 days')
      and not exists (select 1 from public.account_deletions d where d.user_id = account_actions.user_id and d.auth_deleted_at is null)
    limit p_batch);
  get diagnostics n = row_count; out := out || jsonb_build_object('actions', n);
  delete from public.account_events where id in (select id from public.account_events where at < now() - interval '365 days' limit p_batch);
  get diagnostics n = row_count; out := out || jsonb_build_object('events', n);
  delete from public.player_keys where key_id in (select key_id from public.player_keys
    where revoked_at < now() - interval '90 days' or (revoked_at is null and last_used_at < now() - interval '270 days') limit p_batch);
  get diagnostics n = row_count; out := out || jsonb_build_object('keys', n);              -- signed-out or expired 90+ days ago
  delete from public.player_secret_history where id in (select id from public.player_secret_history
    where valid_to < now() - interval '180 days' limit p_batch);                              -- too old to report with
  get diagnostics n = row_count; out := out || jsonb_build_object('old_codes', n);
  -- matched by client_id (set only by link_dispute), never by context, which anyone sending feedback can fill in
  delete from public.feedback where where_from = 'dispute' and client_id in (select 'dispute-' || id from public.link_disputes
    where status <> 'open' and coalesce(resolved_at, filed_at) < now() - interval '365 days' limit p_batch);
  delete from public.link_disputes where id in (select id from public.link_disputes
    where status <> 'open' and coalesce(resolved_at, filed_at) < now() - interval '365 days' limit p_batch);
  get diagnostics n = row_count; out := out || jsonb_build_object('disputes', n);
  delete from public.account_actions a using public.account_deletions d                  -- a finished deletion's last records
   where a.user_id = d.user_id and d.auth_deleted_at < now() - interval '30 days';
  delete from public.feedback f using public.account_deletions d
   where f.where_from = 'maintenance' and f.client_id = 'maint-' || d.user_id::text and d.auth_deleted_at < now() - interval '30 days';
  delete from public.account_deletions where user_id in (select user_id from public.account_deletions
    where auth_deleted_at < now() - interval '30 days' limit p_batch);
  get diagnostics n = row_count; out := out || jsonb_build_object('deletion_jobs', n);
  delete from public.maintenance_runs where at < now() - interval '30 days';
  -- unfinished deletions: retry with back-off (10 min, then doubling, capped at a day), at most 10 attempts
  n := 0;
  for uid in select user_id from public.account_deletions
              where auth_deleted_at is null and attempts < 10
                and coalesce(last_attempt_at, requested_at) < now() - least(interval '1 day', interval '10 minutes' * power(2, greatest(attempts - 1, 0)))
              order by requested_at limit 20 loop
    perform public.account_delete_auth(uid); n := n + 1;
  end loop;
  out := out || jsonb_build_object('deletion_retries', n);
  -- tell a person, once per job, in the feedback inbox: a deletion still unfinished after a day, out of retries,
  -- or refused because the account has a player (the privacy policy promises completion within 30 days)
  with due as (
    select d.* from public.account_deletions d
     where d.auth_deleted_at is null and d.alerted_at is null
       and (d.attempts >= 10 or d.requested_at < now() - interval '1 day' or d.last_error like 'has_player%')
     order by d.requested_at limit 20
  ), sent as (
    insert into public.feedback (message, name, client_id, where_from, context)
    select left(format('Account deletion needs attention: requested %s, %s attempts, last error: %s. The player is already deleted; '
                       || 'the sign-in is not. See README, "A deletion that is stuck". Must be finished by %s.',
                       to_char(due.requested_at, 'YYYY-MM-DD HH24:MI TZ'), due.attempts, coalesce(due.last_error, 'none'),
                       to_char(due.requested_at + interval '30 days', 'YYYY-MM-DD')), 1000),
           'maintenance', 'maint-' || due.user_id::text, 'maintenance',
           jsonb_build_object('user_id', due.user_id, 'attempts', due.attempts, 'requested_at', due.requested_at)
      from due
    returning (context->>'user_id')::uuid as user_id
  )
  update public.account_deletions d set alerted_at = now() from sent where d.user_id = sent.user_id;   -- marked by what was sent
  get diagnostics n = row_count; out := out || jsonb_build_object('deletion_alerts', n);
  out := out || jsonb_build_object(
    'deletions_unfinished', (select count(*) from public.account_deletions where auth_deleted_at is null),
    'deletions_exhausted', (select count(*) from public.account_deletions where auth_deleted_at is null and attempts >= 10),
    'disputes_open', (select count(*) from public.link_disputes where status = 'open'));
  insert into public.maintenance_runs (summary) values (out);
  return out;
end $$;

-- for support: is maintenance running, and is anything stuck?
create or replace function public.admin_maintenance_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'last_run', (select max(at) from public.maintenance_runs),
    'last_summary', (select summary from public.maintenance_runs order by id desc limit 1),
    'deletions_exhausted', (select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'requested_at', requested_at,
        'attempts', attempts, 'last_error', last_error)), '[]') from public.account_deletions where auth_deleted_at is null and attempts >= 10),
    'disputes_open', (select count(*) from public.link_disputes where status = 'open'));
$$;

-- a dispute leaves 'open': record when, so its retention runs from there
create or replace function public.link_disputes_resolved() returns trigger language plpgsql as $$
begin
  if new.status <> 'open' and old.status = 'open' then new.resolved_at := coalesce(new.resolved_at, now()); end if;
  return new;
end $$;
drop trigger if exists link_disputes_resolved on public.link_disputes;
create trigger link_disputes_resolved before update on public.link_disputes for each row execute function public.link_disputes_resolved();

-- support: a linked player who lost every credential (for example after a rollback removed the Account section).
-- After confirming the person controls the account's email (see README), this sets a new recovery code and returns it once.
create or replace function public.admin_issue_code(p_player_id uuid, p_reason text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare sec text := encode(gen_random_bytes(24), 'hex'); old text;
begin
  select secret_hash into old from public.players where player_id = p_player_id for update;
  if not found then raise exception 'no_player'; end if;
  if old is not null then
    insert into public.player_secret_history (player_id, secret_hash, valid_to, reason) values (p_player_id, old, now(), left('admin: ' || coalesce(p_reason, ''), 60));
  end if;
  update public.players set secret_hash = public.sha256_hex(sec), secret_replaced_at = now() where player_id = p_player_id;
  perform public.account_event(p_player_id, null, null, 'admin_issue_code', jsonb_build_object('reason', p_reason));
  return p_player_id::text || '.' || sec;
end $$;

-- schedule it: Supabase's pg_cron (enabled here if it isn't yet), every hour at :17
do $$ begin
  if to_regproc('cron.schedule') is null then
    create extension if not exists pg_cron with schema pg_catalog;
  end if;
end $$;
select cron.schedule('spellbound-account-maintenance', '17 * * * *', 'select public.account_maintenance()');

-- ---------------------------------------------------------------- grants
do $$ declare f text; begin
  foreach f in array array[
    'sha256_hex(text)', 'player_key_ok(uuid, text)', 'player_past_code(uuid, text)', 'mask_email(text)',
    'account_event(uuid, uuid, uuid, text, jsonb)', 'account_ctx(text)', 'account_issue_key(uuid, uuid, uuid, uuid, text, text)',
    'account_player_json(uuid)', 'player_purge(uuid)', 'account_delete_auth(uuid)', 'player_held(uuid)',
    'admin_revoke_keys(uuid, text)', 'player_accounts_unlinked()', 'account_maintenance(integer)', 'admin_maintenance_status()',
    'link_disputes_resolved()', 'admin_issue_code(uuid, text)',
    'admin_unlink(uuid, text)', 'admin_restore_code(uuid, bigint)', 'admin_hold(uuid, timestamptz, text)', 'admin_release_hold(uuid)',
    'account_status(uuid)', 'account_link(text, uuid, text, uuid, text, text, text)', 'account_restore(uuid, text, text)',
    'account_revoke_key(uuid)', 'account_begin(text)', 'account_confirm(uuid, text, text, uuid)', 'account_action_done(uuid, text)',
    'device_sign_out(uuid, text)', 'player_notices(uuid, text)', 'link_dispute(uuid, text, text, text)',
    'account_diag_log(text, text, text, text, text, integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['account_status(uuid)', 'account_link(text, uuid, text, uuid, text, text, text)', 'account_restore(uuid, text, text)',
    'account_revoke_key(uuid)', 'account_begin(text)', 'account_confirm(uuid, text, text, uuid)', 'account_action_done(uuid, text)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['device_sign_out(uuid, text)', 'player_notices(uuid, text)', 'link_dispute(uuid, text, text, text)',
    'account_diag_log(text, text, text, text, text, integer)'] loop
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
-- the 5 patched functions keep their existing grants (create or replace keeps privileges)

commit;
