# v1.5.10 end-to-end: real page + stand-in Supabase (:8799 DB) + the REAL submit-game/puzzle functions (:8798).
exec(open('/tmp/t150/sw150.py').read().split('async def device(')[0])
FN = 'http://localhost:8798'
import urllib.request as _u
async def route_fn(ctx):
    async def fwd(route):
        req = route.request
        r = _u.Request(FN + '/functions/v1/' + req.url.split('/functions/v1/')[1], data=(req.post_data or '').encode(), method='POST', headers={'apikey': req.headers.get('apikey', ''), 'Content-Type': 'application/json'})
        try:
            with _u.urlopen(r) as resp: st, body = resp.status, resp.read()
        except urllib.error.HTTPError as e: st, body = e.code, e.read()
        await route.fulfill(status=st, content_type='application/json', body=body, headers={'Access-Control-Allow-Origin': '*'})
    await ctx.route(re.compile(r'.*supabase\.co/functions/v1/.*'), fwd)
async def device(b, prof, extra_settings=None):
    ctx = await b.new_context(viewport={'width': 1500, 'height': 1060})
    st = {'seenHelp': True, 'level': 1, 'mode': 'rated', 'speed': 'fast'}; st.update(extra_settings or {})
    init = f"localStorage.setItem('spellbound.settings', {json.dumps(json.dumps(st))}); localStorage.setItem('spellbound.pzIntroSeen','1'); localStorage.setItem('spellbound.profile', {json.dumps(json.dumps(prof))});"
    await ctx.add_init_script("if(!sessionStorage.getItem('x')){sessionStorage.setItem('x','1');" + init + "}")
    await route_all(ctx); await route_fn(ctx)
    pg = await ctx.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    return ctx, pg
def fnctl(path): _u.urlopen(_u.Request(FN + path, data=b'', method='POST')).read()
async def play_and_resign(pg):
    await pg.wait_for_function("document.getElementById('status').textContent.includes('Your move')", timeout=20000)
    await pg.fill('#typeMove', 'e4'); await pg.press('#typeMove', 'Enter')
    await pg.wait_for_function("document.getElementById('status').textContent.includes('Your move') && window.__spellbound && true", timeout=30000)
    await pg.wait_for_timeout(800)
    await pg.click('#resignBtn'); await pg.wait_for_timeout(300); await pg.click('#confirmYes')
    await pg.wait_for_function("/Saved|Not saved|Try again/.test(document.getElementById('saveBtn').textContent + document.getElementById('saveNote').textContent)", timeout=20000)
    await pg.wait_for_timeout(1500)
    return await pg.evaluate("document.getElementById('saveNote').textContent")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        # 1: a normal rated game gets its ticket and counts
        A = new_player('tk'); sql(f"update players set rating = 1000 where player_id = '{A['player_id']}'") if False else None
        ctx, pg = await device(b, A); await pg.goto('http://localhost:8765/index.html?flat'); await pg.wait_for_timeout(3000)
        note = await play_and_resign(pg)
        row = sql(f"select counted||'|'||coalesce(not_counted_reason,'-')||'|'||round((rating_after-rating_before)::numeric,1) from games where player_id='{A['player_id']}' order by created_at desc limit 1")
        tk = sql(f"select count(*)||'|'||count(used_at) from game_tickets where player_id='{A['player_id']}'")
        check('1 a rated game asks for a ticket, sends it, and counts (rating changes)', row.startswith('true|-|-') and tk.split('|')[1] == '1', (note, row, tk))
        check('1b the save note is the normal one', 'Saved to the leaderboard' in note, note)
        # 2: offline when the game starts -> saved but not counted, with a clear note
        fnctl('/test/offline')
        await pg.evaluate("document.getElementById('resultOverlay').hidden = true"); await pg.click('#newBtn') if await pg.is_visible('#newBtn') else None
        await pg.evaluate("document.getElementById('againBtn').click()") if False else None
        await pg.reload(); await pg.wait_for_timeout(3000)
        fnctl('/test/online')
        note2 = await play_and_resign(pg)
        row2 = sql(f"select counted||'|'||coalesce(not_counted_reason,'-') from games where player_id='{A['player_id']}' order by created_at desc limit 1")
        check('2 a game started offline is saved but not counted, and the note says why', row2 == 'false|no_ticket' and 'doesn’t count' in note2 and 'offline' in note2, (note2, row2))
        await ctx.close()
        # 3: name taken -> the new-device guidance
        Bp = new_player('nm'); ctx, pg = await device(b, {'player_id': str(uuid.uuid4()), 'secret': secrets.token_hex(24)}, {'mode': 'casual'})
        await pg.goto('http://localhost:8765/index.html?flat'); await pg.wait_for_timeout(3000)
        await pg.evaluate("document.getElementById('resultOverlay').hidden=true"); await pg.click('#renameBtn'); await pg.wait_for_timeout(400)
        await pg.fill('#nameInput', Bp['handle']); await pg.click('#nameForm button[type=submit]'); await pg.wait_for_timeout(1500)
        err = await pg.evaluate("document.getElementById('nameError').textContent")
        check('3 a taken name explains how to bring your player from another device', 'Recovery code' in err and 'another phone or computer' in err, err)
        await ctx.close()
        # 4: rune colours: buy Frost & Gold, the flat board's runes change, and the choice comes back after a reload
        C = new_player('rn'); rpc('rewards_sync', {'p_player_id': C['player_id'], 'p_secret': C['secret'], 'p_handle': C['handle'], 'p_start_rating': 800, 'p_init': None, 'p_delta': {'runes': 400, 'earned': 400}, 'p_txn': 'gift-' + secrets.token_hex(5), 'p_tz': 'UTC'})
        ctx, pg = await device(b, C, {'mode': 'casual'}); await pg.goto('http://localhost:8765/index.html?flat'); await pg.wait_for_timeout(3500)
        before = await pg.evaluate("getComputedStyle(document.querySelector('.pc.w .rune')).fill")
        await pg.evaluate("document.getElementById('resultOverlay').hidden=true"); await pg.click('#twBuy'); await pg.wait_for_timeout(500)
        shop = await pg.evaluate("document.getElementById('shop-rune').innerText")
        await pg.click('[data-buy="rune-frost"]'); await pg.wait_for_timeout(300); await pg.click('#confirmYes'); await pg.wait_for_timeout(2500)
        after = await pg.evaluate("getComputedStyle(document.querySelector('.pc.w .rune')).fill")
        afterb = await pg.evaluate("getComputedStyle(document.querySelector('.pc.b .rune')).fill")
        check('4 the shop lists the rune pairs', 'Frost & Gold' in shop and 'Violet & Amber' in shop and 'Jade & Plum' in shop and 'In use' in shop, shop)
        check('4b buying Frost & Gold recolours the runes', before == 'rgb(127, 184, 216)' and after == 'rgb(159, 215, 245)' and afterb == 'rgb(242, 201, 76)', (before, after, afterb))
        eq = sql(f"select extra->'eq'->>'rune' from player_rewards where player_id='{C['player_id']}'")
        own = sql(f"select extra->'own' from player_rewards where player_id='{C['player_id']}'")
        check('4c the server keeps the choice (eq.rune) and the purchase', eq == 'rune-frost' and 'rune-frost' in own, (eq, own))
        await ctx.close()
        ctx, pg = await device(b, C, {'mode': 'casual'}); await pg.evaluate("1"); await pg.goto('http://localhost:8765/index.html?flat'); await pg.wait_for_timeout(1000)
        await pg.evaluate("localStorage.removeItem('spellbound.rewards')"); await pg.reload(); await pg.wait_for_timeout(4500)
        again = await pg.evaluate("getComputedStyle(document.querySelector('.pc.w .rune')).fill")
        check('4d on a fresh device the runes come back as Frost & Gold from the server', again == 'rgb(159, 215, 245)', again)
        errs = pg.errs; await ctx.close()
        check('no page errors', not errs, errs)
        await b.close()
    print(f"{sum(1 for _, ok in RESULTS if ok)} of {len(RESULTS)} passed")
asyncio.run(main())
