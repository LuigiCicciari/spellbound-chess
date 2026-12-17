"""v1.12.0 notifications, end to end on a local database: who gets queued (triggers), the sender (real code), and the
messages themselves, decrypted here with independent code (Python 'cryptography'), VAPID signature checked.
Usage: DB=t150z_1510 python3 tests/push/push_v1120.py"""
import os, json, uuid, base64, struct, subprocess, threading, http.server, time
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
DB = os.environ.get('DB', 't150z_1510')
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
PSQL = ['sudo', '-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1']
def sql(q, role=None):
    r = subprocess.run(PSQL + ['-c', (f'set role {role}; ' if role else '') + q], capture_output=True, text=True)
    if r.returncode: raise RuntimeError(' | '.join(l for l in r.stderr.splitlines() if l.startswith('ERROR')) or r.stderr)
    rows = [l for l in r.stdout.strip().splitlines() if l and l.split(' ')[0] not in ('INSERT', 'UPDATE', 'DELETE', 'SET')]
    return rows[-1] if rows else ''
def err(q, role=None):
    try: sql(q, role); return ''
    except RuntimeError as e: return str(e)
b64u = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
unb64u = lambda s: base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))
pub_raw = lambda k: k.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)

# the game's VAPID keys (here: made for the test) and two "phones"
vapid = ec.generate_private_key(ec.SECP256R1())
VPUB, VPRIV = b64u(pub_raw(vapid.public_key())), b64u(vapid.private_numbers().private_value.to_bytes(32, 'big'))
phones = {}
def phone(name):
    k = ec.generate_private_key(ec.SECP256R1()); a = os.urandom(16); phones[name] = (k, a); return b64u(pub_raw(k.public_key())), b64u(a)

# a fake push service that records what arrives; /gone/... answers 410 like a phone that unsubscribed
got = []
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length'] or 0))
        got.append((self.path, dict(self.headers), body))
        self.send_response(410 if self.path.startswith('/gone/') else 201); self.end_headers()
    def log_message(self, *a): pass
srv = http.server.HTTPServer(('127.0.0.1', 8791), H); threading.Thread(target=srv.serve_forever, daemon=True).start()

def decrypt(name, body):
    k, auth = phones[name]
    salt, rs, idlen = body[:16], struct.unpack('>I', body[16:20])[0], body[20]
    as_pub = body[21:21 + idlen]; ct = body[21 + idlen:]
    shared = k.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_pub))
    ikm = HKDF(hashes.SHA256(), 32, auth, b'WebPush: info\x00' + pub_raw(k.public_key()) + as_pub).derive(shared)
    cek = HKDF(hashes.SHA256(), 16, salt, b'Content-Encoding: aes128gcm\x00').derive(ikm)
    nonce = HKDF(hashes.SHA256(), 12, salt, b'Content-Encoding: nonce\x00').derive(ikm)
    pt = AESGCM(cek).decrypt(nonce, ct, None)
    assert pt[-1] == 2 and rs == 4096
    return json.loads(pt[:-1])
def vapid_ok(headers, endpoint_origin):
    auth = headers.get('Authorization', '')
    t = auth.split('t=')[1].split(',')[0]; k = auth.split('k=')[1].strip()
    h, b, s = t.split('.'); sig = unb64u(s)
    vapid.public_key().verify(encode_dss_signature(int.from_bytes(sig[:32], 'big'), int.from_bytes(sig[32:], 'big')), f'{h}.{b}'.encode(), ec.ECDSA(hashes.SHA256()))
    claims = json.loads(unb64u(b)); return k == VPUB and claims['aud'] == endpoint_origin and claims['exp'] > time.time() and claims['sub'].startswith('mailto:')
def drain():
    r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'drain_harness.mjs')], capture_output=True, text=True, env=dict(os.environ, DB=DB, VAPID_PUBLIC_KEY=VPUB, VAPID_PRIVATE_KEY=VPRIV))
    if r.returncode: raise RuntimeError(r.stderr[-800:])
    return json.loads(r.stdout.strip().splitlines()[-1])

T = uuid.uuid4().hex[:4]
def player(name):
    pid, sec = str(uuid.uuid4()), uuid.uuid4().hex + uuid.uuid4().hex[:8]
    sql(f"select public.puzzle_player('{pid}', '{sec}', '{name}{T}', 800)"); return pid, sec, name + T
sql("delete from public.push_outbox")
A, As, An = player('PushA'); B, Bs, Bn = player('PushB'); C, Cs, Cn = player('PushC')

# 1 subscribing: only real push services; browsers can't read subscriptions or the queue
pk, au = phone('b1')
check('1 a phone can subscribe through a known push service', json.loads(sql(f"select public.push_subscribe('{B}', '{Bs}', 'https://fcm.googleapis.com/fcm/send/abc{T}', '{pk}', '{au}', null)", 'anon')).get('ok'))
check('1b any other address is refused (no using the game to send requests elsewhere)', 'unknown push service' in err(f"select public.push_subscribe('{B}', '{Bs}', 'https://evil.example.com/x', '{pk}', '{au}', null)", 'anon'))
check('1c a wrong secret is refused', 'another browser' in err(f"select public.push_subscribe('{B}', '{'0' * 40}', 'https://fcm.googleapis.com/fcm/send/zz{T}', '{pk}', '{au}', null)", 'anon'))
for t in ('push_subs', 'push_outbox', 'push_config'):
    check(f'1d browsers cannot read {t}', 'permission denied' in err(f"select * from public.{t} limit 1", 'anon'))
for f in ("push_claim(5)", "push_done(1, null, null)", f"push_queue('{B}', 'move', 'x', 'x', 'x', 'x')", "push_queue_daily()", "push_kick()"):
    check(f'1e browsers cannot call {f.split("(")[0]}', 'permission denied' in err(f"select public.{f}", 'anon'))
# for the rest, B's phones point at the local fake push service (set directly: the allowlist is checked above)
sql(f"delete from public.push_subs where player_id = '{B}'")
pk, au = phone('b1'); sql(f"insert into public.push_subs (endpoint, player_id, p256dh, auth) values ('http://127.0.0.1:8791/b1/{T}', '{B}', '{pk}', '{au}')")
pk2, au2 = phone('b2'); sql(f"insert into public.push_subs (endpoint, player_id, p256dh, auth) values ('http://127.0.0.1:8791/gone/{T}', '{B}', '{pk2}', '{au2}')")

# 2 a challenge from A reaches B, readable only by B's phone, signed by the game
gid = sql(f"insert into public.friend_games (code, creator_id, white_id, black_id, status, started_at) values ('Ch{T}xy', '{A}', '{A}', '{B}', 'active', now()) returning id")
q = sql(f"select count(*) from public.push_outbox where player_id = '{B}' and sent_at is null")
r = drain()
mine = [g for g in got if g[0].startswith('/b1/')]
msg = decrypt('b1', mine[-1][2]) if mine else {}
check('2 a challenge queues one message for B; the sender delivers it', q == '1' and r['sent'] == 1 and len(mine) == 1, (q, r))
check('2b the message decrypts on B\'s phone (independent code): title, body, link to the game', msg.get('title') == f'⚔️ {An} challenged you' and 'Black' in msg.get('body', '') and msg.get('url') == f'./?g=Ch{T}xy', msg)
check('2c signed by the game (VAPID), for that push service, with the standard encryption header', vapid_ok(mine[-1][1], 'http://127.0.0.1:8791') and mine[-1][1].get('Content-Encoding') == 'aes128gcm', mine[-1][1].get('Authorization', '')[:40])
check('2d a phone the push service says is gone is forgotten', r['gone'] == 1 and sql(f"select count(*) from public.push_subs where player_id = '{B}'") == '1', r)
check('2e each message goes once', drain()['messages'] == 0 and sql("select count(*) from public.push_outbox where sent_at is null") == '0')

# 3 your move: only when you've been away 3+ minutes
got.clear()
sql(f"update public.friend_games set moves = array['e2e4'], last_move_at = now() where id = '{gid}'")
check('3 B is in the game (it just started): A\'s move sends nothing', sql(f"select count(*) from public.push_outbox where player_id = '{B}' and sent_at is null") == '0')
sql(f"update public.friend_games set moves = array['e2e4','e7e5'], last_move_at = now() - interval '10 minutes' where id = '{gid}'")
sql(f"update public.friend_games set moves = array['e2e4','e7e5','g1f3'], last_move_at = now() where id = '{gid}'")
r = drain(); msg = decrypt('b1', [g for g in got if g[0].startswith('/b1/')][-1][2]) if got else {}
check('3b B moved 10 minutes ago and went away: A\'s move sends "Your move"', msg.get('title') == '⚔️ Your move' and An in msg.get('body', ''), msg)

# 4 the game ends: resignation tells the winner
got.clear()
sql(f"update public.friend_games set status = 'over', result = '0-1', termination = 'resign', ended_at = now() where id = '{gid}'")
drain(); msg = decrypt('b1', [g for g in got if g[0].startswith('/b1/')][-1][2]) if got else {}
check('4 A resigns: B hears "You won"', msg.get('title') == '🏆 You won' and 'resigned' in msg.get('body', ''), msg)

# 5 someone without notifications gets nothing queued; turning "Your move" off is respected
sql(f"insert into public.friend_games (code, creator_id, white_id, black_id, status, started_at) values ('Cc{T}xy', '{B}', '{B}', '{C}', 'active', now())")
check('5 no phone, no message (C has none)', sql(f"select count(*) from public.push_outbox where player_id = '{C}'") == '0')
sql(f"update public.push_subs set prefs = '{{\"move\": false, \"daily\": true}}' where player_id = '{B}'")
sql(f"insert into public.friend_games (code, creator_id, white_id, black_id, status, started_at) values ('Cd{T}xy', '{C}', '{C}', '{B}', 'active', now())")
check('5b B turned "Your move" off: a new challenge queues nothing', sql(f"select count(*) from public.push_outbox where player_id = '{B}' and sent_at is null") == '0')

# 6 6 pm reminder: streak 2+, not played today, once a day, in the player's own time zone
sql(f"insert into public.player_rewards (player_id, streak, last_day, tz) values ('{B}', 5, current_date - 3, 'UTC') on conflict (player_id) do update set streak = 5, last_day = current_date - 3, tz = 'UTC'")
# pick a time zone where it is 18:xx right now
tz = sql("select name from pg_timezone_names where extract(hour from now() at time zone name) = 18 and name like 'Etc/GMT%' limit 1")
sql(f"update public.player_rewards set tz = '{tz}', last_day = (now() at time zone '{tz}')::date - 1 where player_id = '{B}'")
n1 = sql("select public.push_queue_daily()"); n2 = sql("select public.push_queue_daily()")
got.clear(); drain(); msg = decrypt('b1', [g for g in got if g[0].startswith('/b1/')][-1][2]) if got else {}
check(f'6 at 6 pm in the player\'s time zone ({tz}) a streak reminder goes once', n1 == '1' and n2 == '0' and msg.get('title') == '🔥 Keep your 5-day streak' and msg.get('url') == './?open=puzzle', (n1, n2, msg))
sql(f"update public.player_rewards set last_day = (now() at time zone '{tz}')::date where player_id = '{B}'"); sql(f"update public.push_subs set daily_day = null where player_id = '{B}'")
check('6b already played today: no reminder', sql("select public.push_queue_daily()") == '0')

# 7 a broken notification never stops a move from saving
out = err(f"begin; alter function public.push_queue(uuid, text, text, text, text, text) rename to push_queue_x; update public.friend_games set moves = array['e2e4','e7e5','g1f3','b8c6'], last_move_at = now() - interval '9 minutes' where code = 'Cc{T}xy'; rollback;")
check('7 if queueing fails, the move still saves', out == '', out)
srv.shutdown()
print(f"{sum(RES)} of {len(RES)} passed")
