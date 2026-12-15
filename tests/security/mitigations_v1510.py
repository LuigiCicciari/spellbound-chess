import json, subprocess, uuid, secrets, time, os
DB = os.environ.get('DB', 't1510')
RUN = '/home/claude/repo/tests/security/run_edge_function.mjs'
def call(fn, body):
    if fn == 'submit-game' and body.get('action') != 'start' and 'A' in globals():
        for who in [x for x in ('A', 'B') if x in globals()]:
            sql(f"update public.games set created_at = created_at - interval '2 minutes' where player_id = '{globals()[who]['p_player_id']}'")
    p = f'/tmp/cheat2/b_{uuid.uuid4().hex[:6]}.json'; open(p, 'w').write(json.dumps(body))
    out = subprocess.run(['node', '--experimental-strip-types', '--no-warnings', RUN, fn, p], capture_output=True, text=True, env={**os.environ, 'DB': DB}).stdout.strip()
    st, _, txt = out.partition(' ')
    try: return int(st), json.loads(txt)
    except Exception: return st, txt
def sql(q): return subprocess.run(['sudo', '-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-c', q], capture_output=True, text=True).stdout.strip()
FAKE = json.load(open('/tmp/cheat/fake_win.json'))
LOSS_PGN = '1. f3 e5 2. g4 Qh4#'
def player(rating=1200):
    return {'p_player_id': str(uuid.uuid4()), 'p_secret': secrets.token_hex(24), 'p_handle': 'v1510_' + secrets.token_hex(3), 'p_start_rating': rating}
def game(pl, level, ticket=None, result='W', pgn=None, plies=23, term='checkmate'):
    b = dict(FAKE); b.update(pl); b.update({'p_level': level, 'p_ticket': ticket, 'p_result': result, 'p_app_version': '1.5.10'})
    if pgn: b.update({'p_pgn': pgn, 'p_ply_count': plies, 'p_termination': term})
    return b
def ticket(pl, level, color='w', age=0):
    st, r = call('submit-game', {'action': 'start', 'p_player_id': pl['p_player_id'], 'p_secret': pl['p_secret'], 'p_level': level, 'p_color': color})
    t = r.get('ticket') if isinstance(r, dict) else None
    if t and age: sql(f"update public.game_tickets set created_at = now() - interval '{age} seconds' where ticket = '{t}'")
    return st, t, r
def rating(pl): return sql(f"select round(rating::numeric,1)||' games='||games||' best='||best_level from public.players where player_id='{pl['p_player_id']}'")
res = []
def show(name, ok, detail): res.append(ok); print(('PASS ' if ok else 'FAIL ') + name + ' | ' + str(detail)[:200])

A = player(1200)
# make A exist on the server with a real counted loss first (loss: no time rule)
st, t, _ = ticket(A, 2, 'w')
st, r = call('submit-game', game(A, 2, t, 'L', LOSS_PGN, 4, 'checkmate'))
show('0 a real loss with its ticket counts at once (no time rule for losses)', st == 200 and r.get('counted') is True, (st, r, rating(A)))
st, r = call('submit-game', game(A, 7, None))
show('1 the 13 Dec fake win, no ticket: saved but NOT counted', st == 200 and r.get('counted') is False and r.get('reason') == 'no_ticket' and r['rating_after'] == r['rating_before'], (r, rating(A)))
st, t, _ = ticket(A, 7)
time.sleep(1)
st, r = call('submit-game', game(A, 7, t))
show('2 fake win sent right after getting a ticket: too fast, not counted', r.get('counted') is False and r.get('reason') == 'too_fast', (r, rating(A)))
st, r = call('submit-game', game(A, 7, t) | {'p_pgn': FAKE['p_pgn'] + ' '})
show('3 the same ticket again: not counted', isinstance(r, dict) and r.get('counted') is False and r.get('reason') == 'bad_ticket', r)
st, t, _ = ticket(A, 7, age=60)
st, r = call('submit-game', game(A, 7, t))
show('4 fake level-7 win after waiting 60 s, player ~1170: implausible, not counted', r.get('counted') is False and r.get('reason') == 'implausible', (r, rating(A)))
st, t, _ = ticket(A, 3, age=60)
st, r = call('submit-game', game(A, 6, t))
show('5 ticket for level 3 used for a level-6 game: not counted', r.get('counted') is False and r.get('reason') == 'bad_ticket', r)
gains = []
for i in range(6):
    sql(f"delete from public.games where player_id = '{A['p_player_id']}' and created_at > now() - interval '2 minutes' and false")
    st, t, _ = ticket(A, 4, age=60)
    sql(f"update public.games set created_at = created_at - interval '2 minutes' where player_id = '{A['p_player_id']}'")  # step past the 3-games-a-minute limit
    st, r = call('submit-game', game(A, 4, t) | {'p_pgn': FAKE['p_pgn'] + ' ' * (i + 2)})
    gains.append((round(r['rating_after'] - r['rating_before'], 1), r.get('reason')) if isinstance(r, dict) and 'rating_after' in r else r)
total = sum(g[0] for g in gains if isinstance(g, tuple))
show('6 repeated waited fake wins at level 4: the day\'s NET gain stops at +200 (start 1200, after a -54.5 loss)', rating(A).startswith('1400.0') and gains[-1][0] == 0, (gains, rating(A)))
B = player(800)
st, t, _ = ticket(B, 1, age=60)
st, r = call('submit-game', game(B, 1, t))
show('7 an honest-looking waited win at level 1 by a new 800 player counts', r.get('counted') is True and r['rating_after'] > r['rating_before'], (r, rating(B)))
st, t, r = ticket(A, 2) ; 
C = dict(A); C['p_secret'] = secrets.token_hex(24)
st, r = call('submit-game', {'action': 'start', 'p_player_id': A['p_player_id'], 'p_secret': C['p_secret'], 'p_level': 2, 'p_color': 'w'})
show('8 someone else cannot take tickets for an existing player', st == 400 and 'another browser' in str(r), (st, r))
st, r = call('submit-game', {'action': 'start', 'p_player_id': 'not-a-uuid', 'p_level': 2, 'p_color': 'w'})
show('9 a bad player id is refused', st == 400, (st, r))
# ---- puzzles ----
PZ = json.load(open('/tmp/cheat/pz_start.json')); PF = json.load(open('/tmp/cheat/pz_finish.json'))
def pz(delay, reset_start=None):
    pl = player(800); s = dict(PZ); s.update({'p_player_id': pl['p_player_id'], 'p_secret': pl['p_secret'], 'p_handle': pl['p_handle']})
    st, r = call('puzzle', s)
    if reset_start is not None: sql(f"update public.puzzle_results set started_at = now() - interval '{reset_start} milliseconds' where player_id = '{pl['p_player_id']}'")
    time.sleep(delay)
    f = dict(PF); f.update({'p_player_id': pl['p_player_id'], 'p_secret': pl['p_secret']})
    return call('puzzle', f)
st, r = pz(3.2)
show('10 the 13 Dec scripted puzzle solve (3.4 s, 2 moves): solved, but not ranked', st == 200 and r.get('solved') is True and r.get('ranked') is False and r.get('rank') is None, r)
st, r = pz(0, reset_start=7500)
show('11 a 7.5 s solve of the same 2-move puzzle is ranked (floor 7 s)', st == 200 and r.get('ranked') is True and r.get('rank') is not None, r)
st, r = pz(0, reset_start=1500)
show('12 under 3 s is still refused outright, as before', st == 400 and 'too fast' in str(r), (st, r))
print(f'{sum(res)} of {len(res)} passed')
