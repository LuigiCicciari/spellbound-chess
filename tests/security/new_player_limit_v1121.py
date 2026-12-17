"""v1.12.1: at most 10 new players an hour / 30 a day from one network; other networks and existing players unaffected.
Local database only. The visitor's request headers and key role are set the way PostgREST sets them.
Usage: DB=t150z_1510 python3 tests/security/new_player_limit_v1121.py"""
import os, subprocess, uuid, json
DB = os.environ.get('DB', 't150z_1510')
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
PSQL = ['sudo', '-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1']
def sql(q):
    r = subprocess.run(PSQL + ['-c', q], capture_output=True, text=True)
    if r.returncode: raise RuntimeError(' | '.join(l for l in r.stderr.splitlines() if l.startswith('ERROR')) or r.stderr)
    rows = [l for l in r.stdout.strip().splitlines() if l and l.split(' ')[0] not in ('INSERT', 'UPDATE', 'DELETE', 'SET', 'BEGIN', 'COMMIT')]
    return rows[-1] if rows else ''
T = uuid.uuid4().hex[:4]
N = [0]
def as_visitor(q, headers=None, role='anon', db_role=None):
    """Run q the way a request through Supabase would: request.headers and the key's role set for the transaction."""
    pre = 'begin; '
    if headers is not None: pre += "select set_config('request.headers', '%s', true); " % json.dumps(headers).replace("'", "''")
    pre += "select set_config('request.jwt.claims', '%s', true); " % json.dumps({'role': role})
    if db_role: pre += f'set local role {db_role}; '
    return sql(pre + q + '; commit;')
def new_player(headers=None, role='anon', name='Np'):
    N[0] += 1
    pid, sec = str(uuid.uuid4()), uuid.uuid4().hex + uuid.uuid4().hex[:8]
    try:
        as_visitor(f"select public.puzzle_player('{pid}', '{sec}', '{name}{T}{N[0]}', 800)", headers, role)
        return pid, sec
    except RuntimeError as e: return str(e)
A = {'cf-connecting-ip': f'198.51.100.{int(T, 16) % 250 + 1}', 'x-forwarded-for': '1.2.3.4'}
B = {'cf-connecting-ip': f'203.0.113.{int(T, 16) % 250 + 1}'}

# 1 one network: 10 new players in an hour, then a clear refusal
made = [new_player(A) for _ in range(10)]
eleventh = new_player(A)
check('1 ten new players from one network are fine', all(isinstance(m, tuple) for m in made), made[-1])
check('1b the 11th from that network within the hour is refused, with a clear reason', isinstance(eleventh, str) and 'too many new players from this network' in eleventh, eleventh)
# 2 that doesn't touch anyone else
check('2 another network can still create a player', isinstance(new_player(B), tuple))
pid, sec = made[0]
try: as_visitor(f"select public.puzzle_player('{pid}', '{sec}', null, 800)", A); ok = True
except RuntimeError as e: ok = str(e)
check('2b an existing player from the busy network is never limited', ok is True, ok)
# 3 x-forwarded-for can be faked by a visitor, so it isn't used: changing it doesn't escape the limit
A2 = dict(A, **{'x-forwarded-for': '9.9.9.9'})
check('3 a faked x-forwarded-for does not get around the limit', isinstance(new_player(A2), str))
# 4 x-sb-client only counts from our own server (service role); a visitor setting it is ignored
spoof = {'cf-connecting-ip': A['cf-connecting-ip'], 'x-sb-client': '192.0.2.77'}
check('4 a visitor sending x-sb-client is still counted by their real address', isinstance(new_player(spoof), str))
S = {'cf-connecting-ip': '10.0.0.1', 'x-sb-client': f'192.0.2.{int(T, 16) % 250 + 1}'}
srv = [new_player(S, 'service_role') for _ in range(10)]
check('4b calls from our server count by the visitor address it passes (x-sb-client), not the server\'s own',
      all(isinstance(m, tuple) for m in srv) and isinstance(new_player(S, 'service_role'), str)
      and isinstance(new_player(dict(S, **{'x-sb-client': '192.0.2.250' if T != 'fa' else '192.0.2.249'}), 'service_role'), tuple))
# 5 IPv6: one home or phone (/64) counts as one network; a different /64 is separate
base = f'2001:db8:{int(T, 16) % 65000:x}:1::'
v6 = [new_player({'cf-connecting-ip': base + f'{i + 1:x}'}) for i in range(10)]
check('5 IPv6: addresses in the same /64 share one limit', all(isinstance(m, tuple) for m in v6) and isinstance(new_player({'cf-connecting-ip': base + 'ff'}), str))
check('5b IPv6: a different /64 is a different network', isinstance(new_player({'cf-connecting-ip': base.replace(':1::', ':2::') + '1'}), tuple))
# 6 when the address can't be told (no headers, or garbage), only the old site-wide brake applies
check('6 no request headers (e.g. the SQL editor): not limited per network', all(isinstance(new_player(None), tuple) for _ in range(12)))
check('6b an unreadable address: not limited, nothing noted', isinstance(new_player({'cf-connecting-ip': 'not-an-ip'}), tuple))
# 7 the daily limit: 30 a day, even spread over hours (moves ALL recent notes back an hour: steps 9 and 11 use C)
C = {'cf-connecting-ip': f'192.0.2.{(int(T, 16) + 7) % 250 + 1}'}
day = []
for hour in range(3):
    day += [new_player(C) for _ in range(10)]
    sql(f"update public.new_player_nets set created_at = created_at - interval '61 minutes' where created_at > now() - interval '1 minute'")
check('7 30 new players a day from one network, spread over hours, are fine', all(isinstance(m, tuple) for m in day), [m for m in day if isinstance(m, str)][:1])
check('7b the 31st that day is refused', isinstance(new_player(C), str))
# 8 privacy: only a scrambled form is kept, and only for 2 days
rows = sql("select count(*) || ' ' || bool_or(net like '%198.51%' or net like '%2001%' or length(net) <> 64) from public.new_player_nets")
check('8 the address itself is never stored (64-character scrambled form only)', rows.endswith(' false'), rows)
sql("update public.new_player_nets set created_at = now() - interval '3 days' where id = (select min(id) from public.new_player_nets)")
before = int(sql("select count(*) from public.new_player_nets where created_at < now() - interval '2 days'"))
new_player(B)
after = int(sql("select count(*) from public.new_player_nets where created_at < now() - interval '2 days'"))
check('8b notes older than 2 days are removed', before == 1 and after == 0, (before, after))
# 9 a refused attempt leaves nothing behind
n0 = sql("select count(*) from public.players") + sql("select count(*) from public.new_player_nets"); r9 = new_player(C); n1 = sql("select count(*) from public.players") + sql("select count(*) from public.new_player_nets")
check('9 a refused attempt creates no player and no note', isinstance(r9, str) and n0 == n1, (r9, n0, n1))
# 10 browsers can't read or call any of it; the second player-creating function is patched too
priv = sql("select bool_or(has_table_privilege(r, t, 'select')) || ' ' || bool_or(has_function_privilege(r, f, 'execute')) from unnest(array['anon','authenticated']) r, "
           "unnest(array['public.new_player_nets','public.private_salt']) t, unnest(array['public.new_player_gate()','public.new_player_net()']) f")
check('10 browsers cannot read the notes or the salt, or call the gate', priv == 'false false', priv)
src = sql("select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('puzzle_player','submit_game_v2') and pg_get_functiondef(oid) like '%new_player_gate()%'")
check('10b both functions that create players use the gate (puzzle_player, submit_game_v2)', src == '2', src)
# 11 the real browser path: invite_claim called with the anon role through PostgREST settings
pid, sec = str(uuid.uuid4()), uuid.uuid4().hex + uuid.uuid4().hex[:8]
try: as_visitor(f"select public.invite_claim('{pid}', '{sec}', 'Ic{T}', 800, null, null)", C, 'anon', 'anon'); r11 = 'made'
except RuntimeError as e: r11 = str(e)
check('11 the same limit holds on the browser path (invite_claim as anon)', 'too many new players from this network' in r11, r11)
print(f"{sum(RES)} of {len(RES)} passed")
