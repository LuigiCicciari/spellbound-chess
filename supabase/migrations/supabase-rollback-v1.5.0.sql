-- Spellbound Chess: COMPATIBILITY ROLLBACK for supabase-update-v1.5.0.sql (only if v1.5.0 has to be withdrawn).
-- Run this, then put the v1.4.1 game files back on GitHub.
--
-- This is not a full database rollback. It takes away what browsers can call for accounts, so the v1.4.1 game runs as
-- before, and it keeps everything players depend on. Nothing is deleted. Tables, data, device keys and the scheduled
-- maintenance all stay. A full return to the pre-migration database means restoring the backup made with
-- supabase/backup/backup.ps1 into a new project (README, "Backup and restore"); that also loses everything since.
--
-- What stays, on purpose:
--  * player_keys, player_key_ok() and the 5 updated secret checks: signed-in devices keep playing on their device keys.
--    Recovery codes keep working everywhere. No new keys can be issued.
--  * Every table and its data (links, keys, notices, disputes, events, deletion jobs, diagnostics). They stay
--    unreadable from the game (RLS on, no grants).
--  * Scheduled maintenance (account_maintenance() and its pg_cron job): retention periods keep being enforced and
--    unfinished account deletions keep being retried. Check it with:  select public.admin_maintenance_status();
--  * Admin holds. A player under a hold can't be deleted through the game after rollback either (see delete_player).
--  * device_sign_out(): a v1.5.0 device can still sign itself out, and its key stops working.
--  * Support functions, none callable from the game: admin_revoke_keys, admin_issue_code, admin_unlink,
--    admin_restore_code, admin_hold, admin_release_hold, admin_maintenance_status.
--
-- What changes: delete_player() again deletes a player with its recovery code, as in v1.4.1, because the Account
-- section is gone. For a player saved to an account it also deletes the account: the same records as "Delete account"
-- in v1.5.0, with the sign-in removed in the same step (or retried by maintenance). Refused under an admin hold.
--
-- What goes: every function the game or a signed-in user could call to link, restore, revoke, confirm, dispute or log.
--
-- After a rollback, a player saved to an account who has lost every credential (no device key, no recovery code)
-- gets a new code from support: see "After a rollback" in the README (verify the account email, then
-- select public.admin_issue_code('<player_id>', 'verified by email');  and send the code to that email only).
--
-- Runs as one transaction.

begin;

create or replace function public.delete_player(p_player_id uuid, p_secret text, p_client_id text default null)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare p public.players; a public.player_accounts;
begin
  select * into p from public.players where player_id = p_player_id for update;
  if found then
    if p.secret_hash is null or p_secret is null or length(p_secret) < 24 or p.secret_hash <> public.sha256_hex(p_secret) then
      raise exception 'player not found or not yours';                      -- the recovery code, never a device key
    end if;
    select * into a from public.player_accounts where player_id = p_player_id;
    if found then
      if a.hold_until > now() then raise exception 'held: this player is under review; please contact support'; end if;
      insert into public.account_deletions (user_id, player_id) values (a.user_id, p_player_id) on conflict (user_id) do nothing;
      delete from public.account_events where user_id = a.user_id;
      delete from public.account_actions where user_id = a.user_id;
    end if;
    perform public.player_purge(p_player_id);
    if a.user_id is not null then
      update public.account_deletions set player_deleted_at = coalesce(player_deleted_at, now()) where user_id = a.user_id;
      perform public.account_delete_auth(a.user_id);                         -- or retried by maintenance
    end if;
  end if;
  insert into public.deleted_players (player_id) values (p_player_id) on conflict do nothing;
  if p_client_id is not null and length(p_client_id) between 8 and 64 then
    delete from public.feedback where client_id = p_client_id and (player_id is null or player_id = p_player_id)
       and coalesce(where_from, '') not in ('dispute', 'maintenance');               -- support items stay
  end if;
end $$;
revoke execute on function public.delete_player(uuid, text, text) from public;
grant execute on function public.delete_player(uuid, text, text) to anon, authenticated;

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

commit;
