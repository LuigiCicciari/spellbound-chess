/* Spellbound Chess v1.7: the phone layout (feature flag ?phone=1, see main.js).
   Board first; under it only what you use mid-game; a tab bar (Play, Puzzle, Friends, Progress, Leaders); and sheets
   that slide over the live board for New game, Progress, Leaders, More and Settings.
   It MOVES the game's own buttons and panels into place rather than copying them, so every handler, state and saved
   setting keeps working exactly as before. The 3D board is never moved, resized by a sheet or rebuilt: the scene,
   camera and game in progress stay as they are while sheets open and close. Sheets keep their scroll position. */
(function () {
  'use strict';
  if (!window.SBPhone) return;
  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs, html) => { const e = document.createElement(tag); for (const k in attrs || {}) e.setAttribute(k, attrs[k]); if (html != null) e.innerHTML = html; return e; };
  const S = () => (window.SBState ? window.SBState() : {});
  const ICON = {
    play: '<path d="M12 2v4"/><path d="M10 4h4"/><path d="M8 10a4 4 0 0 1 8 0c0 2-1 3-2 4l1 4H9l1-4c-1-1-2-2-2-4z"/><path d="M6 22h12"/>',
    puzzle: '<path d="M13.5 6.5h4v3a2 2 0 1 0 0 4v4h-3a2 2 0 1 1-4 0h-4v-4a2 2 0 1 0 0-4v-3h3a2 2 0 1 1 4 0z"/>',
    friends: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14a6 6 0 0 1 3.5 6"/>',
    progress: '<path d="M12 2 14.5 9.5 22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z"/>',
    leaders: '<path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 6h3a3 3 0 0 1-3 4"/><path d="M7 6H4a3 3 0 0 0 3 4"/>',
    settings: '<circle cx="12" cy="12" r="3.2"/><path d="M10.3 2.5h3.4l.5 2.6 1.9.8 2.2-1.5 2.4 2.4-1.5 2.2.8 1.9 2.6.5v3.4l-2.6.5-.8 1.9 1.5 2.2-2.4 2.4-2.2-1.5-1.9.8-.5 2.6h-3.4l-.5-2.6-1.9-.8-2.2 1.5-2.4-2.4 1.5-2.2-.8-1.9-2.6-.5v-3.4l2.6-.5.8-1.9-1.5-2.2 2.4-2.4 2.2 1.5 1.9-.8z"/>',
    more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  };
  const svg = (name, size) => `<svg width="${size || 22}" height="${size || 22}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
  // the level you pick, said plainly (levels 1-3 are the game's own engine; 4-7 are Stockfish at rising strength)
  const LEVEL_INFO = {
    1: ['Apprentice', 'about 400', 'Still learning. Leaves pieces hanging often: a gentle start.'],
    2: ['Adept', 'about 800', 'Knows the basics, but still drops pieces now and then.'],
    3: ['Master', 'about 1200', 'Rarely gives pieces away and punishes loose ones.'],
    4: ['Archmage', 'about 1600', 'Stockfish begins here: a solid club player.'],
    5: ['Grand Archmage', 'about 2000', 'Strong. Plans ahead and turns small edges into wins.'],
    6: ['Elder', 'about 2400', 'Master strength, with very few mistakes.'],
    7: ['Eternal', 'about 2800', 'Close to full strength. Good luck.'],
  };

  const app = $('app'), stage = document.querySelector('.stage'), boardCol = document.querySelector('.board-col');

  /* ---------- header: sound and help stay; ⚙ settings is added; puzzle and friends move to the tab bar ---------- */
  const gear = el('button', { type: 'button', class: 'icon-btn ph-gear', id: 'phSettingsBtn', 'aria-label': 'Settings', title: 'Settings' }, svg('settings', 20));
  document.querySelector('.top-actions').insertBefore(gear, $('helpBtn'));

  /* ---------- under the board: status (already there), the play bar, the contextual main button ---------- */
  const bar = el('div', { class: 'ph-bar', id: 'phBar' });
  const toolsSlot = el('div', { class: 'ph-tools', id: 'phTools' });
  const moreBtn = el('button', { type: 'button', class: 'btn ph-more', id: 'phMoreBtn', 'aria-label': 'More: draw, resign, flip, watch, moves', 'aria-haspopup': 'dialog' }, svg('more', 18) + '<span>More</span>');
  bar.append(toolsSlot, moreBtn);
  const main = el('div', { class: 'ph-main', id: 'phMain' });
  const mainBtn = el('button', { type: 'button', class: 'btn primary ph-main-btn', id: 'phMainBtn' }, 'New game');
  const mainBtn2 = el('button', { type: 'button', class: 'btn ph-main-btn2', id: 'phMainBtn2', hidden: '' }, 'New game…');
  main.append(mainBtn, mainBtn2);
  boardCol.append(bar, main);
  toolsSlot.append($('casualRow'));                        // Undo, Hint, Danger: shown in Casual, as before
  const ratedTools = el('div', { class: 'row buttons ph-rated-tools', id: 'phRatedTools' });
  toolsSlot.append(ratedTools);                           // Draw and Resign come here in a Rated or friend game

  /* ---------- sheets ---------- */
  const scrim = el('div', { class: 'ph-scrim', id: 'phScrim', hidden: '' });
  const sheets = {};
  function makeSheet(id, title) {
    const sh = el('section', { class: 'ph-sheet', id: 'ph-' + id, role: 'dialog', 'aria-modal': 'false', 'aria-label': title, 'aria-hidden': 'true', inert: '' });
    sh.innerHTML = `<div class="ph-grip" aria-hidden="true"></div><div class="ph-sheet-head"><h2>${title}</h2><button type="button" class="ph-close" aria-label="Close ${title}">×</button></div><div class="ph-sheet-body"></div>`;
    sh.querySelector('.ph-close').onclick = () => closeSheet();
    sheets[id] = sh; return sh.querySelector('.ph-sheet-body');
  }
  const newBody = makeSheet('new', 'New game');
  const progBody = makeSheet('progress', 'Progress');
  const leadBody = makeSheet('leaders', 'Leaderboard');
  const moreBody = makeSheet('more', 'More');
  const setBody = makeSheet('settings', 'Settings');
  const friBody = makeSheet('friends', 'Friends');           // v1.8.1: Friends slides up like the other tabs
  document.body.append(scrim, ...Object.values(sheets));

  // Progress: runes, streak, embers, the next goal and the Shop (they explain the rewards), then your rating
  progBody.append(document.querySelector('.today-card'), document.querySelector('.rating-card'));
  // Leaders: the leaderboard card as it is (its tabs and live updates keep working)
  leadBody.append(document.querySelector('.card.ladder'));
  // More: the less frequent game actions, the moves list, typing a move, feedback
  const moreGrid = el('div', { class: 'ph-more-grid' });
  const camBtn = el('button', { type: 'button', class: 'btn', id: 'phCamReset' }, '⟲ Reset camera');
  const newFromMore = el('button', { type: 'button', class: 'btn', id: 'phNewFromMore' }, 'New game…');
  const casualGameTools = el('div', { class: 'row buttons', id: 'phMoreGameTools' });
  moreGrid.append(casualGameTools, el('div', { class: 'row buttons' }), newFromMore, camBtn);
  moreGrid.children[1].append($('flipBtn'), $('watchBtn'), $('viewBtn'));
  moreBody.append(moreGrid, document.querySelector('.card.moves'), $('typeForm'), $('fbFromStatus'));
  // Settings: animations and close-ups (moved from the game controls), sound
  const setWrap = el('div', { class: 'ph-settings' });
  setWrap.append($('speedSel').closest('label'), $('closeSel').closest('label'));
  const soundRow = el('div', { class: 'ph-setting-row' }, '<span>Sound</span>');
  const soundToggle = el('button', { type: 'button', class: 'btn', id: 'phSound' });
  soundToggle.onclick = () => { $('soundBtn').click(); syncSound(); };
  soundRow.append(soundToggle); setWrap.append(soundRow);
  // v1.12.0: notifications (or how to get them on an iPhone)
  const nWrap = el('div', { class: 'ph-push', id: 'phPush' });
  setWrap.append(nWrap);
  let pushNote = '';                                    // v1.13.3: a line after the name was cancelled (until the next tap)
  function renderPushSettings() {
    const P = window.SBPush; if (!P) { nWrap.hidden = true; return; }
    const st = P.state();
    if (!st.can && !st.needsHome) { nWrap.hidden = true; return; }
    nWrap.hidden = false;
    if (st.needsHome) { nWrap.innerHTML = '<div class="ph-setting-row"><span>Notifications</span></div><div class="small">On iPhone, add Spellbound to your Home Screen first (Share → “Add to Home Screen”), open it from there, then turn notifications on here.</div>'; return; }
    if (st.denied) { nWrap.innerHTML = '<div class="ph-setting-row"><span>Notifications</span><span class="small">Blocked</span></div><div class="small">' + (window.SBNative && window.SBNative.app ? 'They were turned off for Spellbound in your phone\'s settings (Settings → Apps → Spellbound Chess → Notifications). Allow them there to turn them on.' : 'They were turned off for this site in your phone\'s settings. Allow them there to turn them on.') + '</div>'; return; }
    // v1.13.3: what the game actually sends, and when (the server's rules in supabase-update-v1.12.0.sql)
    const what = '<div class="small ph-push-what">Friend games: a new challenge, an accepted challenge, your move (not while you\'re both playing quickly back and forth), and a game ending in checkmate, a drawn position or resignation. Streak reminder: one at 6 pm your time, only when your day streak is 2 or more and you haven\'t played that day.'
      + (st.on || (window.SBPush.hasName && window.SBPush.hasName()) ? '' : ' Turning them on asks you to pick a player name first.') + '</div>';
    const note = pushNote && !st.on ? `<div class="small ph-push-note" role="status">${pushNote}</div>` : '';
    nWrap.innerHTML = `<div class="ph-setting-row"><span>Notifications</span><button type="button" class="btn" id="phPushBtn" aria-pressed="${st.on}">${st.on ? 'On' : 'Off'}</button></div>` + note + what
      + (st.on ? `<div class="ph-setting-row ph-sub"><span>Your move &amp; challenges</span><button type="button" class="btn" data-pref="move" aria-pressed="${st.prefs.move !== false}">${st.prefs.move !== false ? 'On' : 'Off'}</button></div>`
        + `<div class="ph-setting-row ph-sub"><span>Streak reminder (6 pm)</span><button type="button" class="btn" data-pref="daily" aria-pressed="${st.prefs.daily !== false}">${st.prefs.daily !== false ? 'On' : 'Off'}</button></div>` : '');
    nWrap.querySelector('#phPushBtn').onclick = async () => {
      pushNote = '';
      if (window.SBPush.state().on) await window.SBPush.off();
      else { const r = await window.SBPush.on(); if (r && r.error === 'name') { pushNote = 'Notifications stay off until you pick a name.'; openSheet('settings'); } }   // v1.13.3: back where you were, still Off, and why
      renderPushSettings();
    };
    nWrap.querySelectorAll('[data-pref]').forEach((b) => { b.onclick = async () => { await window.SBPush.pref(b.dataset.pref, b.getAttribute('aria-pressed') !== 'true'); renderPushSettings(); }; });
  }
  window.SBPhoneSettings = renderPushSettings;
  setTimeout(renderPushSettings, 0);
  // v1.11.0: vibration, only where the phone's browser allows it
  if (window.SBAudio && window.SBAudio.canHaptics) {
    const hRow = el('div', { class: 'ph-setting-row' }, '<span>Vibration</span>');
    const hToggle = el('button', { type: 'button', class: 'btn', id: 'phHaptics' });
    const syncH = () => { const on = window.SBAudio.getHaptics(); hToggle.textContent = on ? 'On' : 'Off'; hToggle.setAttribute('aria-pressed', String(on)); };
    hToggle.onclick = () => { window.SBAudio.setHaptics(!window.SBAudio.getHaptics()); syncH(); };
    syncH(); hRow.append(hToggle); setWrap.append(hRow);
  }
  setWrap.append(el('div', { class: 'small' }, 'Animations: how fast the pieces move. Close-ups: the camera moves in for captures. During a game you can also tap <b>Skip</b> to end a capture early.'));
  setBody.append(setWrap);
  function syncSound() { const on = $('soundBtn').getAttribute('aria-pressed') !== 'false'; soundToggle.textContent = on ? 'On' : 'Off'; soundToggle.setAttribute('aria-pressed', String(on)); }
  syncSound();

  // New game: practice or leaderboard, level (with its name and what it plays like), colour, clock, one Start
  newBody.innerHTML = `
    <div class="ph-seg" role="radiogroup" aria-label="Game type">
      <button type="button" role="radio" data-mode="casual"><b>Casual</b><span>practice, undo and hints</span></button>
      <button type="button" role="radio" data-mode="rated"><b>Rated</b><span>counts on the leaderboard</span></button>
    </div>
    <div class="ph-field"><div class="ph-label">LEVEL</div>
      <div class="ph-levels" role="radiogroup" aria-label="Level">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<button type="button" role="radio" data-level="${n}" aria-label="Level ${n}, ${LEVEL_INFO[n][0]}">${n}</button>`).join('')}</div>
      <div class="ph-level-info" id="phLevelInfo" aria-live="polite"></div></div>
    <div class="ph-field"><div class="ph-label">YOU PLAY</div>
      <div class="ph-choices c3" role="radiogroup" aria-label="Colour"><button type="button" role="radio" data-color="w">♔ White</button><button type="button" role="radio" data-color="b">♚ Black</button><button type="button" role="radio" data-color="r">Random</button></div></div>
    <div class="ph-field"><div class="ph-label">CLOCK</div>
      <div class="ph-choices c4" role="radiogroup" aria-label="Clock"><button type="button" role="radio" data-clock="off">Off</button><button type="button" role="radio" data-clock="10+0">10 min</button><button type="button" role="radio" data-clock="5+0">5 min</button><button type="button" role="radio" data-clock="3+2">3+2</button></div></div>
    <button type="button" class="btn primary ph-start" id="phStart">Start game</button>`;
  const setSelect = (id, v) => { const s = $(id); if (s.value !== v) { s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); } };
  newBody.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { $(b.dataset.mode === 'rated' ? 'modeRated' : 'modeCasual').click(); renderNew(); }; });
  newBody.querySelectorAll('[data-level]').forEach((b) => { b.onclick = () => { setSelect('level', b.dataset.level); renderNew(); }; });
  newBody.querySelectorAll('[data-color]').forEach((b) => { b.onclick = () => { setSelect('color', b.dataset.color); renderNew(); }; });
  newBody.querySelectorAll('[data-clock]').forEach((b) => { b.onclick = () => { setSelect('clockSel', b.dataset.clock); renderNew(); }; });
  // Start uses the game's own New game, which asks before dropping a game in progress. If you confirm, that game is
  // recorded as a resignation (and saved, if rated); you already chose your next game here, so it starts straight away.
  $('phStart').onclick = () => { closeSheet(); setTimeout(() => (window.SBNewGame ? window.SBNewGame() : $('newBtn').click()), 0); };
  function renderNew() {
    const rated = $('modeRated').getAttribute('aria-checked') === 'true';
    newBody.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-checked', String((b.dataset.mode === 'rated') === rated)));
    const lv = Number($('level').value), [name, elo, what] = LEVEL_INFO[lv] || LEVEL_INFO[1];
    newBody.querySelectorAll('[data-level]').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.level) === lv)));
    $('phLevelInfo').innerHTML = `<b>Level ${lv} · ${name}</b> <span class="small">${elo}</span><div class="small">${what}</div>`;
    newBody.querySelectorAll('[data-color]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.color === $('color').value)));
    newBody.querySelectorAll('[data-clock]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.clock === $('clockSel').value)));
    $('phStart').textContent = rated ? 'Start rated game' : 'Start practice game';
  }

  /* ---------- v1.8.1 Friends as a sheet: the friend window's contents move in; main.js still opens and closes the window,
     and the sheet follows it (the window itself is never shown on a phone) ---------- */
  const fOverlay = $('friendOverlay'), fDialog = fOverlay.querySelector('.dialog.friend');
  [...fDialog.children].forEach((ch) => { if (ch.id !== 'friendTitle' && !ch.querySelector('#friendClose')) friBody.append(ch); });
  new MutationObserver(() => {
    if (!fOverlay.hidden && open !== 'friends') openSheet('friends');
    else if (fOverlay.hidden && open === 'friends') closeSheet();
  }).observe(fOverlay, { attributes: true, attributeFilter: ['hidden'] });

  /* ---------- tab bar ---------- */
  const tabs = el('nav', { class: 'ph-tabs', id: 'phTabs', 'aria-label': 'Sections' });
  const TABS = [['play', 'Play'], ['puzzle', 'Puzzle'], ['friends', 'Friends'], ['progress', 'Progress'], ['leaders', 'Leaders']];
  tabs.innerHTML = TABS.map(([k, t]) => `<button type="button" data-tab="${k}">${svg(k)}<span>${t}</span>${k === 'puzzle' || k === 'friends' ? '<i class="ph-dot" hidden></i>' : ''}</button>`).join('');
  document.body.append(tabs);
  tabs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    const k = b.dataset.tab;
    if (k === 'play') closeSheet();
    else if (k === 'puzzle') { closeSheet(); $('puzzleBtn').click(); }
    else if (k === 'friends') { if (open !== 'friends') $('friendBtn').click(); }
    else openSheet(k);
  });
  // the puzzle and friend dots follow the header buttons' dots
  const mirrorDot = (src, tab) => { const d = tabs.querySelector(`[data-tab=${tab}] .ph-dot`); const f = () => { d.hidden = $(src).hidden; }; f(); new MutationObserver(f).observe($(src), { attributes: true, attributeFilter: ['hidden'] }); };
  mirrorDot('puzzleDot', 'puzzle'); mirrorDot('friendDot', 'friends');

  /* ---------- opening and closing: the board underneath is left alone ---------- */
  let open = null, lastFocus = null;
  function openSheet(id) {
    if (open === id) return;
    if (id === 'settings' && window.SBPhoneSettings) window.SBPhoneSettings();   // v1.12.0: notification state may have changed
    if (open) hide(open);
    open = id; lastFocus = document.activeElement;
    const sh = sheets[id];
    if (id === 'new') renderNew();
    sh.removeAttribute('inert'); sh.setAttribute('aria-hidden', 'false'); sh.classList.add('open');
    scrim.hidden = false; requestAnimationFrame(() => scrim.classList.add('on'));
    document.body.classList.add('ph-sheet-open');
    markTabs();
    setTimeout(() => { const c = sh.querySelector('.ph-close'); if (c) c.focus({ preventScroll: true }); }, 30);
  }
  function hide(id) {
    const sh = sheets[id]; sh.classList.remove('open'); sh.setAttribute('aria-hidden', 'true'); sh.setAttribute('inert', '');
    if (id === 'friends') setTimeout(() => { if (open !== 'friends' && !$('friendOverlay').hidden) $('friendOverlay').hidden = true; }, 0);
  }
  let closeSheet = function () {
    if (!open) return;
    hide(open); open = null;
    scrim.classList.remove('on'); setTimeout(() => { if (!open) scrim.hidden = true; }, 220);
    document.body.classList.remove('ph-sheet-open');
    markTabs();
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
  };
  scrim.onclick = () => closeSheet();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) closeSheet(); });
  function markTabs() { tabs.querySelectorAll('[data-tab]').forEach((b) => { const st = S(), on = b.dataset.tab === (open === 'progress' || open === 'leaders' || open === 'friends' ? open : st.puzzle && !st.lesson ? 'puzzle' : 'play'); b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }); }
  markTabs();
  // sheets that close themselves: a game action, a new game, a puzzle or friend dialog taking over
  ['flipBtn', 'watchBtn', 'viewBtn', 'drawBtn', 'resignBtn'].forEach((id) => $(id) && $(id).addEventListener('click', () => { if (open === 'more') closeSheet(); }));
  $('typeForm').addEventListener('submit', () => { if (open === 'more') setTimeout(closeSheet, 0); });
  $('twBuy') && $('twBuy').addEventListener('click', () => closeSheet());
  gear.onclick = () => (open === 'settings' ? closeSheet() : openSheet('settings'));
  moreBtn.onclick = () => (open === 'more' ? closeSheet() : openSheet('more'));
  newFromMore.onclick = () => openSheet('new');
  camBtn.onclick = () => { const r = document.querySelector('.cam-reset'); if (r) r.click(); closeSheet(); };

  // captured pieces float on the board's corners (they used to sit in rows around it)
  document.querySelector('.board-wrap').append($('trayTop'), $('trayBottom'));

  /* ---------- skip: end a move's animation (a capture close-up included) early ---------- */
  const skip = el('button', { type: 'button', class: 'ph-skip', id: 'phSkip', hidden: '', 'aria-label': 'Skip this animation' }, 'Skip ›');
  document.querySelector('.board-wrap').append(skip);
  skip.onclick = (e) => { e.stopPropagation(); if (window.SBHurry) window.SBHurry(); skip.hidden = true; };

  /* ---------- the contextual main button, Draw/Resign placement, skip, kept in step with the game ---------- */
  let mainAct = null, mainAct2 = null, last = '';
  function sync() {
    const s = S();
    // a game is under way from its first move (or while the stones make their first move when you play Black)
    const playing = !s.over && !s.watching && !s.review && (s.moves >= 1 || s.friend || s.phase === 'engine' || s.phase === 'animating' || (s.phase === 'intro' && !s.welcome)) && ['player', 'engine', 'animating', 'intro'].includes(s.phase);   // v1.7.4: a new game's "armies rise" counts as playing
    // Draw and Resign: under the board in a Rated or friend game (Undo/Hint/Danger are hidden there); in More otherwise
    const ratedLike = $('casualRow').hidden;
    const home = ratedLike ? ratedTools : casualGameTools;
    if ($('drawBtn').parentNode !== home) home.append($('drawBtn'), $('resignBtn'));
    // the main button: New game when idle, out of the way during a match, Play again / next step after a result
    let key, t1 = '', t2 = '';
    if (s.puzzle || s.welcome) key = 'none';
    else if (playing) { key = 'playing'; t1 = 'New game'; mainAct = () => openSheet('new'); }   // minimized during a match
    else if (s.over && !s.resultOpen) {
      key = 'after:' + s.nextStep + '|' + s.again;
      if (s.friend) { t1 = s.again || 'Rematch'; mainAct = () => $('againBtn').click(); t2 = ''; }
      else if (/^(Play|Next:) Level/.test(s.nextStep)) { t1 = s.nextStep.replace(/^Play Level/, 'Next: Level'); mainAct = () => $('nextStepBtn').click(); t2 = 'Play again'; mainAct2 = () => $('againBtn').click(); }
      else { t1 = 'Play again'; mainAct = () => $('againBtn').click(); t2 = 'New game…'; mainAct2 = () => openSheet('new'); }
    } else { key = 'idle'; t1 = 'New game'; mainAct = () => openSheet('new'); }
    if (key !== last) {
      last = key;
      main.hidden = key === 'none';
      document.body.classList.toggle('ph-playing', key === 'playing');
      mainBtn.classList.toggle('primary', key !== 'playing'); mainBtn.classList.toggle('ph-min', key === 'playing');
      mainBtn.textContent = t1; mainBtn2.textContent = t2; mainBtn2.hidden = !t2;
    }
    newFromMore.hidden = !playing;                          // mid-game, New game waits in More
    skip.hidden = !(s.phase === 'animating' && window.SBHurry);
  }
  mainBtn.onclick = () => mainAct && mainAct();
  mainBtn2.onclick = () => mainAct2 && mainAct2();
  setInterval(sync, 200); sync();
  // a result card, puzzle or friend dialog opening on top closes any sheet first (the board underneath is untouched)
  ['resultOverlay', 'puzzleOverlay', 'nameOverlay', 'shopOverlay', 'helpOverlay'].forEach((id) => {
    const o = $(id); if (!o) return;
    new MutationObserver(() => { if (!o.hidden && open) closeSheet(); }).observe(o, { attributes: true, attributeFilter: ['hidden'] });
  });
  /* ---------- v1.7.4 result card: the outcome and rewards first; one main action, one second, the rest small ---------- */
  const rDialog = $('resultOverlay').querySelector('.dialog');
  const rActions = el('div', { class: 'ph-result-actions', id: 'phResultActions' });
  const rMain = el('div', { class: 'ph-ra-main' }), rMore = el('div', { class: 'ph-ra-more' });
  rActions.append(rMain, rMore);
  const rSide = el('div', { class: 'ph-result-side' });           // the actions as one block (a column of its own when sideways)
  rDialog.querySelector('.dialog-buttons').before(rSide);
  rSide.append(rActions, rDialog.querySelector('.dialog-buttons'), $('saveNote'), rDialog.querySelector('.fb-line'));
  rMore.append($('shareWinBtn'), $('reportBtn'), $('replayBtn'));      // v1.9.0: Share a win
  function arrangeResult() {
    const next = $('nextStepBtn'), again = $('againBtn');
    const up = !$('nextStep').hidden && /^Play Level/.test(next.textContent);
    const order = up ? [next, again] : !$('nextStep').hidden ? [again, next] : [again];
    rMain.replaceChildren(...order.filter((b) => !b.hidden || b === next));
    [next, again].forEach((b) => b.classList.remove('primary'));
    order[0].classList.add('primary');
    if (up) next.textContent = next.textContent.replace(/^Play Level (\d)$/, (m, n) => `Next: Level ${n}`);
    // "Not rated" / "Friend game · not rated" is a note, not a headline
    const d = $('resultDelta'); d.classList.toggle('ph-quiet', /not rated|unrated/i.test(d.textContent));
    rMore.hidden = $('reportBtn').hidden && $('replayBtn').hidden && $('shareWinBtn').hidden;
    // open at the top: the outcome first, whatever got focus
    requestAnimationFrame(() => { rDialog.scrollTop = 0; setTimeout(() => { rDialog.scrollTop = 0; }, 60); });
  }
  new MutationObserver(() => { if (!$('resultOverlay').hidden) arrangeResult(); }).observe($('resultOverlay'), { attributes: true, attributeFilter: ['hidden'] });

  /* ---------- v1.7.4 turn status: whose move it is, always obvious, also from a sheet ---------- */
  const statusline = document.querySelector('.statusline');
  function turnOf(s) {
    if (s.over) return 'over';
    if (s.puzzle) return s.phase === 'player' ? 'you' : 'them';
    if (s.watching || s.review || s.welcome) return 'none';
    if (s.phase === 'player') return 'you';
    if (s.phase === 'engine' || s.phase === 'animating') return 'them';
    return 'none';
  }
  let lastTurn = '';
  function syncTurn() {
    const t = turnOf(S());
    if (t === lastTurn) return;
    lastTurn = t; statusline.dataset.turn = t;
    const play = tabs.querySelector('[data-tab=play]');
    play.dataset.turn = t;
    play.setAttribute('aria-label', t === 'you' ? 'Play, your move' : t === 'them' ? 'Play, waiting for the other side' : t === 'over' ? 'Play, game over' : 'Play');
  }
  setInterval(syncTurn, 200); syncTurn();
  setInterval(markTabs, 500);                         // v1.11.1: the Puzzle tab is lit while a puzzle is on
  // react to the status line at once, not on the next 200 ms tick (no flash of the big button or a stale marker)
  new MutationObserver(() => { sync(); syncTurn(); }).observe($('status'), { childList: true, characterData: true, subtree: true });
  // coming back to the board from a sheet or another tab: the status line pulses once so you see whose move it is
  const pulse = () => { statusline.classList.remove('ph-pulse'); void statusline.offsetWidth; statusline.classList.add('ph-pulse'); };
  const _close = closeSheet;
  closeSheet = function () { const was = open; _close(); if (was) pulse(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pulse(); });
  ['friendOverlay', 'puzzleOverlay', 'shopOverlay', 'helpOverlay', 'nameOverlay'].forEach((id) => {
    const o = $(id); if (!o) return;
    new MutationObserver(() => { if (o.hidden) pulse(); }).observe(o, { attributes: true, attributeFilter: ['hidden'] });
  });
  document.body.classList.add('ph-ready');
})();
