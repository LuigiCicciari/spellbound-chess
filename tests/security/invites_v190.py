"""v1.9.0 invite rewards: database rules, checked directly against a local copy of the database.
Usage: DB=t150z_1510 python3 tests/security/invites_v190.py   (local Postgres on port 5499, socket /tmp)"""
import os, subprocess, uuid, json
DB = os.environ.get('DB', 't150z_1510')
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
def sql(q, role=None):
    pre = f"set role {role}; " if role else ''
    r = subprocess.run(['sudo', '-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', pre + q],
                       capture_output=True, text=True)
    if r.returncode: raise RuntimeError(' | '.join(l for l in r.stderr.strip().splitlines() if l.startswith('ERROR')) or r.stderr.strip() or 'error')
    import re as _re
    rows = [l for l in r.stdout.strip().splitlines() if not _re.match(r'^(SET|INSERT \d+ \d+|UPDATE \d+|DELETE \d+|BEGIN|ROLLBACK|COMMIT|ALTER FUNCTION)$', l)]
    return rows[-1] if rows else ''
def err(q, role=None):
    try: sql(q, role); return ''
    except RuntimeError as e: return str(e)
T = uuid.uuid4().hex[:4]
def player(name, age_hours=0):
    pid, sec = str(uuid.uuid4()), uuid.uuid4().hex + uuid.uuid4().hex[:8]
    sql(f"select public.puzzle_player('{pid}', '{sec}', '{name}{T}', 800)")
    if age_hours: sql(f"update public.players set created_at = now() - interval '{age_hours} hours' where player_id = '{pid}'")
    return pid, sec, name + T
def runes(pid): return int(sql(f"select coalesce((select runes from public.player_rewards where player_id = '{pid}'), 0)") or 0)
def game(pid, handle, counted=True):
    sql(f"insert into public.games (player_id, handle, level, engine_elo, player_color, result, termination, ply_count, pgn, counted) "
        f"values ('{pid}', '{handle}', 1, 400, 'w', 'W', 'checkmate', 30, '1. e4', {str(counted).lower()})")
def fgame(creator, white, black, plies, code=None):
    code = code or uuid.uuid4().hex[:8]
    gid = sql(f"insert into public.friend_games (code, creator_id, white_id, black_id, status, started_at, moves) values ('{code}', '{creator}', '{white}', '{black}', 'active', now(), "
              f"array_fill('e2e4'::text, array[{plies}])) returning id")
    return gid, code
def end(gid): sql(f"update public.friend_games set status = 'over', result = '1-0', termination = 'resign', ended_at = now() where id = '{gid}'")
def j(q): return json.loads(sql(q))

A, Asec, An = player('InvA')
c = j(f"select public.invite_code('{A}', '{Asec}')")['code']
check('1 a named player gets an 8-letter invite code, the same each time', len(c) == 8 and j(f"select public.invite_code('{A}', '{Asec}')")['code'] == c, c)
check('1b peeking at the code shows only the inviter\'s name and the reward', j(f"select public.invite_peek('{c}')") == {'handle': An, 'runes': 100})
check('1c a bad code shows nothing', sql("select public.invite_peek('nope')") == '' and sql("select public.invite_peek('ZZZZZZZZ')") == '')

# a new player claims; again; self; an old player; an unknown code
B, Bsec, Bn = player('InvB')
r = j(f"select public.invite_claim('{B}', '{Bsec}', null, 800, '{c}', null)")
check('2 a new player records the invite (status ok, inviter named)', r.get('status') == 'ok' and r.get('inviter') == An, r)
check('2b claiming again changes nothing', j(f"select public.invite_claim('{B}', '{Bsec}', null, 800, '{c}', null)").get('status') == 'already')
check('2c you cannot invite yourself', j(f"select public.invite_claim('{A}', '{Asec}', null, 800, '{c}', null)").get('status') == 'self')
D, Dsec, _ = player('InvD', age_hours=72)
check('2d a player older than 48 hours is not new', j(f"select public.invite_claim('{D}', '{Dsec}', null, 800, '{c}', null)").get('status') == 'not_new')
E0, E0sec, E0n = player('InvE0'); game(E0, E0n)
check('2e a player who already finished a game is not new', j(f"select public.invite_claim('{E0}', '{E0sec}', null, 800, '{c}', null)").get('status') == 'not_new')
X, Xsec, _ = player('InvX')
check('2f an unknown code is ignored', j(f"select public.invite_claim('{X}', '{Xsec}', null, 800, 'ZZZZZZZZ', null)").get('status') == 'unknown')
check('2g a wrong secret is refused', 'another browser' in err(f"select public.invite_claim('{B}', '{'0' * 40}', null, 800, '{c}', null)"))
N = str(uuid.uuid4())
r = j(f"select public.invite_claim('{N}', '{uuid.uuid4().hex * 2}', 'InvN{T}', 800, '{c}', null)")
check('2h a brand-new visitor who names themselves while claiming is created and recorded', r.get('status') == 'ok', r)

# rewards: a counted rated game
a0, b0 = runes(A), runes(B)
game(B, Bn, counted=False)
check('3 a game that does not count gives nothing', runes(A) == a0 and runes(B) == b0)
game(B, Bn)
check('3b the first counted game: both get 100 runes', runes(A) == a0 + 100 and runes(B) == b0 + 100, (runes(A), runes(B)))
game(B, Bn)
check('3c a second game gives nothing more', runes(A) == a0 + 100 and runes(B) == b0 + 100)
check('3d the ledger has one invite row each', sql(f"select count(*) from public.reward_txns where kind = 'invite' and player_id in ('{A}', '{B}')") == '2')
s = j(f"select public.invite_status('{A}', '{Asec}')")
check("4 A's status: the code, B rewarded, news to announce once", s['code'] == c and any(x['handle'] == Bn and x['rewarded'] for x in s['invited'])
      and s['news'] == [{'as': 'inviter', 'handle': Bn, 'runes': 100}] and j(f"select public.invite_status('{A}', '{Asec}')")['news'] == [], s)
sb = j(f"select public.invite_status('{B}', '{Bsec}')")
check("4b B's status: invited by A, news once", sb['invited_by'] == {'handle': An, 'rewarded': True} and sb['news'] == [{'as': 'invitee', 'handle': An, 'runes': 100}], sb)

# a friend game: joining A's challenge link counts as A's invite; 10 moves each needed
F, Fsec, Fn = player('InvF')
g1, code1 = fgame(A, A, F, 4)
r = j(f"select public.invite_claim('{F}', '{Fsec}', null, 800, null, '{code1}')")
check('5 joining a friend game records the creator as the inviter', r.get('status') == 'ok' and r.get('inviter') == An, r)
a1, f1 = runes(A), runes(F)
end(g1)
check('5b a short friend game (4 half-moves) gives nothing', runes(A) == a1 and runes(F) == f1)
g2, _ = fgame(A, F, A, 24); end(g2)
check('5c a friend game of 24 half-moves: both get 100', runes(A) == a1 + 100 and runes(F) == f1 + 100, (runes(A), runes(F)))

# the monthly cap: the inviter stops earning, the new player still gets theirs
G, Gsec, Gn = player('InvG')
for i in range(10):
    q, qs, qn = player(f'Cap{i}')
    sql(f"insert into public.invites (invitee_id, inviter_id, via, rewarded_at, inviter_runes, invitee_runes) values ('{q}', '{G}', 'link', now(), 100, 100)")
    sql(f"insert into public.reward_txns (player_id, txn_id, kind, runes, result) values ('{G}', 'invite:{q}', 'invite', 100, '{{}}')")   # v1.11.1: the limit counts the ledger
H, Hsec, Hn = player('InvH')
cg = j(f"select public.invite_code('{G}', '{Gsec}')")['code']
j(f"select public.invite_claim('{H}', '{Hsec}', null, 800, '{cg}', null)")
g0, h0 = runes(G), runes(H); game(H, Hn)
check('6 after 10 rewarded invites this month the inviter gets nothing; the new player still gets 100', runes(G) == g0 and runes(H) == h0 + 100, (runes(G), runes(H)))
check('6b status says 0 rewards left this month', j(f"select public.invite_status('{G}', '{Gsec}')")['left_this_month'] == 0)

# a broken reward never stops a game from saving
K, Ksec, Kn = player('InvK')
j(f"select public.invite_claim('{K}', '{Ksec}', null, 800, '{c}', null)")
out = err(f"begin; alter function public.invite_grant(uuid, integer, text) rename to invite_grant_x; "
          f"insert into public.games (player_id, handle, level, engine_elo, player_color, result, termination, ply_count, pgn) values ('{K}', '{Kn}', 1, 400, 'w', 'W', 'checkmate', 30, '1. e4'); "
          f"select count(*) from public.games where player_id = '{K}'; rollback;")
check('7 if the reward fails, the game still saves', out == '', out)

# browsers
for t in ('invites', 'invite_codes'):
    check(f'8 browsers cannot read {t}', 'permission denied' in err(f"select * from public.{t} limit 1", 'anon'))
for f in ("public.invite_reward('{0}')".format(B), f"public.invite_grant('{B}', 1000, 'free-runes-1')"):
    check(f'8b browsers cannot call {f.split("(")[0]}', 'permission denied' in err(f"select {f}", 'anon'))
check('8c browsers can call invite_peek', j(f"set role anon; select public.invite_peek('{c}')".replace('set role anon; ', '')) is not None and err(f"select public.invite_peek('{c}')", 'anon') == '')
# rewards_sync still agrees with the balance
bal = j(f"select public.rewards_sync('{B}', '{Bsec}')")
check("9 rewards_sync returns the balance including the invite runes", bal['runes'] == runes(B), (bal.get('runes'), runes(B)))
print(f"{sum(RES)} of {len(RES)} passed")
