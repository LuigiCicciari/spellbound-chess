"""v1.8.2: friend_people / friend_challenge refuse what they should. Runs against the friend server on 8799 (real
Edge Function code, local database). Run with /tmp/runs150r.sh and FRIEND_SRC pointing at the repo's index.ts."""
import json, urllib.request, uuid
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
def call(body):
    r = urllib.request.Request('http://localhost:8799/', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json', 'apikey': 'sb_publishable_zT-gV7iMkd6PRbAbU0WGGA_MJBMTk5K'}, method='POST')
    try:
        with urllib.request.urlopen(r) as resp: return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
def sql(q):
    with urllib.request.urlopen(urllib.request.Request('http://localhost:8799/test/sql', data=q.encode(), method='POST')) as r: return r.read().decode().strip()
def player(tag):
    return {'p_player_id': str(uuid.uuid4()), 'p_secret': uuid.uuid4().hex + uuid.uuid4().hex[:16], 'p_handle': tag + uuid.uuid4().hex[:4], 'p_start_rating': 800}
A, B, C = player('Ca'), player('Cb'), player('Cc')
# A and B play (A creates, B joins); C has never played A
st, g = call(dict(A, action='create', color='w')); code = g['code']
st, j = call(dict(B, action='join', code=code))
check('setup: A and B are in a game', st == 200 and j.get('status') == 'active', (st, j))
st, w = call(dict(C, action='create', color='w'))            # C's waiting challenge, nobody joined

st, r = call(dict(C, action='challenge', with_game=g['id'], color='w'))
check('C cannot challenge A using A and B\'s game', st == 400 and 'only challenge someone you have played' in r.get('message', ''), (st, r))
st, r = call(dict(C, action='challenge', with_game=w['id'], color='w'))
check('a waiting challenge (nobody joined) is not "someone you played"', st == 400, (st, r))
st, r = call(dict(A, action='challenge', with_game='not-a-uuid', color='w'))
check('a bad game reference is refused', st == 400, (st, r))
st, r = call(dict(A, p_secret='0' * 48, action='challenge', with_game=g['id'], color='w'))
check("A's id with the wrong secret is refused", st >= 400, (st, r))
st, r = call(dict(A, p_secret='0' * 48, action='people'))
check("people with the wrong secret is refused", st >= 400, (st, r))
call(dict(A, action='resign', game_id=g['id']))   # v1.11.1: one game at a time between two players, so finish the first
st, r1 = call(dict(A, action='challenge', with_game=g['id'], color='b'))
st2, r2 = call(dict(A, action='challenge', with_game=g['id'], color='b'))
check('A challenges B as Black: active at once, A is Black', st == 200 and r1.get('status') == 'active' and r1.get('my_color') == 'b', (st, r1))
check('a double tap opens the same game, not a second one', st2 == 200 and r2.get('id') == r1.get('id'), (r1.get('id'), r2.get('id')))
st, r = call(dict(A, action='challenge', with_game=g['id'], color='purple'))
check('a strange colour is treated as Random (still a valid game) after a minute rule', st == 200 and r.get('id') == r1.get('id'), (st, r))
st, p = call(dict(A, action='people'))
row = p[0] if isinstance(p, list) and p else {}
check("people: one row (B), with a game going, and no player ids sent", st == 200 and len(p) == 1 and row.get('handle') == B['p_handle'] and row.get('active') and 'player_id' not in json.dumps(p) and B['p_player_id'] not in json.dumps(p), p)
st, p = call(dict(C, action='people'))
check('people for C (never played anyone): empty', st == 200 and p == [], (st, p))
# 20 games limit still applies
sql(f"update friend_games set status = 'over', result = '1-0', termination = 'resign', ended_at = now() where id = '{r1['id']}'")
sql(f"insert into friend_games (code, creator_id, white_id, black_id, status, started_at) select substr(md5(random()::text),1,8), '{A['p_player_id']}', '{A['p_player_id']}', '{C['p_player_id']}', 'active', now() - interval '2 minutes' from generate_series(1, 20)")   # 20 games going with someone else
st, r = call(dict(A, action='challenge', with_game=g['id'], color='w'))
check('the 20-games-going limit still applies', st == 400 and '20 games' in r.get('message', ''), (st, r))
print(f"{sum(RES)} of {len(RES)} passed")
