"""v1.11.1: the UI/UX review's top findings, checked on the screens where they were found. Serve the repo on 8765."""
import asyncio, re, json
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
MATE = "window.__spellbound.loadFen('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'w', 20)"
TAPPABLE = """(id) => { const b = document.getElementById(id); if (!b) return 'missing'; b.scrollIntoView({ block: 'nearest' });
  const r = b.getBoundingClientRect(); if (r.height === 0) return 'hidden'; const x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (y < 0 || y > innerHeight) return 'offscreen ' + Math.round(y); const t = document.elementFromPoint(x, y); return t && (t === b || b.contains(t)) ? 'ok' : 'covered by ' + (t ? (t.id || t.className || t.tagName) : 'nothing'); }"""

async def ctx_for(b, dev=None, viewport=None, landscape=False, friend_fail=False):
    kw = dict(dev) if dev else {'viewport': viewport}
    kw.pop('default_browser_type', None)
    if landscape: kw['viewport'] = {'width': kw['viewport']['height'], 'height': kw['viewport']['width']}
    c = await b.new_context(service_workers='block', **kw)
    await c.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g|supabase).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    if friend_fail: await c.route(re.compile(r'.*/functions/v1/friend$'), lambda r: r.abort())   # registered last, so it wins
    await c.add_init_script("if(!localStorage.getItem('spellbound.settings')){localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:1, speed:'fast', mode:'casual'}));localStorage.setItem('spellbound.pzIntroSeen','1');}")
    return c

async def page(c):
    pg = await c.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(7000)
    return pg

async def typed(pg, san):
    await pg.evaluate("(s) => { document.getElementById('typeMove').value = s; document.getElementById('typeForm').requestSubmit(); }", san)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        for name, dev, land in (('iPhone SE', p.devices['iPhone SE'], False), ('iPhone 13', p.devices['iPhone 13'], False), ('iPhone 13 sideways', p.devices['iPhone 13'], True)):
            c = await ctx_for(b, dev, landscape=land); pg = await page(c)
            # plain words after the stones' reply
            await typed(pg, 'e4'); await pg.wait_for_function("window.SBState().moves >= 2 && window.SBState().phase === 'player'", timeout=30000)
            st = await pg.evaluate("document.getElementById('status').textContent")
            if not land: check(f'{name}: the status says what moved in words ("Stones moved a knight (Nf6)")', re.match(r'^Stones (moved a (pawn|knight|bishop|rook|queen|king)|took your \w+|castled) \(', st), st)
            # a win: the next steps show without scrolling; the Battle report's Close and How to play's Close can be tapped
            await pg.evaluate(MATE); await pg.wait_for_timeout(800); await typed(pg, 'Qxf7#')
            await pg.wait_for_function("!document.getElementById('resultOverlay').hidden", timeout=15000); await pg.wait_for_timeout(1500)
            vis = await pg.evaluate("""(() => { const d = document.querySelector('#resultOverlay .dialog'); d.scrollTop = 0; const r = (id) => document.getElementById(id).getBoundingClientRect();
                const dr = d.getBoundingClientRect(); return [r('nextStepBtn').bottom <= dr.bottom && r('nextStepBtn').top >= dr.top, r('reportBtn').bottom <= Math.min(dr.bottom, innerHeight) + 1]; })()""")
            await pg.screenshot(path=f"/tmp/v1111_{name.replace(' ', '_')}_win.png")
            check(f'{name}: after a win, Next level and the Battle report button show without scrolling', vis == [True, True], vis)
            await pg.click('#reportBtn'); await pg.wait_for_timeout(1500)
            closeBtn = await pg.evaluate("(() => { const o = document.getElementById('reportOverlay'); const bs = [...o.querySelectorAll('button')].filter((x) => /close/i.test(x.textContent) || /close/i.test(x.getAttribute('aria-label') || '')); return bs.length ? (bs[bs.length - 1].id || (bs[bs.length - 1].id = 'reportCloseProbe')) : null; })()")
            t = await pg.evaluate(TAPPABLE, closeBtn) if closeBtn else 'no close button'
            await pg.screenshot(path=f"/tmp/v1111_{name.replace(' ', '_')}_report.png")
            check(f'{name}: the Battle report\'s Close can be tapped (not under the tab bar)', t == 'ok', t)
            await pg.evaluate("document.getElementById('reportOverlay').hidden = true; document.getElementById('resultOverlay').hidden = true"); await pg.wait_for_timeout(300)
            await pg.click('#helpBtn'); await pg.wait_for_timeout(800)
            hc = 'helpClose'
            t = await pg.evaluate(TAPPABLE, hc) if hc else 'no close button'
            check(f'{name}: How to play\'s Close can be tapped', t == 'ok', t)
            check(f'{name}: no page errors', not pg.errs, pg.errs[:2])
            await c.close()

        # the puzzle on a phone: no play bar, Puzzle tab lit
        c = await ctx_for(b, p.devices['iPhone 13']); pg = await page(c)
        await pg.click('#phTabs [data-tab=puzzle]'); await pg.wait_for_timeout(4000)
        if await pg.is_visible('#confirmYes'): await pg.click('#confirmYes'); await pg.wait_for_timeout(3000)
        pz = await pg.evaluate("[window.SBState().puzzle, getComputedStyle(document.getElementById('phBar')).display, document.querySelector('#phTabs [data-tab=puzzle]').classList.contains('on'), document.querySelector('#phTabs [data-tab=play]').classList.contains('on')]")
        await pg.screenshot(path='/tmp/v1111_puzzle.png')
        check('puzzle on a phone: the game\'s play bar steps aside and the Puzzle tab is lit', pz == [True, 'none', True, False], pz)
        await c.close()

        # making a challenge offline the first time: the reason shows (it used to vanish)
        c = await ctx_for(b, p.devices['Pixel 7'], friend_fail=True); pg = await page(c)
        await pg.click('#phTabs [data-tab=friends]'); await pg.wait_for_timeout(1200)
        await pg.click('#friendCreate'); await pg.wait_for_timeout(800)
        await pg.fill('#nameInput', 'Offly'); await pg.wait_for_timeout(900)
        await pg.evaluate("document.getElementById('nameForm').requestSubmit()"); await pg.wait_for_timeout(3500)
        fe = await pg.evaluate("[document.getElementById('ph-friends').classList.contains('open'), document.getElementById('friendError').textContent]")
        check('first challenge while offline: the Friends sheet comes back with the reason', fe[0] and len(fe[1]) > 5, fe)
        await c.close()

        # desktop: "Not rated" is a small note
        c = await ctx_for(b, viewport={'width': 1400, 'height': 900}); pg = await page(c)
        await pg.evaluate(MATE); await pg.wait_for_timeout(800); await typed(pg, 'Qxf7#')
        await pg.wait_for_function("!document.getElementById('resultOverlay').hidden", timeout=15000); await pg.wait_for_timeout(1200)
        fs = await pg.evaluate("[document.getElementById('resultDelta').textContent, getComputedStyle(document.getElementById('resultDelta')).fontSize]")
        await pg.screenshot(path='/tmp/v1111_desktop_win.png')
        check('desktop: "Not rated" is a small note (14 px), not a heading', fs == ['Not rated', '14px'], fs)
        await c.close()
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
