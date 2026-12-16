-- Spellbound Chess: undo supabase-update-v1.12.0.sql. Stops all notifications: removes the triggers, the schedule,
-- the functions and the three notification tables (phones' subscriptions and queued messages are dropped; nothing else
-- is touched). pg_net is left installed. Then remove the "push" Edge Function in the dashboard if you like.
do $$ begin if to_regproc('cron.unschedule') is not null then perform cron.unschedule('spellbound-push'); end if; exception when others then null; end $$;
drop trigger if exists friend_games_push on public.friend_games;
drop trigger if exists push_outbox_kick on public.push_outbox;
drop function if exists public.push_after_friend_game();
drop function if exists public.push_after_queue();
drop function if exists public.push_tick();
drop function if exists public.push_queue_daily();
drop function if exists public.push_claim(integer);
drop function if exists public.push_done(bigint, text[], text[]);
drop function if exists public.push_kick();
drop function if exists public.push_queue(uuid, text, text, text, text, text);
drop function if exists public.push_subscribe(uuid, text, text, text, text, jsonb);
drop function if exists public.push_unsubscribe(uuid, text, text);
drop table if exists public.push_outbox;
drop table if exists public.push_subs;
drop table if exists public.push_config;
