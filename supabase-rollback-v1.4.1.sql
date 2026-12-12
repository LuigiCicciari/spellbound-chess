-- Spellbound Chess: undo supabase-update-v1.4.1.sql (only if v1.4.1 has to be taken back).
-- Step 1: run this file. Step 2: run supabase-update-v1.4.0.sql again (it puts back the v1.4.0 rewards_sync).
-- Step 3: put the v1.4.0 game files back on GitHub (a v1.4.1 browser would fail to save rewards on the old function).
-- Kept on purpose: the reward_txns, reward_items and reward_config tables and the new player_rewards columns
-- (harmless to the old functions), and everything players earned or bought: runes stay spent, bought styles stay in
-- extra.own. To remove the leftovers later: drop table public.reward_txns, public.reward_items, public.reward_config;
-- alter table public.player_rewards drop column tz, drop column tz_set_at, drop column cap_day, drop column cap_earned, drop column init_done;
drop function if exists public.rewards_buy(uuid, text, text, text);
drop function if exists public.rewards_shop();
drop function if exists public.rewards_sync(uuid, text, text, integer, jsonb, jsonb, text, text);
drop function if exists public.rewards_set_tz(public.player_rewards, text);
drop function if exists public.rewards_day(public.player_rewards);
