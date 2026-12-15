# Records the v1.7 phone layout walkthrough (portrait, then landscape) with a caption log of when each step starts.
import asyncio, re, json, time
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
LOG = {}

async def session(p, b, name, landscape):
    d = dict(p.devices['iPhone 13']); d.pop('default_browser_type', None)
    d['device_scale_factor'] = 2
    vw, vh = (844, 390) if landscape else (390, 844)
    d['viewport'] = {'width': vw, 'height': vh}
    c = await b.new_context(**d, record_video_dir=f'/tmp/vid/{name}', record_video_size={'width': vw, 'height': vh})
    await c.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
    await c.route(re.compile(r'.*supabase\.co/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    await c.add_init_script("if(!sessionStorage.v){sessionStorage.v=1;localStorage.setItem('spellbound.phoneUI','true')}")
    pg = await c.new_page(); t0 = time.monotonic(); caps = []
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    def cap(text): caps.append([round(time.monotonic() - t0, 2), text])
    async def typed(san):
        await pg.evaluate(f"document.getElementById('typeMove').value={json.dumps(san)}; document.getElementById('typeForm').requestSubmit()")
    async def player(ms=25000): await pg.wait_for_function("window.SBState().phase === 'player'", timeout=ms)
    return c, pg, cap, caps, typed, player, errs

async def portrait(p, b):
    c, pg, cap, caps, typed, player, errs = await session(p, b, 'portrait', False)
    cap('A first visit: the armies rise, one clear way in')
    await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(11000)
    cap('Tap Play: the play bar and New game appear, the board keeps its size')
    await pg.click('.welcome-card .wc-play'); await pg.wait_for_timeout(2500)
    cap('Hint shows what strong players play here')
    await pg.click('#sfHintBtn'); await pg.wait_for_timeout(3500)
    cap('You play e4; the stones reply')
    await typed('e4'); await player(); await pg.wait_for_timeout(1500)
    await typed('Nf3'); await player(); await pg.wait_for_timeout(1500)
    cap('Mid-game, New game shrinks out of the way')
    await pg.wait_for_timeout(3000)
    cap('A capture plays its full close-up')
    await pg.evaluate("window.__spellbound.loadFen('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'w')"); await pg.wait_for_timeout(2000)
    await typed('exd5'); await pg.wait_for_function("window.SBState().phase !== 'animating'", timeout=15000); await player(); await pg.wait_for_timeout(1500)
    cap('…or tap Skip to end it at once')
    await pg.evaluate("window.__spellbound.loadFen('rnbqkb1r/pppp1ppp/8/4p3/3nP3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 4', 'w')"); await pg.wait_for_timeout(1500)
    await typed('Nxd4'); await pg.wait_for_function("!document.getElementById('phSkip').hidden", timeout=5000); await pg.wait_for_timeout(700)
    await pg.click('#phSkip'); await player(); await pg.wait_for_timeout(1500)
    cap('Two fingers turn and zoom the camera; ⟲ puts it back')
    cdp = await c.new_cdp_session(pg)
    x, y = await pg.evaluate("(() => { const r = document.querySelector('#board3d canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 40]; })()")
    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x - 50, 'y': y, 'id': 1}, {'x': x + 50, 'y': y, 'id': 2}]})
    for k in range(1, 25):
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x - 50 + 5 * k, 'y': y, 'id': 1}, {'x': x + 50 + 5 * k, 'y': y, 'id': 2}]}); await pg.wait_for_timeout(60)
    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await pg.wait_for_timeout(2000)
    await pg.click('.cam-reset'); await pg.wait_for_timeout(2500)
    cap('Progress slides up over the live board: streak, runes, next goal, Shop, rating')
    await pg.click('#phTabs [data-tab=progress]'); await pg.wait_for_timeout(3500)
    cap('Leaderboard: same idea, one tap from your game')
    await pg.click('#phTabs [data-tab=leaders]'); await pg.wait_for_timeout(3000)
    cap('Back to Play: the game is exactly where you left it')
    await pg.click('#phTabs [data-tab=play]'); await pg.wait_for_timeout(2500)
    cap('More: flip, watch, moves, type a move, Draw and Resign in practice games')
    await pg.click('#phMoreBtn'); await pg.wait_for_timeout(3500); await pg.click('#ph-more .ph-close'); await pg.wait_for_timeout(1000)
    cap('Settings (⚙): animations, close-ups, sound')
    await pg.click('#phSettingsBtn'); await pg.wait_for_timeout(3000); await pg.click('#ph-settings .ph-close'); await pg.wait_for_timeout(1000)
    cap('New game: type, level with its name and style, colour, clock, one Start')
    await pg.click('#phMainBtn'); await pg.wait_for_timeout(1500)
    for lv in ('3', '5', '4'):
        await pg.click(f'#ph-new [data-level="{lv}"]'); await pg.wait_for_timeout(1300)
    await pg.click('#ph-new [data-mode="rated"]'); await pg.wait_for_timeout(1200)
    await pg.click('#ph-new [data-color="b"]'); await pg.wait_for_timeout(1200)
    await pg.click('#ph-new [data-mode="casual"]'); await pg.wait_for_timeout(800)
    await pg.click('#phStart'); await pg.wait_for_timeout(1200)
    if await pg.is_visible('#confirmYes'):
        cap('Leaving a game asks first; then your new game starts right away'); await pg.wait_for_timeout(1800); await pg.click('#confirmYes')
    cap('Playing Black against Level 4: the stones move first')
    await pg.wait_for_timeout(9000)
    cap('A win: the result card, then Next level and Play again under the board')
    await pg.evaluate("window.__spellbound.loadFen('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'w', 20)"); await pg.wait_for_timeout(1500)
    await typed('Qxf7#'); await pg.wait_for_timeout(8000)
    await pg.evaluate("document.getElementById('resultOverlay').hidden = true"); await pg.wait_for_timeout(3500)
    cap('end'); await c.close()
    return caps, errs

async def landscape(p, b):
    c, pg, cap, caps, typed, player, errs = await session(p, b, 'landscape', True)
    cap('Sideways: the board takes the full height on the left')
    await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(10000)
    await pg.click('.welcome-card .wc-play'); await pg.wait_for_timeout(1500)
    cap('Play bar, tabs and sheets stay in the right column')
    await typed('d4'); await player(); await pg.wait_for_timeout(2000)
    await pg.click('#phTabs [data-tab=progress]'); await pg.wait_for_timeout(3500)
    await pg.click('#phTabs [data-tab=play]'); await pg.wait_for_timeout(2500)
    cap('end'); await c.close()
    return caps, errs

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        LOG['portrait'] = await portrait(p, b)
        LOG['landscape'] = await landscape(p, b)
        await b.close()
    json.dump(LOG, open('/tmp/vid/captions.json', 'w'), indent=1)
    print(json.dumps(LOG, indent=1)[:3000])
asyncio.run(main())
