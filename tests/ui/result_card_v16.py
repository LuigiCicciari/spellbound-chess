import asyncio, re, sys, json
from playwright.async_api import async_playwright
TAG = sys.argv[1] if len(sys.argv) > 1 else 'before'
async def run(b, w, h, mobile, name):
    ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile)
    await ctx.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
    await ctx.route(re.compile(r'.*supabase\.co/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    prof = {'player_id': '11111111-2222-3333-4444-555555555555', 'secret': 'x' * 40, 'handle': 'Nicola', 'start': 800}
    rw = {'runes': 340, 'earned': 340, 'streak': 3, 'best': 3, 'lastDay': None, 'shields': 1, 'extra': {}}
    await ctx.add_init_script("if(!sessionStorage.x){sessionStorage.x=1;localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:3, mode:'rated', speed:'fast'}));localStorage.setItem('spellbound.profile', %s);localStorage.setItem('spellbound.rewards', %s);localStorage.setItem('spellbound.pzIntroSeen','1')}" % (json.dumps(json.dumps(prof)), json.dumps(json.dumps(rw))))
    pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto('http://localhost:8765/index.html?flat'); await pg.wait_for_timeout(3500)
    await pg.evaluate("document.getElementById('resultOverlay').hidden=true; document.querySelectorAll('.welcome-card').forEach(e=>e.remove())")
    await pg.evaluate("window.__spellbound.loadFen('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'w', 20)"); await pg.wait_for_timeout(600)
    await pg.evaluate("document.getElementById('typeMove').value='Qxf7#'; document.getElementById('typeForm').requestSubmit()"); await pg.wait_for_timeout(5000)
    await pg.screenshot(path=f'/tmp/v16/{TAG}_{name}.png')
    print(name, 'errors', errs[:2])
    await ctx.close()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        await run(b, 1366, 800, False, 'desk'); await run(b, 390, 844, True, 'phone')
        await b.close()
asyncio.run(main())
