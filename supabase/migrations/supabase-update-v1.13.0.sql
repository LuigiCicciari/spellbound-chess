-- Spellbound Chess v1.13.0: notifications in the Android (and later iPhone) app, through Firebase Cloud Messaging.
-- The website's notifications (v1.12.0) are unchanged. An app phone is stored in the same table (push_subs) with
-- kind = 'fcm' and endpoint = 'fcm:' || its Firebase token; it has no browser encryption keys. The push function sends
-- these through Firebase (secret FCM_SERVICE_ACCOUNT), the others as before. Safe to run twice.

alter table public.push_subs add column if not exists kind text not null default 'web';
do $$ begin
  alter table public.push_subs add constraint push_subs_kind_check check (kind in ('web', 'fcm'));
exception when duplicate_object then null; end $$;

-- browser phones keep needing their two keys; app phones have none
alter table public.push_subs alter column p256dh drop not null;
alter table public.push_subs alter column auth drop not null;
alter table public.push_subs drop constraint if exists push_subs_p256dh_check;
alter table public.push_subs drop constraint if exists push_subs_auth_check;
do $$ begin
  alter table public.push_subs add constraint push_subs_keys_check check (
    (kind = 'web' and p256dh ~ '^[A-Za-z0-9_-]{80,100}$' and auth ~ '^[A-Za-z0-9_-]{16,30}$' and endpoint not like 'fcm:%')
    or (kind = 'fcm' and p256dh is null and auth is null and endpoint ~ '^fcm:[A-Za-z0-9_:-]+$' and length(endpoint) between 36 and 516));
exception when duplicate_object then null; end $$;

-- the app turns notifications on (or changes what it wants). Same limits as the website: at most 5 phones per player.
create or replace function public.push_subscribe_app(p_player_id uuid, p_secret text, p_token text, p_platform text,
                                                     p_prefs jsonb default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare pr jsonb; ep text;
begin
  perform public.puzzle_player(p_player_id, p_secret, null, 800);
  if coalesce(p_platform, '') not in ('android', 'ios') then raise exception 'unknown platform'; end if;
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_:-]+$' or length(p_token) not between 32 and 512 then raise exception 'bad notification token'; end if;
  ep := 'fcm:' || p_token;
  pr := jsonb_build_object('move', coalesce((p_prefs->>'move')::boolean, true), 'daily', coalesce((p_prefs->>'daily')::boolean, true));
  insert into public.push_subs (endpoint, kind, player_id, p256dh, auth, prefs) values (ep, 'fcm', p_player_id, null, null, pr)
  on conflict (endpoint) do update set player_id = excluded.player_id, prefs = excluded.prefs, fails = 0;
  delete from public.push_subs where player_id = p_player_id and endpoint in (
    select endpoint from public.push_subs where player_id = p_player_id order by created_at desc offset 5);
  return json_build_object('ok', true, 'prefs', pr, 'endpoint', ep);
end $$;
revoke all on function public.push_subscribe_app(uuid, text, text, text, jsonb) from public;
grant execute on function public.push_subscribe_app(uuid, text, text, text, jsonb) to anon, authenticated;

-- the website's own subscribe stays for browsers only (an app address can't be slipped in through it)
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
  insert into public.push_subs (endpoint, kind, player_id, p256dh, auth, prefs) values (p_endpoint, 'web', p_player_id, p_p256dh, p_auth, pr)
  on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth, prefs = excluded.prefs, fails = 0;
  delete from public.push_subs where player_id = p_player_id and endpoint in (
    select endpoint from public.push_subs where player_id = p_player_id order by created_at desc offset 5);
  return json_build_object('ok', true, 'prefs', pr);
end $$;

-- the sender now also learns which kind each phone is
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
           'subs', (select coalesce(json_agg(json_build_object('endpoint', s.endpoint, 'kind', s.kind, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::json)
                      from public.push_subs s where s.player_id = c.player_id and coalesce((s.prefs->>c.kind)::boolean, true)))), '[]'::json)
    into out from c;
  return out;
end $$;
revoke all on function public.push_claim(integer) from public, anon, authenticated;
