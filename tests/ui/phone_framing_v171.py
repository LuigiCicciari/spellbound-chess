import asyncio, re, json, sys
from playwright.async_api import async_playwright
TUNES = json.loads(sys.argv[1])
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        d = dict(p.devices['iPhone 13']); d.pop('default_browser_type', None); d['viewport'] = {'width': 390, 'height': 700}
        c = await b.new_context(**d)
        await c.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g|supabase).*'), lambda r: r.fulfill(status=200, body='[]'))
        await c.add_init_script("if(!sessionStorage.x){sessionStorage.x=1;localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:1}))}")
        pg = await c.new_page(); errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html?phone=1&debug3d'); await pg.wait_for_timeout(9000)
        box = await pg.evaluate("(() => { const r = document.querySelector('#board3d').getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })()")
        print('board area', box)
        for i, t in enumerate(TUNES):
            pass
            await pg.wait_for_timeout(2500)
            await pg.screenshot(path=f'/tmp/v17/frame{i}.png', clip=box)
        print(errs[:2]); await b.close()
asyncio.run(main())
