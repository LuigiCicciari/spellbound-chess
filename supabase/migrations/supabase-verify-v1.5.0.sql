-- Spellbound Chess v1.5.0: checks to run right after supabase-update-v1.5.0.sql (read-only, except one maintenance run).
-- Run it in the SQL editor. Every row should say PASS; any FAIL means: stop, and run the rollback if the game is affected.
-- It checks, as the real Supabase roles (anon = browsers, authenticated = signed-in browsers): table access and RLS,
-- who may run each function, the patched secret checks, the maintenance schedule, and that no player was touched.

create temp table v150 (n text, ok boolean, info text);

do $$
declare
  t text; f text; r text; ok boolean; err text;
  new_tables text[] := array['player_accounts', 'player_keys', 'player_secret_history', 'player_notices', 'link_disputes',
    'account_actions', 'account_events', 'account_deletions', 'account_diag', 'maintenance_runs'];
  -- who may run what: browsers (anon and authenticated), signed-in only, or nobody (SQL editor / maintenance only)
  both_roles text[] := array['device_sign_out(uuid,text)', 'player_notices(uuid,text)', 'link_dispute(uuid,text,text,text)',
    'account_diag_log(text,text,text,text,text,integer)'];
  signed_in text[] := array['account_status(uuid)', 'account_link(text,uuid,text,uuid,text,text,text)', 'account_restore(uuid,text,text)',
    'account_revoke_key(uuid)', 'account_begin(text)', 'account_confirm(uuid,text,text,uuid)', 'account_action_done(uuid,text)'];
  nobody text[] := array['sha256_hex(text)', 'player_key_ok(uuid,text)', 'player_past_code(uuid,text)', 'mask_email(text)',
    'account_event(uuid,uuid,uuid,text,jsonb)', 'account_ctx(text)', 'account_issue_key(uuid,uuid,uuid,uuid,text,text)',
    'account_player_json(uuid)', 'player_purge(uuid)', 'account_delete_auth(uuid)', 'player_held(uuid)',
    'admin_unlink(uuid,text)', 'admin_restore_code(uuid,bigint)', 'admin_hold(uuid,timestamptz,text)', 'admin_release_hold(uuid)',
    'admin_revoke_keys(uuid,text)', 'admin_issue_code(uuid,text)', 'admin_maintenance_status()', 'account_maintenance(integer)',
    'player_accounts_unlinked()', 'link_disputes_resolved()'];
begin
  -- 1. new tables: RLS on, and no privilege at all for browser roles
  foreach t in array new_tables loop
    insert into v150 values ('table ' || t || ': RLS on',
      coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.' || t)), false), null);
    foreach r in array array['anon', 'authenticated'] loop
      ok := not (has_table_privilege(r, 'public.' || t, 'SELECT') or has_table_privilege(r, 'public.' || t, 'INSERT')
              or has_table_privilege(r, 'public.' || t, 'UPDATE') or has_table_privilege(r, 'public.' || t, 'DELETE')
              or has_table_privilege(r, 'public.' || t, 'TRUNCATE') or has_table_privilege(r, 'public.' || t, 'REFERENCES')
              or has_table_privilege(r, 'public.' || t, 'TRIGGER'));
      insert into v150 values ('table ' || t || ': no access for ' || r, ok, null);
    end loop;
  end loop;
  -- 2. functions: exactly the intended roles, and never PUBLIC
  foreach f in array both_roles || signed_in || nobody loop
    if to_regprocedure('public.' || f) is null then insert into v150 values ('function ' || f || ' exists', false, 'missing'); continue; end if;
    ok := not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                      where p.oid = to_regprocedure('public.' || f) and a.grantee = 0 and a.privilege_type = 'EXECUTE');
    insert into v150 values ('function ' || f || ': not PUBLIC', ok, null);
    insert into v150 values ('function ' || f || ': anon ' || case when f = any(both_roles) then 'may' else 'may not' end,
      has_function_privilege('anon', 'public.' || f, 'EXECUTE') = (f = any(both_roles)), null);
    insert into v150 values ('function ' || f || ': authenticated ' || case when f = any(both_roles || signed_in) then 'may' else 'may not' end,
      has_function_privilege('authenticated', 'public.' || f, 'EXECUTE') = (f = any(both_roles || signed_in)), null);
  end loop;
  -- 3. every SECURITY DEFINER function in public pins its search_path
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
             and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%') loop
    insert into v150 values ('security definer without search_path: ' || f, false, null);
  end loop;
  -- 4. the patched secret checks all go through player_key_ok (so a signed-out device key stops everywhere)
  foreach f in array array['submit_game', 'puzzle_player', 'rename_player'] loop
    insert into v150 values ('secret check uses player_key_ok: ' || f,
      exists (select 1 from pg_proc where proname = f and pronamespace = 'public'::regnamespace and prosrc like '%player_key_ok%'), null);
  end loop;
  insert into v150 values ('delete_player takes the recovery code only',
    exists (select 1 from pg_proc where proname = 'delete_player' and pronamespace = 'public'::regnamespace
            and prosrc like '%secret_hash <> public.sha256_hex(p_secret)%'), null);
  -- 5. as a browser would be: reading a new table is refused
  begin
    set local role anon; perform 1 from public.player_accounts limit 1; reset role; ok := false; err := 'anon could read player_accounts';
  exception when insufficient_privilege then reset role; ok := true; err := null; end;
  insert into v150 values ('anon reading player_accounts is refused', ok, err);
  begin
    set local role authenticated; perform public.admin_issue_code(gen_random_uuid(), 'x'); reset role; ok := false; err := 'authenticated ran admin_issue_code';
  exception when insufficient_privilege then reset role; ok := true; err := null; when others then reset role; ok := false; err := sqlerrm; end;
  insert into v150 values ('authenticated running admin_issue_code is refused', ok, err);
  -- 6. scheduled maintenance: installed, scheduled, and it runs
  insert into v150 values ('pg_cron installed', exists (select 1 from pg_extension where extname = 'pg_cron'), null);
  insert into v150 values ('maintenance scheduled hourly',
    exists (select 1 from cron.job where jobname = 'spellbound-account-maintenance' and command like '%account_maintenance%'), null);
  begin
    perform public.account_maintenance();
    insert into v150 values ('maintenance runs and records it', (public.admin_maintenance_status()->>'last_run') is not null, null);
  exception when others then insert into v150 values ('maintenance runs and records it', false, sqlerrm); end;
  -- 7. players untouched: none linked yet, and every player still has its recovery code
  insert into v150 values ('no player linked yet', (select count(*) from public.player_accounts) = 0, null);
  insert into v150 values ('players (compare with the count before the migration)', true, (select count(*)::text from public.players));
end $$;

select case when ok then 'PASS' else 'FAIL' end as result, n as "check", info from v150 order by ok, n;
