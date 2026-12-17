"""v1.13.0 on the website: the Credits & licence page and its link, native.js doing nothing in a browser, and the 3D
board still drawn after the welcome card's Play (the size refresh). Run with /tmp/suite159.sh (site on 8765)."""
import asyncio, re
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        d = dict(p.devices['Pixel 7']); d.pop('default_browser_type', None)
        c = await b.new_context(**d)
        await c.route(re.compile(r'.*(supabase|goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
        pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(7000)
        web = await pg.evaluate("[window.SBNative && window.SBNative.app, window.SBNative && window.SBNative.platform, document.documentElement.classList.contains('native-app'), !!(window.SBNative && window.SBNative.push)]")
        check('1 in a browser, native.js changes nothing (not the app, no app class, no Firebase)', web == [False, 'web', False, False], web)
        st = await pg.evaluate("window.SBPush.state()")
        check('1b the website\'s notification route is unchanged (Web Push)', st['can'] is True and st['needsHome'] is False, st)
        await pg.click('.wc-play'); await pg.wait_for_timeout(2500)
        lit = await pg.evaluate("""(() => { const c = document.querySelector('#board3d canvas'); const r = c.getBoundingClientRect();
          return [Math.round(r.width), Math.round(r.height), c.width > 0 && c.height > 0]; })()""")
        await pg.screenshot(path='/tmp/v1130_after_play.png')
        from PIL import Image
        im = Image.open('/tmp/v1130_after_play.png').convert('L'); w, h = im.size
        box = im.crop((int(w * .1), int(h * .15), int(w * .9), int(h * .55))); px = list(box.getdata())
        pct = round(100 * sum(1 for v in px if v > 60) / len(px))
        check('2 after Play on the welcome card, the 3D board is drawn (website, phone)', lit[2] and pct >= 15, (lit, pct))
        await pg.click('#helpBtn'); await pg.wait_for_timeout(600)
        link = await pg.evaluate("(() => { const a = document.querySelector('#helpOverlay a[href=\"credits.html\"]'); return a ? [a.textContent, a.target] : null; })()")
        check('3 How to play links to Credits & licence (new tab on the website)', link == ['Credits & licence', '_blank'], link)
        cp = await c.new_page(); await cp.goto('http://localhost:8765/credits.html'); t = await cp.inner_text('main')
        hrefs = await cp.evaluate("[...document.querySelectorAll('a')].map((a) => a.getAttribute('href'))")
        check('4 the Credits page: GPL-3.0, source code link, Stockfish with its source, three.js, Lichess puzzles, back link',
              all(x in t for x in ['GNU General Public License', 'Stockfish 17.1', 'three.js', 'Lichess puzzle database'])
              and 'https://github.com/LuigiCicciari/spellbound-chess' in hrefs and 'https://github.com/official-stockfish/Stockfish' in hrefs and './' in hrefs, hrefs)
        check('5 no page errors', not errs, errs[:3])
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
