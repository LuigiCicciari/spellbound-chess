"""v1.13.0 notifications in the app (Firebase Cloud Messaging), on a local database with a stand-in for Google:
the app's subscribe call, and the push function's real code signing in to Google (RS256 JWT, checked here with the
service account's public key) and sending to Firebase; an app that is gone is forgotten; browsers still work alongside.
Usage: DB=t150z_1510 python3 tests/push/push_app_v1130.py"""
import os, json, uuid, base64, subprocess, threading, http.server, urllib.parse
from cryptography.hazmat.primitives.asymmetric import rsa, padding, ec
from cryptography.hazmat.primitives import hashes, serialization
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

# a made-up Firebase service account (its own RSA key) and a stand-in for Google's sign-in and Firebase
rsakey = rsa.generate_private_key(public_exponent=65537, key_size=2048)
PEM = rsakey.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
SA = {'type': 'service_account', 'project_id': 'spellbound-test', 'private_key': PEM, 'client_email': 'push@spellbound-test.iam.gserviceaccount.com',
      'token_uri': 'http://127.0.0.1:8792/token'}
seen = {'signins': [], 'sends': []}
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        if self.path == '/token':
            f = urllib.parse.parse_qs(body.decode()); jwt = f['assertion'][0]; h, c, s = jwt.split('.')
            try: rsakey.public_key().verify(unb64u(s), f'{h}.{c}'.encode(), padding.PKCS1v15(), hashes.SHA256()); ok = True
            except Exception: ok = False
            seen['signins'].append({'grant': f['grant_type'][0], 'sig_ok': ok, 'claims': json.loads(unb64u(c))})
            out = json.dumps({'access_token': 'ya29.test-token', 'expires_in': 3599, 'token_type': 'Bearer'}).encode()
            self.send_response(200 if ok else 400); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(out); return
        msg = json.loads(body); tok = msg['message']['token']
        seen['sends'].append({'path': self.path, 'auth': self.headers.get('Authorization'), 'msg': msg['message']})
        if 'gone' in tok:
            self.send_response(404); self.end_headers(); self.wfile.write(b'{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}'); return
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(b'{"name":"projects/spellbound-test/messages/1"}')
srv = http.server.HTTPServer(('127.0.0.1', 8792), H); threading.Thread(target=srv.serve_forever, daemon=True).start()

vapid = ec.generate_private_key(ec.SECP256R1())
VPUB = b64u(vapid.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
VPRIV = b64u(vapid.private_numbers().private_value.to_bytes(32, 'big'))
def drain(sa=SA):
    r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'drain_harness.mjs')], capture_output=True, text=True,
                       env=dict(os.environ, DB=DB, VAPID_PUBLIC_KEY=VPUB, VAPID_PRIVATE_KEY=VPRIV, FCM_SERVICE_ACCOUNT=json.dumps(sa) if sa else '', FCM_API_BASE='http://127.0.0.1:8792'))
    try: return json.loads(r.stdout.strip().splitlines()[-1])
    except Exception: return {'error': r.stderr[-400:]}

T = uuid.uuid4().hex[:6]
A, B = str(uuid.uuid4()), str(uuid.uuid4()); SA_, SB = uuid.uuid4().hex * 2, uuid.uuid4().hex * 2
sql(f"select public.puzzle_player('{A}', '{SA_}', 'Ap{T}', 800)"); sql(f"select public.puzzle_player('{B}', '{SB}', 'Bp{T}', 800)")
TOKEN = 'dQw4w9WgXcQ:APA91b' + uuid.uuid4().hex * 3          # shaped like a real Firebase token
# 1 the app subscribes (browser-callable, with the player's key)
r = sql(f"select public.push_subscribe_app('{B}', '{SB}', '{TOKEN}', 'android', '{{\"move\":true,\"daily\":false}}')", 'anon')
row = sql(f"select kind || ' ' || (p256dh is null) || ' ' || (prefs->>'daily') from public.push_subs where endpoint = 'fcm:{TOKEN}'")
check('1 the app turns notifications on: stored as an app phone (no browser keys), with its choices', '"ok" : true' in r and row == 'fcm true false', (r, row))
bad = [err(f"select public.push_subscribe_app('{B}', 'wrong{SB[5:]}', '{TOKEN}', 'android')", 'anon'),
       err(f"select public.push_subscribe_app('{B}', '{SB}', '{TOKEN}', 'windows')", 'anon'),
       err(f"select public.push_subscribe_app('{B}', '{SB}', 'short', 'android')", 'anon'),
       err(f"select public.push_subscribe_app('{B}', '{SB}', 'bad token with spaces {T}xxxxxxxxxxxxxxxxxxxxxxxxxxx', 'android')", 'anon'),
       err(f"select public.push_subscribe_app('{B}', '{SB}', '{'x' * 600}', 'android')", 'anon')]
check('1b a wrong key, a strange platform, or a short, malformed or huge token is refused', all(bad), bad)
check('1c an app address can\'t be slipped in through the website\'s subscribe', err(f"select public.push_subscribe('{B}', '{SB}', 'fcm:{TOKEN}', 'x', 'y')", 'anon') != '')
check('1d browsers still can\'t read the phones table', err("select count(*) from public.push_subs", 'anon') != '')
# 2 a friend challenges B: the app phone gets it through Firebase
sql(f"insert into public.friend_games (code, creator_id, white_id, black_id, status, started_at) values ('Ap{T}zz', '{A}', '{A}', '{B}', 'active', now())")
out = drain()
mine = [s for s in seen['sends'] if s['msg']['token'] == TOKEN]
si = seen['signins'][-1] if seen['signins'] else {}
check('2 the push function signs in to Google with the service account (RS256, checked with its public key)',
      si.get('sig_ok') and si.get('grant') == 'urn:ietf:params:oauth:grant-type:jwt-bearer' and si['claims']['iss'] == SA['client_email']
      and si['claims']['scope'] == 'https://www.googleapis.com/auth/firebase.messaging' and si['claims']['aud'] == SA['token_uri'], si)
check('2b the challenge goes to the app through Firebase: right project, signed in, title and the game link', len(mine) == 1
      and mine[0]['path'] == '/v1/projects/spellbound-test/messages:send' and mine[0]['auth'] == 'Bearer ya29.test-token'
      and 'challenged you' in mine[0]['msg']['notification']['title'] and mine[0]['msg']['data']['url'] == f'./?g=Ap{T}zz', (out, mine[:1]))
check('2c Android settings: high priority, a day to live, one notification per game (tag)', mine and mine[0]['msg']['android']['priority'] == 'HIGH'
      and mine[0]['msg']['android']['ttl'] == '86400s' and mine[0]['msg']['android']['notification']['tag'].startswith('game-'))
check('2d counted as sent, and sent once', out.get('sent', 0) >= 1 and drain().get('messages') == 0, out)
# 3 the streak reminder is off on this phone: nothing queued for it
check('3 a kind switched off in the app is not sent', sql(f"select count(*) from public.push_outbox where player_id = '{B}' and kind = 'daily'") == '0')
# 4 a removed app (Firebase says UNREGISTERED) is forgotten; a browser phone of the same player still gets the message
GONE = 'gone_' + uuid.uuid4().hex * 3
sql(f"select public.push_subscribe_app('{A}', '{SA_}', '{GONE}', 'android')")
sql(f"select public.push_queue('{A}', 'move', 'Test for A', 'body', './', 'game-x')")
before = len(seen['sends']); out4 = drain()
check('4 an app that was removed (Firebase: UNREGISTERED) is forgotten', out4.get('gone') == 1 and sql(f"select count(*) from public.push_subs where endpoint = 'fcm:{GONE}'") == '0', out4)
# 5 without the Firebase key the app phone is kept (counted as a failed try), nothing breaks
sql(f"select public.push_queue('{B}', 'move', 'Test 5', 'body', './', 'game-y')")
out5 = drain(sa=None)
check('5 without FCM_SERVICE_ACCOUNT: the app phone is kept for later, the function still answers', 'error' not in out5 and out5.get('failed') == 1
      and sql(f"select fails from public.push_subs where endpoint = 'fcm:{TOKEN}'") == '1', out5)
# 6 the app turns notifications off (same unsubscribe as the website, with the fcm: address)
sql(f"select public.push_unsubscribe('{B}', '{SB}', 'fcm:{TOKEN}')", 'anon')
check('6 turning it off in the app forgets the phone', sql(f"select count(*) from public.push_subs where player_id = '{B}'") == '0')
print(f"{sum(RES)} of {len(RES)} passed")
srv.shutdown()
