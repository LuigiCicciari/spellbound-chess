"""v1.10.0 tutorial: eight lessons on the real board. Serve the repo on 8765 first.
Checks every lesson on an iPhone 13, an iPhone SE (short screen) and a desktop; wrong moves; Show me; the reward once;
Skip; that quests and the leaderboard are untouched; and that a normal game afterwards works."""
import asyncio, re, json
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
SOLVE = ['e4', 'exd4', 'Rxg4', 'Bxg5', 'Nxd4', 'Qxh5', 'Ke2', 'Ra8#']
WRONG = {0: 'Kd2', 2: 'Ra5', 7: 'Ra7'}

async def ctx_for(b, dev=None, viewport=None, landscape=False, first=True):
    kw = dict(dev) if dev else {'viewport': viewport}
    kw.pop('default_browser_type', None)
    if landscape: kw['viewport'] = {'width': kw['viewport']['height'], 'height': kw['viewport']['width']}
    c = await b.new_context(**kw)
    await c.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g|supabase).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    if not first: await c.add_init_script("if(!localStorage.getItem('spellbound.settings'))localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:3, speed:'fast'}))")
    return c

async def page(c):
    pg = await c.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(8000)
    return pg

async def typed(pg, san):
    await pg.evaluate("(s) => { document.getElementById('typeMove').value = s; document.getElementById('typeForm').requestSubmit(); }", san)

async def state(pg):
    return await pg.evaluate("""(() => { const c = document.getElementById('lessonCard'), r = c.getBoundingClientRect(), b = document.querySelector('.board-wrap').getBoundingClientRect();
        const t = document.getElementById('phTabs'); const tb = t ? t.getBoundingClientRect().top : innerHeight;
        return { shown: !c.hidden && r.height > 0, step: document.getElementById('lessonStep').textContent, title: document.getElementById('lessonTitle').textContent,
                 text: document.getElementById('lessonText').textContent, next: !document.getElementById('lessonNext').hidden, nextText: document.getElementById('lessonNext').textContent,
                 overBoard: r.top < b.bottom - 2 && r.bottom > b.top + 2 && r.left < b.right - 2 && r.right > b.left + 2, fits: r.bottom <= tb + 1 && r.top >= 0,
                 sw: document.documentElement.scrollWidth, vw: innerWidth, phase: window.SBState().phase }; })()""")

async def run(b, name, dev=None, viewport=None, landscape=False, shots=False, full=False):
    c = await ctx_for(b, dev, viewport, landscape); pg = await page(c)
    link = await pg.evaluate("(() => { const l = document.querySelector('#welcomeCard .wc-learn'); if (!l) return null; const w = document.getElementById('welcomeCard').getBoundingClientRect(), r = l.getBoundingClientRect(); return { inCard: r.bottom <= w.bottom + 1 && r.top >= w.top - 1, text: l.textContent }; })()")
    check(f'{name} 1 the welcome card offers "New to chess? Learn in 2 minutes", visible', link and link['inCard'], link)
    if shots: await pg.screenshot(path=f'/tmp/v110_{name}_welcome.png')
    await pg.click('#welcomeCard .wc-learn'); await pg.wait_for_timeout(1500)
    ok_all, layout_ok = True, True
    for i, mv in enumerate(SOLVE):
        s = await state(pg)
        layout_ok = layout_ok and s['shown'] and not s['overBoard'] and s['fits'] and s['sw'] <= s['vw']
        if not (s['step'] == f'{i + 1} of 8'): ok_all = False; print('  step?', s)
        if shots and i in (0, 4, 7): await pg.screenshot(path=f'/tmp/v110_{name}_lesson{i + 1}.png')
        if full and i in WRONG:
            before = await pg.evaluate("window.__spellbound ? null : null")
            await typed(pg, WRONG[i]); await pg.wait_for_timeout(900)
            w = await state(pg)
            moved = await pg.evaluate("window.SBState().moves")
            check(f'{name} 2 lesson {i + 1}: a wrong move is explained and not played', moved == 0 and not w['next'] and w['phase'] == 'player' and w['text'] != s['text'], (moved, w))
        if full and i == 3:
            await pg.click('#lessonShow'); await pg.wait_for_timeout(400)
            t = (await state(pg))['text']
            check(f'{name} 3 Show me draws the arrow and says so', 'Follow the arrow' in t, t)
        await typed(pg, mv)
        try: await pg.wait_for_function("!document.getElementById('lessonNext').hidden || document.getElementById('lessonCard').classList.contains('lc-final')", timeout=15000)
        except Exception: pass
        await pg.wait_for_timeout(300)
        s2 = await state(pg)
        if i < 7:
            if not (s2['next'] and s2['text'].startswith('✓')): ok_all = False; print('  after', i, s2)
            if shots and i == 0: await pg.screenshot(path=f'/tmp/v110_{name}_done1.png')
            await pg.click('#lessonNext'); await pg.wait_for_timeout(1200)
    await pg.wait_for_timeout(1800)
    fin = await state(pg)
    check(f'{name} 4 all eight lessons accept the right move and move on', ok_all, None)
    check(f'{name} 5 the coach card never covers the board, fits on screen, nothing sideways', layout_ok, fin)
    check(f'{name} 6 the end: "You\'re ready!", +25 runes, Play Level 1', fin['title'] == "You're ready!" and '+25 runes' in fin['text'] and fin['nextText'] == 'Play Level 1', fin)
    if shots: await pg.screenshot(path=f'/tmp/v110_{name}_final.png')
    rw = await pg.evaluate("JSON.parse(localStorage.getItem('spellbound.rewards') || '{}')")
    q = await pg.evaluate("JSON.stringify((JSON.parse(localStorage.getItem('spellbound.rewards') || '{}').extra || {}).q || {})")
    check(f'{name} 7 25 runes once; the tutorial\'s captures and checkmate count toward no quest', rw.get('runes') == 25 and '"p":{}' in q.replace(' ', '') or rw.get('runes') == 25 and 'capture' not in q.lower(), (rw.get('runes'), q[:200]))
    await pg.click('#lessonNext'); await pg.wait_for_timeout(3500)
    g = await pg.evaluate("[window.SBState().level, window.SBState().lesson, window.SBState().mode, document.getElementById('lessonCard').hidden]")
    check(f'{name} 8 Play Level 1 starts a real game at Level 1, Casual, the coach gone', g == [1, False, 'casual', True], g)
    await typed(pg, 'e4'); await pg.wait_for_function("window.SBState().phase === 'player' && window.SBState().moves >= 2", timeout=30000)
    check(f'{name} 9 the game plays normally afterwards (the stones answer)', True)
    check(f'{name} 10 no page errors', not pg.errs, pg.errs[:3])
    await c.close()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        await run(b, 'iphone13', p.devices['iPhone 13'], shots=True, full=True)
        await run(b, 'iphoneSE', p.devices['iPhone SE'], shots=True)
        await run(b, 'iphone13land', p.devices['iPhone 13'], landscape=True, shots=True)
        await run(b, 'desktop', viewport={'width': 1400, 'height': 900}, shots=True, full=True)
        # Skip, and the tutorial again from How to play: no second reward
        c = await ctx_for(b, p.devices['iPhone 13']); pg = await page(c)
        await pg.click('#welcomeCard .wc-learn'); await pg.wait_for_timeout(1200)
        await pg.click('#lessonSkip'); await pg.wait_for_timeout(2000)
        sk = await pg.evaluate("[document.getElementById('lessonCard').hidden, window.SBState().lesson, !!document.querySelector('#phTabs')]")
        check('11 Skip tutorial: back to a normal board', sk == [True, False, True], sk)
        await pg.evaluate("localStorage.setItem('spellbound.tutorialDone', 'true')")
        await pg.evaluate("document.getElementById('helpLearn').click()"); await pg.wait_for_timeout(1200)
        for mv in SOLVE:
            await typed(pg, mv)
            await pg.wait_for_function("!document.getElementById('lessonNext').hidden", timeout=15000)
            if not await pg.evaluate("document.getElementById('lessonCard').classList.contains('lc-final')") and mv != 'Ra8#': await pg.click('#lessonNext'); await pg.wait_for_timeout(900)
        await pg.wait_for_timeout(2500)
        t = await pg.evaluate("document.getElementById('lessonText').textContent")
        check('12 from How to play, a second run: no second reward', 'You know how every piece moves' in t and '+25' not in t, t)
        await c.close()
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
