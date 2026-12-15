import asyncio, re, sys
from playwright.async_api import async_playwright
TAG = sys.argv[1]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for name, w, h, mob in (('desk', 1366, 900, False), ('phone', 390, 844, True)):
            ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mob else 1, is_mobile=mob, has_touch=mob)
            await ctx.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
            await ctx.route(re.compile(r'.*supabase\.co/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
            await ctx.add_init_script("if(!sessionStorage.x){sessionStorage.x=1;localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true}))}")
            pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8765/index.html?flat'); await pg.wait_for_timeout(3500)
            await pg.evaluate("document.querySelectorAll('.welcome-card').forEach(e=>e.remove())")
            await pg.screenshot(path=f'/tmp/v16/{TAG}_fresh_{name}.png', full_page=True)
            print(name, errs[:2]); await ctx.close()
        await b.close()
asyncio.run(main())
