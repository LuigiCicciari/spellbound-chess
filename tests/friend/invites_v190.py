"""v1.9.0 in the browser: invite box, sharing a win, arriving with ?i=CODE, recording the invite, the reward news,
and a friend link counting as an invite. Run with /tmp/runs150r.sh (friend server and database calls on 8799).
OLD=1 runs against a database without the invite functions: everything invite-related stays hidden, no errors."""
import asyncio, json, urllib.request, uuid, re, os
from playwright.async_api import async_playwright
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
OLD = os.environ.get('OLD') == '1'
RES = []
def check(n, ok, info=''): RES.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  {info}'))
def sql(q):
    with urllib.request.urlopen(urllib.request.Request('http://localhost:8799/test/sql', data=q.encode(), method='POST')) as r: return r.read().decode().strip()
def post(url, route):
    req = route.request
    r = urllib.request.Request(url, data=(req.post_data or '{}').encode(), headers={'apikey': req.headers.get('apikey', ''), 'Content-Type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(r) as resp: st, body = resp.status, resp.read()
    except urllib.error.HTTPError as e: st, body = e.code, e.read()
    if OLD and st == 400 and b'does not exist' in body: st = 404              # what Supabase answers for a missing function
    return route.fulfill(status=st, content_type='application/json', body=body, headers={'Access-Control-Allow-Origin': '*'})
COPY = "window.__copied = []; try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copied.push(t); return Promise.resolve(); } } }); } catch (e) {}"

async def page_(b, dev=None, profile=None, first=False):
    kw = dict(dev) if dev else {'viewport': {'width': 1400, 'height': 900}}
    kw.pop('default_browser_type', None)
    c = await b.new_context(**kw)
    js = COPY
    if not first: js += "if(!localStorage.getItem('spellbound.settings')){localStorage.setItem('spellbound.settings', JSON.stringify({seenHelp:true, level:1, speed:'fast', mode:'casual'}));localStorage.setItem('spellbound.pzIntroSeen','1');localStorage.setItem('spellbound.friendSeen','true');}"
    if profile: js += f"if(!localStorage.getItem('spellbound.profile'))localStorage.setItem('spellbound.profile', {json.dumps(json.dumps(profile))});"
    await c.add_init_script(js)
    pg = await c.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.route(re.compile(r'.*supabase\.co/.*'), lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    await pg.route(re.compile(r'.*(goatcounter|gc\.zgo|fonts\.g).*'), lambda r: r.fulfill(status=200, body=''))
    await pg.route(re.compile(r'.*/functions/v1/friend$'), lambda r: post('http://localhost:8799/', r))
    await pg.route(re.compile(r'.*/rest/v1/rpc/(invite_\w+|rewards_sync|handle_available)$'), lambda r: post('http://localhost:8799/rpc/' + r.request.url.split('/rpc/')[1], r))
    return c, pg

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        T = uuid.uuid4().hex[:4]
        ann = {'player_id': str(uuid.uuid4()), 'secret': uuid.uuid4().hex + uuid.uuid4().hex[:16], 'handle': 'Ann' + T, 'start': 800}
        sql(f"select public.puzzle_player('{ann['player_id']}', '{ann['secret']}', '{ann['handle']}', 800)")
        sql(f"update public.players set created_at = now() - interval '30 days' where player_id = '{ann['player_id']}'")

        # 1 Ann (phone) opens Friends: the invite box; Share copies a link with her code
        cA, A = await page_(b, p.devices['iPhone 13'], ann)
        await A.goto('http://localhost:8765/index.html'); await A.wait_for_timeout(7000)
        await A.click('#phTabs [data-tab=friends]'); await A.wait_for_timeout(2500)
        box = await A.evaluate("(() => { const b = document.getElementById('inviteBox'); return { shown: !b.hidden && b.offsetParent !== null, text: b.innerText.replace(/\\s+/g, ' ') }; })()")
        await A.screenshot(path='/tmp/v190_invite_box.png')
        if OLD:
            check('OLD 1 older database: no invite box', not box['shown'], box)
        else:
            check('1 Friends shows "Invite a friend… you both get 100 runes"', box['shown'] and 'you both get 100 runes' in box['text'], box)
            await A.click('#inviteShareBtn'); await A.wait_for_timeout(1500)
            copied = await A.evaluate('window.__copied')
            m = re.search(r'\?i=([A-Za-z0-9]{8})', copied[-1] if copied else '')
            check('1b Share copies the message with an invite link (?i=CODE)', bool(m) and 'Spellbound Chess' in copied[-1], copied)
            code = m.group(1) if m else 'XXXXXXXX'

        # 2 a win: Share on the result card (phone: in the row under the main buttons)
        await A.click('#ph-friends .ph-close'); await A.wait_for_timeout(400)
        await A.evaluate("window.__spellbound.loadFen('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'w', 20)"); await A.wait_for_timeout(800)
        await A.evaluate("document.getElementById('typeMove').value='Qxf7#'; document.getElementById('typeForm').requestSubmit()")
        await A.wait_for_function("!document.getElementById('resultOverlay').hidden", timeout=15000); await A.wait_for_timeout(1500)
        sh = await A.evaluate("(() => { const b = document.getElementById('shareWinBtn'); return [!b.hidden, !!b.closest('.ph-ra-more'), Math.round(b.getBoundingClientRect().height)]; })()")
        await A.screenshot(path='/tmp/v190_win_share.png')
        check('2 a win shows ⚔️ Share in the row under the main buttons, 44 px tall', sh[0] and sh[1] and sh[2] >= 44, sh)
        await A.click('#shareWinBtn'); await A.wait_for_timeout(1200)
        copied = await A.evaluate('window.__copied')
        want = (lambda t: 'I beat Level 1, Apprentice' in t and ('?i=' not in t if OLD else f'?i={code}' in t))
        check('2b the shared win names the level' + (' (older database: plain link)' if OLD else ' and carries the invite link'), copied and want(copied[-1]), copied[-1:] if copied else copied)

        if not OLD:
            # 3 a new visitor arrives with ?i=CODE (desktop, first visit): the welcome card says who invited them
            cC, C = await page_(b, first=True)
            await C.goto(f'http://localhost:8765/index.html?i={code}'); await C.wait_for_timeout(8000)
            w = await C.evaluate("(() => { const d = document.querySelector('#welcomeCard .wc-invite'); return [d ? d.textContent : '', location.search]; })()")
            check('3 the welcome card: "Ann invited you… you both get 100 runes"; the code leaves the address bar', ann['handle'] + ' invited you' in w[0] and '100 runes' in w[0] and w[1] == '', w)
            await C.screenshot(path='/tmp/v190_welcome_invite.png')
            # picks a name through "Play rated"
            await C.click('#welcomeCard .wc-rated'); await C.wait_for_timeout(600)
            cy = 'Cy' + T
            await C.fill('#nameInput', cy); await C.wait_for_timeout(900)
            await C.evaluate("document.getElementById('nameForm').requestSubmit()"); await C.wait_for_timeout(3000)
            row = sql(f"select i.via || '|' || (i.inviter_id = '{ann['player_id']}')::text from public.invites i join public.players p on p.player_id = i.invitee_id where p.handle = '{cy}'")
            t = await C.evaluate("document.getElementById('toast').textContent")
            check('3b picking a name records the invite (by link, from Ann) and says so', row == 'link|true' and ann['handle'] in t and '100 runes' in t, (row, t))
            # Cy finishes a first counted game (saved straight into the database here; the trigger does the rest)
            cyid = sql(f"select player_id from public.players where handle = '{cy}'")
            sql(f"insert into public.games (player_id, handle, level, engine_elo, player_color, result, termination, ply_count, pgn) values ('{cyid}', '{cy}', 1, 400, 'w', 'W', 'checkmate', 30, '1. e4')")
            await C.reload(); await C.wait_for_timeout(9000)
            t = await C.evaluate("document.getElementById('toast').textContent")
            bal = await C.evaluate("(JSON.parse(localStorage.getItem('spellbound.rewards') || '{}').runes) || 0")
            check("4 Cy's page announces the reward and the balance includes the 100 runes", 'both got 100 runes' in t and bal >= 100, (t, bal))
            # Ann hears about it once, in Friends
            await A.evaluate("document.getElementById('resultOverlay').hidden = true"); await A.wait_for_timeout(300)
            await A.click('#phTabs [data-tab=friends]'); await A.wait_for_timeout(3000)
            t = await A.evaluate("document.getElementById('toast').textContent")
            note = await A.evaluate("document.getElementById('inviteNote').textContent")
            check('4b Ann: "Cy finished their first game. You both got 100 runes!", and the box counts it', cy in t and 'You both got 100 runes' in t and '1 joined · 1 played a first game' in note, (t, note))
            ar = sql(f"select runes from public.player_rewards where player_id = '{ann['player_id']}'")
            check("4c Ann's server balance has the 100 runes", int(ar or 0) >= 100, ar)
            await cC.close()

            # 5 a friend link from Ann, opened by a brand-new visitor, counts as Ann's invite
            await A.click('#ph-friends #friendCreate'); await A.wait_for_timeout(2500)
            link = await A.input_value('#friendShareText'); gcode = re.search(r'g=([A-Za-z0-9]+)', link).group(1)
            cD, D = await page_(b)
            await D.goto(f'http://localhost:8765/index.html?g={gcode}'); await D.wait_for_timeout(5000)
            if await D.is_visible('#confirmYes'): await D.click('#confirmYes')
            await D.wait_for_timeout(800)
            dee = 'Dee' + T
            if await D.is_visible('#nameInput'):
                await D.fill('#nameInput', dee); await D.wait_for_timeout(900); await D.evaluate("document.getElementById('nameForm').requestSubmit()")
            await D.wait_for_timeout(4000)
            row = sql(f"select i.via || '|' || (i.inviter_id = '{ann['player_id']}')::text from public.invites i join public.players p on p.player_id = i.invitee_id where p.handle = '{dee}'")
            check('5 a new player joining through Ann\'s challenge link is recorded as her invite (by game)', row == 'game|true', row)
            check('6 no page errors', not A.errs and not D.errs, (A.errs[:2], D.errs[:2]))
            await cD.close()
        else:
            check('OLD 6 no page errors', not A.errs, A.errs[:2])
        await cA.close(); await b.close()
    print(f"{sum(RES)} of {len(RES)} passed")
asyncio.run(main())
