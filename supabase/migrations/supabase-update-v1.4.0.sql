-- Spellbound Chess v1.4.0: daily quests and badges saved online with the runes (named players).
-- Run once in Supabase → SQL Editor, after supabase-update-v1.3.2.sql. Safe to run again.
--
-- The browser sends its "extra" (quests, badges, levels beaten, owned and chosen stone colours and boards) with
-- each save; the database merges it with what other devices sent, so nothing earned anywhere is lost:
--   b    badges {id: day}           union, the first day kept
--   lv   levels beaten [1..7]       union
--   qd   days all 3 quests done     union (last 400)
--   q    today's quests {day, p: {id: n}, done: [ids], chest}   newer day wins; same day: highest count, union, chest if either
--   own  stone colours and boards owned [ids]                     union (for v1.4.1)
--   eq   what's in use {stone, board, t}                          the newest t wins (for v1.4.1)

create or replace function public.rewards_merge_extra(a jsonb, b jsonb)
returns jsonb language plpgsql immutable as $$
declare r jsonb := case when jsonb_typeof(a) = 'object' then a else '{}'::jsonb end;
        qa jsonb; qb jsonb; p jsonb; k text;
begin
  if b is null or jsonb_typeof(b) <> 'object' then return r; end if;
  if jsonb_typeof(b->'b') = 'object' then
    r := jsonb_set(r, '{b}', (b->'b') || coalesce(r->'b', '{}'::jsonb));          -- existing dates win
  end if;
  if jsonb_typeof(b->'lv') = 'array' then
    r := jsonb_set(r, '{lv}', (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (
           select distinct x from (select jsonb_array_elements(coalesce(r->'lv', '[]'::jsonb)) x
                                   union all select jsonb_array_elements(b->'lv')) s
            where jsonb_typeof(x) = 'number' and (x)::text::int between 1 and 7) t));
  end if;
  if jsonb_typeof(b->'qd') = 'array' then
    r := jsonb_set(r, '{qd}', (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (
           select x from (select distinct x from (select jsonb_array_elements_text(coalesce(r->'qd', '[]'::jsonb)) x
                                                  union all select jsonb_array_elements_text(b->'qd')) s
                           where x ~ '^\d{4}-\d{2}-\d{2}$') d order by x desc limit 400) t));
  end if;
  if jsonb_typeof(b->'own') = 'array' then
    r := jsonb_set(r, '{own}', (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (
           select distinct x from (select jsonb_array_elements_text(coalesce(r->'own', '[]'::jsonb)) x
                                   union all select jsonb_array_elements_text(b->'own')) s
            where x ~ '^[a-z0-9_-]{1,24}$' limit 100) t));
  end if;
  if jsonb_typeof(b->'eq') = 'object'
     and coalesce((b->'eq'->>'t')::numeric, 0) >= coalesce((r->'eq'->>'t')::numeric, 0) then
    r := jsonb_set(r, '{eq}', jsonb_build_object('stone', left(b->'eq'->>'stone', 24), 'board', left(b->'eq'->>'board', 24),
                                                  't', coalesce((b->'eq'->>'t')::numeric, 0)));
  end if;
  qa := r->'q'; qb := b->'q';
  if jsonb_typeof(qb) = 'object' and (qb->>'day') ~ '^\d{4}-\d{2}-\d{2}$' then
    if jsonb_typeof(qa) <> 'object' or (qa->>'day') is null or (qb->>'day') > (qa->>'day') then
      r := jsonb_set(r, '{q}', qb);
    elsif (qb->>'day') = (qa->>'day') then
      p := coalesce(qa->'p', '{}'::jsonb);
      if jsonb_typeof(qb->'p') = 'object' then
        for k in select jsonb_object_keys(qb->'p') loop
          p := jsonb_set(p, array[k], to_jsonb(greatest(coalesce((p->>k)::numeric, 0), coalesce((qb->'p'->>k)::numeric, 0))));
        end loop;
      end if;
      r := jsonb_set(r, '{q}', jsonb_build_object('day', qa->>'day', 'p', p,
             'done', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from (
                        select jsonb_array_elements_text(coalesce(qa->'done', '[]'::jsonb)) x
                        union all select jsonb_array_elements_text(coalesce(qb->'done', '[]'::jsonb))) s),
             'chest', coalesce((qa->>'chest')::boolean, false) or coalesce((qb->>'chest')::boolean, false)));
    end if;
  end if;
  return r;
end $$;

-- rewards_sync from v1.3.1, now also merging "extra" from p_init and p_delta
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
  if length(coalesce(p_init::text, '')) > 16000 or length(coalesce(p_delta::text, '')) > 16000 then raise exception 'too long'; end if;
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
    r.extra := public.rewards_merge_extra(r.extra, p_init->'extra');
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
    r.extra := public.rewards_merge_extra(r.extra, p_delta->'extra');
  end if;

  if p_init is not null or p_delta is not null then
    update public.player_rewards
       set runes = r.runes, earned = r.earned, streak = r.streak, best = r.best, last_day = r.last_day,
           shields = r.shields, bonus_day = r.bonus_day, extra = r.extra, syncs = r.syncs + 1, updated_at = clock_timestamp()
     where player_id = p_player_id
     returning * into r;
  end if;
  return public.rewards_json(r);
end $$;

revoke all on function public.rewards_merge_extra(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.rewards_sync(uuid, text, text, integer, jsonb, jsonb) from public;
grant execute on function public.rewards_sync(uuid, text, text, integer, jsonb, jsonb) to anon, authenticated;
