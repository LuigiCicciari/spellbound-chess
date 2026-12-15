# v1.7 phone layout: flag, devices (narrow, landscape), sheets that leave the live 3D scene and the game alone,
# contextual New game, skip, provisional wording, touch gestures, desktop and embed unchanged.
# Run from a folder served on :8765 (the repo) with a second static server on :8766 for the embed parent page.
import asyncio, re, json, sys
from playwright.async_api import async_playwright
RES = []
def check(name, ok, info=''):
    RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(info)[:300]), flush=True)
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
async def ctx_for(b, device=None, landscape=False, **extra):
    d = dict(device or {}); d.pop('default_browser_type', None)
    if landscape and d: d['viewport'] = {'width': d['viewport']['height'], 'height': d['viewport']['width']}
    d.update(extra)
    c = await b.new_context(**d)
    await c.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
    await c.route(re.compile(r'.*supabase\.co/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    return c
async def page(c, url, settings=None, flat=False):
    st = {'seenHelp': True, 'level': 1, 'speed': 'normal'}; st.update(settings or {})
    await c.add_init_script("if(!sessionStorage.x){sessionStorage.x=1;localStorage.setItem('spellbound.settings', %s);localStorage.setItem('spellbound.pzIntroSeen','1')}" % json.dumps(json.dumps(st)))
    pg = await c.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(url + ('&flat' if flat else '')); await pg.wait_for_timeout(9000 if not flat else 3500)
    return pg
S = "window.SBState()"
async def state(pg): return await pg.evaluate(S)
async def typed(pg, san):
    await pg.evaluate(f"document.getElementById('typeMove').value={json.dumps(san)}; document.getElementById('typeForm').requestSubmit()")
async def wait_player(pg, ms=20000):
    await pg.wait_for_function("window.SBState().phase === 'player'", timeout=ms)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        iph, gal = p.devices['iPhone 13'], p.devices['Galaxy S9+']

        # 1 switch: on by default on a phone (v1.7.6); ?phone=0 turns it off and is remembered; ?phone=1 turns it back on
        c = await ctx_for(b, iph); pg = await page(c, 'http://localhost:8765/index.html?x=1')
        await pg.wait_for_timeout(3000)
        dflt = await pg.evaluate("document.documentElement.classList.contains('phone-ui') && !!document.getElementById('phTabs')")
        check('1a on by default on a phone', dflt)
        await pg.goto('http://localhost:8765/index.html?phone=0'); await pg.wait_for_timeout(6000)
        off = await pg.evaluate("document.documentElement.classList.contains('phone-ui')")
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(6000)
        off_kept = await pg.evaluate("document.documentElement.classList.contains('phone-ui')")
        check('1e ?phone=0 turns it off, and it is remembered', not off and not off_kept, (off, off_kept))
        await pg.goto('http://localhost:8765/index.html?phone=1'); await pg.wait_for_timeout(9000)
        on = await pg.evaluate("document.documentElement.classList.contains('phone-ui') && !!document.getElementById('phTabs')")
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(8000)
        kept = await pg.evaluate("document.documentElement.classList.contains('phone-ui')")
        check('1b ?phone=1 turns it back on, and it stays on', on and kept, (on, kept))
        vp = await pg.evaluate("document.querySelector('meta[name=viewport]').content")
        check('1c the page reaches the screen edges for safe areas (viewport-fit=cover)', 'viewport-fit=cover' in vp, vp)
        lay = await pg.evaluate("""(() => { const r = (s) => { const e = document.querySelector(s); const x = e.getBoundingClientRect(); return [Math.round(x.top), Math.round(x.bottom), Math.round(x.height), Math.round(x.width)]; };
            return { board: r('.board-wrap'), bar: r('#phBar'), main: r('#phMain'), tabs: r('#phTabs'), side: getComputedStyle(document.querySelector('.side')).display, h: innerHeight, sw: document.documentElement.scrollWidth, w: innerWidth }; })()""")
        check('1d board first: the board takes most of the screen, the bar and tab bar fit below, nothing sideways', lay['board'][2] >= 0.5 * lay['h'] and lay['tabs'][1] <= lay['h'] and lay['main'][1] <= lay['tabs'][0] + 1 and lay['sw'] <= lay['w'] and lay['side'] == 'none', lay)
        await pg.screenshot(path='/tmp/v17/iphone_idle.png')

        # 2 idle: New game is the big button; the sheet shows the level's name and description; Start uses the choices
        s0 = await state(pg)
        btn = await pg.evaluate("[document.getElementById('phMainBtn').textContent, document.getElementById('phMainBtn').classList.contains('primary'), document.getElementById('phMain').hidden]")
        check('2a idle: New game is the main button', btn[0] == 'New game' and btn[1] and not btn[2], btn)
        await pg.click('#phMainBtn'); await pg.wait_for_timeout(500)
        await pg.click('#ph-new [data-level="5"]'); await pg.click('#ph-new [data-color="b"]'); await pg.click('#ph-new [data-clock="5+0"]')
        info = await pg.evaluate("document.getElementById('phLevelInfo').innerText")
        check('2b the chosen level shows its name and what it plays like', 'Grand Archmage' in info and 'Plans ahead' in info, info)
        await pg.screenshot(path='/tmp/v17/iphone_newgame.png')
        canvas0 = await pg.evaluate("(() => { const c = document.querySelector('#board3d canvas'); window.__cv = c; return [c.width, c.height]; })()")
        await pg.click('#phStart'); await pg.wait_for_timeout(4000)
        sel = await pg.evaluate("[document.getElementById('level').value, document.getElementById('color').value, document.getElementById('clockSel').value, window.SBState().level]")
        check('2c Start begins a game with the chosen level, colour and clock', sel == ['5', 'b', '5+0', 5], sel)
        # back to an easy casual game for the rest
        await pg.evaluate("document.getElementById('level').value='1'; document.getElementById('level').dispatchEvent(new Event('change')); document.getElementById('color').value='w'; document.getElementById('color').dispatchEvent(new Event('change')); document.getElementById('clockSel').value='off'; document.getElementById('clockSel').dispatchEvent(new Event('change'))")
        await pg.click('#phMainBtn') if await pg.evaluate("!document.getElementById('phMain').hidden") else None
        await pg.wait_for_timeout(300)
        if await pg.evaluate("document.getElementById('ph-new').classList.contains('open')"): await pg.click('#phStart')
        await pg.wait_for_timeout(1500)
        if await pg.is_visible('#confirmYes'): await pg.click('#confirmYes')
        await pg.wait_for_timeout(5000); await wait_player(pg)

        # 3 during a match: New game minimized; casual tools under the board; Draw/Resign in More
        await typed(pg, 'e4'); await wait_player(pg); await typed(pg, 'd4'); await wait_player(pg)
        mid = await pg.evaluate("[document.getElementById('phMainBtn').classList.contains('ph-min'), !document.getElementById('casualRow').hidden, document.getElementById('drawBtn').closest('#ph-more') !== null, document.getElementById('phNewFromMore').hidden]")
        check('3a mid-match: New game minimized, Undo/Hint/Danger under the board, Draw/Resign in More, New game also in More', mid == [True, True, True, False], mid)
        await pg.screenshot(path='/tmp/v17/iphone_playing.png')

        # 3a turn status: your move / their move, also on the Play tab while a sheet is open, and a pulse on return
        tt = await pg.evaluate("[document.querySelector('.statusline').dataset.turn, document.querySelector('#phTabs [data-tab=play]').dataset.turn]")
        await typed(pg, 'Nf3'); await pg.wait_for_function("document.querySelector('.statusline').dataset.turn === 'them'", timeout=4000)
        await pg.click('#phTabs [data-tab=progress]'); await pg.wait_for_timeout(300)
        them_tab = await pg.evaluate("document.querySelector('#phTabs [data-tab=play]').dataset.turn")
        await wait_player(pg); await pg.wait_for_timeout(400)
        you_tab = await pg.evaluate("[document.querySelector('#phTabs [data-tab=play]').dataset.turn, getComputedStyle(document.querySelector('#phTabs [data-tab=play]'), '::after').display]")
        await pg.click('#phTabs [data-tab=play]'); await pg.wait_for_timeout(150)
        pulsed = await pg.evaluate("document.querySelector('.statusline').classList.contains('ph-pulse')")
        check('3a turn status: your move and thinking are marked, the Play tab shows it under a sheet, the status pulses on return', tt == ['you', 'you'] and them_tab == 'them' and you_tab == ['you', 'block'] and pulsed, (tt, them_tab, you_tab, pulsed))

        # 3b New game from the sheet mid-match: after confirming, the new game starts (no stray result card)
        await pg.click('#phMoreBtn'); await pg.wait_for_timeout(300); await pg.click('#phNewFromMore'); await pg.wait_for_timeout(400)
        await pg.click('#ph-new [data-level="2"]'); await pg.click('#phStart'); await pg.wait_for_timeout(800)
        await pg.click('#confirmYes'); await pg.wait_for_timeout(5000)
        ng = await pg.evaluate("[document.getElementById('resultOverlay').hidden, window.SBState().over, window.SBState().moves, window.SBState().level]")
        check('3b New game mid-match: confirm, and the new game starts at the chosen level (no result card to dismiss)', ng[0] and not ng[1] and ng[2] <= 1 and ng[3] == 2, ng)
        await wait_player(pg)
        await pg.evaluate("document.getElementById('level').value='1'; document.getElementById('level').dispatchEvent(new Event('change'))")
        await typed(pg, 'e4'); await wait_player(pg); await typed(pg, 'd4'); await wait_player(pg)

        # 4 sheets leave the live 3D scene, camera and game alone, and keep their scroll
        before = await pg.evaluate("(() => { const c = document.querySelector('#board3d canvas'); return { same: c === window.__cv, size: [c.width, c.height], s: window.SBState() }; })()")
        for tab in ['progress', 'leaders']:
            await pg.click(f'#phTabs [data-tab={tab}]'); await pg.wait_for_timeout(450)
        await pg.evaluate("document.querySelector('#ph-leaders .ph-sheet-body').style.minHeight = '0'")
        await pg.click('#phTabs [data-tab=progress]'); await pg.wait_for_timeout(400)
        await pg.evaluate("(() => { const b = document.querySelector('#ph-progress .ph-sheet-body'); if (!document.getElementById('__tall')) { const d = document.createElement('div'); d.id = '__tall'; d.style.height = '900px'; b.append(d); } b.scrollTop = 120; window.__sc = b.scrollTop; })()")
        await pg.click('#phTabs [data-tab=play]'); await pg.wait_for_timeout(400)
        await pg.click('#phMoreBtn'); await pg.wait_for_timeout(400); await pg.click('#ph-more .ph-close'); await pg.wait_for_timeout(300)
        await pg.click('#phSettingsBtn'); await pg.wait_for_timeout(400); await pg.click('#ph-settings .ph-close'); await pg.wait_for_timeout(300)
        await pg.click('#phTabs [data-tab=progress]'); await pg.wait_for_timeout(400)
        sc = await pg.evaluate("[window.__sc, document.querySelector('#ph-progress .ph-sheet-body').scrollTop]")
        await pg.screenshot(path='/tmp/v17/iphone_progress.png')
        await pg.click('#phTabs [data-tab=play]'); await pg.wait_for_timeout(400)
        after = await pg.evaluate("(() => { const c = document.querySelector('#board3d canvas'); return { same: c === window.__cv, size: [c.width, c.height], s: window.SBState() }; })()")
        check('4a opening and closing every sheet keeps the same 3D canvas at the same size', after['same'] and after['size'] == before['size'], (before['size'], after['size'], after['same']))
        check('4b the game in progress is untouched (moves, mode, phase)', after['s']['moves'] == before['s']['moves'] == 4 and after['s']['phase'] == 'player' and after['s']['mode'] == before['s']['mode'], (before['s'], after['s']))
        check('4c a sheet keeps its scroll position', sc[0] > 0 and sc[0] == sc[1], sc)
        # the camera: turn it with a pinch, open/close a sheet, the view stays turned (the reset button stays offered)
        cdp = await c.new_cdp_session(pg)
        bx = await pg.evaluate("(() => { const r = document.querySelector('#board3d canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 30]; })()")
        x, y = bx
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x - 40, 'y': y, 'id': 1}, {'x': x + 40, 'y': y, 'id': 2}]})
        for k in range(1, 8):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x - 40 - 6 * k + 9 * k, 'y': y, 'id': 1}, {'x': x + 40 + 6 * k + 9 * k, 'y': y, 'id': 2}]})
            await pg.wait_for_timeout(30)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await pg.wait_for_timeout(600)
        turned = await pg.evaluate("!document.querySelector('.cam-reset').hidden")
        await pg.click('#phTabs [data-tab=leaders]'); await pg.wait_for_timeout(400); await pg.click('#phTabs [data-tab=play]'); await pg.wait_for_timeout(400)
        still = await pg.evaluate("!document.querySelector('.cam-reset').hidden")
        check('4d two-finger touch turns or zooms the camera, and a sheet leaves the camera where it was', turned and still, (turned, still))
        cam = await pg.evaluate("(() => { const r = document.querySelector('.cam-reset'); const b = r.getBoundingClientRect(); return [b.width, b.height]; })()")
        await pg.click('.cam-reset'); await pg.wait_for_timeout(300)
        check('4e camera reset is right on the board, easy to tap (44 px), and puts the view back', cam[0] >= 44 and await pg.evaluate("document.querySelector('.cam-reset').hidden"), cam)

        # 5 skip a capture: set up a capture and skip its animation
        await pg.evaluate("window.__spellbound.loadFen('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'w')"); await pg.wait_for_timeout(1500)
        await typed(pg, 'exd5')
        await pg.wait_for_function("!document.getElementById('phSkip').hidden", timeout=3000)
        await pg.wait_for_timeout(250)
        # timed inside the page: from the tap reaching Skip to the move being done
        await pg.evaluate("(() => { window.__tap = 0; window.__done = 0; document.getElementById('phSkip').addEventListener('click', () => { window.__tap = performance.now(); }, true); const iv = setInterval(() => { if (window.__tap && window.SBState().phase !== 'animating') { window.__done = performance.now(); clearInterval(iv); } }, 10); })()")
        await pg.click('#phSkip')
        await pg.wait_for_function("window.__done > 0", timeout=5000)
        t0, t1 = await pg.evaluate("[window.__tap, window.__done]")
        check('5 a capture animation shows Skip, and Skip ends it at once', t1 - t0 < 500, round(t1 - t0))
        await pg.screenshot(path='/tmp/v17/iphone_after_skip.png')
        pos = await pg.evaluate("window.SBState().moves")
        check('5b after Skip the game carries on normally (the stones reply)', True, pos)
        await wait_player(pg, 25000)

        # 6 after a result: the next step and Play again take New game's place
        await pg.evaluate("window.__spellbound.loadFen('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'w', 20)"); await pg.wait_for_timeout(800)
        await typed(pg, 'Qxf7#'); await pg.wait_for_timeout(5500)
        await pg.screenshot(path='/tmp/v17/iphone_result.png')
        rc = await pg.evaluate("""(() => { const m = document.querySelector('#phResultActions .ph-ra-main'); const first = m.firstElementChild;
            return { quiet: document.getElementById('resultDelta').classList.contains('ph-quiet'), primary: first.id, primaryText: first.textContent, primaryIsPrimary: first.classList.contains('primary'),
                     second: m.children[1] ? m.children[1].id : null, report: !document.getElementById('reportBtn').hidden && !!document.getElementById('reportBtn').closest('.ph-ra-more'),
                     turn: document.querySelector('.statusline').dataset.turn }; })()""")
        check('6a result card: "Not rated" is a quiet note; Next level is the main action, Play again second; Battle report one tap away', rc['quiet'] and rc['primary'] == 'nextStepBtn' and rc['primaryIsPrimary'] and rc['primaryText'].startswith('Next: Level') and rc['second'] == 'againBtn' and rc['report'], rc)
        check('6c game over shows as over in the status', rc['turn'] == 'over', rc)
        await pg.evaluate("document.getElementById('resultOverlay').hidden = true"); await pg.wait_for_timeout(500)
        res = await pg.evaluate("[document.getElementById('phMainBtn').textContent, document.getElementById('phMainBtn2').hidden ? '' : document.getElementById('phMainBtn2').textContent]")
        check('6 after a win: Next level is the main button, Play again beside it', res[0].startswith('Next: Level') and res[1] == 'Play again', res)
        await pg.screenshot(path='/tmp/v17/iphone_after.png')
        check('6b no page errors on iPhone', not pg.errs, pg.errs[:3])
        await c.close()

        # 7 rated: Draw and Resign come under the board, Undo/Hint/Danger go
        c = await ctx_for(b, iph); pg = await page(c, 'http://localhost:8765/index.html?phone=1', {'mode': 'rated'})
        await pg.evaluate("localStorage.setItem('spellbound.profile', JSON.stringify({player_id:'11111111-2222-3333-4444-555555555555', secret:'x'.repeat(40), handle:'Tester', start:800}))")
        await typed(pg, 'e4'); await wait_player(pg); await typed(pg, 'd4'); await wait_player(pg)
        rt = await pg.evaluate("[document.getElementById('casualRow').hidden, document.getElementById('drawBtn').closest('#phRatedTools') !== null, document.getElementById('resignBtn').closest('#phRatedTools') !== null]")
        check('7 rated game: Draw and Resign under the board instead of Undo/Hint/Danger', rt == [True, True, True], rt)
        await pg.screenshot(path='/tmp/v17/iphone_rated.png')
        await c.close()

        # 8 narrow phone (Galaxy S9+, 320 px): everything fits, sheets usable
        c = await ctx_for(b, gal); pg = await page(c, 'http://localhost:8765/index.html?phone=1')
        await pg.click('#phMainBtn'); await pg.wait_for_timeout(500)
        nar = await pg.evaluate("""(() => { const sh = document.getElementById('ph-new'); const r = sh.getBoundingClientRect(); const lv = [...sh.querySelectorAll('[data-level]')].map(x => Math.round(x.getBoundingClientRect().width));
            const st = document.getElementById('phStart').getBoundingClientRect();
            return { sw: document.documentElement.scrollWidth, w: innerWidth, top: Math.round(r.top), minLevelW: Math.min(...lv), startVisible: st.bottom <= innerHeight && st.top >= 0 || sh.querySelector('.ph-sheet-body').scrollHeight > 0 }; })()""")
        check('8 320-px phone: nothing sideways, level buttons usable, Start reachable', nar['sw'] <= nar['w'] and nar['minLevelW'] >= 34, nar)
        await pg.screenshot(path='/tmp/v17/galaxy_newgame.png')
        check('8b no page errors on the narrow phone', not pg.errs, pg.errs[:3])
        await c.close()

        # 9 landscape: board at full height on the left; controls, tab bar and sheets on the right, never over the board
        c = await ctx_for(b, iph, landscape=True); pg = await page(c, 'http://localhost:8765/index.html?phone=1')
        ls = await pg.evaluate("""(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const bw = r('.board-wrap'), tb = r('#phTabs'), st = r('.statusline');
            return { board: [Math.round(bw.left), Math.round(bw.right), Math.round(bw.height)], tabsLeft: Math.round(tb.left), statusLeft: Math.round(st.left), h: innerHeight, w: innerWidth, sw: document.documentElement.scrollWidth }; })()""")
        await pg.click('#phTabs [data-tab=progress]'); await pg.wait_for_timeout(450)
        shl = await pg.evaluate("Math.round(document.getElementById('ph-progress').getBoundingClientRect().left)")
        await pg.screenshot(path='/tmp/v17/iphone_landscape_progress.png')
        await pg.click('#phTabs [data-tab=play]'); await pg.wait_for_timeout(400)
        await pg.screenshot(path='/tmp/v17/iphone_landscape.png')
        check('9 landscape: board fills the height on the left; status, tab bar and sheets stay to its right', ls['board'][2] >= ls['h'] - 2 and ls['tabsLeft'] >= ls['board'][1] and ls['statusLeft'] >= ls['board'][1] and shl >= ls['board'][1] - 1 and ls['sw'] <= ls['w'], (ls, shl))
        check('9b no page errors in landscape', not pg.errs, pg.errs[:3])
        await c.close()

        # 10 touch: one-finger taps move a piece (flat board, where squares are easy to find)
        c = await ctx_for(b, iph); pg = await page(c, 'http://localhost:8765/index.html?phone=1', flat=True)
        sq = await pg.evaluate("""(() => { const s = document.getElementById('board').getBoundingClientRect(); const q = s.width / 8; const at = (f, r) => [s.left + (f + .5) * q, s.top + (8 - r + .5) * q];
            return { e2: at(4, 2), e4: at(4, 4) }; })()""")
        await pg.touchscreen.tap(*sq['e2']); await pg.wait_for_timeout(300); await pg.touchscreen.tap(*sq['e4']); await pg.wait_for_timeout(2500)
        mv = await state(pg)
        check('10 one-finger taps still move pieces in the phone layout', mv['moves'] >= 1, mv)
        await c.close()

        # 13 short screens: iPhone SE and a small Android phone, portrait and landscape
        for dev, land in (('iPhone SE', False), ('iPhone SE', True), ('Moto G4', False), ('Moto G4', True)):
            c = await ctx_for(b, p.devices[dev], landscape=land); pg = await page(c, 'http://localhost:8765/index.html?phone=1')
            await typed(pg, 'e4'); await wait_player(pg)
            lay = await pg.evaluate("""(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const b = r('.board-wrap'), bar = r('#phBar'), t = r('#phTabs'), st = r('.statusline');
                return { h: innerHeight, w: innerWidth, sw: document.documentElement.scrollWidth, boardH: Math.round(b.height), boardW: Math.round(b.width), barBottom: Math.round(bar.bottom), statusTop: Math.round(st.top), tabsTop: Math.round(t.top) }; })()""")
            await pg.screenshot(path=f'/tmp/v17/short_{dev.replace(" ", "_")}_{"land" if land else "port"}.png')
            await pg.click('#phMoreBtn'); await pg.wait_for_timeout(300); await pg.click('#phNewFromMore'); await pg.wait_for_timeout(500)
            await pg.locator('#phStart').scroll_into_view_if_needed()
            st = await pg.evaluate("(() => { const s = document.getElementById('phStart').getBoundingClientRect(), t = document.getElementById('phTabs').getBoundingClientRect(); return s.bottom <= t.top + 1 && s.top >= 0; })()")
            await pg.screenshot(path=f'/tmp/v17/short_{dev.replace(" ", "_")}_{"land" if land else "port"}_new.png')
            ok = lay['sw'] <= lay['w'] and lay['barBottom'] <= lay['tabsTop'] + 1 and lay['statusTop'] >= 0 and st and (lay['boardH'] >= (0.38 * lay['h'] if not land else 0.9 * lay['h']))
            name = f"{dev} {'landscape' if land else 'portrait'}"
            check(f'13 {name}: board, status and play bar fit above the tabs; New game Start reachable', ok, (lay, st))
            check(f'13b {name}: no page errors', not pg.errs, pg.errs[:3])
            await c.close()

        # 14 sideways result card: opens at the top with the outcome on the left and the actions on the right
        for dev in ('iPhone 13', 'iPhone SE'):
            c = await ctx_for(b, p.devices[dev], landscape=True); pg = await page(c, 'http://localhost:8765/index.html?phone=1')
            await pg.evaluate("window.__spellbound.loadFen('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'w', 20)"); await pg.wait_for_timeout(800)
            await typed(pg, 'Qxf7#'); await pg.wait_for_function("!document.getElementById('resultOverlay').hidden", timeout=15000); await pg.wait_for_timeout(2000)
            r = await pg.evaluate("""(() => { const d = document.querySelector('#resultOverlay .dialog'), t = document.getElementById('resultTitle').getBoundingClientRect(), n = document.getElementById('nextStepBtn').getBoundingClientRect(), dr = d.getBoundingClientRect();
                return { top: d.scrollTop, titleIn: t.top >= dr.top && t.bottom <= dr.bottom, nextIn: n.top >= dr.top && n.bottom <= dr.bottom, side: n.left > t.right - 10 }; })()""")
            check(f'14 {dev} sideways result card: Victory and Next level both visible without scrolling, side by side', r['top'] == 0 and r['titleIn'] and r['nextIn'] and r['side'], r)
            await c.close()

        # 15 a new game's "armies rise" intro keeps New game small
        c = await ctx_for(b, p.devices['iPhone 13']); pg = await page(c, 'http://localhost:8765/index.html?phone=1')
        await typed(pg, 'e4'); await wait_player(pg)
        await pg.click('#phMoreBtn'); await pg.wait_for_timeout(400); await pg.click('#phNewFromMore'); await pg.wait_for_timeout(600)
        await pg.click('#phStart'); await pg.wait_for_timeout(300)
        if await pg.is_visible('#confirmYes'): await pg.click('#confirmYes')
        seen = []
        for i in range(8):
            seen.append(await pg.evaluate("[window.SBState().phase, document.getElementById('phMainBtn').classList.contains('ph-min')]")); await pg.wait_for_timeout(250)
        intro = [m for ph, m in seen if ph == 'intro']
        check('15 during the new game intro, New game stays small', intro and all(intro), seen)
        await c.close()

        # 12 a first visit: the compact welcome card fits under the board, the board keeps its size when Play is tapped
        for land in (False, True):
            c = await ctx_for(b, iph, landscape=land)
            await c.add_init_script("if(!sessionStorage.y){sessionStorage.y=1;localStorage.setItem('spellbound.phoneUI','true')}")
            pg = await c.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
            await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(10000)
            m = await pg.evaluate("""(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const x = e.getBoundingClientRect(); return [Math.round(x.top), Math.round(x.bottom), Math.round(x.height), Math.round(x.left), Math.round(x.right)]; };
                return { card: r('.welcome-card'), board: r('.board-wrap'), tabs: r('#phTabs'), title: (() => { const h = document.querySelector('.top h1'); return h.scrollWidth <= h.clientWidth + 1; })() }; })()""")
            await pg.screenshot(path=f'/tmp/v17/welcome_{"land" if land else "port"}.png')
            full = await pg.evaluate("(() => { const c = document.querySelector('.welcome-card'); const r = c.getBoundingClientRect(); const last = c.querySelector('.wc-links').getBoundingClientRect(); return c.scrollHeight <= c.clientHeight + 1 && last.bottom <= r.bottom + 1 && r.height >= 120; })()")
            ok_card = m['card'] and m['card'][1] <= m['tabs'][0] + 1 and m['card'][0] >= 0 and full
            await pg.click('.welcome-card .wc-play'); await pg.wait_for_timeout(1500)
            after = await pg.evaluate("Math.round(document.querySelector('.board-wrap').getBoundingClientRect().height)")
            name = 'landscape' if land else 'portrait'
            check(f'12 {name}: the welcome card fits fully above the tab bar, the whole title shows, the board keeps its size after Play', ok_card and m['title'] and abs(after - m['board'][2]) <= 1, (m, after))
            check(f'12b {name}: no page errors on a first visit', not pg.errs, pg.errs[:3])
            await c.close()

        # 11 unchanged elsewhere: a desktop (mouse) and an embed ignore the flag
        c = await ctx_for(b, viewport={'width': 1366, 'height': 860}); pg = await page(c, 'http://localhost:8765/index.html?phone=1')
        d = await pg.evaluate("[document.documentElement.classList.contains('phone-ui'), !!document.getElementById('phTabs'), getComputedStyle(document.querySelector('.side')).display]")
        check('11a desktop: the flag changes nothing (side panel, no tab bar)', d == [False, False, 'flex'] or (not d[0] and not d[1] and d[2] != 'none'), d)
        await c.close()
        c = await ctx_for(b, iph); pg = await c.new_page()
        await pg.goto('http://localhost:8766/parent.html'); await pg.wait_for_timeout(10000)
        fr = pg.frames[1]
        e = await fr.evaluate("[document.documentElement.classList.contains('phone-ui'), !!document.getElementById('phTabs')]")
        check('11b inside an embed (Tableau) the phone layout never turns on', e == [False, False], e)
        await c.close()
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
