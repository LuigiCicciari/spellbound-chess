-- Spellbound Chess v1.4.1: safer rewards and the first shop.
-- Run once in Supabase → SQL Editor, after supabase-update-v1.4.0.sql. Safe to run again.
-- Rollback: supabase-rollback-v1.4.1.sql (restores the v1.4.0 functions; keeps the new tables and their data).
--
--  1. A ledger (reward_txns): every reward save and every purchase carries a transaction ID chosen by the browser.
--     The database accepts each ID once per player (primary key), for good. A repeated request, e.g. a retry after the
--     answer was lost, changes nothing and gets the current state back with "duplicate": true.
--  2. A daily earning cap, configurable in reward_config (daily_cap, default 2000 runes). The "day" is the player's own
--     day in a time zone stored once per player (it can change at most once every 30 days), not the device clock.
--     Runes over the cap are not added; the answer says how many ("capped").
--  3. A device's full first save (init) brings its balance in once per player (up to 5000 runes and 2 embers): that is
--     the migration of what was earned before saving online. A later init from another device counts as that day's
--     earnings (capped), and any embers it brings are paid for from them.
--  4. Embers are bought (50 runes each): through rewards_buy, or by a v1.4.0 page that sends "shields +1" with its
--     save. Those embers are charged on the server, from the balance after the save's earnings (which count toward the
--     cap); if the balance can't pay, no ember. Embers are still used up by missed days, worked out on the server.
--  5. Purchases (rewards_buy) are one locked transaction: check the item, check the balance, take the runes, add the
--     item, write the ledger. Owning a stone style or board twice is impossible; buying one you own charges nothing.
--     Two devices buying at once are served one after the other (row lock), so the balance never goes below zero.
--  6. Owned items come only from purchases: "own" sent in a browser's save is ignored.
-- Existing runes, embers ("shields" in the database), streaks, badges and quests are untouched: only columns with
-- defaults are added. Players who already saved online count as having brought their balance in (init_done).

-- settings
create table if not exists public.reward_config (key text primary key, value integer not null);
insert into public.reward_config (key, value) values ('daily_cap', 2000) on conflict (key) do nothing;
alter table public.reward_config enable row level security;
revoke all on public.reward_config from anon, authenticated;

-- the shop: what can be bought and for how many runes
create table if not exists public.reward_items (
  id     text primary key check (id ~ '^[a-z0-9_-]{1,24}$'),
  kind   text not null check (kind in ('ember', 'stone', 'board')),
  price  integer not null check (price > 0),
  active boolean not null default true
);
insert into public.reward_items (id, kind, price) values
  ('ember', 'ember', 50), ('stone-frost', 'stone', 300), ('stone-jade', 'stone', 300),
  ('board-marble', 'board', 200), ('board-moss', 'board', 200)
on conflict (id) do nothing;
alter table public.reward_items enable row level security;
revoke all on public.reward_items from anon, authenticated;

-- the ledger
create table if not exists public.reward_txns (
  player_id  uuid not null references public.players (player_id) on delete cascade,
  txn_id     text not null check (length(txn_id) between 8 and 64),
  kind       text not null check (kind in ('sync', 'buy')),
  runes      integer not null default 0,     -- runes added (sync) or taken (buy, negative)
  item       text,
  result     jsonb not null,                -- the answer's totals (without extra), for reference
  created_at timestamptz not null default now(),
  primary key (player_id, txn_id)
);
create index if not exists reward_txns_time on public.reward_txns (player_id, created_at);
alter table public.reward_txns enable row level security;
revoke all on public.reward_txns from anon, authenticated;

-- per-player day for the cap
alter table public.player_rewards add column if not exists tz text;
alter table public.player_rewards add column if not exists tz_set_at timestamptz;
alter table public.player_rewards add column if not exists cap_day date;
alter table public.player_rewards add column if not exists cap_earned integer not null default 0;
alter table public.player_rewards add column if not exists init_done boolean not null default false;
update public.player_rewards set init_done = true where syncs > 0 and not init_done;   -- already brought their balance in

-- the player's day: their stored time zone, else UTC
create or replace function public.rewards_day(r public.player_rewards)
returns date language sql stable as $$
  select (now() at time zone coalesce(r.tz, 'UTC'))::date;
$$;

-- store the browser's time zone once; allow a change after 30 days (moving, long trips)
create or replace function public.rewards_set_tz(r inout public.player_rewards, p_tz text)
language plpgsql stable as $$
begin
  if p_tz is null or length(p_tz) > 64 or p_tz = r.tz then return; end if;
  if not exists (select 1 from pg_timezone_names where name = p_tz) then return; end if;
  if r.tz is null or r.tz_set_at is null or r.tz_set_at < now() - interval '30 days' then
    r.tz := p_tz; r.tz_set_at := now();
  end if;
end $$;

-- rewards_sync, now with a transaction ID, the daily cap and the time zone. The v1.4.0 version (6 arguments) is
-- replaced: the new arguments have defaults, so browsers still on v1.4.0 keep working (without the duplicate check).
drop function if exists public.rewards_sync(uuid, text, text, integer, jsonb, jsonb);
create or replace function public.rewards_sync(p_player_id uuid, p_secret text, p_handle text default null,
                                               p_start_rating integer default 800,
                                               p_init jsonb default null, p_delta jsonb default null,
                                               p_txn text default null, p_tz text default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare r public.player_rewards; d date; gap integer; v integer; k integer; n integer; txt text; out jsonb;
  isday constant text := '^\d{4}-\d{2}-\d{2}$';
  cap integer; price integer; want integer; add integer; capped integer := 0; runes_before integer; incoming jsonb;
begin
  perform public.puzzle_player(p_player_id, p_secret, p_handle, p_start_rating);   -- checks the key; creates a named player
  if p_init is not null and jsonb_typeof(p_init) <> 'object' then raise exception 'bad request'; end if;
  if p_delta is not null and jsonb_typeof(p_delta) <> 'object' then raise exception 'bad request'; end if;
  if length(coalesce(p_init::text, '')) > 16000 or length(coalesce(p_delta::text, '')) > 16000 then raise exception 'too long'; end if;
  if p_txn is not null and (length(p_txn) < 8 or length(p_txn) > 64) then raise exception 'bad transaction id'; end if;
  insert into public.player_rewards (player_id) values (p_player_id) on conflict do nothing;
  select * into r from public.player_rewards where player_id = p_player_id for update;   -- one save at a time per player

  -- the same save again (a retry after a lost answer): nothing changes; the current state comes back
  if p_txn is not null and exists (select 1 from public.reward_txns where player_id = p_player_id and txn_id = p_txn) then
    return (public.rewards_json(r)::jsonb || '{"duplicate": true}'::jsonb)::json;
  end if;

  if p_txn is null and (p_init is not null or p_delta is not null)
     and r.updated_at > clock_timestamp() - interval '1 second' and r.syncs > 0 then
    raise exception 'busy, try again in a moment';                -- older browsers without IDs
  end if;
  r := public.rewards_set_tz(r, p_tz);
  runes_before := r.runes;
  select value into cap from public.reward_config where key = 'daily_cap';   cap := coalesce(cap, 2000);
  select reward_items.price into price from public.reward_items where id = 'ember'; price := coalesce(price, 50);
  if r.cap_day is distinct from public.rewards_day(r) then r.cap_day := public.rewards_day(r); r.cap_earned := 0; end if;

  if p_init is not null then
    v := least(greatest(coalesce((p_init->>'runes')::numeric, 0), 0), 5000)::integer;
    k := least(greatest(coalesce((p_init->>'shields')::numeric, 0), 0), 2)::integer;
    if not r.init_done then                                       -- once per player: bring the balance in
      r.runes := r.runes + v;
      r.earned := r.earned + least(greatest(coalesce((p_init->>'earned')::numeric, 0), 0), 20000)::integer;
      r.shields := least(2, r.shields + k);
      r.init_done := true;
    else                                                          -- another device: today's earnings, embers paid from them
      want := v + price * k;
      add := least(want, greatest(0, cap - r.cap_earned));
      r.cap_earned := r.cap_earned + add; r.runes := r.runes + add; capped := capped + want - add;
      r.earned := r.earned + least(add, v);
      n := least(k, 2 - r.shields, r.runes / price);
      if n > 0 then r.runes := r.runes - price * n; r.shields := r.shields + n; end if;
    end if;
    r.best := greatest(r.best, least(greatest(coalesce((p_init->>'best')::numeric, 0), 0), 1000)::integer);
    txt := p_init->>'lastDay';
    if txt ~ isday then
      d := txt::date;
      v := least(greatest(coalesce((p_init->>'streak')::numeric, 0), 0), 1000)::integer;
      if d <= current_date + 1 and (r.last_day is null or d > r.last_day or (d = r.last_day and v > r.streak)) then
        r.last_day := d; r.streak := v;
      end if;
    end if;
    txt := p_init->>'bonusDay';
    if txt ~ isday and txt::date <= current_date + 1 then r.bonus_day := greatest(r.bonus_day, txt::date); end if;
    r.best := greatest(r.best, r.streak);
    incoming := coalesce(p_init->'extra', '{}'::jsonb);
    if jsonb_typeof(incoming) = 'object' then incoming := incoming - 'own'; end if;   -- items come only from purchases
    r.extra := public.rewards_merge_extra(r.extra, incoming);
  end if;

  if p_delta is not null then
    -- runes: earning counts toward today's cap; spending always goes through. A v1.4.0 page that banked k embers sends
    -- shields +k with runes -50k: the 50k is put back as part of what it earned, then charged here for the embers.
    v := least(greatest(coalesce((p_delta->>'runes')::numeric, 0), -1000), 3000)::integer;
    k := least(greatest(coalesce((p_delta->>'shields')::numeric, 0), 0), 2)::integer;     -- embers are never handed back
    want := v + price * k;
    if want > 0 then
      add := least(want, greatest(0, cap - r.cap_earned));
      r.cap_earned := r.cap_earned + add; r.runes := r.runes + add; capped := capped + want - add;
      r.earned := r.earned + least(add, greatest(0, least(coalesce((p_delta->>'earned')::numeric, 0), 3000)::integer));
    else
      r.runes := greatest(0, r.runes + want);
    end if;
    n := least(k, 2 - r.shields, r.runes / price);
    if n > 0 then r.runes := r.runes - price * n; r.shields := r.shields + n; end if;
    -- days played: the server keeps the streak and uses embers for missed days
    if jsonb_typeof(p_delta->'days') = 'array' then
      for d in select distinct x::date from jsonb_array_elements_text(p_delta->'days') x
                where x ~ isday order by 1 limit 60 loop
        continue when d > current_date + 1 or d < current_date - 60;
        continue when r.last_day is not null and d <= r.last_day;
        gap := case when r.last_day is null then null else d - r.last_day end;
        if gap = 1 then r.streak := r.streak + 1;
        elsif gap > 1 and gap - 1 <= r.shields then r.shields := r.shields - (gap - 1); r.streak := r.streak + 1;
        else r.streak := 1;
        end if;
        r.last_day := d;
        r.best := greatest(r.best, r.streak);
      end loop;
    end if;
    txt := p_delta->>'bonusDay';
    if txt ~ isday and txt::date <= current_date + 1 then r.bonus_day := greatest(r.bonus_day, txt::date); end if;
    incoming := coalesce(p_delta->'extra', '{}'::jsonb);
    if jsonb_typeof(incoming) = 'object' then incoming := incoming - 'own'; end if;
    r.extra := public.rewards_merge_extra(r.extra, incoming);
  end if;

  if p_init is not null or p_delta is not null or p_tz is not null then
    update public.player_rewards
       set runes = r.runes, earned = r.earned, streak = r.streak, best = r.best, last_day = r.last_day,
           shields = r.shields, bonus_day = r.bonus_day, extra = r.extra, tz = r.tz, tz_set_at = r.tz_set_at,
           cap_day = r.cap_day, cap_earned = r.cap_earned, init_done = r.init_done,
           syncs = r.syncs + case when p_init is not null or p_delta is not null then 1 else 0 end,
           updated_at = case when p_init is not null or p_delta is not null then clock_timestamp() else updated_at end
     where player_id = p_player_id
     returning * into r;
  end if;
  out := public.rewards_json(r)::jsonb || jsonb_build_object('capped', capped);
  if p_txn is not null and (p_init is not null or p_delta is not null) then
    insert into public.reward_txns (player_id, txn_id, kind, runes, result)
    values (p_player_id, p_txn, 'sync', r.runes - runes_before, out - 'extra');
  end if;
  return out::json;
end $$;

-- buy one item: atomic and safe to retry (same p_txn = same answer, charged once)
create or replace function public.rewards_buy(p_player_id uuid, p_secret text, p_txn text, p_item text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare r public.player_rewards; it public.reward_items; prev jsonb; out jsonb; owned jsonb; already boolean := false;
begin
  if not exists (select 1 from public.players where player_id = p_player_id) then raise exception 'pick a name first'; end if;
  perform public.puzzle_player(p_player_id, p_secret, null, 800);   -- checks the key
  if p_txn is null or length(p_txn) < 8 or length(p_txn) > 64 then raise exception 'bad transaction id'; end if;
  insert into public.player_rewards (player_id) values (p_player_id) on conflict do nothing;
  select * into r from public.player_rewards where player_id = p_player_id for update;   -- devices buy one after another
  select result into prev from public.reward_txns where player_id = p_player_id and txn_id = p_txn;
  if found then   -- asked again (lost answer): charged once; the current state comes back
    return (public.rewards_json(r)::jsonb || jsonb_build_object('duplicate', true, 'bought', prev->'bought', 'already', prev->'already'))::json;
  end if;

  select * into it from public.reward_items where id = p_item and active;
  if not found then raise exception 'that item is not in the shop'; end if;
  owned := coalesce(r.extra->'own', '[]'::jsonb);
  if it.kind = 'ember' then
    if r.shields >= 2 then raise exception 'you already hold 2 embers'; end if;
  elsif owned ? it.id then
    already := true;                                                 -- buying what you own: no charge
  end if;
  if not already then
    if r.runes < it.price then raise exception 'not enough runes'; end if;
    r.runes := r.runes - it.price;
    if it.kind = 'ember' then r.shields := r.shields + 1;
    else r.extra := jsonb_set(r.extra, '{own}', (select coalesce(jsonb_agg(x order by x), '[]'::jsonb)
                                                   from (select distinct x from jsonb_array_elements_text(owned || to_jsonb(it.id)) x) s));
    end if;
    update public.player_rewards
       set runes = r.runes, shields = r.shields, extra = r.extra, updated_at = clock_timestamp()
     where player_id = p_player_id
     returning * into r;
  end if;
  out := public.rewards_json(r)::jsonb || jsonb_build_object('bought', it.id, 'price', case when already then 0 else it.price end, 'already', already);
  insert into public.reward_txns (player_id, txn_id, kind, runes, item, result)
  values (p_player_id, p_txn, 'buy', case when already then 0 else -it.price end, it.id, out - 'extra');
  return out::json;
end $$;

-- the shop list for the game (public: ids, kinds, prices)
create or replace function public.rewards_shop()
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', id, 'kind', kind, 'price', price) order by kind, price, id), '[]'::json)
    from public.reward_items where active;
$$;

revoke all on function public.rewards_day(public.player_rewards) from public, anon, authenticated;
revoke all on function public.rewards_set_tz(public.player_rewards, text) from public, anon, authenticated;
revoke all on function public.rewards_sync(uuid, text, text, integer, jsonb, jsonb, text, text) from public;
grant execute on function public.rewards_sync(uuid, text, text, integer, jsonb, jsonb, text, text) to anon, authenticated;
revoke all on function public.rewards_buy(uuid, text, text, text) from public;
grant execute on function public.rewards_buy(uuid, text, text, text) to anon, authenticated;
revoke all on function public.rewards_shop() from public;
grant execute on function public.rewards_shop() to anon, authenticated;
