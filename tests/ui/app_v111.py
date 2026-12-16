"""v1.11.0 "feels like an app": offline play, the home-screen tip, vibration, and nothing changed for the Tableau embed.
Serve the repo on 8765 and tests/ui/embed_parent.html's folder (/tmp/v16) on 8766 first."""
import asyncio, re, json
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
MATE = "window.__spellbound.loadFen('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'w', 20)"

async def ctx_for(b, dev, extra='', games=None):
    d = dict(dev); d.pop('default_browser_type', None)
    c = await b.new_context(**d)
    await c.route(re.compile(r'.*(goatcounter|gc\.zgo|supabase).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    js = "if(!localStorage.getItem('spellbound.settings')){localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:1, speed:'fast', mode:'casual'}));"
    if games is not None: js += f"localStorage.setItem('spellbound.gamesDone', '{games}');"
    js += "}" + extra
    await c.add_init_script(js)
    return c

async def page(c, url='http://localhost:8765/index.html'):
    pg = await c.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(url); await pg.wait_for_timeout(7000)
    return pg

async def typed(pg, san):
    await pg.evaluate("(s) => { document.getElementById('typeMove').value = s; document.getElementById('typeForm').requestSubmit(); }", san)

async def win(pg):
    await pg.evaluate(MATE); await pg.wait_for_timeout(800); await typed(pg, 'Qxf7#')
    await pg.wait_for_function("!document.getElementById('resultOverlay').hidden", timeout=15000); await pg.wait_for_timeout(1200)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        iph, pix = p.devices['iPhone 13'], p.devices['Pixel 7']

        # 1 offline: the helper saves the game's files; with no connection the game still opens and plays levels 1-3
        c = await ctx_for(b, pix); pg = await page(c)
        await pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=15000)
        await pg.wait_for_timeout(6000)                       # the warm-up copies the files loaded before the helper ran
        kept = await pg.evaluate("""(async () => { const ks = await caches.keys(); const c = await caches.open(ks.find((k) => k.startsWith('spellbound-')));
            const urls = (await c.keys()).map((r) => r.url); return { keys: ks, n: urls.length,
              has: ['index.html', 'main.js?v=', 'render3d.js?v=', 'three.module.min.js', 'engine.worker.js?v=', 'rules.js?v=1.5.8', 'engine.js?v=1.5.8', 'style.css?v=', 'phone.js?v='].filter((s) => urls.some((u) => u.includes(s))),
              check: urls.some((u) => u.includes('check=')) }; })()""")
        check('1 the game\'s files are saved on the phone (page, scripts, 3D, level 1-3 engine)', len(kept['has']) == 9 and not kept['check'], kept)
        await c.set_offline(True); await pg.wait_for_timeout(500)
        t = await pg.evaluate("document.getElementById('toast').textContent")
        check('2 losing the connection says what still works', "You're offline" in t and 'levels 1–3' in t, t)
        await pg.reload(); await pg.wait_for_timeout(8000)
        ok = await pg.evaluate("[document.title, !!document.querySelector('.board-wrap canvas'), document.documentElement.classList.contains('phone-ui')]")
        check('3 offline, the game opens (3D board, phone layout)', 'Spellbound' in ok[0] and ok[1] and ok[2], ok)
        await typed(pg, 'e4')
        try: await pg.wait_for_function("window.SBState().moves >= 2 && window.SBState().phase === 'player'", timeout=30000); played = True
        except Exception: played = False
        check('4 offline, a level 1 game plays (the stones answer)', played, await pg.evaluate("window.SBState()"))
        await c.set_offline(False); await pg.wait_for_timeout(600)
        t = await pg.evaluate("document.getElementById('toast').textContent")
        check('5 back online is said', 'Back online' in t, t)
        check('5b no page errors', not pg.errs, pg.errs[:3])
        await c.close()

        # 2 the Tableau-style embed: no offline helper, nothing new
        c = await ctx_for(b, {'viewport': {'width': 1200, 'height': 900}}); pg = await c.new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8766/parent.html'); await pg.wait_for_timeout(10000)
        fr = pg.frames[1]
        e = await fr.evaluate("(async () => [!!document.querySelector('.board-wrap canvas'), (await navigator.serviceWorker.getRegistrations()).length, !!navigator.serviceWorker.controller, document.getElementById('installBar').hidden])()")
        check('6 embed: the game loads, no offline helper registered, no install tip', e == [True, 0, False, True] and not errs, (e, errs[:2]))
        await c.close()

        # 3 the home-screen tip on an iPhone: after the third finished game, with the Share instructions; Not now waits
        c = await ctx_for(b, iph, games=2); pg = await page(c)
        await win(pg)
        before = await pg.evaluate("document.getElementById('installBar').hidden")
        await pg.evaluate("document.getElementById('resultOverlay').hidden = true"); await pg.wait_for_timeout(2000)
        tip = await pg.evaluate("(() => { const b = document.getElementById('installBar'); return { shown: !b.hidden, text: b.innerText.replace(/\\s+/g, ' '), add: !document.getElementById('installBtn').hidden, tabsTop: document.getElementById('phTabs').getBoundingClientRect().top, bottom: b.getBoundingClientRect().bottom, top: b.getBoundingClientRect().top }; })()")
        await pg.screenshot(path='/tmp/v111_tip_iphone.png')
        check('7 iPhone: no tip during the result card; after it, "Add Spellbound to your home screen" with the Share steps, above the tabs',
              before and tip['shown'] and 'Add to Home Screen' in tip['text'] and not tip['add'] and tip['bottom'] <= tip['tabsTop'] and tip['top'] < 200, (before, tip))
        await pg.click('#installLater'); await pg.wait_for_timeout(300)
        later = await pg.evaluate("[document.getElementById('installBar').hidden, JSON.parse(localStorage.getItem('spellbound.installTip')).later > 0]")
        await pg.evaluate("document.getElementById('againBtn').click()"); await pg.wait_for_timeout(2500)
        await win(pg); await pg.evaluate("document.getElementById('resultOverlay').hidden = true"); await pg.wait_for_timeout(2000)
        again = await pg.evaluate("document.getElementById('installBar').hidden")
        check('8 Not now hides it, and it stays away after the next game', later == [True, True] and again, (later, again))
        await c.close()

        # 4 Android: the browser's own install offer behind our Add button; vibration on moves, with its own switch
        fake = """window.__buzz = []; navigator.vibrate = (p) => { window.__buzz.push(p); return true; };
          window.__prompted = 0; setTimeout(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => { window.__prompted++; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); }, 1500);"""
        c = await ctx_for(b, pix, extra=fake, games=2); pg = await page(c)
        await typed(pg, 'e4'); await pg.wait_for_function("window.SBState().moves >= 2", timeout=30000); await pg.wait_for_timeout(800)
        bz = await pg.evaluate("window.__buzz.length")
        check('9 Android: moves give a small buzz', bz >= 2, bz)
        await pg.click('#phSettingsBtn'); await pg.wait_for_timeout(600)
        row = await pg.evaluate("(() => { const b = document.getElementById('phHaptics'); return b ? [b.textContent, Math.round(b.getBoundingClientRect().height)] : null; })()")
        await pg.click('#phHaptics'); await pg.wait_for_timeout(200)
        await pg.click('#ph-settings .ph-close'); await pg.wait_for_timeout(300)
        n0 = await pg.evaluate("window.__buzz.length")
        await typed(pg, 'd4'); await pg.wait_for_function("window.SBState().moves >= 4", timeout=30000); await pg.wait_for_timeout(800)
        n1 = await pg.evaluate("[window.__buzz.length, localStorage.getItem('spellbound.haptics')]")
        check('10 Settings has Vibration On/Off (44 px); Off stops the buzz and is remembered', row and row[0] == 'On' and row[1] >= 44 and n1 == [n0, 'off'], (row, n0, n1))
        await pg.evaluate("document.getElementById('resignBtn').click()"); await pg.wait_for_timeout(500)
        if await pg.is_visible('#confirmYes'): await pg.click('#confirmYes')
        await pg.wait_for_function("!document.getElementById('resultOverlay').hidden", timeout=15000); await pg.wait_for_timeout(800)
        await pg.evaluate("document.getElementById('resultOverlay').hidden = true"); await pg.wait_for_timeout(2000)
        tip = await pg.evaluate("[!document.getElementById('installBar').hidden, !document.getElementById('installBtn').hidden]")
        await pg.click('#installBtn'); await pg.wait_for_timeout(500)
        after = await pg.evaluate("[window.__prompted, document.getElementById('installBar').hidden, JSON.parse(localStorage.getItem('spellbound.installTip')).done]")
        await pg.screenshot(path='/tmp/v111_after_android.png')
        check('11 Android: the tip has an Add button that opens the browser\'s install; accepted, it never shows again', tip == [True, True] and after == [1, True, True], (tip, after))
        check('12 no page errors', not pg.errs, pg.errs[:3])
        await c.close()

        # 5 an iPhone browser that can't vibrate: no Vibration row
        c = await ctx_for(b, iph, extra="delete Navigator.prototype.vibrate;"); pg = await page(c)
        await pg.click('#phSettingsBtn'); await pg.wait_for_timeout(500)
        check('13 where the phone can\'t vibrate, Settings has no Vibration switch', not await pg.evaluate("!!document.getElementById('phHaptics')"))
        await c.close()
        await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
