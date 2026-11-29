-- Spellbound Chess v1.1.10: deleted players stay deleted. Run after supabase-update-v1.1.8.sql. Safe to run again.
--
-- Found in the v1.1.9 review: after "Delete my data", another open tab, a save already on its way, or another
-- device using the same recovery code could create the player again with its next game or puzzle (submit_game and
-- puzzle_player insert a player they don't know). Now the database remembers deleted player IDs and refuses to
-- create them again, whichever function tries. Also: feedback is only deleted by the browser's feedback ID when it
-- isn't tied to a different player.

create table if not exists public.deleted_players (
  player_id  uuid primary key,
  deleted_at timestamptz not null default now()
);
alter table public.deleted_players enable row level security;   -- no policies and no grants: browsers can't see it
revoke all on public.deleted_players from anon, authenticated;

create or replace function public.refuse_deleted_player() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.deleted_players d where d.player_id = new.player_id) then
    raise exception 'this player was deleted';
  end if;
  return new;
end $$;

drop trigger if exists players_refuse_deleted on public.players;
create trigger players_refuse_deleted before insert on public.players
  for each row execute function public.refuse_deleted_player();

create or replace function public.delete_player(p_player_id uuid, p_secret text, p_client_id text default null)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  p public.players;
begin
  select * into p from public.players where player_id = p_player_id for update;
  if found then
    if p.secret_hash is null or p_secret is null or length(p_secret) < 24
       or p.secret_hash <> encode(digest(p_secret, 'sha256'), 'hex') then
      raise exception 'player not found or not yours';
    end if;
    delete from public.puzzle_results where player_id = p_player_id;
    delete from public.games where player_id = p_player_id;
    delete from public.feedback where player_id = p_player_id;
    delete from public.players where player_id = p_player_id;
  end if;
  -- remember the ID either way (a player who never saved anything can't be created later by another tab)
  insert into public.deleted_players (player_id) values (p_player_id) on conflict do nothing;
  if p_client_id is not null and length(p_client_id) between 8 and 64 then
    delete from public.feedback where client_id = p_client_id and (player_id is null or player_id = p_player_id);
  end if;
end $$;

revoke all on function public.delete_player(uuid, text, text) from public;
grant execute on function public.delete_player(uuid, text, text) to anon, authenticated;
