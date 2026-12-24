"""v1.13.3: fixes from the closed-test QA report (Fiverr report 24787).
M-01 Settings → Notifications without a name: the form says why a name is needed; Cancel says notifications stay off.
S-03 Settings says what the game sends and when.
S-02 Puzzle result: "PUZZLE STREAK" (days in a row solved) apart from the 🔥 day streak; what the runes were for.
S-01 The game result card closes to show the final position; "Show result" brings it back; Escape (and the app's
     Back button, which sends Escape) closes it; starting a new game removes the button.
Run with the site on 8765: python3 tests/ui/review_v1133.py"""
import asyncio, json, re
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
BASE = 'http://localhost:8765/index.html'

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        d = dict(p.devices['Pixel 7']); d.pop('default_browser_type', None)
        async def fresh(extra=''):
            c = await b.new_context(**d)
            await c.grant_permissions(['notifications'], origin='http://localhost:8765')
            await c.route(re.compile(r'.*(supabase\.co|goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
            await c.add_init_script("localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp: true, level: 1, speed: 'fast', mode: 'casual', color: 'w', clock: 'off'}));"
                                    "localStorage.setItem('spellbound.pzIntroSeen', '1');"
                                    # headless Chromium always answers 'denied'; a phone that hasn't been asked says 'default'
                                    "try { Object.defineProperty(Notification, 'permission', { get: () => 'default' }); } catch (e) {}" + extra)
            pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(BASE); await pg.wait_for_timeout(7000)
            return c, pg, errs

        # ---- M-01 and S-03: Settings → Notifications with no name
        c, pg, errs = await fresh()
        await pg.evaluate("document.getElementById('phSettingsBtn').click()"); await pg.wait_for_timeout(800)
        txt = await pg.evaluate("(document.getElementById('phPush') || {}).innerText || ''")
        can = await pg.evaluate("window.SBPush.state().can")
        check('S-03 Settings lists what is sent and when (friend games; streak reminder at 6 pm, day streak 2+)',
              can and 'Friend games' in txt and '6 pm' in txt and 'day streak is 2 or more' in txt and 'challenge' in txt, (can, txt))
        check('M-01 ...and says beforehand that turning them on asks for a player name', 'pick a player name first' in txt, txt)
        await pg.evaluate("""() => { window.__calls = { perm: 0, sub: 0, rpc: 0 };
            Notification.requestPermission = async () => { window.__calls.perm++; return 'granted'; };
            if (window.PushManager) { const o = PushManager.prototype.subscribe; PushManager.prototype.subscribe = function () { window.__calls.sub++; return o.apply(this, arguments); }; }
            const f = window.fetch; window.fetch = function (u) { if (/push_subscribe/.test(String(u))) window.__calls.rpc++; return f.apply(this, arguments); }; }""")
        await pg.evaluate("document.getElementById('phPushBtn').click()"); await pg.wait_for_timeout(800)
        form = await pg.evaluate("({ open: !document.getElementById('nameOverlay').hidden, title: document.getElementById('nameTitle').textContent, help: document.getElementById('nameHelp').textContent })")
        check('M-01 tapping Off asks for a name with a notifications title and the reason',
              form['open'] and form['title'] == 'Pick a name for notifications' and 'linked to a player name' in form['help'] and 'Other players see it' in form['help'], form)
        await pg.click('#nameCancel'); await pg.wait_for_timeout(700)
        after = await pg.evaluate("({ toast: (document.getElementById('toast') || {}).textContent || '', on: window.SBPush.state().on, btn: (document.getElementById('phPushBtn') || {}).textContent, settings: !!document.querySelector('.ph-sheet.open #phPush'), note: (document.querySelector('#phPush .ph-push-note') || {}).textContent || '' })")
        check('M-01 Cancel: back in Settings, notifications still Off, and a short message says why',
              not after['on'] and after['btn'] == 'Off' and 'Notifications stay off until you pick a name' in after['note'] and after['settings'], after)
        nosub = await pg.evaluate("""async () => { let sub = null; try { const reg = await navigator.serviceWorker.getRegistration(); sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null; } catch (e) {}
            return { calls: window.__calls, sub: !!sub, stored: localStorage.getItem('spellbound.push'), handle: JSON.parse(localStorage.getItem('spellbound.profile') || '{}').handle || null }; }""")
        check('M-01 Cancel creates nothing: no permission prompt, no push subscription, no server sign-up, nothing stored, no name',
              nosub['calls'] == {'perm': 0, 'sub': 0, 'rpc': 0} and not nosub['sub'] and not (nosub['stored'] and '"on":true' in nosub['stored']) and not nosub['handle'], nosub)
        check('M-01 no page errors', not errs, errs[:2]); await c.close()

        # ---- S-02 puzzle result card labels and the runes line
        c, pg, errs = await fresh()
        await pg.evaluate("document.getElementById('puzzleBtn').click()"); await pg.wait_for_timeout(6000)
        for _ in range(20):
            if await pg.evaluate("!!document.getElementById('puzzleGiveUp') && !document.getElementById('puzzleGiveUp').closest('[hidden]')"): break
            await pg.wait_for_timeout(500)
        await pg.evaluate("document.getElementById('puzzleGiveUp').click()"); await pg.wait_for_timeout(600)
        await pg.click('#confirmYes')                                     # "Show the solution? … counts as not solved"
        for _ in range(60):
            await pg.wait_for_timeout(500)
            if await pg.evaluate("!document.getElementById('puzzleOverlay').hidden"): break
        card = await pg.evaluate("({ stats: document.getElementById('puzzleStats').textContent, reward: document.getElementById('puzzleReward').textContent, title: document.getElementById('puzzleTitle').textContent })")
        print('puzzle card', card)
        check('S-02 puzzle card: the streak cell says PUZZLE STREAK (🧩), apart from the 🔥 day streak', 'PUZZLE STREAK' in card['stats'] and '🧩' in card['stats'], card)
        check('S-02 the runes line says what they were for (taking part, after Show solution) and names the 🔥 day streak',
              'for taking part' in card['reward'] and '-day streak' in card['reward'] and '🔥' in card['reward'], card)
        check('S-02 no page errors', not errs, errs[:2])
        await c.close()

        # ---- S-01 close the result card, look at the board, bring it back; Escape; a new game removes the button
        c, pg, errs = await fresh()
        await pg.evaluate("window.__spellbound.loadFen('rnbqkbnr/ppppp2p/5p2/6p1/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3', 'w')")
        await pg.wait_for_timeout(1200)
        await pg.evaluate("(() => { const i = document.getElementById('typeMove'); i.value = 'Qh5'; document.getElementById('typeForm').requestSubmit(); })()")
        for _ in range(40):
            await pg.wait_for_timeout(250)
            if await pg.evaluate("!document.getElementById('resultOverlay').hidden"): break
        s0 = await pg.evaluate("window.SBState()")
        x = await pg.evaluate("(() => { const b = document.getElementById('resultClose'); const r = b.getBoundingClientRect(); return { label: b.getAttribute('aria-label'), w: r.width, h: r.height, vis: r.width > 0 }; })()")
        check('S-01 the result card has a close button (labelled for screen readers, 44 px target)',
              s0['over'] and s0['resultOpen'] and x['vis'] and x['w'] >= 43.5 and x['h'] >= 43.5 and 'board' in (x['label'] or ''), (s0, x))
        snap = "(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('spellbound.')) o[k] = localStorage.getItem(k); } return o; })()"
        before = await pg.evaluate(snap)
        for _ in range(3):
            await pg.click('#resultClose'); await pg.wait_for_timeout(400); await pg.click('#resultReopen'); await pg.wait_for_timeout(400)
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300); await pg.click('#resultReopen'); await pg.wait_for_timeout(1500)
        after2 = await pg.evaluate(snap)
        diff = sorted(k for k in set(before) | set(after2) if before.get(k) != after2.get(k))
        check('S-01 closing and reopening the card 4 times changes nothing stored: rewards, games counted, saves, quests, badges', not diff, diff)
        await pg.click('#resultClose'); await pg.wait_for_timeout(600)
        st = await pg.evaluate("({ open: !document.getElementById('resultOverlay').hidden, reopen: !document.getElementById('resultReopen').hidden, focus: document.activeElement && document.activeElement.id, main: (document.querySelector('.ph-main button, #phMain, .ph-mainbtn') || {}).textContent })")
        check('S-01 closing shows the final position with a "Show result" button (focused) on the board', not st['open'] and st['reopen'] and st['focus'] == 'resultReopen', st)
        await pg.click('#resultReopen'); await pg.wait_for_timeout(500)
        back = await pg.evaluate("({ open: !document.getElementById('resultOverlay').hidden, reopen: !document.getElementById('resultReopen').hidden, title: document.getElementById('resultTitle').textContent })")
        check('S-01 "Show result" opens the same result card again', back['open'] and not back['reopen'] and back['title'], back)
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(500)
        esc = await pg.evaluate("({ open: !document.getElementById('resultOverlay').hidden, reopen: !document.getElementById('resultReopen').hidden })")
        check('S-01 Escape (and the app\'s Back button) closes the card the same way', not esc['open'] and esc['reopen'], esc)
        await pg.evaluate("document.getElementById('againBtn').click()"); await pg.wait_for_timeout(2500)
        gone = await pg.evaluate("({ reopen: !document.getElementById('resultReopen').hidden, st: window.SBState() })")
        check('S-01 starting a new game removes the button', not gone['reopen'] and not gone['st']['over'], gone)
        check('S-01 no page errors', not errs, errs[:2]); await c.close()
        # ---- S-01 with a Rated game: the save goes to the server exactly once, however often the card is closed and reopened
        c = await b.new_context(**d); saves = []
        async def fn(route):
            body = route.request.post_data or ''
            if 'start' in body and 'p_result' not in body:
                return await route.fulfill(status=200, content_type='application/json', body=json.dumps({'ticket': '99999999-8888-4777-8666-555555555555'}))
            saves.append(body)
            await route.fulfill(status=200, content_type='application/json', body=json.dumps({'rating_before': 800, 'rating_after': 790, 'games': 1, 'counted': True}))
        await c.route(re.compile(r'.*(supabase\.co|goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
        await c.route(re.compile(r'.*/functions/v1/submit-game.*'), fn)
        prof = {'player_id': '11111111-2222-4333-8444-555555555555', 'secret': 'k' * 48, 'handle': 'Tester1', 'start': 800}
        await c.add_init_script("localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp: true, level: 1, speed: 'fast', mode: 'rated', color: 'w', clock: 'off'}));"
                                "localStorage.setItem('spellbound.pzIntroSeen', '1'); localStorage.setItem('spellbound.profile', " + json.dumps(json.dumps(prof)) + ");")
        pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(BASE); await pg.wait_for_timeout(7000)
        for mv in ('e4', 'Nf3'):
            await pg.evaluate("(m) => { const i = document.getElementById('typeMove'); i.value = m; document.getElementById('typeForm').requestSubmit(); }", mv)
            for _ in range(60):
                await pg.wait_for_timeout(250)
                if (await pg.evaluate('window.SBState()'))['phase'] == 'player': break
        await pg.evaluate("document.getElementById('resignBtn').click()"); await pg.wait_for_timeout(600)
        await pg.click('#confirmYes')
        for _ in range(40):
            await pg.wait_for_timeout(250)
            if await pg.evaluate("!document.getElementById('resultOverlay').hidden"): break
        await pg.wait_for_timeout(3000)
        n1 = len(saves); snap1 = await pg.evaluate(snap)
        for _ in range(4):
            await pg.click('#resultClose'); await pg.wait_for_timeout(400); await pg.click('#resultReopen'); await pg.wait_for_timeout(400)
        await pg.wait_for_timeout(3000)
        snap2 = await pg.evaluate(snap); diff = sorted(k for k in set(snap1) | set(snap2) if snap1.get(k) != snap2.get(k))
        st = await pg.evaluate('window.SBState()')
        check('S-01 Rated game resigned: saved to the server once; 4 close/reopen cycles send nothing more and change nothing stored',
              st['rated'] and n1 == 1 and len(saves) == 1 and not diff, (st.get('rated'), n1, len(saves), diff))
        check('S-01 rated: no page errors', not errs, errs[:2]); await c.close()
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
