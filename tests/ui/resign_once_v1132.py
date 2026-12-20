"""Exactly-once recording of a rated game abandoned with New game (review of v1.13.2, item 1).
The save is not awaited before the next game starts, so this checks what reaches the database when the answer is slow,
lost, the app is killed straight after, or the save is retried later. The stand-in for the submit-game Edge Function
is the real one (index.ts, run under Node by tests/ui/submit_game_local.mjs) against the local test database;
network faults are injected around it.
Run: site on 8765 (repo), Postgres on 5499. python3 tests/ui/resign_once_v1132.py"""
import asyncio, json, os, re, shutil, signal, subprocess, uuid
from playwright.async_api import async_playwright
DB = os.environ.get('DB', 't150z_1510')
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
def sql(q):
    return subprocess.run(['sudo', '-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', q],
                          capture_output=True, text=True, check=True).stdout.strip()
import urllib.request, urllib.error
def fn(body):   # the real submit-game Edge Function, run locally by tests/ui/submit_game_local.mjs (SG_SRC=supabase/functions/submit-game/index.ts) on 8798
    req = urllib.request.Request('http://127.0.0.1:8798/', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r: return r.status, r.read().decode()
    except urllib.error.HTTPError as e: return e.code, e.read().decode()
lit = lambda v: 'null' if v is None else (str(v) if isinstance(v, (int, float)) else "'" + str(v).replace("'", "''") + "'")
FIELDS = ['p_player_id', 'p_secret', 'p_handle', 'p_level', 'p_player_color', 'p_result', 'p_termination', 'p_ply_count', 'p_pgn',
          'p_start_rating', 'p_clock', 'p_app_version', 'p_ticket']

class Server:
    """the submit-game function, with faults: 'slow' (answer after N s), 'lose' (saved, answer lost), 'fail' (503, not saved)"""
    def __init__(self): self.mode = None; self.secs = 0; self.calls = []
    async def handle(self, route):
        url = route.request.url
        if 'functions/v1/submit-game' not in url:
            return await route.fulfill(status=200, content_type='application/json', body='[]')
        b = json.loads(route.request.post_data or '{}')
        if b.get('action') == 'start':
            st, out = await asyncio.to_thread(fn, b)
            return await route.fulfill(status=st, content_type='application/json', body=out)
        self.calls.append(b['p_pgn'])
        mode = self.mode
        if mode == 'fail': self.mode = None; return await route.fulfill(status=503, body='{"message":"unavailable"}')
        st, out = await asyncio.to_thread(fn, b)
        if st != 200: print('  server refused:', st, out[:200]); return await route.fulfill(status=st, content_type='application/json', body=out)
        if mode == 'lose': self.mode = None; return await route.fulfill(status=504, body='{"message":"gateway timeout"}')
        if mode == 'slow': self.mode = None; await asyncio.sleep(self.secs)
        try: await route.fulfill(status=200, content_type='application/json', body=out)
        except Exception: pass                                 # the page is gone: the answer is lost, the save stays

def counts(pid):
    r = sql(f"select count(*), count(*) filter (where counted), coalesce((select games from public.players where player_id = '{pid}'), -1), "
            f"coalesce((select rating from public.players where player_id = '{pid}'), -1) from public.games where player_id = '{pid}'").split('|')
    return {'rows': int(r[0]), 'counted': int(r[1]), 'games': int(r[2]), 'rating': round(float(r[3]))}

async def main():
    async with async_playwright() as p:
        d = dict(p.devices['Pixel 7']); d.pop('default_browser_type', None)
        async def scenario(name, setup, after_yes, reopen_shift=None, kill=False):
            pid = str(uuid.uuid4()); srv = Server(); udir = f'/tmp/r1132_{name}'
            shutil.rmtree(udir, ignore_errors=True)
            prof = {'player_id': pid, 'secret': 'k' * 48, 'handle': 'Once' + pid[:6], 'start': 800}
            async def open_ctx():
                c = await p.chromium.launch_persistent_context(udir, args=GL, **d)
                await c.route(re.compile(r'.*(supabase\.co|goatcounter|gc\.zgo|fonts\.g).*'), srv.handle)
                return c
            c = await open_ctx()
            await c.add_init_script(f"if (!localStorage.getItem('spellbound.profile')) {{ localStorage.setItem('spellbound.settings', JSON.stringify({{seenHelp: true, level: 1, speed: 'fast', mode: 'rated', color: 'w', clock: 'off'}})); localStorage.setItem('spellbound.profile', {json.dumps(json.dumps(prof))}); localStorage.setItem('spellbound.pzIntroSeen', '1'); }}")
            pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(7000)
            st = lambda: pg.evaluate('window.SBState()')
            for mv in ('e4', 'Nf3'):
                await pg.evaluate("(m) => { const i = document.getElementById('typeMove'); i.value = m; document.getElementById('typeForm').requestSubmit(); }", mv)
                for _ in range(60):
                    await pg.wait_for_timeout(250)
                    if (await st())['phase'] == 'player': break
            ticket_ok = sql(f"select count(*) from public.game_tickets where player_id = '{pid}'")
            setup(srv)
            await pg.evaluate("document.querySelector('#ph-new [data-level=\"2\"]').click(); document.getElementById('phStart').click()")
            await pg.wait_for_timeout(600)
            await pg.click('#confirmYes')
            await after_yes(pg)
            s1 = await st()
            if kill:   # the app is killed outright: no clean shutdown, nothing more is written
                subprocess.run(['pkill', '-9', '-f', f'user-data-dir={udir}'])
                await asyncio.sleep(1.5)
            else:
                await c.close()
            mid = counts(pid)
            if reopen_shift:   # time passes: the game and its ticket move back together (they are saved in one transaction)
                sql(f"update public.games set created_at = created_at - interval '{reopen_shift}' where player_id = '{pid}'; "
                    f"update public.game_tickets set created_at = created_at - interval '{reopen_shift}', used_at = used_at - interval '{reopen_shift}' where player_id = '{pid}'")
            c = await open_ctx(); pg = await c.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(9000)
            pend = await pg.evaluate("Object.keys(JSON.parse(localStorage.getItem('spellbound.pendingGames') || '{}')).length")
            await c.close()
            end = counts(pid)
            sql(f"delete from public.games where player_id = '{pid}'; delete from public.game_tickets where player_id = '{pid}'; delete from public.players where player_id = '{pid}'")
            shutil.rmtree(udir, ignore_errors=True)
            return {'ticket': ticket_ok, 'nextGameStarted': s1['moves'] <= 1 and not s1['over'], 'sends': len(srv.calls), 'afterClose': mid, 'end': end, 'pendingLeft': pend, 'errors': errs[:2]}

        def none(srv): pass
        async def wait(pg, ms): await pg.wait_for_timeout(ms)
        once = lambda r: r['end']['counted'] == 1 and r['end']['games'] == 1 and r['end']['rating'] < 800 and r['pendingLeft'] == 0

        r = await scenario('normal', none, lambda pg: wait(pg, 4000))
        print('normal', r); check('1 normal: one save, one row, counted once (rating down), nothing left unsent', once(r) and r['end']['rows'] == 1 and r['sends'] == 1, r)

        def slow(srv): srv.mode, srv.secs = 'slow', 20
        r = await scenario('slowclose', slow, lambda pg: wait(pg, 1500))
        print('slow + closed', r); check('2 slow answer, app closed before it came back: saved on the server; reopening sends it again, the server sees it is the same game: still one row', once(r) and r['end']['rows'] == 1, r)

        def fail(srv): srv.mode = 'fail'
        r = await scenario('fail', fail, lambda pg: wait(pg, 3000))
        print('failed then retried', r); check('3 the save fails (server unavailable): kept; sent again on the next visit: one row, counted once', once(r) and r['end']['rows'] == 1 and r['afterClose']['rows'] == 0, r)

        def lose(srv): srv.mode = 'lose'
        r = await scenario('lostlate', lose, lambda pg: wait(pg, 3000), reopen_shift='20 minutes')
        print('answer lost, reopened 20 min later', r); check('4 saved but the answer was lost, app reopened 20+ minutes later: rating counted once', once(r), r)
        check('4b ...and no second (uncounted) copy of the game in the history', r['end']['rows'] == 1, r)

        r = await scenario('killslow', slow, lambda pg: wait(pg, 300), kill=True)
        print('killed 0.3 s after Yes', r); check('5 app killed 0.3 s after Yes with the save under way: counted exactly once after reopening', once(r) and r['end']['rows'] == 1, r)

        r = await scenario('killlate', slow, lambda pg: wait(pg, 300), reopen_shift='20 minutes', kill=True)
        print('killed, reopened 20 min later', r); check('6 killed straight after Yes, reopened 20+ minutes later: counted exactly once', once(r), r)
        check('6b ...and no second (uncounted) copy of the game in the history', r['end']['rows'] == 1, r)
        # for the record, not a pass/fail: the save never reaches the server and the app is killed outright 0.3 s later
        r = await scenario('killfail', fail, lambda pg: wait(pg, 300), kill=True)
        print('INFO killed 0.3 s after Yes, save refused by the network first:', r)
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
