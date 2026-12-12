-- Spellbound Chess v1.3.2: unique player names (ignoring capitals). Run once in Supabase → SQL Editor, after
-- supabase-update-v1.3.1.sql. Safe to run again.
--  1. Existing duplicates keep the plain name on the account with the most games (then the oldest); the others
--     get a number (Filippo2, Filippo3). Their devices pick up the new name the next time they load the leaderboard.
--  2. A trigger refuses any new or changed name that another player already has, with a friendly message, and a
--     unique index backs it up.
--  3. handle_available() lets the name box say "that name is taken" before anything is saved.

with ranked as (
  select player_id, handle,
         row_number() over (partition by lower(handle) order by games desc nulls last, created_at) as rn
    from public.players
   where handle is not null and handle <> ''
)
update public.players p
   set handle = left(r.handle, 14) || r.rn::text
  from ranked r
 where p.player_id = r.player_id and r.rn > 1;

create or replace function public.players_unique_handle() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.handle is not null and new.handle <> '' and exists (
       select 1 from public.players where lower(handle) = lower(new.handle) and player_id <> new.player_id) then
    raise exception 'that name is taken, please pick another';
  end if;
  return new;
end $$;
drop trigger if exists players_unique_handle on public.players;
create trigger players_unique_handle before insert or update of handle on public.players
  for each row execute function public.players_unique_handle();

create unique index if not exists players_handle_lower on public.players (lower(handle)) where handle <> '';

create or replace function public.handle_available(p_handle text, p_player_id uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.players
                      where lower(handle) = lower(p_handle) and (p_player_id is null or player_id <> p_player_id));
$$;
revoke all on function public.handle_available(text, uuid) from public;
grant execute on function public.handle_available(text, uuid) to anon, authenticated;
