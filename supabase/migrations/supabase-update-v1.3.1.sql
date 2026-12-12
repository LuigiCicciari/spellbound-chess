-- Spellbound Chess v1.3.1: runes, streak and shields saved online for named players, so they follow the player
-- to another phone or computer (with the recovery code) and survive reinstalling the app.
-- Run once in Supabase → SQL Editor, after supabase-update-v1.2.1.sql. Safe to run again.
--
-- The browser keeps its own copy and sends what changed since the last save: runes earned or spent, shields bought,
-- and the days it was played. The database works out the streak from those days (using shields for missed days)
-- and sends the whole state back. Runes only buy looks and shields, so the checks here just stop silly numbers.

create table if not exists public.player_rewards (
  player_id  uuid primary key references public.players (player_id) on delete cascade,  -- Delete my data removes it
  runes      integer  not null default 0 check (runes >= 0),
  earned     integer  not null default 0 check (earned >= 0),
  streak     integer  not null default 0 check (streak >= 0),
  best       integer  not null default 0 check (best >= 0),
  last_day   date,
  shields    smallint not null default 0 check (shields between 0 and 2),
  bonus_day  date,
  extra      jsonb    not null default '{}',     -- for part 2: quests, badges, unlocks
  syncs      integer  not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.player_rewards enable row level security;
revoke all on public.player_rewards from anon, authenticated;
grant select, insert, update, delete on public.player_rewards to service_role;

create or replace function public.rewards_json(r public.player_rewards)
returns json language sql stable as $$
  select json_build_object('runes', r.runes, 'earned', r.earned, 'streak', r.streak, 'best', r.best,
    'lastDay', r.last_day, 'shields', r.shields, 'bonusDay', r.bonus_day, 'extra', r.extra);
$$;

-- p_init: this device's whole state, sent the first time it saves for this player (adds what it earned before)
-- p_delta: { runes, earned, shields, days: ['YYYY-MM-DD', …], bonusDay } since this device's last save
create or replace function public.rewards_sync(p_player_id uuid, p_secret text, p_handle text default null,
                                               p_start_rating integer default 800,
                                               p_init jsonb default null, p_delta jsonb default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare r public.player_rewards; d date; gap integer; v integer; txt text;
  isday constant text := '^\d{4}-\d{2}-\d{2}$';
begin
  perform public.puzzle_player(p_player_id, p_secret, p_handle, p_start_rating);   -- checks the key; creates a named player
  if p_init is not null and jsonb_typeof(p_init) <> 'object' then raise exception 'bad request'; end if;
  if p_delta is not null and jsonb_typeof(p_delta) <> 'object' then raise exception 'bad request'; end if;
  insert into public.player_rewards (player_id) values (p_player_id) on conflict do nothing;
  select * into r from public.player_rewards where player_id = p_player_id for update;
  if (p_init is not null or p_delta is not null) and r.updated_at > clock_timestamp() - interval '1 second' and r.syncs > 0 then
    raise exception 'busy, try again in a moment';
  end if;

  if p_init is not null then
    v := least(greatest(coalesce((p_init->>'runes')::numeric, 0), 0), 5000)::integer;  r.runes := r.runes + v;
    v := least(greatest(coalesce((p_init->>'earned')::numeric, 0), 0), 20000)::integer; r.earned := r.earned + v;
    v := least(greatest(coalesce((p_init->>'shields')::numeric, 0), 0), 2)::integer;    r.shields := least(2, r.shields + v);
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
  end if;

  if p_delta is not null then
    r.runes   := greatest(0, r.runes + least(greatest(coalesce((p_delta->>'runes')::numeric, 0), -1000), 3000)::integer);
    r.earned  := r.earned + least(greatest(coalesce((p_delta->>'earned')::numeric, 0), 0), 3000)::integer;
    r.shields := least(2, greatest(0, r.shields + least(greatest(coalesce((p_delta->>'shields')::numeric, 0), -2), 2)::integer));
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
  end if;

  if p_init is not null or p_delta is not null then
    update public.player_rewards
       set runes = r.runes, earned = r.earned, streak = r.streak, best = r.best, last_day = r.last_day,
           shields = r.shields, bonus_day = r.bonus_day, syncs = r.syncs + 1, updated_at = clock_timestamp()
     where player_id = p_player_id
     returning * into r;
  end if;
  return public.rewards_json(r);
end $$;

revoke all on function public.rewards_json(public.player_rewards) from public, anon, authenticated;
revoke all on function public.rewards_sync(uuid, text, text, integer, jsonb, jsonb) from public;
grant execute on function public.rewards_sync(uuid, text, text, integer, jsonb, jsonb) to anon, authenticated;
