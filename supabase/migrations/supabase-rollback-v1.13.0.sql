-- Spellbound Chess v1.13.0 rollback: app phones are removed, push_subs and the functions go back to v1.12.0.
-- Afterwards redeploy the v1.12.0 push function (or leave v1.13.0: it handles browsers the same way).
delete from public.push_subs where kind = 'fcm';
drop function if exists public.push_subscribe_app(uuid, text, text, text, jsonb);
alter table public.push_subs drop constraint if exists push_subs_keys_check;
alter table public.push_subs drop constraint if exists push_subs_kind_check;
alter table public.push_subs drop column if exists kind;
alter table public.push_subs alter column p256dh set not null;
alter table public.push_subs alter column auth set not null;
do $$ begin alter table public.push_subs add constraint push_subs_p256dh_check check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'); exception when duplicate_object then null; end $$;
do $$ begin alter table public.push_subs add constraint push_subs_auth_check check (auth ~ '^[A-Za-z0-9_-]{16,30}$'); exception when duplicate_object then null; end $$;
