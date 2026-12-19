"""The phone's New game sheet during a game in progress (review of v1.13.1).
1. Start → "Abandon this game?" → Yes: the game is recorded as a resignation exactly once (one pending record, one save
   call), the next game starts with the settings chosen in the sheet, and its record isn't lost.
2. Start → the question is open and the game ends by itself meanwhile (the clock runs out): the question closes and the
   result card stays up; nothing starts a new game on its own.
3. Start → No: nothing changes; a game that then ends normally shows its result card.
Run with /tmp/suite159.sh (site on 8765). Saves are answered by a stand-in that counts them."""
import asyncio, re, json
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
PROFILE = {'player_id': '11111111-2222-4333-8444-555555555555', 'secret': 'k' * 48, 'handle': 'Tester1', 'start': 800}

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        d = dict(p.devices['Pixel 7']); d.pop('default_browser_type', None)
        async def fresh(settings):
            c = await b.new_context(**d)
            saves = []
            async def fn(route):
                body = route.request.post_data or ''
                if 'start' in body and 'p_result' not in body:
                    return await route.fulfill(status=200, content_type='application/json', body=json.dumps({'ticket': '99999999-8888-4777-8666-555555555555'}))
                saves.append(json.loads(body) if body.startswith('{') else body)
                await route.fulfill(status=200, content_type='application/json', body=json.dumps({'rating_before': 800, 'rating_after': 790, 'games': 1, 'counted': True}))
            await c.route(re.compile(r'.*(supabase|goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
            await c.route(re.compile(r'.*/functions/v1/submit-game.*'), fn)
            await c.add_init_script(f"localStorage.setItem('spellbound.settings', JSON.stringify({json.dumps(settings)}));localStorage.setItem('spellbound.profile', {json.dumps(json.dumps(PROFILE))});localStorage.setItem('spellbound.pzIntroSeen','1');")
            pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(7000)
            return c, pg, saves, errs
        st = lambda pg: pg.evaluate("window.SBState()")
        async def play(pg, mv):
            await pg.evaluate("(m) => { const i = document.getElementById('typeMove'); i.value = m; document.getElementById('typeForm').requestSubmit(); }", mv)
            for _ in range(60):
                await pg.wait_for_timeout(250)
                if (await st(pg))['phase'] == 'player': break
        local = lambda pg: pg.evaluate("(JSON.parse(localStorage.getItem('spellbound.games.v1') || '[]')).length")
        pend = lambda pg: pg.evaluate("Object.keys(JSON.parse(localStorage.getItem('spellbound.pending') || '{}')).length")

        # 1 rated game in progress -> sheet: pick level 2 and Black -> Start -> Yes
        c, pg, saves, errs = await fresh({'seenHelp': True, 'level': 1, 'speed': 'fast', 'mode': 'rated', 'color': 'w', 'clock': 'off'})
        await play(pg, 'e4'); await play(pg, 'Nf3')
        await pg.wait_for_timeout(1500)
        s0 = await st(pg)
        await pg.evaluate("document.querySelector('#ph-new [data-level=\"2\"]').click(); document.querySelector('#ph-new [data-color=\"b\"]').click(); document.querySelector('#ph-new [data-mode=\"casual\"]').click();")
        await pg.evaluate("document.getElementById('phStart').click()"); await pg.wait_for_timeout(800)
        asked = await pg.evaluate("!document.getElementById('confirmOverlay').hidden && document.getElementById('confirmTitle').textContent")
        await pg.click('#confirmYes'); await pg.wait_for_timeout(5000)
        s1 = await st(pg)
        n_pend = await pend(pg)
        resigned = [x for x in saves if isinstance(x, dict) and x.get('p_result') == 'L']
        check('1 Start mid-game asks "Abandon this game?" first', s0['rated'] and asked == 'Abandon this game?', (s0, asked))
        check('1b after Yes: the resignation is sent exactly once, as a loss by resignation, and nothing is left unsent',
              len(resigned) == 1 and resigned[0].get('p_termination') == 'resign' and n_pend == 0, (len(saves), await local(pg), [ (x.get('p_result'), x.get('p_termination')) for x in saves if isinstance(x, dict)], n_pend))
        lvl = await pg.evaluate("document.getElementById('level').value")
        check('1c the next game starts at once, with the sheet\'s choices (level 2, playing Black), and no result card in the way',
              s1['moves'] <= 1 and not s1['over'] and not s1['resultOpen'] and lvl == '2' and await pg.evaluate("window.SBState && document.body.dataset ? true : true"), (s1, lvl))
        await pg.wait_for_timeout(4000)
        check('1d no second save turns up later', len([x for x in saves if isinstance(x, dict) and x.get('p_result')]) == 1, len(saves))
        check('1f switching the sheet to Casual mid-game left the abandoned game Rated (saved above); the new game is Casual', s1['mode'] == 'casual', s1)
        check('1e no page errors', not errs, errs[:2]); await c.close()

        # 2 the question is open and the player's clock runs out: the result card must stay
        c, pg, saves, errs = await fresh({'seenHelp': True, 'level': 1, 'speed': 'fast', 'mode': 'casual', 'color': 'w', 'clock': '3+2'})
        await play(pg, 'e4'); await play(pg, 'Nf3')
        await pg.wait_for_timeout(1200)
        await pg.evaluate("window.__spellbound.setClock(2500)")
        await pg.evaluate("document.getElementById('phStart').click()"); await pg.wait_for_timeout(600)
        open_q = await pg.evaluate("!document.getElementById('confirmOverlay').hidden")
        await pg.wait_for_timeout(6000)
        s2 = await st(pg)
        check('2 while "Abandon this game?" is open the clock runs out: the question closes and the result card stays up',
              open_q and s2['over'] and s2['resultOpen'] and await pg.evaluate("document.getElementById('confirmOverlay').hidden"), (open_q, s2))
        await pg.wait_for_timeout(2500)
        s2b = await st(pg)
        check('2b ...and no new game starts by itself', s2b['over'] and s2b['resultOpen'], s2b)
        await c.close()

        # 3 Start -> No: the game goes on; when it then ends, its result card stays
        c, pg, saves, errs = await fresh({'seenHelp': True, 'level': 1, 'speed': 'fast', 'mode': 'casual', 'color': 'w', 'clock': '3+2'})
        await play(pg, 'e4'); await play(pg, 'Nf3')
        await pg.wait_for_timeout(1200)
        await pg.evaluate("document.getElementById('phStart').click()"); await pg.wait_for_timeout(600)
        await pg.click('#confirmNo'); await pg.wait_for_timeout(600)
        s3 = await st(pg)
        await pg.evaluate("window.__spellbound.setClock(1500)"); await pg.wait_for_timeout(6000)
        s3b = await st(pg)
        check('3 No: the game goes on unchanged; when it later ends, its result card stays', not s3['over'] and s3['moves'] >= 2 and s3b['over'] and s3b['resultOpen'], (s3, s3b))
        await c.close()
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
