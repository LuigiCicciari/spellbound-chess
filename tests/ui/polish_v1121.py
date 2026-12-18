"""v1.12.1 polish: plain words, a name invite on an unnamed player's card, 44 px header buttons sideways, the flip label,
and nothing broken on desktop or in the Tableau embed. Run with /tmp/suite159.sh (site on 8765, embed parent on 8766)."""
import asyncio, re, json
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
SET = "localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:1, speed:'fast', mode:'casual'}));localStorage.setItem('spellbound.pzIntroSeen','1');"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        async def ctx(dev=None, land=False, extra='', **kw):
            if dev:
                d = dict(p.devices[dev]); d.pop('default_browser_type', None)
                if land: d['viewport'] = {'width': d['viewport']['height'], 'height': d['viewport']['width']}
            else: d = kw
            c = await b.new_context(**d)
            await c.route(re.compile(r'.*(supabase|goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
            await c.add_init_script(SET + extra)
            return c
        errs = []
        # 1 phone, unnamed: the Progress card says what a name gets you, and its button opens the name dialog
        c = await ctx('Pixel 7'); pg = await c.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(6000)
        await pg.click('#phTabs [data-tab=progress]'); await pg.wait_for_timeout(700)
        inv = await pg.evaluate("(() => { const n = document.getElementById('nameInvite'); const r = document.getElementById('nameInviteBtn').getBoundingClientRect(); return [!n.hidden && n.offsetParent !== null, n.innerText.includes('leaderboard'), Math.round(r.height)]; })()")
        check('1 unnamed player: Progress explains what a name gets you, with a 44 px Pick a name button', inv[0] and inv[1] and inv[2] >= 44, inv)
        await pg.click('#nameInviteBtn'); await pg.wait_for_timeout(600)
        check('1b Pick a name opens the name dialog', await pg.evaluate("!document.getElementById('nameOverlay').hidden"))
        await pg.evaluate("document.getElementById('nameOverlay').hidden = true"); await pg.wait_for_timeout(300)
        # 2 plain words on the play screen and in More
        await pg.click('#phTabs [data-tab=play]'); await pg.wait_for_timeout(400)
        words = await pg.evaluate("[document.getElementById('dangerBtn').textContent.trim(), '', document.getElementById('copyPgn').textContent.trim(), document.querySelector('#twShields').parentElement.textContent.replace(/\\s+/g, ' ')]")
        check('2 the risk toggle says "At risk", the copy button "Copy moves", embers are "streak savers"', words[0] == '◎ At risk' and words[2] == 'Copy moves' and 'STREAK SAVERS' in words[3], words)
        await pg.click('#phMoreBtn'); await pg.wait_for_timeout(500)
        fl = await pg.evaluate("[document.getElementById('flipBtn').innerText.trim(), Math.round(document.getElementById('flipBtn').getBoundingClientRect().height)]")
        check('2b phone: the flip button reads "⇅ Flip" (44 px)', fl[0] == '⇅ Flip' and fl[1] >= 44, fl)
        await c.close()
        # 3 a named player doesn't see the invite
        prof = json.dumps({'player_id': '00000000-0000-4000-8000-000000000001', 'secret': 'x' * 40, 'handle': 'Named1', 'start': 800})
        c = await ctx('Pixel 7', extra=f"localStorage.setItem('spellbound.profile', {json.dumps(prof)});"); pg = await c.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(6000)
        check('3 a named player sees no name invite', await pg.evaluate("document.getElementById('nameInvite').hidden && document.getElementById('handle').textContent === 'Named1'"))
        await c.close()
        # 4 sideways phone: header buttons are 44 px and the title still fits
        c = await ctx('Pixel 7', True); pg = await c.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(6000)
        land = await pg.evaluate("[[...document.querySelectorAll('.top-actions button')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height)), (() => { const h = document.querySelector('.top h1'); return h.scrollWidth <= h.clientWidth + 1; })()]")
        check('4 sideways: the three header buttons are 44 px and the title fits', land[0] == [44, 44, 44] and land[1], land)
        await c.close()
        # 5 desktop: the button row doesn't wrap; flip is the icon alone with a spoken name
        c = await ctx(viewport={'width': 1400, 'height': 900}); pg = await c.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(7000)
        desk = await pg.evaluate("[...document.querySelectorAll('#newBtn, #drawBtn, #resignBtn, #flipBtn')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return [e.id, new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size]; })")
        fl = await pg.evaluate("[document.getElementById('flipBtn').innerText.trim(), document.getElementById('flipBtn').getAttribute('aria-label')]")
        check('5 desktop: New game, Draw, Resign, flip each fit on one line', len(desk) == 4 and all(n == 1 for _, n in desk), desk)
        check('5b desktop: flip shows ⇅ and is named "Flip the board" for screen readers', fl == ['⇅', 'Flip the board'], fl)
        await c.close()
        # 6 the Tableau embed still loads without errors
        c = await b.new_context(viewport={'width': 1100, 'height': 760}); await c.route(re.compile(r'.*(supabase|goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
        pg = await c.new_page(); pg.on('pageerror', lambda e: errs.append('embed: ' + str(e)))
        await pg.goto('http://localhost:8766/parent.html'); await pg.wait_for_timeout(9000)
        fr = pg.frames[1] if len(pg.frames) > 1 else None
        check('6 Tableau embed loads the current version', fr is not None and await fr.evaluate("window.SB_CONFIG.appVersion") == open('config.js').read().split("appVersion: '")[1].split("'")[0])
        await c.close()
        # 7 privacy page mentions notifications, invites and the spam limit
        c = await ctx(viewport={'width': 1000, 'height': 800}); pg = await c.new_page()
        await pg.goto('http://localhost:8765/privacy.html'); t = await pg.inner_text('main')
        check('7 privacy page covers notifications, invites and the new-player limit', all(w in t for w in ['Notifications (only if you turn them on)', 'Invites', 'Stopping spam sign-ups', '16 December 2026']))
        await c.close()
        check('8 no page errors', not errs, errs[:3])
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
