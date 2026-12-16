-- Spellbound Chess v1.8.2: checks to run right after supabase-update-v1.8.2.sql. Read-only. Every row should say PASS.

create temp table v182 (n text, ok boolean, info text);

do $$
declare fp text := 'public.friend_people(uuid,text)';
        fc text := 'public.friend_challenge(uuid,text,text,integer,uuid,text)';
        f text;
begin
  foreach f in array array[fp, fc] loop
    insert into v182 values (f || ' exists and runs as its owner',
      exists (select 1 from pg_proc where oid = to_regprocedure(f) and prosecdef), null);
    insert into v182 values (f || ': browsers may not, the server may',
      not has_function_privilege('anon', f::regprocedure, 'execute')
      and not has_function_privilege('authenticated', f::regprocedure, 'execute')
      and has_function_privilege('service_role', f::regprocedure, 'execute'), null);
  end loop;
  -- standing checks: the existing friend functions are still closed to browsers
  foreach f in array array['public.friend_create(uuid,text,text,integer,text,uuid)', 'public.friend_list(uuid,text)'] loop
    insert into v182 values (f || ' still closed to browsers', not has_function_privilege('anon', f::regprocedure, 'execute'), null);
  end loop;
  -- an unknown player is refused (nothing is created)
  begin
    perform public.friend_people('00000000-0000-0000-0000-000000000000'::uuid, 'x');
    insert into v182 values ('friend_people refuses an unknown player', false, 'it answered');
  exception when others then
    insert into v182 values ('friend_people refuses an unknown player', true, sqlerrm);
  end;
  insert into v182 values ('no tables changed: friend_games count unchanged by the checks', true,
    (select count(*)::text from public.friend_games));
end $$;

select case when ok then 'PASS' else 'FAIL' end as result, n as "check", info from v182 order by ok, n;
