-- Spellbound Chess: undo supabase-update-v1.5.8.sql. One transaction. Keeps every row (players, ledger, feedback).
-- Puts back the v1.5.0 puzzle_player and delete_player, removes the rewards_sync limits and the health watch.
-- The reward_config rows and the three indexes stay (harmless); delete the rows by hand if you want them gone.
begin;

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
revoke all on function public.puzzle_player(uuid, text, text, integer) from public, anon, authenticated;

do $$
declare src text; s integer; e integer;
begin
  select pg_get_functiondef(p.oid) into src from pg_proc p
   where p.proname = 'rewards_sync' and p.pronamespace = 'public'::regnamespace;
  s := position('  -- v1.5.8: limits against scripted spam' in src);
  if s = 0 then return; end if;
  e := position(E'    raise exception \'busy, try again in a moment\';\n  end if;\n' in substr(src, s));
  if e = 0 then raise exception 'rewards_sync: v1.5.8 block not recognised; nothing changed'; end if;
  e := s + e - 1 + length(E'    raise exception \'busy, try again in a moment\';\n  end if;\n');
  execute substr(src, 1, s - 1) || substr(src, e);
end $$;

create or replace function public.delete_player(p_player_id uuid, p_secret text, p_client_id text default null)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare p public.players;
begin
  select * into p from public.players where player_id = p_player_id for update;
  if found then
    if p.secret_hash is null or p_secret is null or length(p_secret) < 24 or p.secret_hash <> public.sha256_hex(p_secret) then
      raise exception 'player not found or not yours';
    end if;
    if exists (select 1 from public.player_accounts where player_id = p_player_id) then
      raise exception 'saved_to_account: delete it from the Account section';
    end if;
    perform public.player_purge(p_player_id);
  end if;
  insert into public.deleted_players (player_id) values (p_player_id) on conflict do nothing;
  if p_client_id is not null and length(p_client_id) between 8 and 64 then
    delete from public.feedback where client_id = p_client_id and (player_id is null or player_id = p_player_id)
       and coalesce(where_from, '') not in ('dispute', 'maintenance');
  end if;
end $$;
revoke all on function public.delete_player(uuid, text, text) from public;
grant execute on function public.delete_player(uuid, text, text) to anon, authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'spellbound-health-watch';   -- by job number: works on every pg_cron version
end $$;
drop function if exists public.health_watch();
drop function if exists public.cfg(text, integer);
commit;
