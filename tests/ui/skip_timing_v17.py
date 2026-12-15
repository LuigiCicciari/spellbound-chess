import asyncio, re, json
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        d = dict(p.devices['iPhone 13']); d.pop('default_browser_type', None); c = await b.new_context(**d)
        await c.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g|supabase).*'), lambda r: r.fulfill(status=200, body='[]'))
        await c.add_init_script("if(!sessionStorage.x){sessionStorage.x=1;localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:1}))}")
        pg = await c.new_page(); errs=[]; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: print('console', m.text) if 'SKIP' in m.text else None)
        await pg.goto('http://localhost:8765/index.html?phone=1&debug3d'); await pg.wait_for_timeout(9000)
        for hurry in (False, True):
            await pg.evaluate("window.__spellbound.loadFen('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'w')"); await pg.wait_for_timeout(1500)
            r = await pg.evaluate("""async (hurry) => { const t0 = performance.now(); let tHurry = null, showing = null;
                const p = new Promise((res) => { const iv = setInterval(() => { if (window.SBState().phase !== 'animating' && performance.now() - t0 > 100) { clearInterval(iv); res(performance.now()); } }, 20); });
                document.getElementById('typeMove').value = 'exd5'; document.getElementById('typeForm').requestSubmit();
                if (hurry) { await new Promise(r => setTimeout(r, 300)); showing = window.SBR.isShowing(); tHurry = performance.now(); window.SBHurry(); }
                const t1 = await p; return { total: Math.round(t1 - t0), afterHurry: tHurry ? Math.round(t1 - tHurry) : null, showing }; }""", hurry)
            print('hurry' if hurry else 'normal', r)
            await pg.wait_for_function("window.SBState().phase === 'player'", timeout=20000)
        print('errors', errs[:3]); await b.close()
asyncio.run(main())
