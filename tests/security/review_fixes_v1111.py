"""v1.11.1: the security review's confirmed findings, each reproduced and shown fixed. Local database only.
Usage: DB=t150z_1510 python3 tests/security/review_fixes_v1111.py"""
import os, subprocess, uuid, json
DB = os.environ.get('DB', 't150z_1510')
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
PSQL = ['sudo', '-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1']
def sql(q):
    r = subprocess.run(PSQL + ['-c', q], capture_output=True, text=True)
    if r.returncode: raise RuntimeError(' | '.join(l for l in r.stderr.splitlines() if l.startswith('ERROR')) or r.stderr)
    rows = [l for l in r.stdout.strip().splitlines() if l and not l.split(' ')[0] in ('INSERT', 'UPDATE', 'DELETE', 'SET')]
    return rows[-1] if rows else ''
T = uuid.uuid4().hex[:4]
def player(name):
    pid, sec = str(uuid.uuid4()), uuid.uuid4().hex + uuid.uuid4().hex[:8]
    sql(f"select public.puzzle_player('{pid}', '{sec}', '{name}{T}', 800)")
    return pid, sec, name + T
def runes(pid): return int(sql(f"select coalesce((select runes from public.player_rewards where player_id = '{pid}'), 0)") or 0)
def game(pid, h): sql(f"insert into public.games (player_id, handle, level, engine_elo, player_color, result, termination, ply_count, pgn) values ('{pid}', '{h}', 1, 400, 'w', 'W', 'checkmate', 30, '1. e4')")
code_of = lambda pid, sec: json.loads(sql(f"select public.invite_code('{pid}', '{sec}')"))['code']

# 1 the monthly limit survives deleting the invited players (review finding 2)
G, Gs, _ = player('CapG'); code = code_of(G, Gs)
socks = []
for i in range(10):
    s, ss, sn = player(f'Sk{i}'); sql(f"select public.invite_claim('{s}', '{ss}', null, 800, '{code}', null)"); game(s, sn); socks.append((s, ss))
g10 = runes(G)
for s, ss in socks: sql(f"select public.delete_player('{s}', '{ss}', null)")
left = sql(f"select count(*) from public.invites where inviter_id = '{G}'")
s, ss, sn = player('Sk10'); sql(f"select public.invite_claim('{s}', '{ss}', null, 800, '{code}', null)"); game(s, sn)
check('1 after 10 rewards and deleting those players, an 11th invite gives the inviter nothing (the new player still gets 100)',
      g10 == 1000 and left == '0' and runes(G) == 1000 and runes(s) == 100, (g10, left, runes(G), runes(s)))
st = json.loads(sql(f"select public.invite_status('{G}', '{Gs}')"))
check('1b status says 0 left this month, counted from the ledger', st['left_this_month'] == 0, st['left_this_month'])

# 2 two rewards at the same moment can't both slip under the limit (finding 4)
H, Hs, _ = player('RaceH'); hc = code_of(H, Hs)
for i in range(9):
    s, ss, sn = player(f'Rc{i}'); sql(f"select public.invite_claim('{s}', '{ss}', null, 800, '{hc}', null)"); game(s, sn)
pair = []
for i in range(2):
    s, ss, sn = player(f'Rx{i}'); sql(f"select public.invite_claim('{s}', '{ss}', null, 800, '{hc}', null)"); pair.append((s, sn))
procs = [subprocess.Popen(PSQL + ['-c', f"begin; select pg_sleep(0.3); insert into public.games (player_id, handle, level, engine_elo, player_color, result, termination, ply_count, pgn) values ('{s}', '{sn}', 1, 400, 'w', 'W', 'checkmate', 30, '1. e4'); select pg_sleep(0.5); commit;"],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) for s, sn in pair]
for p in procs: p.wait()
n = sql(f"select count(*) from public.reward_txns where player_id = '{H}' and txn_id like 'invite:%'")
check('2 two first games finishing together: the inviter still stops at 10 rewards', n == '10' and runes(H) == 1000, (n, runes(H)))

# 3 challenge spam can't fill someone's game slots (finding 5)
A, As, An = player('SpamA'); V, Vs, Vn = player('VicV')
gid = sql(f"insert into public.friend_games (code, creator_id, white_id, black_id, status, result, termination, moves, started_at, ended_at) values (substr(md5(random()::text),1,8), '{A}', '{A}', '{V}', 'over', '1-0', 'resign', array['e2e4'], now(), now()) returning id")
ids = set()
for i in range(25):
    r = json.loads(sql(f"select public.friend_challenge('{A}', '{As}', null, 800, '{gid}', 'w')"))
    ids.add(r['id'])
    sql(f"update public.friend_games set moves = array['e2e4'], last_move_at = now() - interval '2 minutes', started_at = now() - interval '2 minutes' where id = '{r['id']}'")
active = sql(f"select count(*) from public.friend_games where status = 'active' and ((white_id = '{A}' and black_id = '{V}') or (white_id = '{V}' and black_id = '{A}'))")
check('3 25 challenges in a row (each with a move): only one game between the two, the same one each time', len(ids) == 1 and active == '1', (len(ids), active))
sql(f"update public.friend_games set status = 'over', result = '0-1', termination = 'resign', ended_at = now() where id = '{list(ids)[0]}'")
r = json.loads(sql(f"select public.friend_challenge('{A}', '{As}', null, 800, '{gid}', 'b')"))
check('3b once that game is over, a new challenge starts a new game (colour as chosen)', r['id'] not in ids and r['my_color'] == 'b' and r['status'] == 'active', r)
print(f"{sum(RES)} of {len(RES)} passed")
