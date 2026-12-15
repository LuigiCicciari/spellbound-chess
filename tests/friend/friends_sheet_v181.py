"""v1.8.1: Friends slides up like the other tabs on a phone; "Your friends" with head-to-head scores and Challenge.
Run with /tmp/runs150r.sh (friend server on 8799, DB from $DB)."""
import asyncio, json, urllib.request, uuid, re, os
OLD = os.environ.get("FRIEND_SRC", "").find("spellbound-chess") >= 0   # an older friend server: no people/challenge, 30-day list
from playwright.async_api import async_playwright

GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
RES = []
def check(name, ok, info=''):
    RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  {info}'))
def sql(q):
    r = urllib.request.Request('http://localhost:8799/test/sql', data=q.encode(), method='POST')
    with urllib.request.urlopen(r) as resp: return resp.read().decode().strip()
def fwd(route):
    req = route.request
    r = urllib.request.Request('http://localhost:8799/', data=(req.post_data or '{}').encode(), headers={'apikey': req.headers.get('apikey', ''), 'Content-Type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(r) as resp: st, body = resp.status, resp.read()
    except urllib.error.HTTPError as e: st, body = e.code, e.read()
    return route.fulfill(status=st, content_type='application/json', body=body, headers={'Access-Control-Allow-Origin': '*'})

async def page_(b, handle, dev=None, viewport=(1500, 926)):
    kw = dict(dev) if dev else {'viewport': {'width': viewport[0], 'height': viewport[1]}}
    kw.pop('default_browser_type', None)
    c = await b.new_context(**kw)
    pid = str(uuid.uuid4()); sec = uuid.uuid4().hex + uuid.uuid4().hex[:16]
    prof = json.dumps(json.dumps({'player_id': pid, 'handle': handle, 'secret': sec, 'start': 800}))
    await c.add_init_script("if(!localStorage.getItem('spellbound.settings')){localStorage.setItem('spellbound.pzIntroSeen','1');"
                            "localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:1, speed:'fast'}));"
                            f"localStorage.setItem('spellbound.profile', {prof});localStorage.setItem('spellbound.friendSeen','true');}}")
    pg = await c.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.route(re.compile(r'.*/functions/v1/friend$'), fwd)
    await pg.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
    await pg.route(re.compile(r'.*supabase\.co/rest/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    pg.pid = pid
    return c, pg

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        iph = p.devices['iPhone 13']
        T = uuid.uuid4().hex[:4]; NA, NB = 'Ann' + T, 'Bo' + T

        # set up: Ann (on a phone) and Bo (desktop) play friend games; three finished in the last 30 days
        cA, A = await page_(b, NA, iph)
        await A.goto('http://localhost:8765/index.html'); await A.wait_for_timeout(7000)
        # 1 the Friends tab opens a sheet over the live board (no pop-up window)
        await A.click('#phTabs [data-tab=friends]'); await A.wait_for_timeout(800)
        s = await A.evaluate("""(() => ({ sheet: document.getElementById('ph-friends').classList.contains('open'),
            overlayShown: getComputedStyle(document.getElementById('friendOverlay')).display !== 'none',
            tabOn: document.querySelector('#phTabs [data-tab=friends]').classList.contains('on'),
            create: !!document.querySelector('#ph-friends #friendCreate'), canvas: !!document.querySelector('.board-wrap canvas') }))()""")
        check('1 Friends tab: a sheet slides up (no pop-up), the tab is marked, the board stays', s['sheet'] and not s['overlayShown'] and s['tabOn'] and s['create'] and s['canvas'], s)
        await A.screenshot(path='/tmp/v181_sheet_empty.png')
        await A.check('#ph-friends input[name=fcolor][value=w]'); await A.click('#ph-friends #friendCreate'); await A.wait_for_timeout(2500)
        link = await A.input_value('#friendShareText'); code = re.search(r'g=([A-Za-z0-9]+)', link).group(1)
        check('1b creating a challenge shows the link inside the sheet', await A.is_visible('#ph-friends #friendShareText'), link[:60])
        cB, B = await page_(b, NB)
        await B.goto(f'http://localhost:8765/index.html?flat&g={code}'); await B.wait_for_timeout(3500)
        if await B.is_visible('#confirmYes'): await B.click('#confirmYes')
        await B.wait_for_timeout(2500)
        gid = sql(f"select id from friend_games where code = '{code}'")
        # finish it (Ann wins), and add two older finished games: a draw and a Bo win
        sql(f"update friend_games set status='over', result='1-0', termination='resign', ended_at=now() - interval '1 hour', moves=array['e2e4','e7e5'] where id='{gid}'")
        for res, days in (("'1/2-1/2'", 3), ("'0-1'", 5)):
            sql(f"insert into friend_games (code, creator_id, white_id, black_id, status, result, termination, moves, started_at, ended_at) "
                f"select substr(md5(random()::text),1,8), creator_id, white_id, black_id, 'over', {res}, 'resign', array['e2e4','e7e5'], now() - interval '{days} days', now() - interval '{days} days' from friend_games where id='{gid}'")
        # an old game, 40 days ago, does not count
        sql(f"insert into friend_games (code, creator_id, white_id, black_id, status, result, termination, moves, started_at, ended_at) "
            f"select substr(md5(random()::text),1,8), creator_id, white_id, black_id, 'over', '1-0', 'resign', array['e2e4'], now() - interval '40 days', now() - interval '40 days' from friend_games where id='{gid}'")

        # 2 Your friends: Bo with Ann's head-to-head (1 win, 1 loss, 1 draw), and Challenge
        await A.click('#phTabs [data-tab=play]'); await A.wait_for_timeout(400)
        await A.click('#phTabs [data-tab=friends]'); await A.wait_for_timeout(2500)
        row = await A.evaluate("""(() => { const r = document.querySelector('#friendPeople .fp-row'); if (!r) return null;
            const b = r.querySelector('button'); const bb = b.getBoundingClientRect();
            return { text: r.innerText.replace(/\\s+/g, ' '), btn: b.textContent, act: b.dataset.act, h: Math.round(bb.height), n: document.querySelectorAll('#friendPeople .fp-row').length }; })()""")
        await A.screenshot(path='/tmp/v181_sheet_friends.png')
        want = 'You: 1 win · 1 loss · 1 draw' if OLD else 'You: 2 wins · 1 loss · 1 draw'
        check('2 Your friends: one row for Bo, ' + ('last 30 days (older server)' if OLD else 'all-time score from the server'), row and row['n'] == 1 and NB in row['text'] and want in row['text'], row)
        check('2b no game going: the button is Challenge, 44 px tall', row and row['act'] == 'challenge' and row['btn'] == 'Challenge' and row['h'] >= 44, row)

        # 3 Challenge: a new game starts at once (no link needed), colours swapped, and the sheet gives way to the board
        await A.click('#friendPeople button[data-act=challenge]'); await A.wait_for_timeout(500)
        picks = await A.evaluate("[...document.querySelectorAll('#friendPeople .fp-pick button')].map((b) => b.textContent)")
        check('2c Challenge shows the colour choice' + (' (older server: colours swapped)' if OLD else ' (White, Black, Random)'), picks == (['Start (colours swapped)'] if OLD else ['White', 'Black', 'Random']), picks)
        await A.click('#friendPeople .fp-pick button' + ('' if OLD else '[data-color=w]')); await A.wait_for_timeout(3500)
        ann = sql(f"select white_id from friend_games where id='{gid}'")     # Ann was White in the first game
        g = sql(f"select status || '|' || (white_id = '{ann}')::text from friend_games where created_at > now() - interval '1 minute' and status = 'active' and (white_id = '{ann}' or black_id = '{ann}') order by created_at desc limit 1")
        st = await A.evaluate("window.SBState()")
        check('3 Challenge starts a game at once, ' + ('colours swapped (Bo White)' if OLD else 'Ann White as chosen') + ', Ann is in it', g == ('active|false' if OLD else 'active|true') and st['friend'], (g, st.get('friend')))
        shared = await A.evaluate("[document.getElementById('ph-friends').classList.contains('open'), !document.getElementById('friendShare').hidden]")
        inview = await A.evaluate("(() => { const r = document.getElementById('friendShareText').getBoundingClientRect(), t = document.getElementById('phTabs').getBoundingClientRect(); return r.top >= 0 && r.bottom <= t.top + 1; })()")
        check('3b the sheet shows how to let Bo know (share), scrolled into view', shared == [True, True] and inview, (shared, inview))
        await A.screenshot(path='/tmp/v181_challenge_share.png')
        # 4 closing the sheet goes back to the board; the friend window is closed too
        await A.click('#ph-friends .ph-close'); await A.wait_for_timeout(500)
        cl = await A.evaluate("[document.getElementById('ph-friends').classList.contains('open'), document.getElementById('friendOverlay').hidden, document.querySelector('#phTabs [data-tab=play]').classList.contains('on')]")
        check('4 closing the sheet: back to the board, friend window closed, Play tab marked', cl == [False, True, True], cl)
        # 5 Bo sees the new game in his list (desktop window, unchanged), with his move
        await B.evaluate("document.getElementById('resultOverlay').hidden = true")    # Bo's card for the game ended above
        await B.click('#friendBtn'); await B.wait_for_timeout(2500)
        bl = await B.evaluate("""(() => ({ win: !document.getElementById('friendOverlay').hidden, row: (document.querySelector('#friendPeople .fp-row') || {}).innerText || '' }))()""")
        w5 = ('Your move', 'Play') if OLD else (f"{NA}'s move", 'Open')
        check(f'5 desktop: the friend window still opens; Bo sees Ann, "{w5[0].replace(NA, "Ann")}" and {w5[1]}', bl['win'] and NA in bl['row'] and w5[0] in bl['row'] and w5[1] in bl['row'], bl)
        await B.screenshot(path='/tmp/v181_desktop.png')
        # 6 Ann: the row now shows the game going, with Open (it is Bo's move)
        await A.click('#phTabs [data-tab=friends]'); await A.wait_for_timeout(2500)
        r6 = await A.evaluate("(() => { const r = document.querySelector('#friendPeople .fp-row'); return r ? [r.innerText.replace(/\\s+/g, ' '), r.querySelector('button').dataset.act] : null; })()")
        want6 = (f"{NB}'s move", 'open') if OLD else ('Your move', 'open')
        check("6 Ann's row: the new game, " + want6[0].replace(NB, 'Bo') + ', ' + ('Open' if OLD else 'Play'), r6 and want6[0] in r6[0] and r6[1] == want6[1], r6)
        # 7 switching from Friends to Progress swaps sheets and closes the friend window
        await A.click('#phTabs [data-tab=progress]'); await A.wait_for_timeout(500)
        sw = await A.evaluate("[document.getElementById('ph-progress').classList.contains('open'), document.getElementById('ph-friends').classList.contains('open'), document.getElementById('friendOverlay').hidden]")
        check('7 Friends → Progress: one sheet open, friend window closed', sw == [True, False, True], sw)
        check('8 no page errors', not A.errs and not B.errs, (A.errs[:2], B.errs[:2]))
        await cA.close(); await cB.close(); await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
