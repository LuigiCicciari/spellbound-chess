// Spellbound Chess: full-size phone screenshots for the Google Play listing, taken in the real app on an emulated
// Pixel 6 (1080 x 2400). Printed to the log between SHOT markers (base64 JPEG); trimmed to Play's 9:18 limit afterwards.
import { _android as android } from 'playwright';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const PKG = 'studio.spicyflamingo.spellbound';
const adb = (c) => execSync('adb ' + c, { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function shot(name) {
  execSync(`adb exec-out screencap -p > /tmp/${name}.png`, { shell: '/bin/bash' });
  execSync(`python3 -c "from PIL import Image; Image.open('/tmp/${name}.png').convert('RGB').save('/tmp/${name}.jpg', quality=92)"`);
  console.log(`SHOT-BEGIN ${name}`); console.log(readFileSync(`/tmp/${name}.jpg`).toString('base64')); console.log(`SHOT-END ${name}`);
}
const [device] = await android.devices();
adb('shell input keyevent KEYCODE_WAKEUP'); adb('shell wm dismiss-keyguard'); adb('shell svc power stayon true');
adb('shell settings put system time_12_24 12');
// the app's web view, once it is really up (after a restart the previous one can still be listed for a moment)
const open = async () => {
  adb(`shell am start -n ${PKG}/.MainActivity`);
  for (let i = 0; i < 20; i++) {
    await sleep(3000);
    try { const wv = await device.webView({ pkg: PKG }, { timeout: 20000 }); const p = await wv.page(); await p.waitForFunction(() => innerWidth > 0, null, { timeout: 10000 }); return p; } catch (e) { /* not ready yet */ }
  }
  throw new Error('the app did not open');
};
// 1-2: a game in progress (Italian Game, White to move) and today's puzzle
adb(`shell pm clear ${PKG}`);
let page = await open();
await page.evaluate(() => localStorage.setItem('spellbound.pzIntroSeen', '1'));
await sleep(14000);
await page.evaluate(() => { const b = document.querySelector('.wc-play'); if (b) b.click(); });
await sleep(6000);
await page.evaluate(() => window.__spellbound.loadFen('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R b KQkq - 0 5', 'w'));
await sleep(12000); shot('s2_game');
await page.evaluate(() => document.getElementById('puzzleBtn').click()); await sleep(2500);
await page.evaluate(() => { const y = document.getElementById('confirmYes'); if (y && y.offsetParent) y.click(); }); await sleep(9000); shot('s3_puzzle');
await page.evaluate(() => { document.querySelector('#phTabs [data-tab=progress]').click(); }); await sleep(2500); shot('s4_progress');
// 3-4: a first visit: the welcome card, and lesson 1 of the tutorial
adb(`shell am force-stop ${PKG}`); adb(`shell pm clear ${PKG}`); await sleep(3000);
page = await open(); await sleep(15000); shot('s1_welcome');
await page.evaluate(() => { const b = document.querySelector('.wc-learn'); if (b) b.click(); }); await sleep(7000); shot('s5_lesson');
await device.close();
