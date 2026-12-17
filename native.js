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

  // links: our own pages stay in the app (no new window), other sites go to the phone's browser
  document.addEventListener('click', (ev) => {
    const a = ev.target && ev.target.closest && ev.target.closest('a[href]');
    if (!a) return;
    let url; try { url = new URL(a.getAttribute('href'), location.href); } catch (e) { return; }
    if (url.origin === location.origin) { if (a.target) { ev.preventDefault(); location.href = url.href; } return; }
    if (/^https?:$/.test(url.protocol)) { ev.preventDefault(); window.open(url.href, '_system'); }
  }, true);
})();
