"""v1.12.0 notifications in the game. Run with /tmp/runs150r.sh (site on 8765, friend server + database on 8799).
The phone's push service itself can't be reached here, so PushManager.subscribe is replaced by a stand-in that returns a
real-looking subscription (real P-256 keys, an FCM address); everything else is the real page, worker and database."""
import asyncio, re, json, uuid, base64, urllib.request
from playwright.async_api import async_playwright
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import serialization
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
def sql(q):
    with urllib.request.urlopen(urllib.request.Request('http://localhost:8799/test/sql', data=q.encode(), method='POST')) as r: return r.read().decode().strip()
def post(url, route):
    req = route.request
    r = urllib.request.Request(url, data=(req.post_data or '{}').encode(), headers={'apikey': req.headers.get('apikey', ''), 'Content-Type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(r) as resp: st, body = resp.status, resp.read()
    except urllib.error.HTTPError as e: st, body = e.code, e.read()
    return route.fulfill(status=st, content_type='application/json', body=body, headers={'Access-Control-Allow-Origin': '*'})
b64u = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
k = ec.generate_private_key(ec.SECP256R1())
P256 = b64u(k.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
END = 'https://fcm.googleapis.com/fcm/send/ui-test-' + uuid.uuid4().hex[:8]
FAKE_PUSH = """(() => { const sub = { endpoint: '%s', toJSON() { return { endpoint: this.endpoint, keys: { p256dh: '%s', auth: 'AbCdEfGhIjKlMnOpQrStUv' } }; }, unsubscribe: async () => { window.__unsub = (window.__unsub || 0) + 1; localStorage.setItem('fakeSubGone', '1'); return true; } };
  if (window.PushManager) { PushManager.prototype.subscribe = async function () { localStorage.removeItem('fakeSubGone'); return sub; };
    PushManager.prototype.getSubscription = async function () { return localStorage.getItem('fakeSubGone') === '0' || localStorage.getItem('fakeSub') ? sub : null; }; } })();""" % (END, P256)

async def ctx_for(b, dev, profile, ios_ua=False):
    d = dict(dev); d.pop('default_browser_type', None)
    c = await b.new_context(**d)
    await c.grant_permissions(['notifications'], origin='http://localhost:8765')
    await c.route(re.compile(r'.*supabase\.co/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    await c.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
    await c.route(re.compile(r'.*/functions/v1/friend$'), lambda r: post('http://localhost:8799/', r))
    await c.route(re.compile(r'.*/rest/v1/rpc/(push_\w+|rewards_sync|invite_\w+|handle_available)$'), lambda r: post('http://localhost:8799/rpc/' + r.request.url.split('/rpc/')[1], r))
    await c.add_init_script(FAKE_PUSH + "if(!localStorage.getItem('spellbound.settings')){localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:1, speed:'fast', mode:'casual'}));localStorage.setItem('spellbound.pzIntroSeen','1');localStorage.setItem('spellbound.friendGames','true');"
                            f"localStorage.setItem('spellbound.profile', {json.dumps(json.dumps(profile))});}}")
    return c

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL, channel='chromium')    # full Chromium: the headless shell always says notifications are blocked
        T = uuid.uuid4().hex[:4]
        me = {'player_id': str(uuid.uuid4()), 'secret': uuid.uuid4().hex + uuid.uuid4().hex[:16], 'handle': 'Nia' + T, 'start': 800}
        sql(f"select public.puzzle_player('{me['player_id']}', '{me['secret']}', '{me['handle']}', 800)")

        # 1 Android: Settings → Notifications On; both kinds on; the server has this phone
        c = await ctx_for(b, p.devices['Pixel 7'], me); pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(7000)
        await pg.click('#phSettingsBtn'); await pg.wait_for_timeout(600)
        row = await pg.evaluate("(() => { const b = document.getElementById('phPushBtn'); return b ? [b.textContent, Math.round(b.getBoundingClientRect().height)] : null; })()")
        check('1 Settings shows Notifications Off (44 px button)', row == ['Off', 44] or (row and row[0] == 'Off' and row[1] >= 44), row)
        await pg.click('#phPushBtn'); await pg.wait_for_timeout(2500)
        st = await pg.evaluate("[document.getElementById('phPushBtn').textContent, [...document.querySelectorAll('#phPush [data-pref]')].map((b) => b.textContent)]")
        db = sql(f"select prefs::text from public.push_subs where endpoint = '{END}' and player_id = '{me['player_id']}'")
        await pg.screenshot(path='/tmp/v112_settings_on.png')
        check('1b turning it on asks the phone, then the server keeps this phone with "Your move" and "Streak reminder" on', st == ['On', ['On', 'On']] and '"move": true' in db and '"daily": true' in db, (st, db))
        await pg.click('#phPush [data-pref=daily]'); await pg.wait_for_timeout(2000)
        db = sql(f"select prefs::text from public.push_subs where endpoint = '{END}'")
        check('1c the streak reminder can be switched off on its own', '"daily": false' in db and '"move": true' in db, db)

        # 2 a notification arrives (pushed into the real service worker) and shows with its title
        cdp = await c.new_cdp_session(pg)
        regs = []
        cdp.on('ServiceWorker.workerRegistrationUpdated', lambda e: regs.extend(e['registrations']))
        await cdp.send('ServiceWorker.enable'); await pg.wait_for_timeout(800)
        rid = next((r['registrationId'] for r in regs if r['scopeURL'].startswith('http://localhost:8765/')), None)
        await cdp.send('ServiceWorker.deliverPushMessage', {'origin': 'http://localhost:8765', 'registrationId': rid,
            'data': json.dumps({'title': '⚔️ Your move', 'body': 'Bo has moved in your game.', 'url': './?g=AbCd1234', 'tag': 'game-1'})})
        await pg.wait_for_timeout(1500)
        shown = await pg.evaluate("navigator.serviceWorker.ready.then((r) => r.getNotifications()).then((ns) => ns.map((n) => [n.title, n.body, n.tag, n.data && n.data.url]))")
        check('2 a pushed message shows as a notification: title, text, and the game\'s link', shown and shown[-1][:3] == ['⚔️ Your move', 'Bo has moved in your game.', 'game-1'] and shown[-1][3].endswith('/?g=AbCd1234'), shown)

        # 3 turning it off: the phone unsubscribes and the server forgets it
        await pg.click('#phPushBtn'); await pg.wait_for_timeout(2000)
        gone = sql(f"select count(*) from public.push_subs where endpoint = '{END}'")
        check('3 Off: the server forgets this phone', gone == '0' and await pg.evaluate("document.getElementById('phPushBtn').textContent") == 'Off', gone)
        check('3b no page errors', not errs, errs[:3])

        # 4 the ask in Friends, once you have a friend game
        await pg.click('#ph-settings .ph-close'); await pg.wait_for_timeout(300)
        check('3c turning it off remembers not to ask again in Friends', json.loads(await pg.evaluate("localStorage.getItem('spellbound.push')")).get('dismissed') is True)
        await pg.evaluate("localStorage.removeItem('spellbound.push')")
        bo = str(uuid.uuid4()); sql(f"select public.puzzle_player('{bo}', '{uuid.uuid4().hex * 2}', 'Bo{T}', 800)")
        sql(f"insert into public.friend_games (code, creator_id, white_id, black_id, status, started_at) values ('Ui{T}abc', '{bo}', '{bo}', '{me['player_id']}', 'active', now())")
        await pg.click('#phTabs [data-tab=friends]'); await pg.wait_for_timeout(3000)
        ask = await pg.evaluate("(() => { const a = document.getElementById('pushAsk'); return [!a.hidden && a.offsetParent !== null, a.innerText.replace(/\\s+/g, ' '), a.hidden, JSON.stringify(window.SBPush.state()), document.getElementById('friendList').innerText.slice(0, 120), localStorage.getItem('spellbound.push')]; })()")
        await pg.screenshot(path='/tmp/v112_friends_ask.png')
        check('4 Friends asks "Know when it\'s your move" once you have a friend game', ask[0] and "your move" in ask[1].lower(), ask)
        await pg.click('#pushAskNo'); await pg.wait_for_timeout(300)
        check('4a Not now hides the ask (Settings can still turn it on)', await pg.evaluate("document.getElementById('pushAsk').hidden"))
        await pg.evaluate("localStorage.removeItem('spellbound.push')"); await pg.click('#phTabs [data-tab=play]'); await pg.wait_for_timeout(400)
        await pg.click('#phTabs [data-tab=friends]'); await pg.wait_for_timeout(2500)
        await pg.click('#pushAskBtn'); await pg.wait_for_timeout(2500)
        check('4b Turn on there works the same, and the ask goes away', sql(f"select count(*) from public.push_subs where endpoint = '{END}'") == '1' and await pg.evaluate("document.getElementById('pushAsk').hidden"))
        await c.close()

        # 5 an iPhone outside the Home Screen: how to get notifications there
        c = await ctx_for(b, p.devices['iPhone 13'], me); pg = await c.new_page()
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(7000)
        await pg.click('#phSettingsBtn'); await pg.wait_for_timeout(600)
        t = await pg.evaluate("document.getElementById('phPush').innerText.replace(/\\s+/g, ' ')")
        await pg.screenshot(path='/tmp/v112_iphone_settings.png')
        check('5 iPhone in the browser: Settings explains to add it to the Home Screen first', 'Add to Home Screen' in t and not await pg.evaluate("!!document.getElementById('phPushBtn')"), t)
        await c.close()

        # 6 a notification's link opens today's puzzle
        c = await ctx_for(b, p.devices['Pixel 7'], me); pg = await c.new_page()
        await pg.goto('http://localhost:8765/index.html?open=puzzle'); await pg.wait_for_timeout(9000)
        if await pg.is_visible('#confirmYes'): await pg.click('#confirmYes'); await pg.wait_for_timeout(2500)
        check('6 the streak reminder\'s link opens today\'s puzzle', await pg.evaluate("window.SBState().puzzle && location.search === ''"))
        await c.close()
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
