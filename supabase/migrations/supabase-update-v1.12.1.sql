-- Spellbound Chess v1.12.1: a limit on NEW players per network, so one script can no longer use up the
-- site-wide new-player brake and stop everyone else from joining. Existing players are never limited.
--
-- How: before a new player is created, public.new_player_gate() works out the visitor's network
--   - Cloudflare's cf-connecting-ip header (set by Supabase's edge, the visitor can't fake it), else
--   - x-sb-client, but only on calls made by our own Edge Functions (service role), which copy the visitor's address, else
--   - nothing: then only the old site-wide brake applies (never blocks one network by mistake).
-- IPv6 addresses count per /64 (one home or phone), IPv4 per address.
-- Only a scrambled form is kept (sha256 with a random salt stored in the database), for 2 days.
-- Limits (reward_config, changeable): new_players_per_hour_net 10, new_players_per_day_net 30.
-- The two functions that create players (puzzle_player, submit_game_v2) are patched in place, like v1.5.8.
-- Safe to run twice.

create table if not exists public.new_player_nets (
  id bigserial primary key,
  net text not null,                    -- sha256(salt || network), never the address itself
  via text not null,                    -- which header it came from: cf, server
  created_at timestamptz not null default now()
);
create index if not exists new_player_nets_net_time on public.new_player_nets (net, created_at);
create index if not exists new_player_nets_time on public.new_player_nets (created_at);
alter table public.new_player_nets enable row level security;
revoke all on public.new_player_nets from public, anon, authenticated;
revoke all on sequence public.new_player_nets_id_seq from public, anon, authenticated;

create table if not exists public.private_salt (
  name text primary key,
  salt text not null
);
alter table public.private_salt enable row level security;
revoke all on public.private_salt from public, anon, authenticated;
insert into public.private_salt (name, salt)
values ('new_player_nets', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (name) do nothing;

insert into public.reward_config (key, value) values ('new_players_per_hour_net', 10), ('new_players_per_day_net', 30)
on conflict (key) do nothing;

-- The visitor's network, scrambled; null when it can't be told.
create or replace function public.new_player_net(out net text, out via text)
language plpgsql stable security definer set search_path = public, extensions as $$
declare hdr json; claims json; addr text; ip inet; trusted boolean;
begin
  begin hdr := nullif(current_setting('request.headers', true), '')::json; exception when others then hdr := null; end;
  if hdr is null then return; end if;
  begin claims := nullif(current_setting('request.jwt.claims', true), '')::json; exception when others then claims := null; end;
  trusted := coalesce(claims ->> 'role', '') = 'service_role' or coalesce(current_setting('role', true), '') = 'service_role';
  -- our own server's calls come through Supabase's edge too, so their cf-connecting-ip is the server's: use x-sb-client there
  if trusted and coalesce(hdr ->> 'x-sb-client', '') <> '' then addr := hdr ->> 'x-sb-client'; via := 'server';
  elsif not trusted and coalesce(hdr ->> 'cf-connecting-ip', '') <> '' then addr := hdr ->> 'cf-connecting-ip'; via := 'cf';
  else via := null; return;
  end if;
  begin ip := btrim(split_part(addr, ',', 1))::inet; exception when others then via := null; return; end;
  ip := network(set_masklen(ip, case when family(ip) = 6 then 64 else 32 end));
  net := encode(digest((select salt from public.private_salt where name = 'new_player_nets') || host(ip) || '/' || masklen(ip), 'sha256'), 'hex');
end $$;
revoke all on function public.new_player_net() from public, anon, authenticated;

-- Called right before a new player is created. Refuses when this network made too many lately; otherwise notes it.
-- Returns false so it can sit in front of the old site-wide brake's condition ("if gate() or <site-wide> then busy").
create or replace function public.new_player_gate()
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare n record;
begin
  delete from public.new_player_nets where created_at < now() - interval '2 days';
  select * into n from public.new_player_net();
  if n.net is null then return false; end if;
  if (select count(*) from public.new_player_nets where net = n.net and created_at > now() - interval '1 hour') >= public.cfg('new_players_per_hour_net', 10)
     or (select count(*) from public.new_player_nets where net = n.net and created_at > now() - interval '1 day') >= public.cfg('new_players_per_day_net', 30) then
    raise exception 'too many new players from this network, try again later';
  end if;
  insert into public.new_player_nets (net, via) values (n.net, n.via);
  return false;
end $$;
revoke all on function public.new_player_gate() from public, anon, authenticated;

-- Patch the two functions that create players: the gate goes in front of the site-wide brake.
do $$
declare f text; src text;
  marker text := E'if (select count(*) from public.players where created_at > now() - interval \'1 minute\') >= public.cfg(\'new_players_per_min\', 30)';
  patched text := E'if public.new_player_gate() /* v1.12.1 per-network limit */ or (select count(*) from public.players where created_at > now() - interval \'1 minute\') >= public.cfg(\'new_players_per_min\', 30)';
begin
  foreach f in array array['puzzle_player', 'submit_game_v2'] loop
    select pg_get_functiondef(p.oid) into src from pg_proc p where p.proname = f and p.pronamespace = 'public'::regnamespace;
    if src is null then raise exception '% not found; nothing changed', f; end if;
    if position('v1.12.1 per-network limit' in src) > 0 then continue; end if;          -- already patched
    if position(marker in src) = 0 then raise exception '%: new-player brake not found where expected; nothing changed', f; end if;
    execute replace(src, marker, patched);
  end loop;
end $$;
