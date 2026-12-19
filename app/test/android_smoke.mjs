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
// the app's current page; after a navigation or a restart the old page object can be stale, so try a few times
async function fresh(tries = 5) {
  for (let i = 0; i < tries; i++) {
    try { const p = await (await device.webView({ pkg: PKG }, { timeout: 20000 })).page(); await p.evaluate(() => 1); return (page = p); }
    catch (e) { await sleep(1500); }
  }
  return page;
}
const front = () => adb('shell dumpsys activity activities').split('\n').filter((l) => /topResumedActivity|mResumedActivity|ResumedActivity:/.test(l)).join(' ').trim();
const appAlive = () => { try { return adb(`shell pidof ${PKG}`).trim().length > 0; } catch (e) { return false; } };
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
await fresh();                                                            // leaving a page can hand the test a new page object
const back = await page.evaluate(() => [location.pathname, !!document.querySelector('canvas')]).catch((e) => ['error ' + e, false]);
check('4b Back from Credits returns to the game', /\/(index\.html)?$/.test(back[0]) && back[1], back);
// with nothing open, Back puts the app in the background (it does not close it or lose the game)
await sleep(1000);
adb('shell input keyevent 4'); await sleep(2000);
const focus = adb('shell dumpsys window').split('\n').filter((l) => /mCurrentFocus|mFocusedApp/.test(l)).join(' | ');
check('5 Back with nothing open sends the app to the background', !focus.includes(PKG), focus);
adb(`shell am start -n ${PKG}/.MainActivity`); await sleep(3000);
await fresh();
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

// ---------- v1.13.2 review: external links (the game page goes through native.js; Credits and Privacy are plain pages)
async function tapLink(where, sel) {          // tap a link inside the app, then see what is on the phone's screen
  await fresh();
  if (where && !(await page.evaluate(() => location.pathname)).endsWith(where)) { await page.evaluate((w) => { location.href = w; }, where); await sleep(3000); await fresh(); }
  try { adb('logcat -c'); } catch (e) { /* optional */ }
  const ok = await page.evaluate((q) => { const a = document.querySelector(q); if (!a) return false; a.click(); return true; }, sel);
  await sleep(5000);
  const top = front();
  await screen('x_' + sel.replace(/[^a-z]/gi, '').slice(0, 20));
  let log = ''; try { log = adb('logcat -d -t 300').split('\n').filter((l) => /ActivityNotFound|No Activity found|Capacitor.*(Launch|external|intent)|FATAL/i.test(l)).slice(-6).join(' | '); } catch (e) { /* optional */ }
  adb(`shell am start -n ${PKG}/.MainActivity`); await sleep(3000);
  await fresh();
  const after = await page.evaluate(() => [location.pathname, !!document.querySelector('canvas')]).catch((e) => ['error ' + e, false]);
  return { found: ok, outside: !top.includes(PKG), top: top.slice(0, 220), alive: appAlive(), after, log };
}
const L1 = await tapLink('', 'a[href^="https://github.com/LuigiCicciari"]');
check('X1 game page: an outside link (GitHub) opens outside the app, and the game is still there afterwards', L1.found && L1.outside && L1.alive && /\/(index\.html)?$/.test(L1.after[0]) && L1.after[1], L1);
const L2 = await tapLink('credits.html', 'a[href="https://stockfishchess.org/"]');
check('X2 Credits: an outside link (Stockfish) opens outside the app; Credits is still there afterwards', L2.found && L2.outside && L2.alive && L2.after[0].endsWith('credits.html'), L2);
const L3 = await tapLink('privacy.html', 'a[href="https://supabase.com/privacy"]');
check('X3 Privacy: an outside link opens outside the app; Privacy is still there afterwards', L3.found && L3.outside && L3.alive && L3.after[0].endsWith('privacy.html'), L3);
const L4 = await tapLink('privacy.html', 'a[href^="mailto:"]');
check('X4 Privacy: the email link does not crash the app or replace the page (opens a mail app if one is installed)', L4.found && L4.alive && L4.after[0].endsWith('privacy.html'), L4);
const L5 = await tapLink('privacy.html', 'a[href="./"]');
check('X5 Privacy: "back to the game" stays inside the app', L5.found && !L5.outside && /\/(index\.html)?$/.test(L5.after[0]) && L5.after[1], L5);
// Privacy and Credits are reachable from the game itself, in the app
await fresh(); await page.click('#helpBtn'); await sleep(800);
const hasPriv = await page.evaluate(() => !!document.querySelector('#helpOverlay a[href="privacy.html"], a[href="privacy.html"]'));
await page.evaluate(() => document.querySelector('a[href="privacy.html"]').click()); await sleep(3000); await fresh();
const priv = await page.evaluate(() => [location.pathname, document.body.innerText.length > 500]).catch(() => ['', false]);
check('X6 Privacy opens inside the app from the game', hasPriv && priv[0].endsWith('privacy.html') && priv[1], priv);
adb('shell input keyevent 4'); await sleep(3000); await fresh();

// ---------- saved progress across an app restart and an app update (install over the top, as Google Play does)
const keep = async () => { await fresh(); return page.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (/^spellbound\./.test(k)) o[k] = localStorage.getItem(k); } return o; }); };
const mark = (v) => page.evaluate((v) => { localStorage.setItem('spellbound.reviewMarker', v); const r = JSON.parse(localStorage.getItem('spellbound.settings') || '{}'); r.level = 3; localStorage.setItem('spellbound.settings', JSON.stringify(r)); }, v);
const relaunch = async () => { adb(`shell am start -n ${PKG}/.MainActivity`); await sleep(12000); await fresh(); return page.evaluate(() => [localStorage.getItem('spellbound.reviewMarker'), document.getElementById('level').value]).catch(() => [null, '']); };
const kill = () => { adb(`shell am force-stop ${PKG}`); };
// a) the usual way an app is closed: it goes to the background (Home or the app switcher), then Android or the user ends it
await fresh(); await mark('A'); await sleep(500);
adb('shell input keyevent KEYCODE_HOME'); await sleep(3000); kill(); await sleep(1000);
const ra = await relaunch();
check('R1 app sent to the background, then closed: what was saved just before is still there, and used (level 3)', ra[0] === 'A' && ra[1] === '3', ra);
// b) closed a few seconds after the last save, while on screen
await mark('B'); await sleep(8000); kill(); await sleep(1000);
const rb = await relaunch();
check('R1b closed while on screen, 8 s after the last save: it is still there', rb[0] === 'B', rb);
// c) for the record: closed while on screen within a second of saving (like a crash right after a game)
await mark('C'); await sleep(800); kill(); await sleep(1000);
const rc = await relaunch();
console.log('R-info closed on screen 0.8 s after saving: marker =', JSON.stringify(rc));
// d) an update installed over the top (as Google Play does), a while after the last save
await mark('D'); await sleep(8000);
let upd = '';
try { upd = execSync('adb install -r android/app/build/outputs/apk/debug/app-debug.apk', { encoding: 'utf8' }).trim(); } catch (e) { upd = 'install failed ' + String(e).slice(0, 200); }
const rd = await relaunch();
check('R2 after the app is updated (installed over the top): progress and settings are still there', /Success/.test(upd) && rd[0] === 'D' && rd[1] === '3', { upd, rd });
await page.evaluate(() => { localStorage.removeItem('spellbound.reviewMarker'); const r = JSON.parse(localStorage.getItem('spellbound.settings') || '{}'); r.level = 1; localStorage.setItem('spellbound.settings', JSON.stringify(r)); });
await sleep(6000);

// ---------- offline: the game itself works with no network; online parts say so instead of failing silently
adb('shell svc wifi disable'); adb('shell svc data disable'); await sleep(3000);
adb(`shell am force-stop ${PKG}`); await sleep(1000); adb(`shell am start -n ${PKG}/.MainActivity`); await sleep(14000);
await fresh();
const off = await page.evaluate(() => ({ online: navigator.onLine, canvas: !!document.querySelector('canvas'), st: window.SBState && window.SBState(), chip: (document.getElementById('chip') || {}).textContent || '',
  note: (document.getElementById('ladderNote') || {}).textContent || '', banner: [...document.querySelectorAll('.toast, .offline, [role=status]')].map((x) => x.textContent.trim()).filter(Boolean).slice(0, 3) })).catch((e) => ({ error: String(e) }));
console.log('offline state', JSON.stringify(off));
await screen('o_offline');
check('O1 with no network the app opens and the board is ready to play', off.canvas && off.st && !off.st.over, off);
let offMoved = false;
try {
  await page.evaluate(() => { if (window.SBState().welcome) { const b = document.querySelector('.wc-play, #welcomePlay, .welcome .primary'); if (b) b.click(); } }); await sleep(2500);
  await page.evaluate(() => { const i = document.getElementById('typeMove'); i.value = 'e4'; document.getElementById('typeForm').requestSubmit(); }); await sleep(8000);
  offMoved = await page.evaluate(() => window.SBState().moves >= 2);
} catch (e) { console.log('offline move', String(e).slice(0, 200)); }
check('O2 offline, you can play a move and the computer answers', offMoved);
adb('shell svc wifi enable'); adb('shell svc data enable'); await sleep(6000);

// ---------- rendering cost (review item 3). The emulator draws with software graphics (SwiftShader), so the
// numbers are for comparing states here, not phone battery or GPU figures: those need a real phone.
const pid = () => adb(`shell pidof ${PKG}`).trim().split(/\s+/)[0];
// the app and its WebView renderer (a separate process); the emulator's graphics run on the host and aren't counted
const pids = () => adb('shell ps -A -o PID,NAME').split('\n').filter((l) => l.includes(PKG) || /sandboxed_process|webview/i.test(l)).map((l) => l.trim().split(/\s+/)[0]).filter((x) => /^\d+$/.test(x));
const cpuTicks = () => pids().reduce((sum, id) => { try { const f = adb(`shell cat /proc/${id}/stat`).split(') ')[1].split(' '); return sum + +f[11] + +f[12]; } catch (e) { return sum; } }, 0);   // utime + stime, 1/100 s
const pss = () => { const m = adb(`shell dumpsys meminfo ${PKG}`).match(/TOTAL PSS:\s*(\d+)|TOTAL\s+(\d+)/); return m ? Math.round((+(m[1] || m[2])) / 1024) : -1; };
const fpsNow = (ms = 3000) => page.evaluate((ms) => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(Math.round(n * 1000 / ms)); }; requestAnimationFrame(f); }), ms).catch(() => -1);
const cpuOver = async (ms) => { const a = cpuTicks(); await sleep(ms); return +((cpuTicks() - a) * 1000 / ms).toFixed(1); };   // % of one core (ticks are 1/100 s)
await fresh();
const perf = { memStart: pss(), processes: adb('shell ps -A -o PID,NAME').split('\n').filter((l) => l.includes(PKG) || /sandboxed_process|webview/i.test(l)).map((l) => l.trim()).join(' ; ') };
perf.idleFps = await fpsNow();
perf.idleCpuPct = await cpuOver(30000);
// a capture: a fresh position where White takes on d5 (close-up and rubble included)
await page.evaluate(() => window.__spellbound.loadFen('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'w')); await sleep(1500);
await page.evaluate(() => { const i = document.getElementById('typeMove'); i.value = 'exd5'; document.getElementById('typeForm').requestSubmit(); });
perf.captureFps = await fpsNow(2500);
await sleep(6000);
adb('shell input keyevent KEYCODE_HOME'); await sleep(3000);
perf.backgroundCpuPct = await cpuOver(30000);
adb(`shell am start -n ${PKG}/.MainActivity`); await sleep(8000); await fresh();   // let the emulator's software graphics settle
perf.afterResumeFps = await fpsNow();
// a longer session: three minutes open, then memory again (a steady climb would point to a leak)
await sleep(180000);
perf.memAfter3min = pss();
perf.fps3min = await fpsNow();
console.log('rendering cost', JSON.stringify(perf));
check('P1 in the background the app uses next to no CPU (drawing stops)', perf.backgroundCpuPct >= 0 && perf.backgroundCpuPct < 3, perf);
check('P2 back from the background it draws again', perf.afterResumeFps >= 3, perf);
check('P3 after a longer session it is still running, drawing, and memory has not climbed by more than 25%', appAlive() && perf.fps3min > 5 && perf.memAfter3min > 0 && perf.memAfter3min < perf.memStart * 1.25, perf);
check('6 no errors in the game', errors.length === 0, errors.slice(0, 5));
console.log(`${RES.filter(Boolean).length} of ${RES.length} passed`);
await device.close();
process.exit(RES.every(Boolean) ? 0 : 1);
