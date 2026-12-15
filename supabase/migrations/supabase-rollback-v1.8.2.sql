-- Spellbound Chess: undo supabase-update-v1.8.2.sql. Removes the two new functions; no data was added or changed by
-- the update, so nothing else to undo. Games started with friend_challenge stay (they are ordinary friend games).
-- The website falls back to the 30-day friends list when friend_people is missing.
drop function if exists public.friend_people(uuid, text);
drop function if exists public.friend_challenge(uuid, text, text, integer, uuid, text);
