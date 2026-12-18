/* Spellbound Chess: the Android/iPhone app (Capacitor) on top of the same game as the website.
   Does nothing in a browser or in the Tableau embed. In the app:
   - the phone's Back button closes whatever is open (a sheet, a dialog, a hint), and only then leaves the game;
   - the status bar matches the game's dark colors;
   - our own pages (privacy, credits) open inside the app; other sites open in the phone's browser.
   Haptics live in audio.js (it uses the native Haptics plugin when it is there). */
(function () {
  'use strict';
  const C = window.Capacitor;
  const app = !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform());
  window.SBNative = { app, platform: app && C.getPlatform ? C.getPlatform() : 'web' };
  if (!app) return;
  const P = C.Plugins || {};
  document.documentElement.classList.add('native-app', 'native-' + window.SBNative.platform);

  // status bar: dark, light icons (style DARK = light text on a dark background)
  try { if (P.StatusBar) { P.StatusBar.setStyle({ style: 'DARK' }).catch(() => {}); if (window.SBNative.platform === 'android') P.StatusBar.setBackgroundColor({ color: '#15161B' }).catch(() => {}); } } catch (e) { /* optional */ }

  // what is open right now, in the order Back should close it
  const shown = (id) => { const el = document.getElementById(id); return !!(el && !el.hidden); };
  const OVERLAYS = ['fbOverlay', 'pzIntro', 'nameOverlay', 'puzzleOverlay', 'confirmOverlay', 'helpOverlay', 'friendOverlay', 'questOverlay', 'shopOverlay', 'reportOverlay', 'reviewBar', 'promo', 'hintPanel'];
  function somethingOpen() {
    if (OVERLAYS.some(shown)) return true;
    if (document.querySelector('.ph-sheet.open, .ph-sheet[aria-hidden="false"]')) return true;
    return false;
  }
  window.SBNative.somethingOpen = somethingOpen;
  try {
    if (P.App) P.App.addListener('backButton', () => {
      if (!/\/(index\.html)?$/.test(location.pathname)) { history.back(); return; }      // privacy or credits page: back to the game
      if (somethingOpen()) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return; }
      P.App.minimizeApp().catch(() => {});                                                 // like Home: the game keeps its place
    });
  } catch (e) { /* optional */ }

  // notifications through Firebase (v1.13.0): main.js uses window.SBNative.push when it's there
  const PN = P.PushNotifications;
  if (PN) {
    let perm = 'prompt';
    // a listener that hears one answer and then stops (the plugin may hand back its handle at once or as a promise)
    const once = (ev) => new Promise((res) => {
      let h = null, done = false;
      const r = PN.addListener(ev, (x) => { done = true; if (h && h.remove) h.remove(); res(x); });
      const keep = (x) => { h = x; if (done && h && h.remove) h.remove(); };
      if (r && typeof r.then === 'function') r.then(keep, () => {}); else keep(r);
    });
    window.SBNative.push = {
      get permission() { return perm; },
      async check() { try { perm = (await PN.checkPermissions()).receive; } catch (e) { /* keep */ } return perm; },
      async request() { try { perm = (await PN.requestPermissions()).receive; } catch (e) { perm = 'denied'; } return perm; },
      async token() {                                                  // the phone's Firebase address; one retry (Google services can hiccup)
        try { return await this.tokenOnce(); } catch (e) { await new Promise((r) => setTimeout(r, 4000)); return this.tokenOnce(); }
      },
      tokenOnce() {
        return new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('no answer from Firebase')), 20000);
          once('registration').then((x) => { clearTimeout(t); res(x.value); });
          once('registrationError').then((e) => { clearTimeout(t); rej(new Error((e && e.error) || 'registration failed')); });
          PN.register().catch((e) => { clearTimeout(t); rej(e); });
        });
      },
      async off() { try { await PN.unregister(); } catch (e) { /* already off */ } },
    };
    window.SBNative.push.check();
    // one Android channel for the game's notifications (the user can switch it off in Android's settings)
    if (window.SBNative.platform === 'android' && PN.createChannel) PN.createChannel({ id: 'moves', name: 'Your move & challenges', description: 'Friend games and the streak reminder', importance: 4, visibility: 1, vibration: true }).catch(() => {});
    // a tapped notification opens its game (or today's puzzle)
    const tapped = PN.addListener('pushNotificationActionPerformed', (a) => {
      const url = a && a.notification && a.notification.data && a.notification.data.url;
      if (!url) return;
      try { localStorage.setItem('spellbound.lastTap', JSON.stringify({ url, at: Date.now() })); } catch (e) { /* optional */ }
      // open it in place once the game is ready (a cold start delivers the tap before main.js has run)
      setTimeout(() => { if (window.SBOpenLink) { if (!window.SBOpenLink(url)) location.href = new URL(url, location.href).href; } else window.SBNative.pendingLink = url; }, 0);
    });
    if (tapped && typeof tapped.catch === 'function') tapped.catch(() => {});
  }

  // links: our own pages stay in the app (no new window), other sites go to the phone's browser
  document.addEventListener('click', (ev) => {
    const a = ev.target && ev.target.closest && ev.target.closest('a[href]');
    if (!a) return;
    let url; try { url = new URL(a.getAttribute('href'), location.href); } catch (e) { return; }
    if (url.origin === location.origin) { if (a.target) { ev.preventDefault(); location.href = url.href; } return; }
    if (/^https?:$/.test(url.protocol)) { ev.preventDefault(); window.open(url.href, '_system'); }
  }, true);
})();
