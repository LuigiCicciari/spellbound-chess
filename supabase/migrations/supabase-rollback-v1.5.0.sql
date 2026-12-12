-- Spellbound Chess: take back the account features of supabase-update-v1.5.0.sql (only if v1.5.0 has to be withdrawn).
-- Run this, then put the v1.4.1 game files back on GitHub.
-- What stays, on purpose:
--  * player_keys, player_key_ok() and the 5 updated secret checks: signed-in devices play on their device keys, so
--    removing them would lock those players out. With the account functions gone, no new keys can be issued.
--  * Every table and its data (links, keys, notices, disputes, events, deletion jobs, diagnostics), so nothing is
--    lost if v1.5.0 comes back. They stay unreadable from the game (RLS on, no grants).
--  * device_sign_out(): a v1.5.0 device can still sign itself out, and its key stops working.
--  * The unlink trigger and admin_revoke_keys(player_id, reason): for a lost device, run
--      select admin_revoke_keys('<player_id>', 'lost device');
-- What changes: delete_player() again deletes a linked player with its recovery code, as in v1.4.1, because the
-- Account section that deleted linked players is gone. The link row goes with the player.
-- What goes: every function the game or a signed-in user could call to link, restore, revoke, confirm, dispute or log.
-- Runs as one transaction.

begin;

create or replace function public.delete_player(p_player_id uuid, p_secret text, p_client_id text default null)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare p public.players;
begin
  select * into p from public.players where player_id = p_player_id for update;
  if found then
    if p.secret_hash is null or p_secret is null or length(p_secret) < 24 or p.secret_hash <> public.sha256_hex(p_secret) then
      raise exception 'player not found or not yours';
    end if;
    perform public.player_purge(p_player_id);
  end if;
  insert into public.deleted_players (player_id) values (p_player_id) on conflict do nothing;
  if p_client_id is not null and length(p_client_id) between 8 and 64 then
    delete from public.feedback where client_id = p_client_id and (player_id is null or player_id = p_player_id);
  end if;
end $$;

drop function if exists public.account_status(uuid);
drop function if exists public.account_link(text, uuid, text, uuid, text, text, text);
drop function if exists public.account_restore(uuid, text, text);
drop function if exists public.account_revoke_key(uuid);
drop function if exists public.account_begin(text);
drop function if exists public.account_confirm(uuid, text, text, uuid);
drop function if exists public.account_action_done(uuid, text);
drop function if exists public.player_notices(uuid, text);
drop function if exists public.link_dispute(uuid, text, text, text);
drop function if exists public.account_diag_log(text, text, text, text, text, integer);
-- The admin functions (admin_unlink, admin_restore_code, admin_hold, admin_release_hold) stay: no one but you can
-- run them, and they may be needed to sort out a dispute after a rollback.

commit;
