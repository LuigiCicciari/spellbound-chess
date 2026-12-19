// v1.13.2: SBNative.push.tokenOnce() always removes both listeners and its timer, on success, error, timeout and a
// failed register(), with the plugin's handles given back at once or as promises. node app/test/push_token_v1132.mjs [native.js]
import fs from 'node:fs';
import vm from 'node:vm';
const src = fs.readFileSync(process.argv[2] || new URL('../../native.js', import.meta.url), 'utf8');
let pass = 0, fail = 0;
const check = (n, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + info)); };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function load({ asPromise, onRegister }) {
  const live = new Map();                          // event -> set of listener fns still attached
  const active = new Set();
  const PN = {
    addListener(ev, fn) {
      if (!live.has(ev)) live.set(ev, new Set());
      live.get(ev).add(fn);
      const h = { remove: () => { live.get(ev).delete(fn); return Promise.resolve(); } };
      return asPromise ? Promise.resolve(h) : h;
    },
    register: () => onRegister(fire),
    checkPermissions: async () => ({ receive: 'granted' }), requestPermissions: async () => ({ receive: 'granted' }),
    unregister: async () => {}, createChannel: async () => {},
  };
  const fire = (ev, x) => [...(live.get(ev) || [])].forEach((f) => f(x));
  const win = { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { PushNotifications: PN } } };
  const ctx = {
    window: win, localStorage: { setItem() {} }, location: { pathname: '/index.html', href: 'https://x/index.html', origin: 'https://x' },
    document: { documentElement: { classList: { add() {} } }, addEventListener() {}, getElementById: () => null, querySelector: () => null },
    KeyboardEvent: class {}, URL, Promise, Error, String,
    setTimeout: (f, ms) => { const id = setTimeout(() => { active.delete(id); f(); }, ms); active.add(id); return id; },
    clearTimeout: (t) => { clearTimeout(t); active.delete(t); },
  };
  vm.runInNewContext(src, ctx);
  const count = (ev) => (live.get(ev) ? live.get(ev).size : 0);
  return { push: win.SBNative.push, count, fire, timers: () => active.size };
}
const left = (t) => t.count('registration') + t.count('registrationError');

for (const asPromise of [false, true]) {
  const tag = asPromise ? ' (handles as promises)' : ' (handles at once)';
  let t = load({ asPromise, onRegister: (fire) => { setTimeout(() => fire('registration', { value: 'TOKEN1' }), 5); return Promise.resolve(); } });
  const v = await t.push.tokenOnce(1000); await tick(10);
  check('success gives the address and leaves no listener or timer' + tag, v === 'TOKEN1' && left(t) === 0 && t.timers() === 0, JSON.stringify({ v, left: left(t), timers: t.timers() }));

  t = load({ asPromise, onRegister: (fire) => { setTimeout(() => fire('registrationError', { error: 'SERVICE_NOT_AVAILABLE' }), 5); return Promise.resolve(); } });
  let e = await t.push.tokenOnce(1000).catch((x) => x); await tick(10);
  check('an error from Firebase rejects and leaves nothing behind' + tag, /SERVICE_NOT_AVAILABLE/.test(e.message) && left(t) === 0 && t.timers() === 0, JSON.stringify({ m: e.message, left: left(t), timers: t.timers() }));

  t = load({ asPromise, onRegister: () => Promise.resolve() });
  e = await t.push.tokenOnce(50).catch((x) => x); await tick(10);
  check('no answer in time rejects and leaves nothing behind' + tag, /no answer/.test(e.message) && left(t) === 0 && t.timers() === 0, JSON.stringify({ m: e.message, left: left(t), timers: t.timers() }));

  t = load({ asPromise, onRegister: () => Promise.reject(new Error('register refused')) });
  e = await t.push.tokenOnce(1000).catch((x) => x); await tick(10);
  check('a refused register() rejects and leaves nothing behind' + tag, /refused/.test(e.message) && left(t) === 0 && t.timers() === 0, JSON.stringify({ m: e.message, left: left(t), timers: t.timers() }));

  // the real retry path: first try errors, second succeeds; afterwards nothing is attached and a late duplicate is ignored
  let n = 0;
  t = load({ asPromise, onRegister: (fire) => { n++; setTimeout(() => (n === 1 ? fire('registrationError', { error: 'flake' }) : fire('registration', { value: 'TOKEN2' })), 5); return Promise.resolve(); } });
  const v2 = await t.push.token(); await tick(10);
  check('token(): an error then a retry gives the address, with no listener left from either try' + tag, v2 === 'TOKEN2' && left(t) === 0 && t.timers() === 0, JSON.stringify({ v2, left: left(t), timers: t.timers() }));
}
console.log(`${pass} of ${pass + fail} passed`);
process.exit(fail ? 1 : 0);
