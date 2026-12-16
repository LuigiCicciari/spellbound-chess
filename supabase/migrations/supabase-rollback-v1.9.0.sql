-- Spellbound Chess: undo supabase-update-v1.9.0.sql.
-- Removes the invite triggers, functions and tables. Runes already given stay in players' balances, and their ledger
-- rows (reward_txns, kind 'invite') are kept, so nothing is ever granted twice if the update is run again; for that
-- reason the widened check on reward_txns.kind stays too. The website hides invites when the functions are missing.
drop trigger if exists games_invite_reward on public.games;
drop trigger if exists friend_games_invite_reward on public.friend_games;
drop function if exists public.invite_after_game();
drop function if exists public.invite_after_friend_game();
drop function if exists public.invite_status(uuid, text);
drop function if exists public.invite_claim(uuid, text, text, integer, text, text);
drop function if exists public.invite_peek(text);
drop function if exists public.invite_code(uuid, text);
drop function if exists public.invite_reward(uuid);
drop function if exists public.invite_grant(uuid, integer, text);
drop table if exists public.invites;
drop table if exists public.invite_codes;
delete from public.reward_config where key in ('invite_runes', 'invite_monthly_cap', 'invite_new_hours', 'invite_friend_plies');
