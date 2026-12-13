exec(open('/tmp/f120.py').read().split('async def main')[0])
import time
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        cA, A, eA = await page_(b, 'PA111046'); await A.goto('http://localhost:8765/index.html?flat'); await A.wait_for_timeout(2500)
        await A.click('#friendBtn'); await A.wait_for_timeout(300); await A.check('input[name=fcolor][value=w]'); await A.click('#friendCreate'); await A.wait_for_timeout(1500)
        await A.wait_for_timeout(2500); sv = await A.input_value('#friendShareText'); print('dlg:', (await A.evaluate("document.querySelector('#friendDlg, dialog[open], .dialog:not([hidden])')?.innerText || 'none'"))[:300]); print('share:', sv[:120], '| toast:', await A.inner_text('#toast'), '| errs', eA); code = re.search(r'g=(\w{8})', sv).group(1); await A.click('#friendClose')
        cB, B, eB = await page_(b, 'PB111046'); await B.goto(f'http://localhost:8765/index.html?flat&g={code}'); await B.wait_for_timeout(3500); await B.click('#confirmYes'); await B.wait_for_timeout(2500)
        await A.click('#friendBtn'); await A.wait_for_timeout(1500); await A.click('#friendList button[data-act=open]'); await A.wait_for_timeout(2500)
        await B.evaluate("""() => { const L = window.SBLadder, orig = L.friendCall; window.__gets = 0; L.friendCall = async (body) => { if (body.action === 'get') window.__gets++; return orig(body); }; }""")
        hist = "() => (window.__spellbound && window.__spellbound.game ? window.__spellbound.game.sanHistory.length : document.querySelectorAll('#moveList li, #moves .mv').length)"
        print('B status before:', await st(B), '| A status before:', await st(A))
        await A.fill('#typeMove', 'e4'); await A.press('#typeMove', 'Enter'); t0 = time.time()
        seen = None
        for i in range(60):
            await B.wait_for_timeout(500)
            if 'your move' in (await st(B)).lower(): seen = round(time.time() - t0, 1); break
        print('B saw e4 after', seen, 's | gets', await B.evaluate("window.__gets"))
        await B.evaluate("window.__gets = 0"); await B.wait_for_timeout(20000)
        print('B on its own turn, gets in 20 s:', await B.evaluate("window.__gets"), '(expect 0)')
        await play(B, 'e5'); await A.evaluate("""() => { const L = window.SBLadder, orig = L.friendCall; window.__gets = 0; L.friendCall = async (body) => { if (body.action === 'get') window.__gets++; return orig(body); }; }""")
        await A.wait_for_timeout(20000)
        print('A status:', await st(A), '| A gets in 20 s while waiting:', await A.evaluate("window.__gets"), '(expect about 1 then stop)')
        print('errors', eA, eB)
        await b.close()
asyncio.run(main())
