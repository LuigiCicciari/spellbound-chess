"""v1.8: can a new player find rated games? Welcome card, result card (any result), leaderboard prompt."""
import asyncio, re, json
from playwright.async_api import async_playwright

GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(name, ok, info=''):
    RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  {info}'))

NAMED = {'player_id': '11111111-2222-3333-4444-555555555555', 'secret': 'x' * 40, 'handle': 'Tester', 'start': 800}

async def ctx_for(b, dev=None, viewport=None, profile=None, first_visit=False, mode=None):
    kw = dict(dev) if dev else {'viewport': viewport}
    kw.pop('default_browser_type', None)
    c = await b.new_context(**kw)
    await c.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
    await c.route(re.compile(r'.*supabase\.co/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    st = {'level': 1, 'speed': 'fast'}
    if not first_visit: st['seenHelp'] = True
    if mode: st['mode'] = mode
    js = "if(!sessionStorage.x){sessionStorage.x=1;localStorage.setItem('spellbound.settings', %s);localStorage.setItem('spellbound.pzIntroSeen','1');" % json.dumps(json.dumps(st))
    if profile: js += "localStorage.setItem('spellbound.profile', %s);" % json.dumps(json.dumps(profile))
    await c.add_init_script(js + '}')
    return c

async def page(c, url='http://localhost:8765/index.html'):
    pg = await c.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(url); await pg.wait_for_timeout(8000)
    return pg

async def typed(pg, san):
    await pg.evaluate("(s) => { document.getElementById('typeMove').value = s; document.getElementById('typeForm').requestSubmit(); }", san)

async def wait_player(pg):
    await pg.wait_for_function("window.SBState().phase === 'player'", timeout=30000)

async def resign(pg):
    await pg.evaluate("document.getElementById('resignBtn').click()"); await pg.wait_for_timeout(500)
    if await pg.is_visible('#confirmYes'): await pg.click('#confirmYes')
    await pg.wait_for_function("!document.getElementById('resultOverlay').hidden", timeout=15000); await pg.wait_for_timeout(800)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        iph, gal = p.devices['iPhone 13'], p.devices['Galaxy S9+']

        # 1 a first visit on a phone: the welcome card offers rated play, and the card still fits
        for dev, name in ((iph, 'iPhone 13'), (gal, 'Galaxy S9+ (320 px)')):
            c = await ctx_for(b, dev, first_visit=True); pg = await page(c)
            w = await pg.evaluate("""(() => { const c = document.getElementById('welcomeCard'), r = c && c.querySelector('.wc-rated');
                if (!r) return null; const cr = c.getBoundingClientRect(), rr = r.getBoundingClientRect();
                return { inCard: rr.bottom <= cr.bottom + 1 && rr.right <= cr.right + 1 && rr.left >= cr.left - 1, cardH: Math.round(cr.height), tall: Math.round(rr.height), sw: document.documentElement.scrollWidth, vw: innerWidth }; })()""")
            await pg.screenshot(path=f'/tmp/v18_welcome_{dev["viewport"]["width"]}.png')
            check(f'1 {name}: welcome card shows "Play rated", inside the card, nothing sideways', w and w['inCard'] and w['sw'] <= w['vw'], w)
            await c.close()

        # 2 desktop welcome card: the link and the explanatory line
        c = await ctx_for(b, viewport={'width': 1366, 'height': 860}, first_visit=True); pg = await page(c)
        d = await pg.evaluate("[!!document.querySelector('#welcomeCard .wc-rated'), document.querySelector('#welcomeCard .wc-small').textContent]")
        check('2 desktop welcome card: "Play rated" link and "Pick a name any time" line', d[0] and 'Pick a name any time' in d[1], d)
        # 2b tapping it asks for a name (no sign-up), and cancelling leaves things as they were
        await pg.click('#welcomeCard .wc-rated'); await pg.wait_for_timeout(500)
        asked = await pg.is_visible('#nameOverlay')
        await pg.click('#nameCancel'); await pg.wait_for_timeout(300)
        mode = await pg.evaluate("JSON.parse(localStorage.getItem('spellbound.settings')).mode || 'casual'")
        check('2b "Play rated" asks for a name; cancel keeps Casual', asked and mode == 'casual', (asked, mode))
        check('2c no page errors', not pg.errs, pg.errs[:3])
        await c.close()

        # 3 a casual LOSS for a player without a name: the result card still invites them
        c = await ctx_for(b, iph); pg = await page(c)
        await typed(pg, 'e4'); await wait_player(pg); await resign(pg)
        r = await pg.evaluate("[!document.getElementById('joinBtn').hidden, document.getElementById('joinBtn').textContent, document.getElementById('saveNote').textContent]")
        check('3 casual loss, no name: "Pick a name" with an invite to play Rated', r[0] and r[1] == 'Pick a name' and 'Rated' in r[2], r)
        await pg.screenshot(path='/tmp/v18_loss_invite.png')
        # 3b the leaderboard tab shows a way in for a player without a name
        await pg.keyboard.press('Escape'); await pg.evaluate("document.getElementById('resultOverlay').hidden = true"); await pg.wait_for_timeout(300)
        await pg.click('#phTabs [data-tab=leaders]'); await pg.wait_for_timeout(800)
        lj = await pg.evaluate("(() => { const j = document.getElementById('ladderJoin'); const b = document.getElementById('ladderJoinBtn').getBoundingClientRect(); return [!j.hidden && j.offsetParent !== null, Math.round(b.height)]; })()")
        await pg.screenshot(path='/tmp/v18_leaders.png')
        check('3b leaderboard: "Pick a name, play Rated" shown, 44 px tall', lj[0] and lj[1] >= 44, lj)
        check('3c no page errors', not pg.errs, pg.errs[:3])
        await c.close()

        # 4 a player with a name in a casual game: one tap makes the next game Rated; the leaderboard prompt is gone
        c = await ctx_for(b, iph, profile=NAMED, mode='casual'); pg = await page(c)
        await typed(pg, 'e4'); await wait_player(pg); await resign(pg)
        r = await pg.evaluate("[!document.getElementById('joinBtn').hidden, document.getElementById('joinBtn').textContent]")
        await pg.screenshot(path='/tmp/v18_named_result.png')
        await pg.click('#joinBtn', timeout=5000); await pg.wait_for_timeout(400)
        mode = await pg.evaluate("JSON.parse(localStorage.getItem('spellbound.settings')).mode")
        hid = await pg.evaluate("document.getElementById('ladderJoin').hidden")
        check('4 named player, casual game: "Play rated next" makes the next game Rated; no leaderboard prompt', r == [True, 'Play rated next'] and mode == 'rated' and hid, (r, mode, hid))
        check('4b no page errors', not pg.errs, pg.errs[:3])
        await c.close()

        # 5 a rated game for a named player: no join or nudge on the result card
        c = await ctx_for(b, viewport={'width': 1366, 'height': 860}, profile=NAMED); pg = await page(c)
        await pg.evaluate("document.getElementById('modeRated').click()"); await pg.wait_for_timeout(300)
        await typed(pg, 'e4'); await wait_player(pg); await resign(pg)
        j = await pg.evaluate("document.getElementById('joinBtn').hidden")
        check('5 rated game: no extra join button on the result card', j, j)
        await c.close()

        # 6 the embed (Tableau) still loads cleanly
        c = await ctx_for(b, viewport={'width': 1200, 'height': 900}); pg = await c.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
        await pg.goto('http://localhost:8766/parent.html'); await pg.wait_for_timeout(10000)
        fr = pg.frames[1]
        e = await fr.evaluate("[!!document.querySelector('.board-wrap canvas'), document.documentElement.classList.contains('phone-ui')]")
        check('6 embed loads, no phone layout, no errors', e == [True, False] and not pg.errs, (e, pg.errs[:2]))
        await c.close()
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
