import asyncio, re
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        for name in ('Pixel 7', 'Galaxy S9+', 'iPhone 13'):
            d = dict(p.devices[name]); d.pop('default_browser_type', None)
            ctx = await b.new_context(**d)
            await ctx.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
            await ctx.route(re.compile(r'.*supabase\.co/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
            pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(10000)
            welcome = await pg.evaluate("!!document.querySelector('.welcome-card')")
            await pg.screenshot(path=f'/tmp/v16/dev_{name.replace(" ","_")}_1.png')
            btn = pg.locator(".welcome-card .btn.primary, .welcome-card button").first
            await btn.click(); await pg.wait_for_timeout(1500)
            await pg.evaluate("document.getElementById('typeMove').value='e4'; document.getElementById('typeForm').requestSubmit()"); await pg.wait_for_timeout(6000)
            st = await pg.evaluate("document.getElementById('status').textContent")
            info = await pg.evaluate("({ polish: document.documentElement.classList.contains('polish'), canvas: !!document.querySelector('canvas'), flat: /module script|flat board/i.test(document.body.innerText), w: innerWidth })")
            await pg.screenshot(path=f'/tmp/v16/dev_{name.replace(" ","_")}_2.png')
            print(name, info, '| welcome card:', welcome, '| after e4:', st, '| errors:', errs[:2])
            await ctx.close()
        await b.close()
asyncio.run(main())
