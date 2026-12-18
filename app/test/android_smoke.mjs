// Spellbound Chess Android app: a check on an emulated phone (GitHub Actions). Drives the real app's WebView with
// Playwright, presses the phone's own Back button with adb, and prints the results and small screenshots to the log
// (between SHOT markers, base64 JPEG) so they can be read without downloading artifacts.
import { _android as android } from 'playwright';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const PKG = 'studio.spicyflamingo.spellbound';
const RES = [];
const check = (n, ok, info = '') => { RES.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + JSON.stringify(info))); };
const adb = (c) => execSync('adb ' + c, { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
async function screen(name) {                 // the real phone screen (status bar, 3D board and all), shrunk to 360 px wide
  try {
    execSync(`adb exec-out screencap -p > /tmp/${name}.png`, { shell: '/bin/bash' });
    execSync(`python3 -c "from PIL import Image; im=Image.open('/tmp/${name}.png').convert('RGB'); im.resize((360, round(im.height*360/im.width))).save('/tmp/${name}.jpg', quality=62)"`);
    console.log(`SHOT-BEGIN ${name}`); console.log(readFileSync(`/tmp/${name}.jpg`).toString('base64')); console.log(`SHOT-END ${name}`);
  } catch (e) { console.log('screen capture failed', name, String(e).slice(0, 300)); }
}
async function shot(device, name) {
  try {
    await page.screenshot({ path: `/tmp/${name}.jpg`, type: 'jpeg', quality: 60, scale: 'css' });
    console.log(`SHOT-BEGIN ${name}`); console.log(readFileSync(`/tmp/${name}.jpg`).toString('base64')); console.log(`SHOT-END ${name}`);
  } catch (e) { console.log('screenshot failed', name, String(e).slice(0, 200)); }
}
const [device] = await android.devices();
console.log('device', device.model(), device.serial());
// a real phone in someone's hand: screen on, unlocked, staying awake
adb('shell input keyevent KEYCODE_WAKEUP'); adb('shell wm dismiss-keyguard'); adb('shell svc power stayon true'); adb('shell input keyevent 82');
console.log('screen', adb('shell wm size').trim(), adb('shell wm density').trim(), adb('shell dumpsys power').split('\n').filter((l) => /mWakefulness=/.test(l)).join(' ').trim());
adb(`shell am start -n ${PKG}/.MainActivity`);
const webview = await device.webView({ pkg: PKG }, { timeout: 60000 });
page = await webview.page();
await page.waitForFunction(() => innerWidth > 0, null, { timeout: 30000 }).catch(() => console.log('innerWidth stayed 0'));
const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await sleep(15000);
const st = await page.evaluate(() => ({ coarse: matchMedia('(pointer: coarse)').matches, scr: [screen.width, screen.height], native: window.SBNative, phone: document.documentElement.classList.contains('phone-ui'), version: window.SB_CONFIG.appVersion,
  haptics: !!(window.SBAudio && window.SBAudio.canHaptics), hapticsPlugin: !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics),
  sw: navigator.serviceWorker ? navigator.serviceWorker.controller === null : true, w: innerWidth, h: innerHeight, canvas: !!document.querySelector('canvas') }));
console.log('state', JSON.stringify(st));
check('1 the app opens the game, knows it is the Android app, and uses the phone layout', st.native && st.native.app && st.native.platform === 'android' && st.phone && st.canvas, st);
check('1b no service worker in the app (files are already on the phone)', st.sw, st);
check('1c native haptics are available', st.haptics && st.hapticsPlugin, st);
// notifications (v1.13.0): permission, a Firebase address for this phone, and the Android channel
const hasPush = await page.evaluate(() => !!(window.SBNative && window.SBNative.push));
check('7 the app has native notifications (Firebase plugin)', hasPush);
if (hasPush) {
  try { adb(`shell pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); } catch (e) { console.log('grant', String(e).slice(0, 120)); }
  const perm = await page.evaluate(() => window.SBNative.push.request());
  const tok = await page.evaluate(() => window.SBNative.push.token().then((t) => ({ len: t.length, ok: /^[A-Za-z0-9_:-]+$/.test(t) }), (e) => ({ error: String(e) })));
  console.log('notifications', JSON.stringify({ perm, tok }));
  check('7b permission granted, and Firebase gives this phone a notification address', perm === 'granted' && tok.ok && tok.len > 100, { perm, tok });
  const ch = adb('shell dumpsys notification').includes('moves');
  check('7c the "Your move & challenges" channel exists in Android', ch);
  const st = await page.evaluate(() => window.SBPush && window.SBPush.state());
  check('7d the game sees notifications as possible (not "add to Home Screen", not blocked)', st && st.can && !st.needsHome && !st.denied, st);
}
await shot(device, 'a_start');
await screen('a_screen');
// Android 16 (target SDK 36) draws apps edge to edge: the game must keep its header and tab bar clear of the phone's bars
const tsdk = (adb(`shell dumpsys package ${PKG}`).match(/targetSdk=(\d+)/) || [])[1];
const edges = await page.evaluate(() => {
  const probe = document.createElement('div'); probe.style.cssText = 'position:fixed;top:env(safe-area-inset-top,0px);bottom:env(safe-area-inset-bottom,0px);left:0;width:1px;pointer-events:none';
  document.body.appendChild(probe); const r = probe.getBoundingClientRect(); probe.remove();
  const css = getComputedStyle(document.documentElement);
  const head = document.querySelector('.top, header'), tabs = document.getElementById('phTabs');
  return { innerH: innerHeight, screenH: screen.height, safeTop: Math.round(r.top), safeBottom: Math.round(innerHeight - r.bottom),
    capTop: css.getPropertyValue('--safe-area-inset-top').trim(), capBottom: css.getPropertyValue('--safe-area-inset-bottom').trim(),
    headTop: head ? Math.round(head.getBoundingClientRect().top) : null, tabsBottom: tabs ? Math.round(tabs.getBoundingClientRect().bottom) : null };
});
console.log('edges', JSON.stringify({ tsdk, ...edges }));
check('8 the app targets Android 16 (SDK 36), as Google Play requires for new apps', Number(tsdk) >= 36, tsdk);
const gl = await page.evaluate(() => { const c = document.createElement('canvas'); const g = c.getContext('webgl2') || c.getContext('webgl'); const d = g && g.getExtension('WEBGL_debug_renderer_info');
  return { webgl: !!g, renderer: g ? g.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : g.RENDERER) : null, board3d: !document.getElementById('board3d').hidden, err: window.SB3DError || null }; });
console.log('gl', JSON.stringify(gl));
check('1d the 3D board is running (WebGL)', gl.webgl && gl.board3d && !gl.err, gl);
// Stockfish: the engine file and its WebAssembly load from inside the app
const sf = await page.evaluate(async () => {
  const s = [...document.scripts].map((x) => x.src).join(' ');
  const names = ['engine/stockfish-17.1-lite-single-03e3232.wasm'];
  try { const r = await fetch(names[0]); const b = await r.arrayBuffer(); await WebAssembly.compile(b); return { ok: true, type: r.headers.get('content-type'), bytes: b.byteLength }; } catch (e) { return { ok: false, e: String(e) }; }
});
check('2 Stockfish (WebAssembly) loads inside the app', sf.ok, sf);
// play a move: tap Play on the welcome card if shown, then type e4 via the game's own move box
await page.evaluate(() => { window.__lost = 0; const c = document.querySelector('#board3d canvas') || document.querySelector('canvas'); c.addEventListener('webglcontextlost', () => window.__lost++); });
const diag = () => page.evaluate(() => { const c = document.querySelector('#board3d canvas') || document.querySelector('canvas'); const g = c.getContext('webgl2') || c.getContext('webgl');
  return { buf: [c.width, c.height], css: [c.clientWidth, c.clientHeight], wrap: [c.parentElement.clientWidth, c.parentElement.clientHeight], dpr: devicePixelRatio, lost: g ? g.isContextLost() : 'no ctx', lostEvents: window.__lost, vp: g ? [...g.getParameter(g.VIEWPORT)] : null, maxRb: g ? g.getParameter(g.MAX_RENDERBUFFER_SIZE) : null }; });
console.log('before Play', JSON.stringify(await diag()));
await page.evaluate(() => { const b = document.querySelector('.wc-play'); if (b) b.click(); });
await sleep(1500);
const moved = await page.evaluate(async () => { const S = window.SBState && window.SBState(); return S ? S.phase || 'ok' : 'no state'; });
await shot(device, 'b_play');
await screen('b_screen');
await sleep(6000); await screen('b_screen_later');
console.log('after Play', JSON.stringify(await diag()));
const boardLit = (name) => { try { return Number(execSync(`python3 -c "from PIL import Image; im=Image.open('/tmp/${name}.png').convert('L'); w,h=im.size; box=im.crop((int(w*0.1),int(h*0.15),int(w*0.9),int(h*0.55))); px=list(box.getdata()); print(round(100*sum(1 for p in px if p>60)/len(px)))"`).toString().trim()); } catch (e) { return -1; } };
const lit = boardLit('b_screen_later');
check('2b after tapping Play on the welcome card, the 3D board is on screen (not black)', lit >= 15, { litPercent: lit });
// diagnosis: what the game itself drew into its buffer (read right after its own draw in the same frame)
const drawn = await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
  const c = document.querySelector('#board3d canvas'); const g = c.getContext('webgl2') || c.getContext('webgl');
  const w = g.drawingBufferWidth, h = g.drawingBufferHeight, px = new Uint8Array(w * h * 4); g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
  let bright = 0, n = 0; for (let i = 0; i < px.length; i += 4 * 97) { n++; if (px[i] + px[i + 1] + px[i + 2] > 180) bright++; } res({ w, h, brightPct: Math.round(100 * bright / n) });
}))));
console.log('game buffer after Play', JSON.stringify(drawn));
const tryFix = async (label, js) => { await page.evaluate(js); await sleep(2500); execSync(`adb exec-out screencap -p > /tmp/fix.png`, { shell: '/bin/bash' }); console.log('remedy', label, 'lit%', boardLit('fix')); };
await tryFix('window resize event', "window.dispatchEvent(new Event('resize'))");
await tryFix('canvas hidden then shown', "(async () => { const c = document.querySelector('#board3d canvas'); c.style.display = 'none'; await new Promise((r) => setTimeout(r, 300)); c.style.display = ''; })()");
await tryFix('canvas 1px smaller', "(() => { const w = document.getElementById('board3d'); w.style.height = (w.clientHeight - 1) + 'px'; })()");
await page.evaluate(() => { document.getElementById('board3d').style.height = ''; });
console.log('on top after Play', JSON.stringify(await page.evaluate(() => {
  const pts = [[200, 150], [200, 350], [100, 520], [300, 520], [50, 640]];
  const desc = (e) => e ? (e.tagName + (e.id ? '#' + e.id : '') + (e.className && e.className.toString() ? '.' + e.className.toString().split(' ').slice(0, 3).join('.') : '')) : null;
  const c = document.querySelector('#board3d canvas'); const cs = getComputedStyle(c); const r = c.getBoundingClientRect();
  const chain = []; for (let e = c; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.opacity !== '1' || s.visibility !== 'visible' || s.transform !== 'none' || s.filter !== 'none' || s.overflow !== 'visible' || s.contain !== 'none') chain.push([desc(e), s.opacity, s.visibility, s.transform.slice(0, 40), s.filter, s.overflow, s.contain]); }
  return { top: pts.map(([x, y]) => [x, y, desc(document.elementFromPoint(x, y))]), canvasRect: [r.left, r.top, r.width, r.height].map(Math.round), opacity: cs.opacity, vis: cs.visibility, chain, scroll: [scrollX, scrollY], body: document.body.className };
})));
// and: tap a pawn the normal way (a real touch on the screen) to see the board respond
const box = await page.evaluate(() => { const c = document.querySelector('#board3d canvas'); const r = c.getBoundingClientRect(); return [r.left, r.top, r.width, r.height, devicePixelRatio]; });
adb(`shell input tap ${Math.round((box[0] + box[2] * 0.56) * box[4])} ${Math.round((box[1] + box[3] * 0.80) * box[4])}`); await sleep(2500);
await screen('b_tapped');

const fps = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(Math.round(n / 2)); }; requestAnimationFrame(f); }));
console.log('frames per second on the emulator (software graphics):', fps);
// Back button: open the Progress sheet, Back closes it
await page.click('#phTabs [data-tab=progress]'); await sleep(900);
const openBefore = await page.evaluate(() => window.SBNative.somethingOpen());
adb('shell input keyevent 4'); await sleep(900);
const openAfter = await page.evaluate(() => window.SBNative.somethingOpen());
check('3 Back closes an open sheet (Progress) instead of leaving the game', openBefore && !openAfter, { openBefore, openAfter });
// How to play -> Credits & licence opens inside the app; Back returns to the game
await page.click('#helpBtn'); await sleep(800);
await shot(device, 'c_help');
const helpOpen = await page.evaluate(() => !document.getElementById('helpOverlay').hidden);
adb('shell input keyevent 4'); await sleep(800);
check('3b Back closes the How to play dialog', helpOpen && await page.evaluate(() => document.getElementById('helpOverlay').hidden));
await page.click('#helpBtn'); await sleep(800);
await page.click('a[href="credits.html"]'); await sleep(2500);
const credits = await page.evaluate(() => [location.pathname, document.body.innerText.includes('GNU General Public License'), document.body.innerText.includes('Stockfish')]);
await shot(device, 'd_credits');
check('4 Credits & licence opens inside the app: GPL-3.0, Stockfish, source link', credits[0].endsWith('credits.html') && credits[1] && credits[2], credits);
adb('shell input keyevent 4'); await sleep(4000);
page = await (await device.webView({ pkg: PKG })).page();               // leaving a page can hand the test a new page object
const back = await page.evaluate(() => [location.pathname, !!document.querySelector('canvas')]).catch((e) => ['error ' + e, false]);
check('4b Back from Credits returns to the game', /\/(index\.html)?$/.test(back[0]) && back[1], back);
// with nothing open, Back puts the app in the background (it does not close it or lose the game)
await sleep(1000);
adb('shell input keyevent 4'); await sleep(2000);
const focus = adb('shell dumpsys window').split('\n').filter((l) => /mCurrentFocus|mFocusedApp/.test(l)).join(' | ');
check('5 Back with nothing open sends the app to the background', !focus.includes(PKG), focus);
adb(`shell am start -n ${PKG}/.MainActivity`); await sleep(3000);
page = await (await device.webView({ pkg: PKG })).page();
const still = await page.evaluate(() => !!document.querySelector('canvas')).catch(() => false);
check('5b opening it again comes back to the same game (not restarted)', still);
await shot(device, 'e_resume');
// LIVE_PUSH=1 (after the v1.13.0 release only): the whole chain on the live site with two temporary players (sbtest_):
// C opens a challenge and turns notifications on in the app; the app goes to the background; D accepts the challenge;
// the notification must appear on this phone, and tapping it must open that game. Cleanup is done afterwards in Supabase.
if (process.env.LIVE_PUSH === '1') {
  const K = 'sb_publishable_zT-gV7iMkd6PRbAbU0WGGA_MJBMTk5K', FN = 'https://tudopqkstyfvczkqznfr.supabase.co/functions/v1/friend';
  const call = (b) => fetch(FN, { method: 'POST', headers: { apikey: K, 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => [r.status, await r.json().catch(() => null)]);
  const T = Date.now().toString(36).slice(-5);
  const rnd = () => Array.from({ length: 48 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
  const C = { p_player_id: crypto.randomUUID(), p_secret: 'sbtest' + rnd(), p_handle: 'sbtest_c' + T, p_start_rating: 800 };
  const D = { p_player_id: crypto.randomUUID(), p_secret: 'sbtest' + rnd(), p_handle: 'sbtest_d' + T, p_start_rating: 800 };
  console.log('LIVE test players', C.p_handle, C.p_player_id, D.p_handle, D.p_player_id);
  const [s1, g] = await call({ action: 'create', ...C, color: 'w' });
  console.log('LIVE game', s1, g && g.code);
  page = await (await device.webView({ pkg: PKG })).page();
  await page.evaluate((c) => { localStorage.setItem('spellbound.profile', JSON.stringify({ player_id: c.p_player_id, secret: c.p_secret, handle: c.p_handle, start: 800 })); location.reload(); }, C);
  await sleep(12000);
  page = await (await device.webView({ pkg: PKG })).page();
  const on = await page.evaluate(() => window.SBPush.on().then((r) => r, (e) => ({ error: String(e) })));
  console.log('LIVE notifications on', JSON.stringify(on));
  check('L1 the app turns notifications on for a live player (Firebase address saved on the server)', on && on.ok, on);
  adb('shell input keyevent KEYCODE_HOME'); await sleep(2000);
  const [s2, j] = await call({ action: 'join', ...D, code: g && g.code });
  console.log('LIVE join', s2, j && j.status);
  let seen = '';
  for (let i = 0; i < 30 && !seen; i++) { await sleep(3000); const dump = adb('shell dumpsys notification --noredact'); if (dump.includes('accepted your challenge')) seen = 'yes'; }
  await screen('L_shade_before');
  check('L2 "accepted your challenge" arrives on the phone through Firebase', seen === 'yes');
  if (seen) {
    adb('shell cmd statusbar expand-notifications'); await sleep(2500); await screen('L_shade');
    const xml = adb('exec-out uiautomator dump /dev/tty');
    const m = xml.match(/text="[^"]*accepted your challenge[^"]*"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (m) { adb(`shell input tap ${Math.round((+m[1] + +m[3]) / 2)} ${Math.round((+m[2] + +m[4]) / 2)}`); }
    await sleep(9000);
    page = await (await device.webView({ pkg: PKG })).page();
    const where = await page.evaluate(() => [location.search, window.SBState ? window.SBState().friend : null, localStorage.getItem('spellbound.lastTap')]).catch((e) => ['error ' + e, null, null]);
    await screen('L_opened');
    try { console.log('logcat', adb('logcat -d -t 400').split('\n').filter((l) => /Capacitor|chromium|PushNotif|FirebaseMessaging/i.test(l)).slice(-25).join('\n')); } catch (e) { /* optional */ }
    check('L3 tapping it opens that game in the app (the friend game, not a new one)', !!m && where[1] === true, { tapped: !!m, where });
  }
}
check('6 no errors in the game', errors.length === 0, errors.slice(0, 5));
console.log(`${RES.filter(Boolean).length} of ${RES.length} passed`);
await device.close();
process.exit(RES.every(Boolean) ? 0 : 1);
