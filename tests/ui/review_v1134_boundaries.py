"""v1.13.4 owner's pre-merge checks.
1. Puzzle reset time and countdowns follow the player's real time zone, daylight saving included
   (Los Angeles winter/summer and the spring-forward day, Rome summer, Tokyo, UTC).
2. "5+ moves each" = the 10-ply rule: resigning right after White's 5th move (9 plies) doesn't count, after Black's 5th
   (10 plies) does, playing White and playing Black.
Run with the site on 8765: python3 tests/ui/review_v1134_boundaries.py"""
import asyncio, re, sys
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
BASE = 'http://localhost:8765/index.html'
def fake(utc_ms):   # the page's clock starts at this exact instant (UTC ms) and runs normally
    return (f"const __off = {utc_ms} - Date.now(), __D = Date;"
            "class __FD extends __D { constructor(...a) { if (a.length === 0) super(__D.now() + __off); else super(...a); } static now() { return __D.now() + __off; } }"
            "window.Date = __FD;")
SETTINGS = ("if (!sessionStorage.x) { sessionStorage.x = 1; localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp: true, level: 1, speed: 'fast', mode: 'casual', color: 'w', clock: 'off'}));"
            "localStorage.setItem('spellbound.pzIntroSeen', '1'); }")

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        async def page(tz, utc_ms):
            d = dict(p.devices['Pixel 7']); d.pop('default_browser_type', None)
            c = await b.new_context(**d, timezone_id=tz, locale='en-US')
            await c.route(re.compile(r'.*(supabase\.co|goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
            await c.add_init_script(fake(utc_ms) + SETTINGS)
            pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(BASE); await pg.wait_for_timeout(6000)
            return c, pg, errs

        # ---- 1. reset times: (zone, instant, expected puzzle local time, puzzle countdown, quest countdown)
        from datetime import datetime, timezone
        U = lambda *a: int(datetime(*a, tzinfo=timezone.utc).timestamp() * 1000)
        cases = [
            ('Los Angeles, winter (PST)', 'America/Los_Angeles', U(2027, 1, 20, 20, 0), '4:00 PM', '4 h 0 min', '12 h 0 min'),   # noon PST
            ('Los Angeles, summer (PDT)', 'America/Los_Angeles', U(2027, 7, 20, 19, 0), '5:00 PM', '5 h 0 min', '12 h 0 min'),   # noon PDT
            ('Los Angeles, spring-forward day 14 Mar 2027 (23-hour day)', 'America/Los_Angeles', U(2027, 3, 14, 8, 30), '5:00 PM', '15 h 30 min', '22 h 30 min'),  # 00:30 PST
            ('Los Angeles, fall-back day 7 Nov 2027 (25-hour day)', 'America/Los_Angeles', U(2027, 11, 7, 7, 30), '4:00 PM', '16 h 30 min', '24 h 30 min'),       # 00:30 PDT
            ('Rome, summer (CEST)', 'Europe/Rome', U(2027, 7, 20, 10, 0), '2:00 AM', '14 h 0 min', '12 h 0 min'),
            ('Tokyo (no daylight saving)', 'Asia/Tokyo', U(2027, 1, 20, 3, 0), '9:00 AM', '21 h 0 min', '12 h 0 min'),
            ('UTC', 'UTC', U(2027, 1, 20, 12, 0), '12:00 AM', '12 h 0 min', '12 h 0 min'),
        ]
        for name, tz, t, local, pz, qz in cases:
            c, pg, errs = await page(tz, t)
            await pg.evaluate("document.querySelector(`[data-tab='progress']`).click()"); await pg.wait_for_timeout(600)
            await pg.evaluate("document.getElementById('twQuests').click()"); await pg.wait_for_timeout(500)
            chest = await pg.evaluate("document.getElementById('questChest').textContent")
            ok = (f'New quests at midnight your time (in {qz})' in chest and f'00:00 UTC, {local} your time (in {pz})' in chest)
            check(f'1 {name}: puzzle at {local} local (in {pz}), quests at local midnight (in {qz})', ok and not errs, (chest, errs[:1]))
            await c.close()

        # ---- 2. the 10-ply boundary, playing White and playing Black
        START_W = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
        async def run(color, after_engine_moves, extra_player_move):
            """pad 8 plies (4 moves each), then: as White, play the 5th move (ply 9) and resign at once, or wait for
            Black's 5th (ply 10). As Black, the stones play White's 5th (ply 9); resign then, or play Black's 5th (ply 10)."""
            c, pg, errs = await page('America/Los_Angeles', U(2027, 1, 20, 20, 0))   # 20 Jan 2027: "finish" is a quest today
            await pg.evaluate("(a) => window.__spellbound.loadFen(a[0], a[1], 8)", [START_W, color])
            await pg.wait_for_timeout(600)
            if color == 'b':
                for _ in range(80):
                    await pg.wait_for_timeout(250)
                    if (await pg.evaluate('window.SBState()'))['phase'] == 'player': break
            if extra_player_move:
                mv = 'e4' if color == 'w' else 'e5'
                await pg.evaluate("(m) => { const i = document.getElementById('typeMove'); i.value = m; document.getElementById('typeForm').requestSubmit(); }", mv)
                if after_engine_moves:
                    for _ in range(80):
                        await pg.wait_for_timeout(250)
                        if (await pg.evaluate('window.SBState()'))['phase'] == 'player': break
            # resign straight away (the confirm box is answered in the same tick, before the stones can reply)
            plies = await pg.evaluate("""async () => { document.getElementById('resignBtn').click(); await new Promise((r) => setTimeout(r, 0));
                const n = window.SBState().moves; document.getElementById('confirmYes').click(); return n; }""")
            for _ in range(40):
                await pg.wait_for_timeout(250)
                if await pg.evaluate("!document.getElementById('resultOverlay').hidden"): break
            await pg.wait_for_timeout(600)
            st = await pg.evaluate("({ moves: window.SBState().moves, card: document.getElementById('rewardLine').innerText, q: (JSON.parse(localStorage.getItem('spellbound.rewards') || '{}').extra || {}).q || {} })")
            await c.close()
            return plies, st, errs
        for label, color, eng, extra, want_plies, counts in [
            ('as White, resign right after White\'s 5th move', 'w', False, True, 9, False),
            ('as White, resign after Black\'s 5th move', 'w', True, True, 10, True),
            ('as Black, resign right after White\'s 5th move (Black has played 4)', 'b', False, False, 9, False),
            ('as Black, resign right after Black\'s own 5th move', 'b', False, True, 10, True),
        ]:
            plies, st, errs = await run(color, eng, extra)
            done = 'finish' in (st['q'].get('done') or [])
            short = 'Too short to count' in st['card']
            check(f'2 {label}: {want_plies} plies -> {"counts (+15 ✦ quest)" if counts else "does not count, card says why"}',
                  st['moves'] == want_plies and done == counts and short == (not counts) and not errs, (plies, st, errs[:1]))
        await b.close()
    print(f'\n{sum(RES)}/{len(RES)} passed')
    sys.exit(0 if all(RES) else 1)

asyncio.run(main())
