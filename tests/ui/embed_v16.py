import asyncio, re
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        ctx = await b.new_context(viewport={'width': 1100, 'height': 760})
        await ctx.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
        await ctx.route(re.compile(r'.*supabase\.co/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))

        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8766/parent.html'); await pg.wait_for_timeout(11000)
        f = pg.frames[1]
        info = await f.evaluate("({ polish: document.documentElement.classList.contains('polish'), canvas: !!document.querySelector('canvas'), flat: /module script|flat board/i.test(document.body.innerText), welcome: !!document.querySelector('.welcome-card') })")
        await pg.screenshot(path='/tmp/v16/embed.png')
        print(info, errs[:2]); await b.close()
asyncio.run(main())
