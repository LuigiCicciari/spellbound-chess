"""v1.13.4: polish from the closed-test QA report (Fiverr report 25061).
M-01 The rune shop (and Quests) open at the top every time, also after being scrolled and reopened.
M-02 "Finish a game" quest: the rule is unchanged (5 moves each, so a one-move resign earns nothing), the quest says so,
     and a too-short game says why it didn't count.
S-01 Counted quests show their rune reward too.  S-02 Space between the two notification switches.
S-03 An unsolved puzzle shows the time spent, labelled apart from a solve time.
S-04 Quests show both resets: midnight local for quests, 00:00 UTC (in local time) for the puzzle.
Saved progress: an existing rewards record is untouched by loading the page and opening the shop and quests.
Run with the site on 8765: python3 tests/ui/review_v1134.py [base url]"""
import asyncio, json, re, sys
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8765/index.html'
# 20 Jan 2027 (local noon): today's quests are "finish", "pawn" and "puzzle" for everyone (picked from the date)
FAKE_DAY = "const __off = new Date(2027, 0, 20, 12, 0, 0).getTime() - Date.now(), __D = Date;" \
           "class __FD extends __D { constructor(...a) { if (a.length === 0) super(__D.now() + __off); else super(...a); } static now() { return __D.now() + __off; } }" \
           "window.Date = __FD;"
OLD_REWARDS = {  # a player's saved progress from before this release: runes, streak, embers, a style, quest progress, badges
    'runes': 137, 'earned': 612, 'streak': 4, 'best': 9, 'lastDay': '2027-01-19', 'shields': 1,
    'extra': {'own': ['stone-frost'], 'eq': {'stone': 'stone-frost', 't': 1}, 'b': {'first-win': '2026-12-01'},
              'q': {'day': '2027-01-20', 'p': {'pawn': 2}, 'done': [], 'chest': False}, 'qd': ['2026-12-02']}}
SNAP = "(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('spellbound.')) o[k] = localStorage.getItem(k); } return o; })()"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        async def fresh(device='Pixel 7', rewards=None, extra=''):
            d = dict(p.devices[device]); d.pop('default_browser_type', None)
            c = await b.new_context(**d)
            await c.route(re.compile(r'.*(supabase\.co|goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
            init = (FAKE_DAY + "if (!sessionStorage.x) { sessionStorage.x = 1;"
                    "localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp: true, level: 1, speed: 'fast', mode: 'casual', color: 'w', clock: 'off'}));"
                    "localStorage.setItem('spellbound.pzIntroSeen', '1');")
            if rewards: init += "localStorage.setItem('spellbound.rewards', " + json.dumps(json.dumps(rewards)) + ");"
            await c.add_init_script(init + "}" + extra)
            pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(BASE); await pg.wait_for_timeout(7000)
            return c, pg, errs
        async def tab(pg, name):
            await pg.evaluate("(n) => document.querySelector(`[data-tab='${n.toLowerCase()}']`).click()", name)
            await pg.wait_for_timeout(700)
        TOP = """(id) => { const ov = document.getElementById(id), d = ov.querySelector('.dialog'), dr = d.getBoundingClientRect();
            const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= dr.top - 1 && r.bottom <= dr.bottom + 1; };
            return { open: !ov.hidden, top: d.scrollTop, scrolls: d.scrollHeight > d.clientHeight + 4, focus: document.activeElement && document.activeElement.id,
                     title: vis(d.querySelector('.result-title')), note: vis(document.getElementById('shopNote')),
                     ember: vis(document.querySelector('#shop-ember .shop-item')), noteText: (document.getElementById('shopNote') || {}).textContent }; }"""

        # ---- M-01 the shop, on a tall and a small phone; reopened after scrolling down, three times
        for dev in ('Pixel 7', 'iPhone SE'):
            c, pg, errs = await fresh(dev, OLD_REWARDS)
            await tab(pg, 'Progress')
            rounds = []
            for i in range(3):
                await pg.evaluate("document.getElementById('twBuy').click()"); await pg.wait_for_timeout(600)
                rounds.append(await pg.evaluate(TOP, 'shopOverlay'))
                await pg.evaluate("document.querySelector('#shopOverlay .dialog').scrollTop = 99999"); await pg.wait_for_timeout(200)
                await pg.evaluate("document.getElementById('shopClose').click()"); await pg.wait_for_timeout(400)
            r0 = rounds[0]
            check(f'M-01 [{dev}] the shop list is long enough to scroll (so the test means something)', r0['scrolls'], r0)
            check(f'M-01 [{dev}] the shop opens at the top: title, "You have ✦ 137 runes" and the Ember saver in view',
                  all(r['open'] and r['top'] == 0 and r['title'] and r['note'] and r['ember'] and '137' in (r['noteText'] or '') for r in rounds), rounds)
            check(f'M-01 [{dev}] reopening after scrolling down opens at the top again (3 times), with Close focused for the keyboard',
                  all(r['top'] == 0 and r['focus'] == 'shopClose' for r in rounds), rounds)
            await pg.evaluate("document.getElementById('twQuests').click()"); await pg.wait_for_timeout(600)
            await pg.evaluate("document.querySelector('#questOverlay .dialog').scrollTop = 99999"); await pg.evaluate("document.getElementById('questClose').click()")
            await pg.evaluate("document.getElementById('twQuests').click()"); await pg.wait_for_timeout(600)
            qt = await pg.evaluate(TOP, 'questOverlay')
            check(f'M-01 [{dev}] Quests opens at the top too (same cause), after scrolling and reopening', qt['open'] and qt['top'] == 0 and qt['title'], qt)
            check(f'M-01 [{dev}] no page errors', not errs, errs[:2]); await c.close()

        # ---- S-01 and S-04 in the Quests window; saved progress unchanged by opening shop and quests
        c, pg, errs = await fresh('Pixel 7', OLD_REWARDS)
        before = await pg.evaluate(SNAP)
        await tab(pg, 'Progress')
        await pg.evaluate("document.getElementById('twQuests').click()"); await pg.wait_for_timeout(600)
        ql = await pg.evaluate("[...document.querySelectorAll('#questList li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim())")
        chest = await pg.evaluate("document.getElementById('questChest').textContent")
        print('quests', ql, '|', chest)
        check('M-02 the quest says what qualifies: "Finish a game against the stones (5+ moves each)"', any('Finish a game against the stones (5+ moves each)' in x for x in ql), ql)
        check('S-01 the pawn quest shows its reward like the others: "2/5 · 15 ✦"', any('pawns' in x and '2/5 · 15 ✦' in x for x in ql), ql)
        utc_local = await pg.evaluate("new Date(Date.UTC(2027, 0, 21)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })")
        check('S-04 both resets in one place: quests at midnight your time, the puzzle at 00:00 UTC shown in your time',
              'New quests at midnight your time (in ' in chest and '00:00 UTC' in chest and f'{utc_local} your time (in ' in chest, (chest, utc_local))
        await pg.evaluate("document.getElementById('questClose').click()")
        await pg.evaluate("document.getElementById('twBuy').click()"); await pg.wait_for_timeout(500); await pg.evaluate("document.getElementById('shopClose').click()")
        await pg.wait_for_timeout(1500)
        after = await pg.evaluate(SNAP)
        check('Saved progress: an existing rewards record (runes, streak, embers, style, quest progress, badges) is unchanged after load, Quests and Shop',
              json.loads(after['spellbound.rewards']) == json.loads(before['spellbound.rewards']) == OLD_REWARDS, (before.get('spellbound.rewards'), after.get('spellbound.rewards')))
        check('S-04 no page errors', not errs, errs[:2]); await c.close()

        # ---- M-02 a resign after one move: no quest, no runes, and the card says why
        async def resign_game(pad):
            c, pg, errs = await fresh('Pixel 7', OLD_REWARDS)
            await pg.evaluate("(pad) => window.__spellbound.loadFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'w', pad)", pad)
            await pg.wait_for_timeout(800)
            await pg.evaluate("(() => { const i = document.getElementById('typeMove'); i.value = 'e4'; document.getElementById('typeForm').requestSubmit(); })()")
            for _ in range(60):
                await pg.wait_for_timeout(250)
                if (await pg.evaluate('window.SBState()'))['phase'] == 'player': break
            await pg.evaluate("document.getElementById('resignBtn').click()"); await pg.wait_for_timeout(600)
            await pg.click('#confirmYes')
            for _ in range(40):
                await pg.wait_for_timeout(250)
                if await pg.evaluate("!document.getElementById('resultOverlay').hidden"): break
            await pg.wait_for_timeout(800)
            card = await pg.evaluate("(document.getElementById('rewardLine') || {}).innerText || document.getElementById('resultOverlay').innerText")
            rw = await pg.evaluate("JSON.parse(localStorage.getItem('spellbound.rewards'))")
            await c.close(); return card, rw, errs
        card, rw, errs = await resign_game(0)
        print('short resign card:', card.replace('\n', ' | '))
        q = rw['extra']['q']
        check('M-02 a resign after one move does not complete the quest and earns no quest runes (rule unchanged)',
              'finish' not in q['done'] and rw['runes'] == OLD_REWARDS['runes'], (q, rw['runes']))
        check('M-02 ...and the result card says why: "Too short to count: a game earns runes and quests after 5 moves each."',
              'Too short to count' in card and '5 moves each' in card, card)
        check('M-02 short game: no page errors', not errs, errs[:2])
        # ---- M-02 a resign after 5+ moves each still completes it (+15 quest, plus the usual game runes)
        card, rw, errs = await resign_game(10)
        print('long resign card:', card.replace('\n', ' | '))
        q = rw['extra']['q']
        check('M-02 a resign after 5+ moves each completes the quest once: +15 ✦ for the quest, no "too short" note',
              q['done'] == ['finish'] and re.search(r'📜 Finish a game against the stones \(5\+ moves each\) \+15', card) and 'Too short' not in card and rw['runes'] - OLD_REWARDS['runes'] >= 15, (q, rw['runes'], card))
        check('M-02 the day streak carries on from saved progress (4 → 5), so existing streaks are untouched', rw['streak'] == 5 and '5-day streak' in card, (rw['streak'], card))
        check('M-02 long game: no page errors', not errs, errs[:2])

        # ---- S-02 spacing between the two notification switches
        c, pg, errs = await fresh('Pixel 7', None, "window.__pushOn = 1;")
        gap = await pg.evaluate("""(() => { const w = document.createElement('div'); w.className = 'ph-push'; w.innerHTML = '<div class="ph-setting-row ph-sub" id="a"><span>A</span><button class="btn">On</button></div><div class="ph-setting-row ph-sub" id="b"><span>B</span><button class="btn">On</button></div>';
            document.body.appendChild(w); const a = document.getElementById('a').getBoundingClientRect(), b = document.getElementById('b').getBoundingClientRect(); w.remove(); return b.top - a.bottom; })()""")
        check('S-02 the "Your move & challenges" and "Streak reminder" rows have 10 px between them (they touched)', gap >= 9.5, gap)
        await c.close()

        # ---- S-03 an unsolved puzzle shows the time spent, labelled apart from a solve time
        c, pg, errs = await fresh('Pixel 7')
        await pg.evaluate("document.getElementById('puzzleBtn').click()"); await pg.wait_for_timeout(6000)
        for _ in range(20):
            if await pg.evaluate("!!document.getElementById('puzzleGiveUp') && !document.getElementById('puzzleGiveUp').closest('[hidden]')"): break
            await pg.wait_for_timeout(500)
        await pg.wait_for_timeout(2500)
        await pg.evaluate("document.getElementById('puzzleGiveUp').click()"); await pg.wait_for_timeout(600)
        await pg.click('#confirmYes')
        for _ in range(60):
            await pg.wait_for_timeout(500)
            if await pg.evaluate("!document.getElementById('puzzleOverlay').hidden"): break
        stats = await pg.evaluate("[...document.querySelectorAll('#puzzleStats > div')].map((d) => [d.querySelector('b').textContent, d.querySelector('span').textContent])")
        print('unsolved puzzle stats', stats)
        t = stats[0] if stats else ['', '']
        check('S-03 not solved: the time spent shows (not a dash), labelled "TIME SPENT · NOT SOLVED"',
              re.match(r'^\d+:\d\d(\.\d)?$|^\d+(\.\d)?s$', t[0]) is not None and t[1] == 'TIME SPENT · NOT SOLVED', stats)
        check('S-03 no page errors', not errs, errs[:2]); await c.close()
        await b.close()
    print(f'\n{sum(RES)}/{len(RES)} passed')
    sys.exit(0 if all(RES) else 1)

asyncio.run(main())
