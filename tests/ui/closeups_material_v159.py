import asyncio, re, json
from playwright.async_api import async_playwright
from PIL import Image, ImageChops, ImageStat
def idx(sq): f = 'abcdefgh'.index(sq[0]); r = int(sq[1]); return (8 - r) * 8 + f
async def run(b, closeups):
    ctx = await b.new_context(viewport={'width': 1500, 'height': 926})
    await ctx.route(re.compile(r'.*(supabase\.co|goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    await ctx.add_init_script("if(!sessionStorage.x){sessionStorage.x=1;localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:1, closeups:'%s'}))}" % closeups)
    pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto('http://localhost:8765/index.html?debug3d&polish=1'); await pg.wait_for_timeout(8000)
    sel = await pg.input_value('#closeSel')
    board = ['' for _ in range(64)]; board[idx('e4')] = 'R'; board[idx('e7')] = 'q'; board[idx('a1')] = 'K'; board[idx('h8')] = 'k'
    await pg.evaluate("b => { SBR.setPosition(b.map(x => x || null)); SBR.setSpeed(1); }", board); await pg.wait_for_timeout(1500)
    clip = {'x': 16, 'y': 64, 'width': 1076, 'height': 796}
    await pg.screenshot(path=f'/tmp/q159/{closeups}_0.png', clip=clip)
    await pg.evaluate(f"void SBR.animateMove({{ from: {idx('e4')}, to: {idx('e7')}, piece: 'R', captured: 'q', flags: 'c' }})")
    await pg.wait_for_timeout(1300); await pg.screenshot(path=f'/tmp/q159/{closeups}_1.png', clip=clip)
    a = Image.open(f'/tmp/q159/{closeups}_0.png').convert('L'); c = Image.open(f'/tmp/q159/{closeups}_1.png').convert('L')
    d = ImageChops.difference(a, c); changed = sum(1 for v in d.getdata() if v > 25) / (a.width * a.height)
    # material count: white up a queen-for-nothing position via the real game
    await pg.evaluate("window.__spellbound.loadFen('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', 'w')"); await pg.wait_for_timeout(800)
    trays = await pg.evaluate("[document.getElementById('trayTop').innerHTML.match(/mat-lead[^>]*>([^<]*)/)?.[1] || '', document.getElementById('trayBottom').innerHTML.match(/mat-lead[^>]*>([^<]*)/)?.[1] || '']")
    print(f'closeups={closeups} select={sel} | screen changed during capture: {changed:.0%} | trays top/bottom: {trays} | errors: {errs[:2]}')
    await ctx.close()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        await run(b, 'on'); await run(b, 'off'); await b.close()
asyncio.run(main())
