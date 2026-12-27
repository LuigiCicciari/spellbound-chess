/* Spellbound Chess — game flow, controls and panels. */
(function () {
  'use strict';
  const { Game, typeOf, colorOf } = window.SBRules;
  const LEVELS = window.SBEngine.LEVELS;
  const $ = (id) => document.getElementById(id);
  // v1.5.0: the guarded store from account.js (a stale tab can't write a player's items); plain storage if it didn't load
  const store = window.SBStore || {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  const switchRecovered = window.SBSwitch ? window.SBSwitch.recover() : null;   // finish or undo a half-done profile switch
  // an interrupted switch is being finished (or can't be, for lack of storage): the game doesn't start on half a profile
  if (switchRecovered === 'wait' || (window.SBSwitch && window.SBSwitch.blocked)) {
    const box = document.createElement('div'); box.className = 'switch-hold'; box.setAttribute('role', 'status');
    const blockedText = "This browser's storage is full, so a profile switch couldn't be finished. Nothing has been lost. Free some space (for example, clear other sites' data) and reload.";
    box.textContent = window.SBSwitch.blocked ? blockedText : 'Finishing a profile switch…';
    document.body.appendChild(box);
    window.addEventListener('sb-switch-blocked', () => { box.textContent = blockedText; });
    return;
  }
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- state ---------- */
  const profile = store.get('spellbound.profile', null) || { player_id: uuid(), handle: '' };
  const randomHex = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map((x) => x.toString(16).padStart(2, '0')).join(''); };
  if (!profile.secret) profile.secret = randomHex(24);
  store.set('spellbound.profile', profile);
  const settings = Object.assign({ sound: true, seenHelp: false, level: 1, color: 'w', clock: 'off', speed: 'normal', closeups: 'on' }, store.get('spellbound.settings', {}));
  if (!settings.mode) settings.mode = profile.handle ? 'rated' : 'casual'; // newcomers start in Casual
  if (settings.danger === undefined) settings.danger = true;
  const saveSettings = () => store.set('spellbound.settings', settings);

  let game = new Game();
  let playerColor = 'w';
  let level = settings.level;
  let phase = 'idle'; // player | engine | animating | over | replay
  let selected = null, pointerDownSq = null, dragStarted = false, downPos = null, pendingCycle = null;
  let lastMove = null, gameOver = null, gameStart = Date.now(), savedThisGame = false;
  const newGid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  let gameGid = newGid();   // v1.1.10: each game's own id, so its unsent record never overwrites another game's
  let book = null, ladderData = null, ladderTab = 'all';
  let promoResolve = null, confirmResolve = null; // open dialogs that must close when a game ends
  let gameToken = 0;
  let unrated = false;   // true if this game fell back from Stockfish to the built-in engine
  let gameTicket = null; // v1.5.10: the server's ticket for the rated game in progress
  // v1.5.10: a returning player on a new phone or computer hits one of these; tell them how to bring their player over
  const NAME_TAKEN = 'That name is taken. If it’s yours from another phone or computer, open ✎ there, copy your Recovery code, and paste it here under "Recovery code". Otherwise, try another name.';
  const NEW_DEVICE = 'This player is set up on another phone or computer. Open ✎ there, copy your Recovery code, and paste it here under ✎ → "Recovery code" to play as them on this device.';
  let mode = settings.mode; // 'casual' | 'rated', fixed for the whole game once it starts
  const rated = () => mode === 'rated';
  let clock = null;      // { w, b, inc, run, last } in ms when clock mode is on

  const svg = $('board');
  const webglOK = () => { try { const c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl'))); } catch (e) { return false; } };
  let R = null;
  /* v1.6 polish (sky, a camera you can turn, sharper battles and wins, the next goal), shown with ?polish=1 while it is
     tried and remembered per browser like ?accounts=1; ?polish=0 turns it off. */
  try {
    // v1.6: the polished look is the default. ?polish=0 turns it off on this device (remembered), ?polish=1 back on.
    if (/[?&]polish=1/.test(location.search)) localStorage.setItem('spellbound.polishFlag', 'true');
    if (/[?&]polish=0/.test(location.search)) localStorage.setItem('spellbound.polishFlag', 'false');
    window.SBPolish = localStorage.getItem('spellbound.polishFlag') !== 'false';
  } catch (e) { window.SBPolish = true; }
  if (window.SBPolish) document.documentElement.classList.add('polish');
  /* v1.7: the phone layout (board first, a tab bar, sheets that slide over the live board). On by default since v1.7.6;
     ?phone=0 turns it off for this browser (remembered), ?phone=1 turns it back on. Only on a touch phone and never
     inside an embed (Tableau), so desktops, tablets and dashboards keep their layout. The layout lives in phone.js. */
  try {
    if (/[?&]phone=1/.test(location.search)) localStorage.removeItem('spellbound.phoneUI');
    if (/[?&]phone=0/.test(location.search)) localStorage.setItem('spellbound.phoneUI', 'false');
    const inFrame = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
    // in the Android/iPhone app it is a phone by definition (an emulator may report a mouse, or a 0 screen at the very start)
    const inApp = !!(window.SBNative && window.SBNative.app);
    const shortSide = Math.min(screen.width || innerWidth, screen.height || innerHeight) || Math.min(innerWidth, innerHeight);
    const phoneSized = (window.matchMedia('(pointer: coarse)').matches || inApp) && shortSide <= 500;
    window.SBPhone = localStorage.getItem('spellbound.phoneUI') !== 'false' && phoneSized && !inFrame;
  } catch (e) { window.SBPhone = false; }
  if (window.SBPhone) {
    document.documentElement.classList.add('phone-ui');
    const vp = document.querySelector('meta[name=viewport]');
    if (vp) vp.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover');   // safe areas (notch, home bar)
  }
  if (window.SBRender3D && webglOK() && !/[?&]flat\b/.test(location.search)) {
    try { $('board3d').hidden = false; svg.style.display = 'none'; R = window.SBRender3D.create($('board3d')); } catch (e) { R = null; window.SB3DError = 'the 3D board could not start (' + ((e && e.message) || e) + ')'; }
  }
  const flatWhy = /[?&]flat\b/.test(location.search) ? null
    : !window.SBRender3D ? (window.SB3DError || 'the 3D files did not load')
    : !webglOK() ? 'this window has WebGL (3D graphics) turned off' : window.SB3DError || null;
  if (!R) { $('board3d').hidden = true; svg.style.display = ''; R = window.SBRender.create(svg); }
  const boardEl = R.el || svg;
  { // the captured-pieces tray sits just above the status line; the line can wrap to two rows on phones
    const sl = document.querySelector('.statusline');
    if (sl && window.ResizeObserver) new ResizeObserver(() => sl.parentElement.style.setProperty('--slh', sl.offsetHeight + 'px')).observe(sl);
  }
  if (/[?&]debug3d\b/.test(location.search)) window.SBR = R;   // test hook for staging animations; nothing reads it
  $('viewBtn').hidden = !R.is3D;
  document.body.classList.toggle('is3d', !!R.is3D);
  if (window.SBPhone) document.documentElement.classList.toggle('ph-3d', !!R.is3D);
  let watching = false;
  let friend = null;   // v1.2.0: the friend game on the board { id, code, opp, ply, status, drawOffer, … }, else null

  /* ---------- engine (Web Worker, with a main-thread fallback) ---------- */
  let worker = null, reqId = 0;
  const pending = new Map();
  try {
    worker = new Worker('engine.worker.js?v=1.5.8');
    worker.onmessage = (e) => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); p(e.data); } };
    worker.onerror = () => { worker = null; };
  } catch (e) { worker = null; }
  async function askEngine(payload) {
    const L = LEVELS[payload.level];
    if (payload.kind !== 'eval' && L && L.stockfish && window.SBStockfish && !unrated) {
      try {
        const left = clock ? clock[game.turn] : Infinity;
        const movetime = Math.max(150, Math.min(900, left / 40));
        const move = await window.SBStockfish.bestMove(payload.fen, L.elo, movetime);
        if (move) return { move };
      } catch (e) {
        unrated = true;
        toast(`Stockfish could not load, so the built-in engine is playing.${rated() ? ' This game won\'t be rated.' : ''}`, 4500);
      }
    }
    return askWorker(payload);
  }
  function askWorker(payload) {
    return new Promise((resolve) => {
      if (worker) {
        const id = ++reqId; pending.set(id, resolve);
        worker.postMessage(Object.assign({ id }, payload));
        setTimeout(() => { if (pending.has(id)) { pending.delete(id); resolve(local(payload)); } }, 8000);
      } else setTimeout(() => resolve(local(payload)), 30);
    });
  }
  function local(p) {
    if (p.kind === 'eval') return { value: window.SBEngine.evalFor(p.fen, p.color) };
    return { move: window.SBEngine.chooseMove(p.fen, p.level, { sanHistory: p.sanHistory, book: p.book }) };
  }

  /* ---------- opening book (optional file) ---------- */
  // Opening explorer ("What real players did"): built for an optional opening_tree.json made from a Lichess games
  // export. The data was never added, so the button stays hidden; v1.1.7 stops requesting the missing file.
  // To turn it on: add opening_tree.json to the site and restore
  //   fetch('opening_tree.json').then((r) => (r.ok ? r.json() : null)).then((j) => { book = j; updateHint(); }).catch(() => {});

  /* ---------- UI helpers ---------- */
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms || 2200);
  }
  function setStatus(text, isCheck) { const s = $('status'); s.textContent = text; s.classList.toggle('check', !!isCheck); }
  function confirmBox(title, text, labels) {
    return new Promise((resolve) => {
      $('confirmTitle').textContent = title; $('confirmText').textContent = text; $('confirmOverlay').hidden = false;
      $('confirmYes').textContent = (labels && labels.yes) || 'Yes'; $('confirmNo').textContent = (labels && labels.no) || 'No';
      const done = (v) => { $('confirmOverlay').hidden = true; $('confirmYes').onclick = $('confirmNo').onclick = null; confirmResolve = null; $('confirmYes').textContent = 'Yes'; $('confirmNo').textContent = 'No'; resolve(v); };
      confirmResolve = done;
      $('confirmYes').onclick = () => done(true); $('confirmNo').onclick = () => done(false);
      $('confirmYes').focus();
    });
  }

  function refreshMarks(extra) {
    const st = Object.assign({ lastMove }, extra || {});
    st.check = game.inCheck() ? game.kingSquare(game.turn) : null;
    st.danger = dangerSquares();
    R.mark(st);
    if (R.setTurn) R.setTurn(game.turn, game.inCheck());
  }

  const openingOf = (sans) => (window.SBOpenings ? window.SBOpenings.name(sans) : '');
  function renderMoves() {
    const ol = $('moveList'); ol.innerHTML = '';
    if (window.SBPolish) ol.closest('.card').classList.toggle('no-moves', !game.sanHistory.length && !puzzle);   // v1.6: no empty Moves box
    const op = puzzle ? '' : openingOf(game.sanHistory); $('openingName').textContent = op ? '· ' + op : ''; $('openingName').title = op;
    const h = game.sanHistory;
    if (puzzle) { // a puzzle starts mid-game: number from the puzzle position, and Black may move first
      let n = puzzle.moveNo, i = 0;
      if (puzzle.firstColor === 'b') { const li = document.createElement('li'); li.innerHTML = `<b>${n}…</b>${h[0] || ''}`; ol.appendChild(li); i = 1; n++; }
      for (; i < h.length; i += 2, n++) { const li = document.createElement('li'); li.innerHTML = `<b>${n}.</b>${h[i]}${h[i + 1] ? ' ' + h[i + 1] : ''}`; ol.appendChild(li); }
    } else
    for (let i = 0; i < h.length; i += 2) {
      const li = document.createElement('li');
      li.innerHTML = `<b>${i / 2 + 1}.</b>${h[i]}${h[i + 1] ? ' ' + h[i + 1] : ''}`;
      ol.appendChild(li);
    }
    if (!$('moveList').closest('.moves').classList.contains('expanded')) {
      const items = [...ol.children]; items.slice(0, Math.max(0, items.length - 3)).forEach((li) => li.remove());
    } else ol.scrollTop = ol.scrollHeight;
  }

  function miniPiece(p) {
    const t = p.toUpperCase(), side = p === t ? 'w' : 'b';
    return `<svg viewBox="0 0 100 100" aria-label="${side === 'w' ? 'white' : 'black'} ${t}"><g class="pc ${side}">${window.SBRender.pieceMarkup(t)}</g></svg>`;
  }
  function renderTrays() {
    const takenBy = { w: [], b: [] };
    for (const m of game.moveHistory) if (m.captured) takenBy[colorOf(m.piece)].push(m.captured);
    const order = 'QRBNP';
    const sortP = (arr) => arr.sort((a, b) => order.indexOf(a.toUpperCase()) - order.indexOf(b.toUpperCase()));
    const top = R.orientation === 'w' ? 'b' : 'w'; // the side at the top of the board
    // v1.5.9: "+N" beside whoever is ahead on material, counted from the board (so promotions count too)
    const MV = { p: 1, n: 3, b: 3, r: 5, q: 9 };
    let diff = 0; for (const pc of game.board) if (pc && MV[pc.toLowerCase()]) diff += pc === pc.toUpperCase() ? MV[pc.toLowerCase()] : -MV[pc.toLowerCase()];
    const ahead = diff > 0 ? 'w' : diff < 0 ? 'b' : null;
    const lead = (side) => ahead === side ? `<span class="mat-lead" aria-label="ahead by ${Math.abs(diff)} points">+${Math.abs(diff)}</span>` : '';
    $('trayTop').innerHTML = sortP(takenBy[top]).map(miniPiece).join('') + lead(top);
    $('trayBottom').innerHTML = sortP(takenBy[top === 'w' ? 'b' : 'w']).map(miniPiece).join('') + lead(top === 'w' ? 'b' : 'w');
  }

  function syncBoard(rebuild) { if (rebuild !== false || !R.is3D) R.setPosition(game.board); refreshMarks(); renderMoves(); renderTrays(); updateHint(); updateButtons(); }

  /* Casual helper: your pieces (not the king) that are attacked and not defended, or attacked by a cheaper piece
     (a defended rook still loses material to a pawn). Pins and longer exchanges aren't considered, so it's a
     reminder, not a full blunder check. */
  const PVAL = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 100 };
  function dangerSquares() {
    if (puzzle || mode !== 'casual' || !settings.danger || watching || !playerColor || phase === 'over' || phase === 'replay' || phase === 'review') return [];
    const me = playerColor, them = me === 'w' ? 'b' : 'w', out = [], cheapest = new Array(64).fill(Infinity);
    for (let s = 0; s < 64; s++) {
      const p = game.board[s];
      if (p && colorOf(p) === them) for (const t of game.attacksFrom(s)) cheapest[t] = Math.min(cheapest[t], PVAL[typeOf(p)]);
    }
    for (let s = 0; s < 64; s++) {
      const p = game.board[s];
      if (!p || colorOf(p) !== me || typeOf(p) === 'K' || cheapest[s] === Infinity) continue;
      if (!game.attacked(s, me) || cheapest[s] < PVAL[typeOf(p)]) out.push(s);
    }
    return out;
  }
  function noteDanger() {
    const d = dangerSquares();
    if (d.length) $('status').textContent += ` · ⚠ ${d.length} piece${d.length > 1 ? 's' : ''} at risk`;
  }
  function updateMode() {
    const started = game.sanHistory.length > 0 && !watching && phase !== 'over' && phase !== 'review';
    const shown = started ? mode : settings.mode;   // during a game the switch shows the game's own mode
    $('modeCasual').setAttribute('aria-checked', String(shown === 'casual'));
    $('modeRated').setAttribute('aria-checked', String(shown === 'rated'));
    const queued = started && settings.mode !== mode;
    $('modeCasual').closest('.mode-switch').classList.toggle('locked', started);
    $('modeCasual').querySelector('span').textContent = queued && settings.mode === 'casual' ? 'next game' : 'practice';
    $('modeRated').querySelector('span').textContent = queued && settings.mode === 'rated' ? 'next game' : 'leaderboard';
    $('casualRow').hidden = mode !== 'casual';
    $('dangerBtn').setAttribute('aria-pressed', String(!!settings.danger));
  }
  /* v1.1.6: anonymous counts (GoatCounter: no cookies, no personal data). Event names only, never moves, names or IDs.
     Fails silently when the counter is blocked or not loaded. */
  function track(name) {
    try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: name, title: name, event: true }); } catch (e) { /* ad blocker etc. */ }
  }
  /* v1.5.8: do people come back? Anonymous counts only: 'visit-first', then once each 'return-d1' (the next day),
     'return-d2to7' and 'return-d8to30'. Worked out here from the date of the first visit, which stays on this device
     (spellbound.firstSeen); nothing that identifies the player is sent. GoatCounter loads after the page, so wait for it. */
  (function returnCounts() {
    try {
      const day = (d) => Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);   // local calendar day number
      const today = day(new Date()), first = Number(localStorage.getItem('spellbound.firstSeen'));
      let tag = null;
      if (!first) { localStorage.setItem('spellbound.firstSeen', String(today)); tag = 'visit-first'; }
      else {
        const gap = today - first;
        tag = gap === 1 ? 'return-d1' : gap >= 2 && gap <= 7 ? 'return-d2to7' : gap >= 8 && gap <= 30 ? 'return-d8to30' : null;
        const sent = JSON.parse(localStorage.getItem('spellbound.returnSent') || '[]');
        if (tag && sent.includes(tag)) tag = null;
        if (tag) localStorage.setItem('spellbound.returnSent', JSON.stringify(sent.concat(tag)));
      }
      if (tag) { let n = 0; const t = setInterval(() => { if (window.goatcounter && window.goatcounter.count) { clearInterval(t); track(tag); } else if (++n > 20) clearInterval(t); }, 1000); }
    } catch (e) { /* storage blocked: count nothing */ }
  })();
  let wakeLock = null, wakeBusy = false;
  async function syncWake() {
    const want = document.visibilityState === 'visible' &&
      ((puzzle && !puzzle.over) || (!watching && !(friend && phase === 'engine') && ['player', 'engine', 'animating'].includes(phase) && game.sanHistory.length > 0));
    if (wakeBusy || !navigator.wakeLock || want === !!wakeLock) return;
    wakeBusy = true;
    try {
      if (want) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
      else { const l = wakeLock; wakeLock = null; await l.release(); }
    } catch (e) { wakeLock = null; /* not allowed here (e.g. inside an iframe without permission): the screen just dims as usual */ }
    wakeBusy = false;
  }
  document.addEventListener('visibilitychange', () => syncWake());

  function updateModeChip() {
    const chip = $('modeChip'); if (!chip) return;
    document.body.classList.toggle('friend-game', !!friend);   // v1.2.0: the computer-game settings step aside
    const kind = puzzle ? 'puzzle' : watching ? 'watching' : friend ? 'friend' : (mode === 'rated' ? 'rated' : 'casual');
    chip.textContent = kind === 'puzzle' ? 'Puzzle' : kind === 'watching' ? 'Watching' : kind === 'friend' ? `vs ${friend.opp}` : kind === 'rated' ? 'Rated' : 'Casual';
    chip.className = `mode-chip ${kind}`;
    chip.title = kind === 'friend' ? 'Friend game: moves are saved, play whenever you have time. Not rated.' : kind === 'rated' ? 'This game counts on the leaderboard' : kind === 'casual' ? 'Practice game: undo, hints and warnings when a piece is at risk, not rated' : '';
  }

  function updateButtons() {
    friendNudgeRow();
    syncWake();
    updateModeChip();
    const casualTurn = mode === 'casual' && !watching && phase === 'player' && !puzzle;
    $('takebackBtn').disabled = !casualTurn || game.sanHistory.length < (playerColor === 'w' ? 2 : 3);
    $('sfHintBtn').disabled = !casualTurn;
    const live = !watching && (phase === 'player' || phase === 'engine');
    $('drawBtn').disabled = !!puzzle || !!lesson || !live || game.sanHistory.length < 2;
    $('resignBtn').disabled = !!puzzle || !!lesson || watching || !['player', 'engine', 'animating'].includes(phase) || (game.sanHistory.length < 1 && !(friend && friend.status === 'active'));
  }

  /* ---------- game flow ---------- */
  async function newGame() {
    endPuzzle();
    friend = null; $('againBtn').textContent = 'Play again';
    if (Object.keys(pendAll()).length) flushPending(true);
    if (reviewState) endReview(false);
    reportToken++; $('reportOverlay').hidden = true;
    gameToken++;
    $('resultOverlay').hidden = true; $('promo').hidden = true; $('hintPanel').hidden = true;
    R.setThinking('w', false); R.setThinking('b', false); R.showArrow(-1);
    game = new Game(); lastMove = null; gameOver = null; selected = null; savedThisGame = false; gameStart = Date.now(); gameGid = newGid();
    unrated = false; gameTicket = null;
    mode = settings.mode; updateMode();
    watching = false; $('watchBtn').textContent = '▶ Watch';
    initClock();
    level = Number($('level').value);
    const c = $('color').value;
    playerColor = c === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : c;
    R.setOrientation(playerColor, game.board);
    syncBoard();
    if (R.intro) {
      const token = gameToken; phase = 'intro'; updateButtons(); setStatus('The armies rise…');
      await R.intro();
      if (token !== gameToken) return;
    }
    clockStart(game.turn);
    requestTicket();
    if (game.turn === playerColor) { phase = 'player'; setStatus('Your move'); }
    else { phase = 'engine'; engineTurn(); }
    updateButtons();
  }
  /* v1.5.10: a rated game gets a ticket from the server as it starts; the save sends it back, and only a game with its
     ticket changes the rating. Offline at the start (or the server busy) just means this game won't count. */
  function requestTicket() {
    if (!rated() || watching || puzzle || friend || !profile.player_id) return;
    const gid = gameGid, lv = level, col = playerColor;
    window.SBLadder.gameTicket(profile.player_id, profile.secret, lv, col).then((t) => {
      if (gid !== gameGid || !t) return;
      gameTicket = t;
      if (phase !== 'over') notePending();         // the unsent "resigned" copy carries the ticket too
    });
  }

  /* v1.1.11: in a Casual game, once the stones are hopelessly behind (down a queen or more after move 10, and you
     still have mating material), they offer their surrender once: accept the win, or play on to checkmate.
     Rated games are always played to the end (the server only accepts "resign" from the player). */
  let surrenderAskedGid = null;
  function stonesShouldResign() {
    if (watching || puzzle || rated() || game.sanHistory.length < 20) return false;
    const me = playerColor, them = me === 'w' ? 'b' : 'w';
    const mine = material(me), theirs = material(them);
    const canMate = game.board.some((p) => p && colorOf(p) === me && 'QRP'.includes(typeOf(p))) || mine >= 6;
    return canMate && mine - theirs >= 9;
  }
  async function engineTurn() {
    const token = gameToken;
    if (surrenderAskedGid !== gameGid && stonesShouldResign()) {
      surrenderAskedGid = gameGid;
      setStatus('The stones offer their surrender');
      const accept = await confirmBox('The stones are beaten', 'They offer their surrender. Take the win now, or play on and finish them with checkmate?', { yes: 'Accept victory', no: 'Play on to checkmate' });
      if (token !== gameToken || phase === 'over') return;
      track(accept ? 'surrender-accepted' : 'surrender-declined');
      if (accept) { await endGame(playerColor === 'w' ? '1-0' : '0-1', 'resign'); return; }
    }
    phase = 'engine'; updateButtons();
    setStatus('The stones are thinking…');
    const side = game.turn;
    R.setThinking(side, true);
    const t0 = Date.now();
    const res = await askEngine({ fen: game.fen(), level, sanHistory: game.sanHistory.slice(), book });
    const minThink = 550 + Math.random() * 400;
    if (Date.now() - t0 < minThink) await wait(minThink - (Date.now() - t0));
    R.setThinking(side, false);
    if (token !== gameToken || phase !== 'engine') return;
    let ok = res && res.move ? await playMove(res.move) : false;
    if (!ok && token === gameToken && phase === 'engine') {
      const backup = await askWorker({ fen: game.fen(), level: Math.min(level, 4), sanHistory: game.sanHistory.slice(), book });
      if (token === gameToken && phase === 'engine' && backup && backup.move) ok = await playMove(backup.move);
      if (!ok) toast('The computer could not move.');
    }
  }

  async function playMove(spec) {
    if (phase === 'over' || phase === 'replay') return false;   // nothing moves once a game has ended
    const token = gameToken;
    const mover = game.turn;
    const played = game.move(spec);
    if (!played) return false;
    clockStop(mover, true);
    phase = 'animating'; selected = null; updateButtons(); R.showArrow(-1);
    R.mark({ lastMove: null });
    const byPlayer = !watching && colorOf(played.piece) === playerColor;
    if (byPlayer && !lesson) moveQuests(played);       // v1.4.0: quests count your captures, checks, castling, promotions (not in the tutorial)
    const danger = byPlayer && game.attacked(played.to, game.turn);
    if (!watching) setStatus(`${byPlayer ? 'You play' : (friend ? friend.opp + ' plays' : 'Stones play')} ${played.san}…`); // no stale "Hint · Your move" while pieces move
    if (token === gameToken) await R.animateMove(played, { hesitate: danger, celebrate: true });
    if (token !== gameToken) return true;
    lastMove = { from: played.from, to: played.to };
    syncBoard(false);
    if (lesson) { await lessonAfterMove(played, token); updateButtons(); return true; }
    if (puzzle) { await puzzleAfterMove(played, byPlayer, token); updateButtons(); return true; }
    if (friend) {                                       // v1.2.0: your move is saved on the server before anything else happens
      if (byPlayer && !(await friendSendMove(played, token))) return true;
      if (token !== gameToken) return true;
    } else if (!watching) { notePending(); if (game.sanHistory.length <= 2) updateMode(); if (game.sanHistory.length === 1) track('game-start-' + (rated() ? 'rated' : 'casual')); }
    const moverName = colorOf(played.piece) === playerColor ? 'You' : (friend ? friend.opp : 'Stones');
    const st = game.status();
    if (st) { await endGame(st.result, st.reason); return true; }
    clockStart(game.turn);
    if (R.noticeThreats) { // pieces newly attacked by the piece that just moved turn to look at it
      const side = colorOf(game.board[played.to]);
      R.noticeThreats(played.to, game.attacksFrom(played.to).filter((s) => game.board[s] && colorOf(game.board[s]) !== side && typeOf(game.board[s]) !== 'K'));
    }
    if (game.inCheck()) { R.pulseCheck(); if (R.checkGuard) R.checkGuard(game.kingSquare(game.turn)); if (R.thunder) R.thunder(); }
    if (watching) { setStatus(`Watching · ${colorOf(played.piece) === 'w' ? 'Moonstone' : 'Obsidian'} played ${played.san}`); engineTurn(); }
    else if (game.turn === playerColor) { phase = 'player'; setStatus(game.inCheck() ? 'Check! Your move' : `${moverName !== 'You' ? plainMove(moverName, played) + ' · ' : ''}Your move`, game.inCheck()); refreshMarks(); noteDanger(); }
    else if (friend) { if (friend.server) friendSettle(friend.server); }
    else { engineTurn(); }
    updateButtons();
    return true;
  }

  async function endGame(result, reason) {
    if (phase === 'over') return;                       // a game ends once (e.g. flag while a dialog was open)
    { // resigning (or flagging) while the last move was still animating: if that move already ended the game, it counts
      const st = game.status();
      if (st && st.over && reason !== st.reason) { result = st.result; reason = st.reason; }
    }
    const wasRated = rated();                           // decided now: the mode switch can't change a finished game
    if (friend) { if (friend.status === 'active' || friend.endedLive) track('friend-finish'); } else if (!watching) track('game-end-' + (wasRated ? 'rated' : 'casual'));
    const endToken = gameToken;                         // if a new game starts during the ending, the pending record saves this one
    phase = 'over'; selected = null; updateButtons(); clockStop(null, false);
    {
      const pw = (result === '1-0' && playerColor === 'w') || (result === '0-1' && playerColor === 'b');
      const res = result === '1/2-1/2' ? 'D' : pw ? 'W' : 'L';
      if (wasRated && !unrated && !watching && profile.handle && profile.start && game.sanHistory.length >= 2) pendSet(gameGid, recordFor(res, reason));
      else pendDel(gameGid);
    }
    updateMode(); setTimeout(() => offerUpdate(), 2500);
    if (promoResolve) promoResolve(null);
    if (confirmResolve) confirmResolve(false);
    R.setThinking('w', false); R.setThinking('b', false);
    const playerWon = (result === '1-0' && playerColor === 'w') || (result === '0-1' && playerColor === 'b');
    const draw = result === '1/2-1/2';
    gameOver = { result, reason, res: draw ? 'D' : playerWon ? 'W' : 'L' };
    lastReward = null;                                  // v1.3.0: runes and streak for a game that really finished here
    if (!watching && !puzzle && (!friend || friend.status === 'active' || friend.endedLive)) {
      lastReward = award(gameRunes(gameOver.res, game.sanHistory.length), 'game');
      rewardNotes = lastReward.notes = [];              // v1.4.0: quests and badges this game completed
      gameQuests(gameOver.res, reason, game.sanHistory.length);
      rewardNotes = null;
    }
    if (reason === 'checkmate') {
      const loser = result === '1-0' ? 'b' : 'w';
      setStatus('Checkmate');
      if (R.setAlert) R.setAlert('mate', loser === 'w' ? 'b' : 'w');
      await (R.surrender || R.topple)(game.kingSquare(loser));
    } else if (draw) {
      setStatus('Draw');
      await R.bow([game.kingSquare('w'), game.kingSquare('b')]);
    } else if (reason === 'resign' && playerWon) {
      setStatus(friend ? `${friend.opp} resigned` : 'The stones resign');
      if (R.surrender) await R.surrender(game.kingSquare(playerColor === 'w' ? 'b' : 'w'));
    } else if (friend) setStatus(playerWon ? 'You win' : reason === 'resign' ? 'You resigned' : 'Game over');
    else setStatus(reason === 'timeout' ? (playerWon ? 'The stones ran out of time' : 'You ran out of time') : (playerWon ? 'You win' : 'You resigned'));
    if (endToken !== gameToken) return;
    if (watching) {
      const token = gameToken;
      setStatus(`${draw ? 'Draw' : (result === '1-0' ? 'Moonstone' : 'Obsidian') + ' wins'} ${REASONS[reason] || ''} · next battle soon…`);
      await wait(4500);
      if (watching && token === gameToken) startWatch();
      return;
    }
    if (playerWon) window.SBAudio.play('chime');
    showResult();
    if (wasRated && !unrated && profile.handle && profile.start && game.sanHistory.length >= 2) saveGame(); // rated games save themselves
  }

  const REASONS = { checkmate: 'by checkmate', stalemate: 'by stalemate', threefold: 'by threefold repetition', fifty_move: 'by the 50-move rule',
    insufficient: 'by insufficient material', resign: 'by resignation', draw_agreed: 'by agreement', timeout: 'on time',
    abandoned: '(no move for 14 days)', left: '(they deleted their data)' };
  const RESULT_DRAW_TIMEOUT = 'on time (the other side had no way to checkmate)';

  function myStats() {
    const p = ladderData && ladderData.me;
    return p ? Object.assign({ history: ladderData.history }, p)
      : { rating: profile.start || 800, games: 0, w: 0, d: 0, l: 0, history: [], best: 0, rank: null };
  }

  function showResult() {
    const { res, reason } = gameOver;
    $('resultTitle').textContent = res === 'W' ? 'Victory!' : res === 'D' ? 'Draw' : 'Defeat';
    $('resultOverlay').querySelector('.dialog').dataset.res = res;          // v1.6: the card's look follows the result
    const why = reason === 'timeout' && res === 'D' ? RESULT_DRAW_TIMEOUT : (REASONS[reason] || '');
    $('resultTip').hidden = !(reason === 'stalemate' && material(playerColor) > material(playerColor === 'w' ? 'b' : 'w'));
    $('resultSub').textContent = `${res === 'W' ? 'You beat' : res === 'D' ? 'You drew with' : 'You lost to'} Level ${level} ${LEVELS[level].name} ${why} in ${Math.ceil(game.sanHistory.length / 2)} move${Math.ceil(game.sanHistory.length / 2) === 1 ? '' : 's'}.`;
    // v1.9.0: a win is worth sharing (with your invite link)
    const winMoves = Math.ceil(game.sanHistory.length / 2);
    $('shareWinBtn').hidden = res !== 'W';
    $('shareWinBtn').onclick = async () => shareOut(`⚔️ I beat Level ${level}, ${LEVELS[level].name}, at Spellbound Chess in ${winMoves} move${winMoves === 1 ? '' : 's'}. Your turn?`, await inviteLink(), 'win');
    setTimeout(() => checkInviteNews(), 5000);         // a first game may have just earned an invite reward
    $('againBtn').textContent = friend ? 'Rematch' : 'Play again';
    showRewardLine($('rewardLine'), lastReward);
    if (friend) {                                       // v1.2.0: friend games aren't rated
      const n = Math.ceil(game.sanHistory.length / 2);
      $('resultSub').textContent = `${res === 'W' ? 'You beat' : res === 'D' ? 'You drew with' : 'You lost to'} ${friend.opp} ${why}${n ? ` in ${n} move${n === 1 ? '' : 's'}` : ''}.`;
      $('resultDelta').className = 'result-delta neutral quiet'; $('resultDelta').textContent = 'Friend game · not rated';
      $('saveBtn').hidden = true; $('joinBtn').hidden = true; $('nextStep').hidden = true;
      $('saveNote').textContent = friend.canRematch === false ? '' : `Rematch swaps colours. ${friend.opp} sees it in their games.`;
      $('againBtn').hidden = friend.canRematch === false;
      $('reportBtn').hidden = game.sanHistory.length < 2;
      $('resultOverlay').hidden = false;
      ($('againBtn').hidden ? $('replayBtn') : $('againBtn')).focus();
      return;
    }
    $('againBtn').hidden = false;
    const me = myStats();
    const d = window.SBLadder.preview(me.rating, me.games, LEVELS[level].elo, res);
    const el = $('resultDelta');
    el.className = 'result-delta ' + (d > 0.5 ? 'good' : d < -0.5 ? 'alert' : 'neutral');
    el.textContent = `${d > 0.5 ? '▲ +' : d < -0.5 ? '▼ −' : '■ ±'}${Math.abs(Math.round(d))}`;
    if (window.SBPolish && rated() && !unrated && profile.handle) {      // v1.6: where the rating goes
      const to = document.createElement('span'); to.className = 'delta-to';
      to.textContent = `${Math.round(me.rating)} → ${Math.round(me.rating + d)}`; el.appendChild(to);
    }
    const auto = !!(profile.handle && profile.start);
    $('saveBtn').disabled = unrated; $('saveBtn').textContent = auto ? 'Saving…' : 'Save to leaderboard';
    $('saveNote').textContent = unrated ? 'Stockfish could not load during this game, so it can\'t be rated.' : auto ? '' : 'Choose a name to join the leaderboard. After that, rated games save automatically.';
    if (unrated) { el.textContent = 'Unrated game'; el.classList.add('quiet'); $('saveBtn').textContent = 'Not rated'; }
    $('saveBtn').hidden = !rated();
    if (!rated()) { $('saveBtn').disabled = true; $('saveBtn').textContent = 'Casual game'; el.className = 'result-delta neutral quiet'; el.textContent = 'Not rated'; $('saveNote').textContent = 'Switch to Rated before your next game to play for the leaderboard.'; }
    // v1.1.9 / v1.8: after a Casual game, invite a newcomer onto the leaderboard (no sign-up, one name), whatever the result;
    // a player who already has a name gets one tap to make the next game Rated
    const long = game.sanHistory.length >= 2, live = window.SBLadder.isLiveConfigured();
    const invite = !rated() && long && live && !profile.handle;
    const nudge = !rated() && long && live && !!profile.handle && settings.mode !== 'rated';
    $('joinBtn').hidden = !(invite || nudge);
    $('joinBtn').textContent = invite ? 'Pick a name' : 'Play rated next';
    if (invite) $('saveNote').textContent = res === 'W' ? 'Nice win! Pick a name (no sign-up) and your next game is Rated, so wins like this climb the leaderboard.'
      : 'Want games to count? Pick a name (no sign-up) and your next game is Rated, on the leaderboard.';
    else if (nudge) $('saveNote').textContent = 'Rated games count on the leaderboard. Casual stays for practice.';
    else if (game.sanHistory.length < 2) { $('saveBtn').disabled = true; $('saveBtn').textContent = 'Too short to rate'; el.textContent = ''; $('saveNote').textContent = ''; }
    $('reportBtn').hidden = game.sanHistory.length < 2;
    $('resultOverlay').hidden = false;
    showNextStep(res);
    // v1.6: saving happens by itself, so its button reads as a quiet status, and the next step is the main button
    $('saveBtn').classList.toggle('as-status', !!window.SBPolish && auto && rated() && !unrated);
    if (window.SBPolish && !$('nextStep').hidden && $('joinBtn').hidden) { $('nextStepBtn').focus(); return; }
    ($('saveBtn').hidden ? ($('joinBtn').hidden ? $('againBtn') : $('joinBtn')) : $('saveBtn')).focus();
  }
  /* v1.1.11: one clear next thing after every game: the next level after a win, today's puzzle otherwise. */
  let nextAction = null;
  function showNextStep(res) {
    const h = puzzleHistory()[puzzleDay()];
    const puzzleOpen = !(h && h.solved !== undefined) && puzzleDay() >= 1;
    let text = '', btn = '';
    nextAction = null;
    if (res === 'W' && level < 7) {
      const n = level + 1;
      text = `Ready for Level ${n}, ${LEVELS[n].name}?`; btn = `Play Level ${n}`;
      nextAction = () => { track('next-level'); $('level').value = String(n); settings.level = n; saveSettings(); newGame(); };
    } else if (puzzleOpen) {
      text = "Try today's puzzle: about 2 minutes, new every day."; btn = '🧩 Today’s puzzle';
      nextAction = () => { track('next-puzzle'); $('resultOverlay').hidden = true; openPuzzle(false); };
    } else if (res === 'L' && level > 1) {
      const n = level - 1;
      text = `Warm up against Level ${n}, ${LEVELS[n].name}?`; btn = `Play Level ${n}`;
      nextAction = () => { track('next-level-down'); $('level').value = String(n); settings.level = n; saveSettings(); newGame(); };
    }
    $('nextStep').hidden = !nextAction;
    $('nextStepText').textContent = text; $('nextStepBtn').textContent = btn;
  }
  $('nextStepBtn').onclick = () => { if (nextAction) nextAction(); };
  // v1.8: one way onto the leaderboard from the result card, the welcome card and the leaderboard itself
  async function joinRated(from) {
    track('join-rated-' + from);
    if (!profile.handle && !(await askName())) return false;
    setMode('rated'); renderJoin();
    return true;
  }
  function renderJoin() {
    const j = $('ladderJoin'); if (!j) return;
    j.hidden = !!profile.handle || !window.SBLadder.isLiveConfigured();
  }
  $('ladderJoinBtn').onclick = () => joinRated('ladder');
  $('joinBtn').onclick = async () => {
    if (!(await joinRated('result'))) return;
    $('joinBtn').hidden = true;
    $('saveNote').textContent = `You're in, ${profile.handle}! Your next game is Rated.`;
    toast(`You're in, ${profile.handle}! Your next game is Rated.`, 4000);
  };

  function recordFor(res, reason) {
    return {
      player_id: profile.player_id, handle: profile.handle, level, engine_elo: LEVELS[level].elo, player_color: playerColor,
      result: res, termination: reason, ply_count: game.sanHistory.length, pgn: game.pgn(),
      app_version: (window.SB_CONFIG && window.SB_CONFIG.appVersion) || '1.1.4',
      start_rating: profile.start || null, clock: clock ? settings.clock : null, ticket: gameTicket || null,
    };
  }
  /* A rated game in progress is kept as "resigned" in this browser, so closing the page or starting over
     mid-game still counts as a loss. It's cleared the moment the game ends normally. */
  /* v1.1.10: one record per game (keyed by gameGid) instead of a single slot, so a game that failed to send is
     never overwritten by the next rated game, and a slow save of one game can't wipe another game's record. */
  const PENDING_OLD = 'spellbound.pending', PENDING = 'spellbound.pendingGames';
  const inFlight = new Set();   // gids being sent right now: never sent twice at once
  function pendAll() {
    let all = store.get(PENDING, null);
    if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
    const old = store.get(PENDING_OLD, null);                     // a record left by v1.1.9 or earlier
    if (old) { all['old-' + Date.now().toString(36)] = old; try { localStorage.removeItem(PENDING_OLD); } catch (e) { /* ignore */ } store.set(PENDING, all); }
    return all;
  }
  function pendSet(gid, rec) { const all = pendAll(); all[gid] = rec; store.set(PENDING, all); }
  function pendDel(gid) { const all = pendAll(); if (gid in all) { delete all[gid]; store.set(PENDING, all); } }
  function notePending() {
    if (puzzle) return;
    if (unrated || !rated()) { pendDel(gameGid); return; }
    if (watching || !profile.handle || !profile.start || phase === 'over' || phase === 'replay' || game.sanHistory.length < 2) return;
    pendSet(gameGid, recordFor('L', 'resign'));
  }
  // Sends every unsent game. The game being played right now is left alone unless we're leaving it (New game).
  async function flushPending(includeCurrent) {
    const all = pendAll();
    let sent = 0, lastRec = null;
    for (const [gid, rec] of Object.entries(all)) {
      if (inFlight.has(gid) || (!includeCurrent && gid === gameGid && phase !== 'over')) continue;
      if (!rec || rec.player_id !== profile.player_id) { pendDel(gid); continue; }
      if (!window.SBLadder.verify(rec)) { pendDel(gid); continue; }
      inFlight.add(gid);
      const r = await window.SBLadder.save(rec, profile.secret).finally(() => inFlight.delete(gid));
      if (r.error && r.transient) continue;          // keep it for the next visit
      if (r.error && credentialRefused(r.error)) return;   // v1.5.0: signed out elsewhere: kept, parked with the profile
      pendDel(gid);
      if (!r.error) { sent++; lastRec = rec; }
    }
    if (sent) {
      toast(sent > 1 ? `${sent} earlier games have been saved to the leaderboard.` : lastRec.termination === 'resign' ? 'Your unfinished game was counted as a resignation.' : 'Your last game has been saved to the leaderboard.', 4000);
      refreshLadder();
    }
  }

  async function saveGame() {
    if (savedThisGame || !gameOver || !rated()) return;
    if (!profile.handle || !profile.start) { const ok = await askName(); if (!ok) return; }
    const rec = recordFor(gameOver.res, gameOver.reason);
    if (rec.ply_count < 2) return;
    const gid = gameGid;
    if (!window.SBLadder.verify(rec)) { pendDel(gid); $('saveNote').textContent = 'This game could not be verified, so it was not saved.'; return; }
    if (inFlight.has(gid)) return;                   // already on its way (sent from the unsent list)
    savedThisGame = true;
    $('saveBtn').disabled = true; $('saveBtn').textContent = 'Saving…';
    const before = myStats().rating;
    inFlight.add(gid);
    const r = await window.SBLadder.save(rec, profile.secret).finally(() => inFlight.delete(gid));
    if (r.error) {
      if (credentialRefused(r.error)) { $('saveNote').textContent = "This device was signed out, so this game can't be saved here."; return; }
      if (!r.transient) pendDel(gid);             // a refusal is final; a server or network hiccup is sent again next visit
      savedThisGame = false; $('saveBtn').disabled = false; $('saveBtn').textContent = 'Try again';
      $('saveNote').textContent = r.transient ? "Couldn't reach the leaderboard. Try again, or it will be sent on your next visit." : `Not saved: ${r.error}.`;
      return;
    }
    pendDel(gid);                                    // saved: nothing left to send later (only this game's record)
    await refreshLadder();
    const after = myStats().rating;
    countUp($('rating'), before, after);
    $('saveBtn').textContent = 'Saved ✓';
    $('saveNote').textContent = r.mode !== 'live' ? 'Saved in this browser (online leaderboard not connected).'
      : r.counted === false ? notCountedText(r.reason)
      : r.reason === 'daily_cap' ? "Saved. You've reached today's rating gain limit (+200), so this win added less. More tomorrow!"
      : 'Saved to the leaderboard.';
  }

  function notCountedText(reason) {
    return 'Saved, but it doesn’t count toward your rating: ' + ({
      no_ticket: 'the game started while the leaderboard couldn’t be reached (offline, or an older version of the page).',
      bad_ticket: 'the server couldn’t match it to a game it saw start.',
      too_fast: 'it finished faster than a real game can be played.',
      implausible: 'that level is far above your current rating. Climb a level or two at a time and your wins will count.',
    }[reason] || 'the server couldn’t check it.');
  }
  function countUp(node, a, b) {
    const t0 = performance.now(), dur = 900;
    const step = (now) => { const t = Math.min(1, (now - t0) / dur); node.textContent = fmt(a + (b - a) * (1 - Math.pow(1 - t, 3))); if (t < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  async function replayMoves() {
    $('resultOverlay').hidden = true;
    const moves = game.moveHistory.slice();
    const final = game, token = ++gameToken;
    phase = 'replay';
    const g = new Game(); game = g; lastMove = null;
    R.setPosition(g.board); R.mark({});
    setStatus('Replaying…');
    for (const m of moves) {
      if (token !== gameToken) return;
      const played = g.move(m);
      await R.animateMove(played);
      lastMove = { from: played.from, to: played.to };
      if (!R.is3D) R.setPosition(g.board);
      refreshMarks(); renderMoves(); renderTrays();
      await wait(250);
    }
    if (token !== gameToken) return;
    game = final; phase = 'over';
    setStatus('Replay finished');
    $('resultOverlay').hidden = false;
  }

  /* ---------- player input ---------- */
  function legalFrom(sq) { return game.legalMoves().filter((m) => m.from === sq); }
  function showSelection(sq) {
    selected = sq;
    const ms = legalFrom(sq);
    refreshMarks({ selected: sq, targets: [...new Set(ms.map((m) => m.to))], captures: ms.filter((m) => m.captured).map((m) => m.to) });
  }
  // v1.11.1: "Stones moved a knight (Nf6)", "Stones took your bishop (Bxe4)": readable without chess notation
  const PIECE_WORD = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
  function plainMove(who, m) {
    const t = (p) => PIECE_WORD[String(p).toUpperCase()] || 'piece';
    if (m.flags && /[kq]/.test(m.flags) && t(m.piece) === 'king') return `${who} castled (${m.san})`;
    return m.captured ? `${who} took your ${t(m.captured)} (${m.san})` : `${who} moved a ${t(m.piece)} (${m.san})`;
  }
  function clearSelection() { selected = null; if (R.relax) R.relax(); refreshMarks(); }

  async function tryMove(from, to) {
    const options = game.legalMoves().filter((m) => m.from === from && m.to === to);
    if (!options.length) return false;
    let promotion = null;
    const token = gameToken;
    if (options[0].promotion) { promotion = await pickPromotion(); if (!promotion) { if (phase === 'player') clearSelection(); return true; } }
    if (token !== gameToken || phase !== 'player') return true;
    if (lesson) { await lessonTry({ from, to, promotion }, token); return true; }
    if (puzzle) { await puzzleTry({ from, to, promotion }, token); return true; }
    if (!(await stalemateOk({ from, to, promotion }, token))) { if (phase === 'player') clearSelection(); return true; }
    await playMove({ from, to, promotion });
    return true;
  }

  /* Would this move stalemate the stones while you have more material? (Nicola's early games: seven wins turned into draws.) */
  function material(color) { let n = 0; for (const p of game.board) if (p && colorOf(p) === color && typeOf(p) !== 'K') n += PVAL[typeOf(p)]; return n; }
  function stalematesWhileAhead(spec) {
    const me = playerColor, them = me === 'w' ? 'b' : 'w';
    const p = game.move(spec); if (!p) return false;
    const st = game.status();
    const ahead = material(me) > material(them);      // counted after the move, so a capture into stalemate counts
    game.undo();
    return ahead && !!st && st.reason === 'stalemate';
  }
  /* Casual + Danger: warn before a stalemating move. Resolves false if the player backs out (or the game moved on). */
  async function stalemateOk(spec, token) {
    if (!(mode === 'casual' && settings.danger && stalematesWhileAhead(spec))) return true;
    const ok = await confirmBox('That move is stalemate', "The stones would have no legal move and aren't in check, so the game ends in a draw, even though you're ahead. Leave their king a square to move to and go for checkmate instead. Play it anyway?");
    return ok && token === gameToken && phase === 'player';
  }

  function pickPromotion() {
    return new Promise((resolve) => {
      const done = (v) => { $('promo').hidden = true; promoResolve = null; resolve(v); };
      promoResolve = done;
      const box = $('promoChoices'); box.innerHTML = '';
      for (const t of 'QRBN') {
        const b = document.createElement('button');
        const p = playerColor === 'w' ? t : t.toLowerCase();
        b.innerHTML = miniPiece(p); b.title = { Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight' }[t];
        b.onclick = () => { done(p); };
        box.appendChild(b);
      }
      const cancel = document.createElement('button'); cancel.textContent = 'Cancel'; cancel.style.width = '70px';
      cancel.onclick = () => done(null); box.appendChild(cancel);
      $('promo').hidden = false; box.firstChild.focus();
    });
  }

  boardEl.addEventListener('pointerdown', (ev) => {
    window.SBAudio.unlock();
    if (R.cameraGesture && R.cameraGesture(ev)) return;   // polish: turning or zooming the camera, not a move
    if (phase !== 'player') return;
    const hitSq = R.squareFromEvent(ev);
    const ground = R.groundSquareFromEvent ? R.groundSquareFromEvent(ev) : hitSq;
    const stack = R.piecesUnderPointer ? R.piecesUnderPointer(ev) : (hitSq >= 0 && game.board[hitSq] ? [hitSq] : []);
    if (hitSq < 0 && ground < 0 && !stack.length) return;
    const own = (s) => s >= 0 && game.board[s] && colorOf(game.board[s]) === playerColor;
    const ownStack = stack.filter(own);           // your pieces under the pointer, nearest first
    if (selected !== null) {
      const targets = legalFrom(selected).map((m) => m.to);
      // Clicking high up on one of your own pieces means "pick that piece instead", even if a target square is behind it.
      const ownHigh = ownStack.length && ownStack[0] !== selected && (R.lastHitHeight ? R.lastHitHeight() > 0.45 : true);
      const pick = ownHigh ? undefined : [ground, ...stack.filter((s) => !own(s)), hitSq].find((s) => s >= 0 && s !== selected && targets.includes(s));
      if (pick !== undefined) { const from = selected; tryMove(from, pick); return; }
    }
    // What you click is what you get: the nearest of your pieces under the pointer. Clicking the same spot again
    // picks the piece hidden behind it. With no piece under the pointer, the square on the floor decides.
    let sq, cycle = false;
    if (ownStack.length) {
      const i = ownStack.indexOf(selected);
      cycle = i >= 0 && ownStack.length > 1;
      sq = ownStack[0];
      if (cycle) pendingCycle = ownStack[(i + 1) % ownStack.length];
    } else sq = own(ground) ? ground : (ground >= 0 ? ground : hitSq);
    if (cycle) sq = selected;                      // keep it until pointerup: a drag still moves the selected piece
    else pendingCycle = null;
    const p = game.board[sq];
    if (p && colorOf(p) === playerColor) {
      boardEl.setPointerCapture(ev.pointerId);
      pointerDownSq = sq; dragStarted = false; downPos = { x: ev.clientX, y: ev.clientY };
      if (selected !== sq) { showSelection(sq); window.SBAudio.play('tap'); }
      R.lift(sq, true);
    } else clearSelection();
  });
  const NAMES = { P: 'Pawn', N: 'Knight', B: 'Bishop', R: 'Rook', Q: 'Queen', K: 'King' };
  function showTip(ev) {
    const tip = $('pieceTip');
    const sq = R.squareFromEvent(ev);
    const p = sq >= 0 ? game.board[sq] : null;
    if (!p || pointerDownSq !== null) { tip.hidden = true; return; }
    const side = colorOf(p) === 'w' ? 'White' : 'Black';
    tip.textContent = `${side} ${NAMES[typeOf(p)]} · ${window.SBRules.sqName(sq)}`;
    const box = $('pieceTip').parentElement.getBoundingClientRect();
    tip.style.left = `${ev.clientX - box.left + 14}px`; tip.style.top = `${ev.clientY - box.top + 14}px`;
    tip.hidden = false;
  }
  boardEl.addEventListener('pointerleave', () => { $('pieceTip').hidden = true; });
  boardEl.addEventListener('pointermove', (ev) => {
    if (pointerDownSq === null) return;
    if (!dragStarted && downPos && Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y) > 6) { dragStarted = true; R.startDrag(pointerDownSq, ev); }
    if (dragStarted) R.moveDrag(ev);
  });
  boardEl.addEventListener('pointerup', async (ev) => {
    if (pointerDownSq === null) return;
    const from = pointerDownSq; pointerDownSq = null;
    R.lift(from, false);
    if (!dragStarted) { // simple click: keep the selection, or switch to the piece hidden behind it
      const next = pendingCycle; pendingCycle = null;
      if (next !== null && next !== from && phase === 'player') { showSelection(next); window.SBAudio.play('tap'); R.lift(next, true); R.lift(next, false); }
      return;
    }
    pendingCycle = null;
    dragStarted = false;
    const to = R.groundSquareFromEvent ? R.groundSquareFromEvent(ev) : R.squareFromEvent(ev);
    R.endDrag(true);
    if (to >= 0 && to !== from && legalFrom(from).some((m) => m.to === to)) await tryMove(from, to);
  });
  boardEl.addEventListener('pointercancel', () => { if (pointerDownSq !== null) { R.lift(pointerDownSq, false); R.endDrag(true); pointerDownSq = null; dragStarted = false; } });

  $('typeForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const inp = $('typeMove'), txt = inp.value.trim();
    if (!txt) return;
    if (phase !== 'player') { toast('Wait for your turn.'); return; }
    const probe = game.move(txt);
    if (!probe) { toast(`"${txt}" isn't a legal move here.`); return; }
    game.undo();
    inp.value = '';
    const spec = { from: probe.from, to: probe.to, promotion: probe.promotion };
    if (lesson) { await lessonTry(spec, gameToken); return; }
    if (puzzle) { await puzzleTry(spec, gameToken); return; }
    if (!(await stalemateOk(spec, gameToken))) return;
    await playMove(spec);
  });

  /* ---------- buttons ---------- */
  // v1.13.2: straightOn (the phone's New game sheet, where the next game was already chosen): after a confirmed
  // resignation is recorded, the next game starts at once. Explicit, not timed: if the question closed any other way
  // (No, Back, or the game ended by itself meanwhile), nothing starts and that game's result stays on screen.
  async function askNewGame(straightOn) {
    if (friend) { const f = friend; newGame(); if (f.status === 'active') toast(`Your game with ${f.opp} is saved. Find it under 👥 Play a friend.`, 4000); return; }
    if (puzzle) { if (await leavePuzzleOk()) newGame(); return; }
    if (watching) { newGame(); return; }
    if (['player', 'engine', 'animating', 'intro'].includes(phase) && game.sanHistory.length > 1) {
      const ok = await confirmBox('Abandon this game?', rated() && profile.handle ? 'It counts as a loss on the leaderboard.' : 'It counts as a resignation.');
      if (!ok) return;
      const tok = ++gameToken;
      await endGame(playerColor === 'w' ? '0-1' : '1-0', 'resign');
      if (straightOn && tok === gameToken && phase === 'over' && gameOver && gameOver.reason === 'resign') newGame();   // its record was stored (and sent) by endGame
      return;
    }
    newGame();
  }
  $('newBtn').onclick = () => askNewGame(false);
  window.SBNewGame = () => askNewGame(true);
  $('resignBtn').onclick = async () => {
    if (!['player', 'engine', 'animating'].includes(phase)) return;
    if (friend) { friendResign(); return; }
    if (!(await confirmBox('Resign?', 'Your king will lay down his crown.'))) return;
    gameToken++;
    await endGame(playerColor === 'w' ? '0-1' : '1-0', 'resign');
  };
  $('drawBtn').onclick = async () => {
    if (friend) { friendDraw(); return; }
    if (phase !== 'player') { toast('Offer a draw on your turn.'); return; }
    const engineColor = playerColor === 'w' ? 'b' : 'w';
    if (game.sanHistory.length < 40) { toast('The stones refuse: too early for peace (after move 20).'); return; }
    let engineView = null; // the computer's own opinion of the position, in centipawns, from its side
    const L = LEVELS[level];
    if (L.stockfish && window.SBStockfish && !unrated) {
      try { const cp = await window.SBStockfish.evaluate(game.fen(), 700); engineView = -cp; } catch (e) { engineView = null; }
    }
    if (engineView === null) { const { value } = await askWorker({ kind: 'eval', fen: game.fen(), color: engineColor }); engineView = value; }
    if (phase !== 'player') return;
    if (engineView <= 50) await endGame('1/2-1/2', 'draw_agreed'); // it accepts unless it thinks it's better
    else toast('The stones refuse your draw: they think they are winning.');
  };
  function startWatch() {
    track('watch');
    endPuzzle();
    friend = null; mode = settings.mode;
    if (reviewState) endReview(false);
    reportToken++; $('reportOverlay').hidden = true;
    gameToken++;
    $('resultOverlay').hidden = true; $('promo').hidden = true; $('hintPanel').hidden = true;
    game = new Game(); lastMove = null; gameOver = null; selected = null; gameGid = newGid();
    watching = true; playerColor = null; level = Number($('level').value);
    unrated = false; clock = null; showClocks(false);
    $('watchBtn').textContent = '■ Stop';
    R.setOrientation(R.orientation || 'w', game.board);
    syncBoard();
    const token = gameToken;
    (async () => {
      if (R.intro) { phase = 'intro'; setStatus('The armies rise…'); await R.intro(); }
      if (token !== gameToken || !watching) return;
      setStatus('Watching the stones battle…');
      engineTurn();
    })();
  }
  $('watchBtn').onclick = async () => {
    if (friend) { startWatch(); return; }
    if (puzzle) { if (await leavePuzzleOk()) startWatch(); return; }
    if (watching) { newGame(); return; }
    if (['player', 'engine', 'animating', 'intro'].includes(phase) && game.sanHistory.length > 1) {
      const ok = await confirmBox('Leave this game to watch?', rated() && profile.handle ? 'It counts as a loss on the leaderboard.' : 'It counts as a resignation.');
      if (!ok) return;
      gameToken++;
      await endGame(playerColor === 'w' ? '0-1' : '1-0', 'resign');
      $('resultOverlay').hidden = true;
    }
    startWatch();
  };
  $('viewBtn').onclick = () => { if (!R.setView) return; R.setView(R.view === 'battle' ? 'overhead' : 'battle'); $('viewBtn').textContent = R.view === 'battle' ? '◎ Top view' : '◈ Battle view'; };
  $('flipBtn').onclick = () => { R.setOrientation(R.orientation === 'w' ? 'b' : 'w', game.board); refreshMarks(); renderTrays(); };
  $('level').value = String(settings.level); $('color').value = settings.color;
  $('level').onchange = () => { settings.level = Number($('level').value); saveSettings(); if (phase === 'player' && game.sanHistory.length < 1) level = settings.level; toast('New level applies to your next game.'); };
  $('color').onchange = () => { settings.color = $('color').value; saveSettings(); toast('Applies to your next game.'); };
  $('saveBtn').onclick = saveGame;
  $('againBtn').onclick = () => (friend ? friendRematch() : newGame());
  $('replayBtn').onclick = replayMoves;
  $('movesToggle').onclick = () => { const c = $('moveList').closest('.moves'); c.classList.toggle('expanded'); $('movesToggle').textContent = c.classList.contains('expanded') ? 'show less' : 'show all'; renderMoves(); };

  const soundLevel = () => (settings.sound === 'quiet' ? 'quiet' : settings.sound ? 'on' : 'off');
  function applySound() {
    const lv = soundLevel();
    if (window.SBAudio.setLevel) window.SBAudio.setLevel(lv); else window.SBAudio.setEnabled(lv !== 'off');
    $('soundLabel').textContent = lv === 'on' ? 'Sound on' : lv === 'quiet' ? 'Quiet' : 'Sound off';
    $('soundBtn').setAttribute('aria-pressed', String(lv !== 'off'));
    $('soundBtn').title = `Sound: ${lv === 'on' ? 'on' : lv === 'quiet' ? 'quiet' : 'off'} (tap to change)`;
  }
  $('soundBtn').onclick = () => {                              // On -> Quiet -> Off -> On
    const lv = soundLevel();
    settings.sound = lv === 'on' ? 'quiet' : lv === 'quiet' ? false : true;
    saveSettings(); applySound();
    if (settings.sound) window.SBAudio.play('tap');
  };
  function showHelp(full) {
    $('helpShort').hidden = !!full; $('helpFull').hidden = !full;
    $('helpOverlay').hidden = false;
    const d = document.querySelector('#helpOverlay .dialog'); if (d) d.scrollTop = 0;
  }
  $('helpBtn').onclick = () => showHelp(true);
  /* polish: a brand-new visitor sees the board, the armies rising, and one clear way in. The panels wait (faded on a
     desktop, folded away on a phone) until they play their first move, press Play, or open the puzzle. */
  let welcomeOn = false;
  function showWelcome() {
    welcomeOn = true; document.body.classList.add('welcome');
    const c = document.createElement('div'); c.className = 'welcome-card'; c.id = 'welcomeCard'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', 'Welcome');
    c.innerHTML = `<div class="wc-title">Stone armies that really fight</div>
      <div class="wc-sub">${window.SBPhone ? 'Tap a piece, then a glowing square.' : 'You play White, the pale army. Tap a piece, then a glowing square.'}</div>
      <button type="button" class="btn primary wc-play">Play</button>
      <div class="wc-links"><button type="button" class="link wc-puzzle">🧩 ${window.SBPhone ? 'Puzzle' : "Today's puzzle"}</button>${window.SBPhone && !store.get('spellbound.tutorialDone', false) ? '<button type="button" class="link wc-learn">📖 Learn</button>' : ''}<button type="button" class="link wc-watch"${window.SBPhone && !store.get('spellbound.tutorialDone', false) ? ' hidden' : ''}>▶ ${window.SBPhone ? 'Watch' : 'Watch a battle'}</button>${!profile.handle && window.SBLadder.isLiveConfigured() ? '<button type="button" class="link wc-rated">🏆 Play rated</button>' : ''}</div>${window.SBPhone || store.get('spellbound.tutorialDone', false) ? '' : '<button type="button" class="link wc-learn">📖 New to chess? Learn in 2 minutes</button>'}
      <div class="wc-small">Casual practice with undo and hints. No sign-up. Pick a name any time to play Rated and climb the leaderboard.</div>`;
    const bw = document.querySelector('.board-wrap');
    // the board stays clear: phones put the card under the board; wider screens use the side column, which waits
    if (window.matchMedia('(max-width: 900px)').matches) { c.classList.add('below'); bw.after(c); }
    else { c.classList.add('in-side'); $('sidePanel').prepend(c); }
    c.querySelector('.wc-play').onclick = () => { track('welcome-play'); endWelcome(); };
    c.querySelector('.wc-puzzle').onclick = () => { track('welcome-puzzle'); endWelcome(); $('puzzleBtn').click(); };
    c.querySelector('.wc-watch').onclick = () => { track('welcome-watch'); endWelcome(); $('watchBtn').click(); };
    const wl = c.querySelector('.wc-learn'); if (wl) wl.onclick = () => startTutorial('welcome');
    const wr = c.querySelector('.wc-rated'); if (wr) wr.onclick = async () => { if (await joinRated('welcome')) endWelcome(); };
    setTimeout(() => c.querySelector('.wc-play').focus({ preventScroll: true }), 50);
  }
  function endWelcome() {
    if (!welcomeOn) return; welcomeOn = false;
    document.body.classList.remove('welcome'); const c = $('welcomeCard'); if (c) c.remove();
    settings.seenHelp = true; saveSettings(); window.SBAudio.unlock();
    // the layout under the board changes: set the 3D board's size again once it settles. Android's web view could
    // otherwise keep showing a black board after Play (seen on an emulated Pixel); on other browsers this changes nothing
    if (R && R.refresh) [300, 1500].forEach((ms) => setTimeout(() => { try { R.refresh(); } catch (e) { /* optional */ } }, ms));
  }
  boardEl.addEventListener('pointerdown', () => { if (welcomeOn) endWelcome(); }, true);   // touching the board is playing
  if (window.SBPolish && $('helpFull')) {                                   // the welcome screen can be seen again from How to play
    const li = document.createElement('li');
    li.innerHTML = 'New here, or showing a friend? <button type="button" class="link" id="welcomeAgain">Show the welcome screen again</button>';
    $('helpFull').appendChild(li);
    $('welcomeAgain').onclick = () => { $('helpOverlay').hidden = true; if (!welcomeOn) showWelcome(); };
  }
  /* v1.1.5: side panel can be folded away on a sideways phone (the button only shows there) */
  const SIDE_KEY = 'spellbound.sideClosed';
  function setSide(closed) {
    document.body.classList.toggle('side-closed', closed);
    const b = $('sideToggle'); if (!b) return;
    b.textContent = closed ? '☰' : '⇥';
    const t = closed ? 'Show the side panel' : 'Hide the side panel';
    b.title = t; b.setAttribute('aria-expanded', closed ? 'false' : 'true');   // one label, state via aria-expanded
    try { localStorage.setItem(SIDE_KEY, closed ? '1' : '0'); } catch (e) { /* storage blocked */ }
  }
  try { if (localStorage.getItem(SIDE_KEY) === '1') setSide(true); } catch (e) { /* storage blocked */ }
  if ($('sideToggle')) $('sideToggle').onclick = () => setSide(!document.body.classList.contains('side-closed'));
  $('helpMore').onclick = () => showHelp(true);
  $('helpClose').onclick = () => { $('helpOverlay').hidden = true; settings.seenHelp = true; saveSettings(); window.SBAudio.unlock(); };

  /* ---------- Casual / Rated ---------- */
  function setMode(m) {
    if (settings.mode === m) return;
    settings.mode = m; saveSettings();
    const fresh = !watching && phase !== 'over' && phase !== 'review' && phase !== 'replay' && game.sanHistory.length === 0;
    if (fresh) { mode = m; refreshMarks(); toast(m === 'rated' ? 'Rated: this game counts on the leaderboard.' : 'Casual: practice freely. This game won\'t change your rating.'); }
    else if (!watching) toast(`${m === 'rated' ? 'Rated' : 'Casual'} starts with your next game. This one stays ${mode === 'rated' ? 'Rated' : 'Casual'}.`);
    updateMode(); updateButtons();
  }
  $('modeCasual').onclick = () => setMode('casual');
  $('modeRated').onclick = () => setMode('rated');
  $('dangerBtn').onclick = () => { settings.danger = !settings.danger; saveSettings(); updateMode(); refreshMarks(); };
  $('takebackBtn').onclick = () => {
    if (mode !== 'casual' || watching || phase !== 'player') return;
    const n = game.sanHistory.length >= 2 && game.turn === playerColor ? 2 : 0; // your move and the stones' reply
    if (!n || game.sanHistory.length - n < (playerColor === 'b' ? 1 : 0)) return;
    gameToken++;
    for (let i = 0; i < n; i++) game.undo();
    if (clock) { const snap = clockSnaps[game.sanHistory.length]; if (snap) { clock.w = snap.w; clock.b = snap.b; } clockSnaps.length = game.sanHistory.length; clockStart(game.turn); }
    const h = game.moveHistory[game.moveHistory.length - 1];
    lastMove = h ? { from: h.from, to: h.to } : null;
    selected = null; R.showArrow(-1);
    syncBoard(true);
    setStatus(game.inCheck() ? 'Move taken back · Check! Your move' : 'Move taken back · Your move', game.inCheck()); noteDanger(); updateMode();
  };
  $('sfHintBtn').onclick = async () => {
    if (mode !== 'casual' || watching || phase !== 'player') return;
    const token = gameToken, fen = game.fen();
    $('sfHintBtn').disabled = true; setStatus('Looking for a good move…');
    let mv = null;
    try { if (window.SBStockfish) mv = await window.SBStockfish.bestMove(fen, 3190, 700); } catch (e) { mv = null; }
    if (!mv) { const r = await askWorker({ fen, level: 3, sanHistory: game.sanHistory.slice(), book }); mv = r && r.move; }
    if (token !== gameToken || phase !== 'player' || game.fen() !== fen) return;
    updateButtons();
    const probe = mv && game.move(mv);
    if (!probe) { setStatus('No hint available · Your move'); return; }
    game.undo();
    R.showArrow(probe.from, probe.to);
    setStatus(`Hint: ${probe.san} · Your move`);
  };

  /* ---------- battle report ---------- */
  // Win chance (0-100) from a centipawn score, the curve Lichess uses; scores past ±15 pawns are treated as decided.
  const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1);
  const moveAcc = (drop) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, drop)) - 3.1669));
  let report = null;          // { key, evals: [White's centipawns after ply i], best: [best move from position i], done }
  let reportToken = 0, reviewState = null, reviewAnim = 0;
  const finalGame = () => (reviewState ? reviewState.final : game);
  const reportKey = (g) => `${playerColor}|${level}|${g.pgn()}`;

  // One report uses one judge: Stockfish, or (if it can't load) the built-in engine for every move. Scores from
  // the two aren't on the same scale, so mixing them would invent blunders.
  async function evalPosition(g, ms, src) {
    const st = g.status();
    if (st) return { w: st.result === '1-0' ? 10000 : st.result === '0-1' ? -10000 : 0, best: null };
    const fen = g.fen();
    if (src === 'sf') {
      const r = await window.SBStockfish.analyse(fen, ms);  // throws if Stockfish fails; the caller restarts with the built-in engine
      return { w: g.turn === 'w' ? r.score : -r.score, best: r.best };
    }
    const res = await askWorker({ kind: 'eval', fen, color: 'w' });
    if (!res || typeof res.value !== 'number' || !isFinite(res.value)) throw new Error('eval failed');
    return { w: res.value, best: null };
  }

  async function openReport() {
    if (!gameOver || watching) return;
    const final = finalGame();
    $('resultOverlay').hidden = true; $('reportOverlay').hidden = false;
    const key = reportKey(final);
    if (!report || report.key !== key) {
      const saved = store.get('spellbound.report', null);
      report = saved && saved.key === key ? saved : { key, evals: [], best: [], done: false, src: window.SBStockfish && window.SBStockfish.analyse ? 'sf' : 'engine' };
    }
    renderReport();
    $('reportClose').focus();
    if (!report.done) runAnalysis(final);
  }

  async function runAnalysis(final) {
    const token = ++reportToken, moves = final.moveHistory.slice(), n = moves.length;
    const ms = n > 100 ? 120 : n > 60 ? 160 : 220;
    const g = new Game();
    for (let i = 0; i <= n; i++) {
      if (i > 0) g.move(moves[i - 1]);
      if (report.evals[i] !== undefined && report.evals[i] !== null) continue;
      let r;
      try { r = await evalPosition(g, ms, report.src); }
      catch (e) {
        if (token !== reportToken) return;
        if (report.src === 'sf') { report.src = 'engine'; report.evals = []; report.best = []; renderReport(); runAnalysis(final); return; } // start over with one judge
        $('reportProgress').textContent = 'The analysis stopped early. Close and reopen the report to try again.'; return;
      }
      if (token !== reportToken) return;            // a new game or a new report took over
      report.evals[i] = r.w; report.best[i] = r.best;
      $('reportProgress').textContent = `${report.src === 'sf' ? 'Stockfish' : 'The built-in engine'} is studying the battle… move ${Math.ceil(i / 2)} of ${Math.ceil(n / 2)}`;
      if (i % 3 === 0 || i === n) renderReport();
      if (i % 10 === 0) store.set('spellbound.report', report); // progress survives a reload
    }
    report.done = true;
    store.set('spellbound.report', report);          // reopening the report doesn't repeat the work
    renderReport();
  }

  /* Move-by-move numbers from whatever has been analysed so far. */
  function reportMoves() {
    const final = finalGame(), e = report.evals, out = [];
    for (let i = 1; i <= final.moveHistory.length; i++) {
      if (e[i - 1] === undefined || e[i] === undefined || e[i - 1] === null || e[i] === null) break;
      const m = final.moveHistory[i - 1], mover = colorOf(m.piece);
      const pov = (cp) => (mover === 'w' ? winPct(cp) : 100 - winPct(cp));
      const before = pov(e[i - 1]), after = pov(e[i]);
      const best = report.best[i - 1];
      out.push({ i, mover, san: final.sanHistory[i - 1], drop: before - after, acc: moveAcc(before - after), best,
        top: !!best && best.from === m.from && best.to === m.to && (!best.promotion || (m.promotion || '').toLowerCase() === best.promotion.toLowerCase()),
        captured: m.captured || null });
    }
    return out;
  }
  // Lichess's thresholds: a move that loses 30+ points of winning chance is a blunder, 20+ a mistake, 10+ an inaccuracy
  const kind = (drop) => (drop >= 30 ? 'blunder' : drop >= 20 ? 'mistake' : drop >= 10 ? 'inaccuracy' : null);
  // Game accuracy: the average of the plain mean and the harmonic mean of the move accuracies (Lichess blends the two
  // the same way; it also weights the plain mean by how sharp each position was, which this skips)
  const gameAcc = (a) => {
    if (!a.length) return null;
    const mean = a.reduce((x, m) => x + m.acc, 0) / a.length;
    const harm = a.length / a.reduce((x, m) => x + 1 / Math.max(1, m.acc), 0);
    return Math.round((mean + harm) / 2);
  };
  const moveLabel = (i) => `${Math.ceil(i / 2)}${i % 2 ? '' : ' (Black)'}`;
  function sanOf(ply, spec) {
    if (!spec) return null;
    const g = new Game(); finalGame().moveHistory.slice(0, ply).forEach((m) => g.move(m));
    const p = g.move(spec); return p ? p.san : null;
  }

  function renderReport() {
    const final = finalGame(), n = final.moveHistory.length, ms = reportMoves();
    const mine = ms.filter((m) => m.mover === playerColor), theirs = ms.filter((m) => m.mover !== playerColor);
    const avg = gameAcc;
    const caps = (c) => final.moveHistory.filter((m) => m.captured && colorOf(m.piece) === c).length;
    const them = playerColor === 'w' ? 'b' : 'w';
    const counts = { blunder: 0, mistake: 0, inaccuracy: 0 }; mine.forEach((m) => { const k = kind(m.drop); if (k) counts[k]++; });
    const res = gameOver ? gameOver.res : '';
    const op = openingOf(final.sanHistory);
    $('reportSub').textContent = `${res === 'W' ? 'Victory' : res === 'D' ? 'Draw' : 'Defeat'} against ${friend ? friend.opp : `Level ${level} ${LEVELS[level].name}`} · ${Math.ceil(n / 2)} move${Math.ceil(n / 2) === 1 ? '' : 's'} · ${friend ? 'Friend' : mode === 'rated' ? 'Rated' : 'Casual'} game${op ? ' · ' + op : ''}`;
    const stat = (v, label) => `<div class="stat"><b>${v === null ? '…' : v}</b><span>${label}</span></div>`;
    $('reportStats').innerHTML = stat(avg(mine) === null ? null : avg(mine) + '%', 'Your accuracy') + stat(avg(theirs) === null ? null : avg(theirs) + '%', friend ? `${esc(friend.opp)}'s accuracy` : "The stones' accuracy")
      + stat(`${caps(playerColor)} · ${caps(them)}`, `Captures (you · ${friend ? esc(friend.opp) : 'stones'})`) + stat(report.done ? `${counts.blunder} · ${counts.mistake} · ${counts.inaccuracy}` : null, 'Blunders · mistakes · inaccuracies');
    // turning points: your three costliest moves; best moment: your biggest gain
    const worst = mine.filter((m) => kind(m.drop)).sort((a, b) => b.drop - a.drop).slice(0, 3).sort((a, b) => a.i - b.i);
    // ★ Best move: one of yours that matched Stockfish's first choice where it mattered most: right after the stones
    // slipped (you punished it), or when it won material. Opening moves don't count.
    const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
    const prevDrop = (m) => { const p = ms.find((x) => x.i === m.i - 1); return p ? Math.max(0, p.drop) : 0; };
    const bestMoment = report.src === 'sf'
      ? mine.filter((m) => m.top && m.i > 6).map((m) => ({ m, score: prevDrop(m) + (m.captured ? VAL[m.captured.toLowerCase()] * 3 : 0) }))
        .filter((x) => x.score >= 3).sort((a, b) => b.score - a.score).map((x) => x.m)[0] || null
      : null;
    drawChart(n, worst, bestMoment);
    const box = $('reportMoments'); box.innerHTML = '';
    if (!report.done) { box.innerHTML = '<div class="small">Turning points appear when the analysis finishes.</div>'; return; }
    $('reportProgress').textContent = report.src === 'sf' ? '' : 'Stockfish could not load, so the game\'s own engine did the analysis (less precise, and no better-move suggestions).';
    const add = (m, tag, label, text, btn, fn) => {
      const d = document.createElement('div'); d.className = 'moment';
      d.innerHTML = `<span class="tag ${tag}">${label}</span><span class="what"></span>`;
      d.querySelector('.what').textContent = text;
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = btn; b.onclick = fn; b.dataset.ply = m.i;
      b.setAttribute('aria-label', `${btn.replace('▶ ', '')} move ${moveLabel(m.i)}, ${m.san}`); d.appendChild(b);
      box.appendChild(d);
    };
    worst.forEach((m, k) => {
      const better = sanOf(m.i - 1, m.best);
      add(m, kind(m.drop), `${k + 1} · ${kind(m.drop).toUpperCase()}`, `Move ${moveLabel(m.i)} · You played ${m.san}${better && better !== m.san ? ` · better was ${better}` : ''} (winning chances −${Math.round(m.drop)}%)`, 'Review', () => review(m.i, false));
    });
    if (bestMoment) add(bestMoment, 'best', '★ BEST', `Move ${moveLabel(bestMoment.i)} · ${bestMoment.san}: the top choice of Stockfish (the chess engine)${prevDrop(bestMoment) >= 10 ? ', punishing the stones\' mistake' : bestMoment.captured ? ', winning material' : ''}`, '▶ Replay', () => review(bestMoment.i, true));
    if (!worst.length && !bestMoment) box.innerHTML = '<div class="small">A clean game: no big swings either way.</div>';
  }

  function drawChart(n, worst, bestMoment) {
    const svgEl = $('reportChart'), W = 600, H = 150, X = (i) => 10 + (n ? (i / n) * (W - 20) : 0), Y = (wp) => H - 10 - (wp / 100) * (H - 20);
    const pts = []; for (let i = 0; i <= n; i++) { if (report.evals[i] === undefined || report.evals[i] === null) break; pts.push([X(i), Y(winPct(report.evals[i]))]); }
    const line = pts.map((p) => p.join(',')).join(' ');
    const area = pts.length ? `${X(0)},${Y(50)} ${line} ${pts[pts.length - 1][0]},${Y(50)}` : '';
    const dot = (m, cls, label) => { const p = pts[m.i]; return p ? `<circle cx="${p[0]}" cy="${p[1]}" r="6" class="${cls}"/><text x="${p[0]}" y="${p[1] - 10}" class="chart-lab">${label}</text>` : ''; };
    svgEl.innerHTML = `<line x1="10" x2="${W - 10}" y1="${Y(50)}" y2="${Y(50)}" class="chart-mid"/>
      <text x="14" y="18" class="chart-lab left">White ahead</text><text x="14" y="${H - 14}" class="chart-lab left">Black ahead</text>
      ${area ? `<polygon points="${area}" class="chart-area"/>` : ''}${line ? `<polyline points="${line}" class="chart-line"/>` : ''}
      ${worst.map((m, k) => dot(m, 'chart-bad', String(k + 1))).join('')}${bestMoment ? dot(bestMoment, 'chart-good', '★') : ''}`;
    const last = pts.length ? Math.round(winPct(report.evals[pts.length - 1])) : 50;
    svgEl.setAttribute('aria-label', `Chart of White's winning chances over ${n} moves; at the end White's chances are ${last}%.`);
  }

  /* Review: the board jumps straight to the position before that move (no replaying the whole game). */
  function review(i, replay) {
    const final = finalGame();
    if (!reviewState) reviewState = { final };
    reportToken++;                                   // stop any analysis still running
    $('reportOverlay').hidden = true;
    phase = 'review'; gameToken++; reviewAnim++;
    const g = new Game(); final.moveHistory.slice(0, i - 1).forEach((m) => g.move(m));
    game = g; reviewState.ply = i; selected = null;
    const prev = g.moveHistory[g.moveHistory.length - 1]; lastMove = prev ? { from: prev.from, to: prev.to } : null;
    R.setPosition(g.board); R.showArrow(-1); showClocks(false);
    const played = final.moveHistory[i - 1], best = report.best[i - 1];
    refreshMarks({ selected: played.from }); renderMoves(); renderTrays();
    const better = sanOf(i - 1, best);
    $('reviewText').textContent = `Move ${moveLabel(i)} · You played ${final.sanHistory[i - 1]}${better && better !== final.sanHistory[i - 1] ? `. Better: ${better} (arrow).` : '.'}`;
    if (better && better !== final.sanHistory[i - 1]) R.showArrow(best.from, best.to);
    $('reviewBetter').hidden = !better || better === final.sanHistory[i - 1];
    $('reviewBar').hidden = false; $('reviewBack').focus();
    setStatus('Reviewing the battle');
    if (replay) playLine('mine', true);
  }
  async function playLine(which, cinematic) {
    if (!reviewState || phase !== 'review') return;
    const i = reviewState.ply, g = game, token = ++reviewAnim;
    const spec = which === 'mine' ? reviewState.final.moveHistory[i - 1] : report.best[i - 1];
    if (!spec) return;
    for (const id of ['reviewMine', 'reviewBetter']) $(id).disabled = true;
    R.showArrow(-1);
    if (cinematic && R.setCinematic) R.setCinematic(true);
    const played = g.move(spec);
    if (played) { await R.animateMove(played, { celebrate: true }); await wait(900); }
    if (R.setCinematic) R.setCinematic(settings.speed === 'cinematic');
    if (token !== reviewAnim || phase !== 'review') return;
    if (played) g.undo();
    R.setPosition(g.board); refreshMarks({ selected: reviewState.final.moveHistory[i - 1].from });
    const best = report.best[i - 1]; if (best && !$('reviewBetter').hidden) R.showArrow(best.from, best.to);
    for (const id of ['reviewMine', 'reviewBetter']) $(id).disabled = false;
  }
  function endReview(showReport) {
    if (!reviewState) return;
    const ply = reviewState.ply;
    reviewAnim++;
    game = reviewState.final; reviewState = null; phase = 'over';
    const h = game.moveHistory[game.moveHistory.length - 1]; lastMove = h ? { from: h.from, to: h.to } : null;
    R.showArrow(-1); $('reviewBar').hidden = true; showClocks(!!clock);
    R.setPosition(game.board); refreshMarks(); renderMoves(); renderTrays();
    setStatus('Game over');
    if (showReport) {
      $('reportOverlay').hidden = false; renderReport();
      const back = document.querySelector(`#reportMoments .btn[data-ply="${ply}"]`); (back || $('reportClose')).focus();
    }
  }
  function reportPgn() {
    const final = finalGame(), me = friend && profile.handle ? profile.handle : 'You', bot = friend ? friend.opp : `Level ${level} ${LEVELS[level].name} (${LEVELS[level].elo})`;
    const result = gameOver ? gameOver.result : '*';
    return `[Event "Spellbound Chess"]\n[Site "https://luigicicciari.github.io/spellbound-chess/"]\n[Date "${new Date(gameStart).toISOString().slice(0, 10).replace(/-/g, '.')}"]\n`
      + `[White "${playerColor === 'w' ? me : bot}"]\n[Black "${playerColor === 'b' ? me : bot}"]\n[Result "${result}"]\n`
      + (openingOf(final.sanHistory) ? `[Opening "${openingOf(final.sanHistory)}"]\n` : '') + `\n${final.pgn()} ${result}\n`;
  }
  $('reportBtn').onclick = openReport;
  $('reportClose').onclick = () => { $('reportOverlay').hidden = true; $('resultOverlay').hidden = false; };
  $('reviewBack').onclick = () => endReview(true);
  $('reviewMine').onclick = () => playLine('mine', false);
  $('reviewBetter').onclick = () => playLine('better', false);
  $('copyPgn').onclick = async () => {
    try { await navigator.clipboard.writeText(reportPgn()); toast('Moves copied (in PGN, the standard chess format). Paste them into any chess site.'); }
    catch (e) { toast('Copying is blocked here. Use Open in Lichess instead.'); }
  };
  $('lichessLink').onclick = () => { $('lichessLink').href = `https://lichess.org/analysis/pgn/${encodeURIComponent(finalGame().pgn())}?color=${playerColor === 'b' ? 'black' : 'white'}`; };

  /* ---------- name ---------- */
  const BLOCK = ['fuck', 'shit', 'cunt', 'nigg', 'fag', 'bitch', 'whore', 'rape', 'nazi', 'hitler', 'porn', 'dick', 'cock', 'pussy', 'slut', 'retard'];
  function nameProblem(n) {
    if (!/^[A-Za-z0-9_]{3,16}$/.test(n)) return 'Use 3–16 letters, numbers or _.';
    const low = n.toLowerCase().replace(/_/g, '');
    if (BLOCK.some((w) => low.includes(w))) return 'Please pick a different name.';
    return '';
  }
  function askName(simple) {
    return new Promise((resolve) => {
      $('nameInput').value = profile.handle || ''; $('nameError').textContent = ''; $('nameOverlay').hidden = false; $('nameInput').focus();
      // v1.2.1: a friend game asks only for a name: no rating question, recovery code or delete
      $('nameTitle').textContent = simple ? simple.title : 'Your leaderboard name';
      $('nameHelp').textContent = simple ? simple.text : '3–16 letters, numbers or _. This is what other players see.';
      document.querySelectorAll('#nameOverlay details.recovery').forEach((d) => { d.hidden = !!simple; });
      const hasGames = !!(ladderData && ladderData.me);
      $('recoveryCode').value = profile.cred === 'key' ? 'Saved to your account (see Account below)' : `${profile.player_id}.${profile.secret}`; $('recoveryInput').value = ''; $('recoveryNote').textContent = '';
      $('copyCode').disabled = profile.cred === 'key';
      if (typeof renderAccount === 'function') { acct.msg = null; renderAccount(); }
      $('startChoice').hidden = !!simple || hasGames || !!profile.start;
      document.querySelectorAll('input[name=start]').forEach((r) => { r.checked = Number(r.value) === (profile.start || 800); });
      $('nameForm').onsubmit = async (ev) => {
        ev.preventDefault();
        const n = $('nameInput').value.trim(), problem = nameProblem(n);
        if (problem) { $('nameError').textContent = problem; return; }
        if (n.toLowerCase() !== (profile.handle || '').toLowerCase()) {   // v1.3.2: one player per name
          $('nameError').textContent = 'Checking the name…';
          const free = await window.SBLadder.nameAvailable(n, profile.player_id);
          if (free === false) { $('nameError').textContent = NAME_TAKEN; return; }
          $('nameError').textContent = '';
        }
        const renamed = profile.handle && profile.handle !== n;
        if (renamed && ladderData && ladderData.me && window.SBLadder.mode === 'live') {
          window.SBLadder.rename(profile.player_id, profile.secret, n).then((ok) => { if (!ok) toast('Could not rename on the leaderboard. Try again later.'); refreshLadder(); });
        }
        if (!profile.handle) track('name-picked');
        profile.handle = n;
        if (!$('startChoice').hidden) { const pick = document.querySelector('input[name=start]:checked'); profile.start = pick ? Number(pick.value) : 800; }
        if (!profile.start) profile.start = simple ? 800 : 1200; // players from before v0.4 started at 1200
        store.set('spellbound.profile', profile);
        $('nameOverlay').hidden = true; renderRating();
        syncRewards();                                  // v1.3.1: from now on, runes and streak are saved online
        setTimeout(() => claimInvite(), 300);           // v1.9.0: record who invited this new player
        resolve(true);
      };
      $('nameCancel').onclick = () => { $('nameOverlay').hidden = true; resolve(false); };
    });
  }
  $('renameBtn').onclick = () => askName();
  /* v1.1.8: delete my data (app-store requirement). Server first (games, puzzles, feedback, player row), then
     everything this browser keeps, then a fresh start. A refusal or network error keeps everything as it was. */
  async function deleteMyData() {
    if (profile.cred === 'key') {                     // v1.5.0: saved to an account: deleted there, with a new code
      if (!window.SBAuth || !window.SBAuth.signedIn()) { toast('This player is saved to an account. Sign in from ✎ → Account to delete it.', 6000); return; }
      return acctHighRisk('delete_account');
    }
    const named = !!profile.handle;
    const ok = await confirmBox('Delete my data?', named
      ? `This removes ${profile.handle} from the leaderboards and deletes your rating, saved games, puzzle results and any feedback you sent, on the server and on this device. It can't be undone. If you use the same recovery code on another device, that device starts over too.`
      : "This deletes everything the game has saved on this device (settings, games, puzzle results) and any feedback you sent from it. It can't be undone.");
    if (!ok) return;
    const r = await window.SBLadder.deletePlayer(profile.player_id, profile.secret, store.get('spellbound.fbid', ''));
    if (r.error && /saved_to_account/.test(r.error)) { toast('This player is saved to an account. Sign in from ✎ → Account to delete it.', 6000); return; }
    if (r.error) { toast(/not yours/.test(r.error) ? "This device's code doesn't match the leaderboard, so nothing was deleted. Email spellbound@cicciari.com and we'll remove it." : "Couldn't reach the server, so nothing was deleted. Try again in a moment."); return; }
    // this player's data goes; other players parked on this device (and their recovery codes), the device's sign-in
    // and what was set aside for other players stay
    const keep = (k) => k === 'spellbound.parked' || k === 'spellbound.keptAside' || k === 'spellbound.accountsFlag' || k === 'spellbound.polishFlag' || k.startsWith('spellbound.vault.')
      || (k === 'spellbound.link' && (store.get(k, {}) || {}).player_id && store.get(k, {}).player_id !== profile.player_id);
    try { Object.keys(localStorage).filter((k) => k.startsWith('spellbound.') && !keep(k)).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* storage blocked */ }
    track('data-deleted');
    location.replace(location.pathname + '?deleted=1');
  }
  $('deleteDataBtn').onclick = () => { $('nameCancel').click(); deleteMyData(); };
  $('deleteFromHelp').onclick = () => { $('helpClose').click(); deleteMyData(); };
  if (/[?&]deleted=1/.test(location.search)) {
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    setTimeout(() => toast('Your data was deleted.'), 800);
  }
  $('copyCode').onclick = async () => {
    try { await navigator.clipboard.writeText($('recoveryCode').value); $('recoveryNote').textContent = 'Copied. Keep it somewhere safe.'; }
    catch (e) { $('recoveryCode').select(); $('recoveryNote').textContent = 'Press Ctrl+C to copy.'; }
  };
  /* ---------- accounts and cross-device recovery (v1.5.0) ----------
     Optional: playing never needs it. Shown only with ?accounts=1 while it is being tested (remembered per browser;
     ?accounts=0 turns it off). An account points at an existing player; nothing is merged or copied. Each device that
     signs in gets its own key, which can be revoked without touching the others. */
  if (/[?&]accounts=1/.test(location.search)) store.set('spellbound.accountsFlag', true);
  if (/[?&]accounts=0/.test(location.search)) store.set('spellbound.accountsFlag', false);
  const ACCOUNTS = !!store.get('spellbound.accountsFlag', false) && !!window.SBAuth;
  const LINK = 'spellbound.link';                     // a link / restore / high-risk step on its way (resent after a lost answer)
  const NOTICES_SEEN = 'spellbound.noticesSeen';
  const acct = { stage: 'idle', email: '', status: null, msg: null, busy: false, choice: null, notices: [], noticeState: null };
  const ACCT_TEXT = {
    offline: ["Can't reach the server. Your game is safe on this device.", 'Try again'],
    rate_limited: ['Too many codes asked for. Wait a minute, then try again.', 'Try again in a minute'],
    code_invalid: ["That code didn't match, or it has expired.", 'Send a new code'],
    session_changed: ['You signed in or out in another Spellbound tab meanwhile. Nothing was changed here; please try again.', 'Try again'],
    code_expired: ['That code has expired.', 'Send a new code'],
    email_not_delivered: ["The email didn't send. Check the address.", 'Edit the email'],
    not_fresh: ["For your security, confirm it's you.", 'Send a new code'],
    not_reverified: ["For your security, confirm it's you with a new code.", 'Send a new code'],
    session_ended: ['You were signed out. Please sign in again.', 'Sign in'],
    session_cut_off: ['This sign-in was ended from another device. Please sign in again.', 'Sign in'],
    not_signed_in: ['Please sign in first.', 'Sign in'],
    already_linked_other: ['This player is saved to a different account.', 'Use that account, or dispute'],
    account_has_player: ['This account already has a player.', 'Switch to it, or cancel'],
    recovery_invalid: ["That recovery code isn't current for this player.", 'Check the code'],
    needs_name: ['Pick a leaderboard name first.', 'Pick a name'],
    no_player: ['This account has no player yet.', 'Save a player to it'],
    revoked: ['This device was signed out.', 'Sign in again'],
    deleted: ['This player was deleted.', 'Start fresh'],
    held: ['Account changes are paused while support reviews a report.', 'Contact support'],
    expired: ['That request timed out.', 'Start again'],
    saved_to_account: ['This player is saved to an account. Delete it from the Account section.', 'Sign in'],
    auth_unavailable: ["Sign-in isn't available right now. You can keep playing.", 'Try later'],
    bad_request: ['Something went wrong.', 'Try again'],
    unknown: ['Something went wrong.', 'Try again'],
  };
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  async function sha256(text) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))); }
  function deviceLabel() {
    const ua = navigator.userAgent || '';
    const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    const o = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
    return `${b}${o ? ' on ' + o : ''}${window.platform && window.platform() === 'tableau' ? ' (Tableau)' : ''}`.slice(0, 60);
  }
  function hasProgress() {
    const r = rewards(), pend = store.get(PENDING, {}) || {}, rp = store.get(RW_PENDING, null);
    return !!(profile.handle || r.earned > 0 || r.streak > 0 || Object.keys((r.extra && r.extra.b) || {}).length
      || Object.keys(pend).length || (rp && (rp.runes || rp.extra || (rp.days && rp.days.length))) || store.get(RW_INFLIGHT, null));
  }
  const usesKey = () => profile.cred === 'key';
  // a server refusal of this device's key: find out why, and if it was revoked, park everything and become a guest
  let refusedChecking = false;
  function credentialRefused(err) {
    if (!usesKey() || !/belongs to another browser|not yours/.test(String(err || ''))) return false;
    if (!refusedChecking) { refusedChecking = true; checkNotices(true).finally(() => { refusedChecking = false; }); }
    return true;
  }
  // every profile switch goes through here: a failure leaves the current profile as it was and says so
  async function doSwitch(incoming, opts) {
    try { await window.SBSwitch.switchTo(incoming, opts); return true; }
    catch (e) {
      const full = e && e.message === 'storage_full';
      window.SBDiag.log('switch', 'failed', 'unknown', 0);
      toast(full ? "This browser's storage is full, so the profile couldn't be switched. Nothing was changed. Free some space and try again."
                 : "The profile couldn't be switched. Nothing was changed.", 8000);
      return false;
    }
  }
  async function becomeGuestAfterRevoke() {
    track('device-revoked');
    window.SBDiag.log('sign_out', 'succeeded', 'revoked', 0);
    if (!(await doSwitch(null, { markRevoked: true }))) return;     // unsent games, saves and purchases stay parked
    window.SBAuth.forget();
    location.replace(location.pathname + '?signedout=1');
  }
  if (/[?&]signedout=1/.test(location.search)) {
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    setTimeout(() => toast('This device was signed out, so its player was put aside. Sign in again to bring it back.', 6000), 800);
  }
  // an older Spellbound tab (from before a profile switch) wrote over this profile: its changes were kept aside
  setTimeout(() => { if (window.SBStore.foreignWrites && window.SBStore.foreignWrites())
    toast('Another open Spellbound tab wrote to this profile. Its changes were kept aside and nothing was mixed; please close the other tabs.', 8000); }, 2500);

  // notices about this player (links, new devices, replaced codes, disputes), and whether this device's credential still works
  async function checkNotices(afterRefusal) {
    if (!profile.handle && !profile.restored) return;
    if (!window.SBLadder.isLiveConfigured()) return;
    const r = await window.SBLadder.deviceCall('player_notices', { p_player_id: profile.player_id, p_secret: profile.secret });
    if (!r || r.error) return;
    acct.noticeState = r.state;
    if (r.state === 'revoked' && usesKey()) { await becomeGuestAfterRevoke(); return; }
    if (r.state === 'deleted') { if (afterRefusal) toast(ACCT_TEXT.deleted[0], 5000); return; }
    if (r.state === 'replaced') {                 // this device's code was replaced elsewhere: no details, but a way to report
      if (ACCOUNTS && store.get('spellbound.replacedSeen', null) !== profile.player_id) {
        store.set('spellbound.replacedSeen', profile.player_id);
        toast(`${profile.handle || 'This player'}'s backup code was replaced on another device. If that wasn't you, open ✎ → Account to report it.`, 8000);
      }
      if (!$('nameOverlay').hidden) renderAccount();
      return;
    }
    const seen = store.get(NOTICES_SEEN, []) || [];
    acct.notices = (r.notices || []).filter((n) => !seen.includes(n.id));
    if (acct.notices.length) {
      const n = acct.notices[0];
      toast(noticeText(n) + ' Open ✎ to see it.', 7000);
    }
    if (!$('nameOverlay').hidden) renderAccount();
  }
  function noticeText(n) {
    const d = n.detail || {}, when = new Date(n.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const who = profile.handle || 'Your player';
    if (n.kind === 'linked') return d.attempt ? `On ${when}, someone tried to save ${who} to another account.` : `${who} was saved to an account${d.email ? ' (' + d.email + ')' : ''} on ${when}${d.label ? ' from ' + d.label : ''}.`;
    if (n.kind === 'new_device') return `A new device can now play ${who}${d.label ? ': ' + d.label : ''}, ${when}.`;
    if (n.kind === 'code_replaced') return `${who}'s backup code was replaced on ${when}.`;
    if (n.kind === 'devices_signed_out') return `Other devices were signed out of ${who} on ${when}.`;
    if (n.kind === 'dispute_filed') return `Someone reported a problem with how ${who} was saved to an account (${when}). Support will review it.`;
    if (n.kind === 'unlinked') return `${who} was removed from an account by support on ${when}.`;
    return '';
  }

  // one account step with its pending / success / failure states in the panel
  async function acctStep(op, pendingText, fn) {
    acct.busy = true; acct.msg = { kind: 'pending', text: pendingText }; renderAccount();
    const r = await window.SBDiag.step(op, fn);
    acct.busy = false;
    if (r && r.error) {
      const cat = window.CATEGORIES.includes(r.error) ? r.error : window.category(r);
      const [text, next] = ACCT_TEXT[cat] || ACCT_TEXT.unknown;
      acct.msg = { kind: 'error', text, next, cat, ref: Date.now().toString(36).slice(-6).toUpperCase() };
      if (['session_ended', 'session_cut_off', 'not_signed_in'].includes(cat)) { window.SBAuth.forget(); acct.stage = 'idle'; acct.status = null; }
      renderAccount();
      return null;
    }
    acct.msg = null; renderAccount();          // clear the "…ing" line; the caller says what happens next
    return r || { ok: true };
  }
  const say = (kind, text) => { acct.msg = { kind, text }; renderAccount(); };

  async function acctSendCode(purpose) {
    const email = ($('acctEmail') && $('acctEmail').value.trim()) || acct.email || (window.SBAuth.session() || {}).email || '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { say('error', 'Please enter your email address.'); return; }
    acct.email = email;
    const r = await acctStep('sign_in', `Sending a code to ${email}…`, () => window.SBAuth.startEmail(email));
    if (!r) return;
    acct.stage = 'code'; acct.codePurpose = purpose || 'sign_in';
    say('ok', `We sent a 6-digit code to ${email}. It works for 10 minutes.`);
    setTimeout(() => { if ($('acctCode')) $('acctCode').focus(); }, 50);
  }
  async function acctVerify() {
    const code = ($('acctCode').value || '').replace(/\D/g, '');
    if (code.length !== 6) { say('error', 'The code has 6 digits.'); return; }
    const r = await acctStep('verify', 'Checking the code…', () => window.SBAuth.verifyEmail(acct.email, code));
    if (!r) return;
    acct.stage = 'idle';
    if (acct.codePurpose && acct.codePurpose !== 'sign_in') { const purpose = acct.codePurpose; acct.codePurpose = null; await acctFinishHighRisk(purpose); return; }
    if (acct.retryAfterCode) { const f = acct.retryAfterCode; acct.retryAfterCode = null; await f(); return; }
    await acctAfterSignIn();
  }

  async function acctLoadStatus() {
    const r = await window.SBLadder.accountCall('account_status', { p_key_id: profile.keyId || null });
    if (r && r.error) {
      if (['session_ended', 'session_cut_off', 'not_signed_in'].includes(r.error)) { window.SBAuth.forget(); acct.status = null; }
      return r;
    }
    acct.status = r; return r;
  }
  // after a sign-in: decide what this device should do (section "Signing in when another profile exists")
  async function acctAfterSignIn() {
    const st = await acctLoadStatus();
    if (!st || st.error) { const [text, next] = ACCT_TEXT[(st && st.error) || 'unknown']; acct.msg = { kind: 'error', text, next }; renderAccount(); return; }
    const pending = store.get(LINK, null);
    if (pending && pending.kind === 'link') { await acctLink(pending.method, pending.player_id, null, pending); return; }
    if (pending && pending.kind === 'restore') { await acctRestore(pending); return; }
    const theirs = st.player;
    if (theirs && theirs.player_id === profile.player_id) {
      if (usesKey() && (st.devices || []).some((d) => d.current)) { acct.choice = null; say('ok', `Signed in. ${theirs.handle} is saved to this account.`); return; }
      await acctRestore(); return;
    }
    if (theirs) {
      if (!hasProgress()) { await acctRestore(); return; }
      acct.choice = 'switch'; renderAccount(); return;
    }
    acct.choice = profile.handle ? 'link_this' : hasProgress() ? 'name_first' : 'empty'; renderAccount();
  }
  function newKey() { return { key_id: uuid(), key_secret: randomHex(24) }; }

  // link a player to this account. method 'this_device' (the secret on this device) or 'recovery_code' (a pasted code)
  async function acctLink(method, playerId, recoverySecret, resend) {
    if (!resend && codeStillUnsaved()) return;
    const rec = resend || Object.assign({ kind: 'link', at: Date.now(), method, player_id: playerId, request_id: 'lk-' + randomHex(12), label: deviceLabel() }, newKey());
    if (!resend) store.set(LINK, Object.assign({}, rec, { recovery: recoverySecret }));
    const secret = resend ? resend.recovery : recoverySecret;
    const r = await acctStep('link', method === 'this_device' ? `Saving ${profile.handle} to your account…` : 'Checking the recovery code…', async () =>
      window.SBLadder.accountCall('account_link', { p_request_id: rec.request_id, p_player_id: rec.player_id, p_recovery_secret: secret,
        p_key_id: rec.key_id, p_key_hash: await sha256(rec.key_secret), p_label: rec.label, p_method: rec.method }));
    if (!r) {
      if (acct.msg && ['recovery_invalid', 'already_linked_other', 'account_has_player', 'deleted', 'needs_name', 'held'].includes(acct.msg.cat)) store.set(LINK, null);
      if (acct.msg && acct.msg.cat === 'not_fresh') acct.retryAfterCode = () => acctLink(rec.method, rec.player_id, null, store.get(LINK, null));
      return;
    }
    await acctAdoptKey(r, rec, rec.player_id !== profile.player_id);
    store.set(LINK, null); acct.choice = null; // the "Save … to this account?" question is answered
    await acctLoadStatus();                       // show the devices list now, not after the next reload
    track('account-linked');
    say('ok', `${r.handle} is saved to your account. This device now has its own key.`);
  }
  async function acctRestore(resend) {
    if (!resend && codeStillUnsaved()) return;
    const rec = resend || Object.assign({ kind: 'restore', label: deviceLabel() }, newKey());
    if (!resend) store.set(LINK, rec);
    const r = await acctStep('restore', 'Loading your player…', async () =>
      window.SBLadder.accountCall('account_restore', { p_key_id: rec.key_id, p_key_hash: await sha256(rec.key_secret), p_label: rec.label }));
    if (!r) { if (acct.msg && acct.msg.cat === 'not_fresh') acct.retryAfterCode = () => acctRestore(store.get(LINK, null)); return; }
    await acctAdoptKey(r, rec, r.player_id !== profile.player_id);
    store.set(LINK, null); acct.choice = null;
    await acctLoadStatus(); renderAccount();
    track('account-restored');
  }
  // the device starts playing on its new key; a different player arrives through a guarded switch (this one is parked)
  async function acctAdoptKey(r, rec, switching) {
    if (!switching) {
      Object.assign(profile, { secret: rec.key_secret, keyId: rec.key_id, cred: 'key', handle: r.handle || profile.handle, start: profile.start || r.start_rating || 800, restored: true });
      store.set('spellbound.profile', profile);
      return;
    }
    const parked = window.SBSwitch.parkedItems(r.player_id);
    const items = parked ? Object.assign({}, parked) : {};
    const base = parked && items['spellbound.profile'] ? JSON.parse(items['spellbound.profile']) : { player_id: r.player_id };
    items['spellbound.profile'] = JSON.stringify(Object.assign(base, { player_id: r.player_id, secret: rec.key_secret, keyId: rec.key_id, cred: 'key',
      handle: r.handle, start: r.start_rating || 800, restored: true }));
    window.SBDiag.log('switch', 'started', null, 0);
    if (!(await doSwitch({ player_id: r.player_id, items }))) return;   // the link record stays, so this can be retried
    window.SBDiag.log('switch', 'succeeded', null, 0);
    store.set(LINK, null);
    location.replace(location.pathname + '?switched=1');
  }
  if (/[?&]switched=1/.test(location.search)) {
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    setTimeout(() => toast(`Welcome back${profile.handle ? ', ' + profile.handle : ''}. Your player is on this device.`, 4000), 800);
  }

  // high-risk steps: start, type a NEW code, then confirm (the server checks the code came after the request)
  // a new backup code the player hasn't confirmed saving: never overwrite it with another step's record
  function codeStillUnsaved() {
    const l = store.get(LINK, null);
    if (l && l.kind === 'new_code') { acct.newCode = l.code; say('error', 'First save your new backup code below and press "I saved it".'); return true; }
    if (l && l.kind === 'action' && l.confirming) { say('error', 'The previous step is still being finished. Reload the page, then try again.'); return true; }
    return false;
  }
  async function acctHighRisk(kind) {
    if (codeStillUnsaved()) return;
    const texts = {
      new_backup_code: ['Make a new backup code?', 'Your old backup code stops working everywhere. Your signed-in devices keep playing.', 'Make new code'],
      sign_out_others: ['Sign out every other device?', 'Every other device stops playing this player at once, and your backup code is replaced. Use this if a device was lost or stolen.', 'Sign out others'],
      delete_account: ['Delete your account and player?', `This deletes ${profile.handle || 'your player'} — rating, games, puzzles, runes, embers, badges and purchases — and your account. It can't be undone.`, 'Delete everything'],
    }[kind];
    if (!(await confirmBox(texts[0], texts[1] + ' We will email you a code to confirm.', { yes: texts[2], no: 'Cancel' }))) return;
    const r = await acctStep(kind === 'delete_account' ? 'delete' : kind, 'Starting…', () => window.SBLadder.accountCall('account_begin', { p_kind: kind }));
    if (!r) return;
    const newCode = kind === 'delete_account' ? null : randomHex(24);
    store.set(LINK, { kind: 'action', player_id: profile.player_id, action_id: r.action_id, action: kind, request_id: 'ac-' + randomHex(10), new_code: newCode, keep: profile.keyId || null });
    await acctSendCode(kind);
  }
  const confirmArgs = async (rec) => ({ p_action_id: rec.action_id, p_request_id: rec.request_id,
    p_new_recovery_hash: rec.new_code ? await sha256(rec.new_code) : null, p_keep_key_id: rec.keep });
  async function acctFinishHighRisk(kind) {
    const rec = store.get(LINK, null); if (!rec || rec.kind !== 'action') return;
    if (rec.action !== kind || rec.player_id !== profile.player_id) {         // a code asked for something else: never this
      if (!rec.confirming) store.set(LINK, null);
      say('error', "That step was cancelled. Nothing was changed."); return;
    }
    rec.confirming = true; store.set(LINK, rec);                              // from here on, a lost answer is asked again on start
    const op = kind === 'delete_account' ? 'delete' : kind;
    const r = await acctStep(op, kind === 'delete_account' ? 'Deleting…' : 'Working…', async () =>
      window.SBLadder.accountCall('account_confirm', await confirmArgs(rec)));
    // keep the record only when the answer may have been lost; any refusal means the step has to be started again
    if (!r) { if (!acct.msg || !['offline', 'unknown', 'auth_unavailable'].includes(acct.msg.cat)) store.set(LINK, null); return; }
    return acctApplyHighRisk(kind, rec);
  }
  // on start: a step whose answer was lost is asked again; the server answers a confirmed step with its stored result
  async function acctResumeAction(rec) {
    if (!rec.confirming) { store.set(LINK, null); return; }   // the player never finished this step: drop it, never run it
    if (rec.player_id && rec.player_id !== profile.player_id) return;
    const r = await window.SBLadder.accountCall('account_confirm', await confirmArgs(rec));
    if (r && r.ok) return acctApplyHighRisk(rec.action, rec);
    if (r && !['offline', 'unknown', 'auth_unavailable'].includes(r.error)) store.set(LINK, null);   // refused: never retried
  }
  async function acctApplyHighRisk(kind, rec) {
    if (kind === 'delete_account') {
      store.set(LINK, null);
      await doSwitch(null, { discardOutgoing: true });                // the account is gone either way
      window.SBAuth.forget(); track('data-deleted');
      location.replace(location.pathname + '?deleted=1'); return;
    }
    if (kind === 'sign_out_others') {
      say('pending', 'Other devices are signed out. Finishing up…');
      try { await window.SBAuth.signOut('others'); await window.SBLadder.accountCall('account_action_done', { p_action_id: rec.action_id, p_step: 'auth_signout' }); }
      catch (e) { store.set('spellbound.authSignoutPending', rec.action_id); }   // retried on the next start; keys are already revoked
    }
    acct.newCode = `${profile.player_id}.${rec.new_code}`;
    store.set(LINK, { kind: 'new_code', player_id: profile.player_id, code: acct.newCode });   // kept until "I saved it"
    say('ok', kind === 'sign_out_others' ? 'Every other device is signed out.' : 'Your new backup code is ready.');
    acctLoadStatus().then(renderAccount);
  }
  async function retryAuthSignout() {
    const id = store.get('spellbound.authSignoutPending', null); if (!id || !window.SBAuth.signedIn()) return;
    try { await window.SBAuth.signOut('others'); await window.SBLadder.accountCall('account_action_done', { p_action_id: id, p_step: 'auth_signout' }); store.set('spellbound.authSignoutPending', null); }
    catch (e) { /* next start */ }
  }

  async function acctRevoke(keyId) {
    const r = await acctStep('revoke', 'Signing that device out…', () => window.SBLadder.accountCall('account_revoke_key', { p_key_id: keyId }));
    if (!r) { if (acct.msg && acct.msg.cat === 'not_fresh') acct.retryAfterCode = () => acctRevoke(keyId); return; }
    say('ok', 'That device is signed out.'); acctLoadStatus().then(renderAccount);
  }
  async function acctSignOut() {
    say('pending', 'Saving anything not yet sent…');
    await flushPending(false); await syncRewards();
    const left = Object.keys(store.get(PENDING, {}) || {}).length, rp = store.get(RW_PENDING, null), fl = store.get(RW_INFLIGHT, null);
    if ((left || fl || (rp && (rp.runes || rp.extra))) &&
        !(await confirmBox('Some progress isn’t saved yet', `${left ? left + ' game(s) and ' : ''}some runes haven't reached the server. If you sign out now, they stay on this device only, put aside with this player.`, { yes: 'Sign out anyway', no: 'Wait' }))) { say('ok', 'Still signed in.'); return; }
    await acctStep('sign_out', 'Signing out…', async () => {
      if (usesKey()) await window.SBLadder.deviceCall('device_sign_out', { p_player_id: profile.player_id, p_key_secret: profile.secret });
      await window.SBAuth.signOut('local'); return { ok: true };
    });
    if (!(await doSwitch(null, { discardOutgoing: !(left || fl || (rp && (rp.runes || rp.extra))) }))) return;
    location.replace(location.pathname + '?signedout=0');
  }
  async function acctDispute() {
    const contact = ($('dispContact').value || '').trim(), note = ($('dispNote').value || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact)) { say('error', 'Please enter an email we can reply to.'); return; }
    const r = await acctStep('dispute', 'Sending your report…', () => window.SBLadder.deviceCall('link_dispute', { p_player_id: profile.player_id, p_secret: profile.secret, p_contact: contact, p_note: note }));
    if (!r) return;
    acct.disputeOpen = false; say('ok', 'Thanks. Your report was sent to support, and the account holder was told. Keep your recovery code.');
  }
  function acctSupport() {
    const ref = acct.msg && acct.msg.ref;
    $('nameCancel').click();
    openFeedback('account');
    $('fbText').value = `Account recovery${ref ? ' (reference ' + ref + ')' : ''}: `;
  }

  function renderAccount() {
    const box = $('accountBox'); if (!box) return;
    box.hidden = !ACCOUNTS;
    if (!ACCOUNTS) return;
    const panel = $('accountPanel'), s = window.SBAuth.session(), st = acct.status;
    const m = acct.msg;
    let h = '';
    if (acct.noticeState === 'replaced') {
      h += `<div class="acct-notices"><div class="acct-notice">This device's backup code for ${esc(profile.handle || 'this player')} was replaced on another device, so it can't save progress here any more. If that wasn't you, <button type="button" class="link" data-acct="dispute">report it</button> and keep this code.</div></div>`;
    }
    if (acct.notices.length) {
      h += '<div class="acct-notices">' + acct.notices.map((n) => `<div class="acct-notice">${esc(noticeText(n))}${n.kind === 'linked' && !n.detail.attempt ? ' <button type="button" class="link" data-acct="dispute">Not you? Report it</button>' : ''} <button type="button" class="link" data-acct="seen" data-id="${n.id}">Dismiss</button></div>`).join('') + '</div>';
    }
    if (acct.disputeOpen) {
      h += `<div class="acct-form"><p class="small">Tell support how to reach you. Your recovery code stays on this device; keep it.</p>
        <input id="dispContact" type="email" placeholder="Your email" autocomplete="email"><textarea id="dispNote" rows="2" maxlength="1000" placeholder="What happened? (optional)"></textarea>
        <div class="acct-row"><button type="button" class="btn" data-acct="dispute-send">Send report</button><button type="button" class="link" data-acct="dispute-cancel">Cancel</button></div></div>`;
    }
    if (!window.SBAuth.available()) h += '<p class="small">Sign-in isn’t available here. You can keep playing as a guest.</p>';
    else if (!s && acct.stage !== 'code') {
      h += `<p class="small">Save your player to an account so it follows you to any browser or device. Optional: you can always play without one.</p>
        <div class="acct-row"><input id="acctEmail" type="email" placeholder="you@example.com" autocomplete="email" value="${esc(acct.email)}"><button type="button" class="btn" data-acct="send" ${acct.busy ? 'disabled' : ''}>Email me a code</button></div>`;
    } else if (acct.stage === 'code') {
      h += `<div class="acct-row"><input id="acctCode" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="6-digit code"><button type="button" class="btn" data-acct="verify" ${acct.busy ? 'disabled' : ''}>${acct.codePurpose && acct.codePurpose !== 'sign_in' ? 'Confirm' : 'Sign in'}</button></div>
        <div class="acct-row small"><button type="button" class="link" data-acct="resend">Send a new code</button><button type="button" class="link" data-acct="cancel">Cancel</button></div>`;
    } else {
      h += `<p class="small">Signed in as <b>${esc(s.email || '')}</b>.</p>`;
      if (acct.choice === 'switch' && st && st.player) {
        h += `<div class="acct-form"><p class="small">Your account's player is <b>${esc(st.player.handle)}</b>. This device has ${esc(profile.handle || 'a guest')} with progress. Switch, and that one is put aside on this device (nothing is lost or merged).</p>
          ${usesKey() ? '' : `<p class="small">Its recovery code, to keep: <code class="acct-code">${esc(profile.player_id + '.' + profile.secret)}</code></p>`}
          <div class="acct-row"><button type="button" class="btn" data-acct="do-switch">Switch to ${esc(st.player.handle)}</button><button type="button" class="link" data-acct="cancel-signin">Cancel</button></div></div>`;
      } else if (acct.choice === 'link_this') {
        h += `<div class="acct-form"><p class="small">Save <b>${esc(profile.handle)}</b> to this account? Its rating, games, friends, runes and everything else stay as they are.</p>
          <div class="acct-row"><button type="button" class="btn" data-acct="link-this">Save ${esc(profile.handle)}</button><button type="button" class="link" data-acct="show-code">I have a recovery code</button><button type="button" class="link" data-acct="cancel-signin">Cancel</button></div></div>`;
      } else if (acct.choice === 'name_first' || acct.choice === 'empty') {
        h += `<div class="acct-form"><p class="small">${acct.choice === 'name_first' ? 'Pick a leaderboard name to save this progress to your account, or use a recovery code from another device.' : 'Use a recovery code from another device, or pick a name to start a new player.'}</p>
          <div class="acct-row"><button type="button" class="btn" data-acct="name-first">Pick a name</button><button type="button" class="link" data-acct="show-code">I have a recovery code</button><button type="button" class="link" data-acct="cancel-signin">Cancel</button></div></div>`;
      } else if (acct.choice === 'code') {
        h += `<div class="acct-form"><div class="acct-row"><input id="acctRecovery" placeholder="Paste a recovery code" autocomplete="off" spellcheck="false"><button type="button" class="btn" data-acct="link-code">Use code</button></div></div>`;
      }
      if (st && st.player && st.player.player_id === profile.player_id && !acct.choice) {
        h += `<p class="small"><b>${esc(st.player.handle)}</b> is saved to this account.${st.hold ? ' Account changes are paused while support reviews a report.' : ''}</p>`;
        h += '<div class="friend-head">DEVICES</div><ul class="acct-devices">' + (st.devices || []).map((d) => `<li>${esc(d.label || 'A device')}${d.current ? ' <b>(this one)</b>' : ''}<span class="small"> · last used ${new Date(d.last_used_at).toLocaleDateString()}</span>${d.current ? '' : ` <button type="button" class="link" data-acct="revoke" data-key="${d.key_id}">Sign out</button>`}</li>`).join('') + '</ul>';
        h += `<div class="acct-row wrap"><button type="button" class="btn" data-acct="new-code">New backup code</button><button type="button" class="btn" data-acct="others">Sign out other devices</button></div>`;
        if (acct.newCode) h += `<p class="small">New backup code (keep it safe; your old one no longer works): <code class="acct-code">${esc(acct.newCode)}</code> <button type="button" class="link" data-acct="code-saved">I saved it</button></p>`;
      }
      h += `<div class="acct-row wrap"><button type="button" class="link" data-acct="signout">Sign out of this device</button>${st && st.player ? '<button type="button" class="link danger" data-acct="delete">Delete account…</button>' : ''}</div>`;
    }
    const parked = window.SBSwitch.parked().filter((p) => p.player_id !== profile.player_id);
    if (parked.length) {
      h += '<div class="friend-head">PUT ASIDE ON THIS DEVICE</div><ul class="acct-devices">' + parked.map((p) => `<li>${esc(p.handle || 'Guest')}${p.revoked ? ' <span class="small">(signed out; sign in to bring it back)</span>' : ''} <button type="button" class="link" data-acct="unpark" data-pid="${p.player_id}">Switch to it</button> <button type="button" class="link" data-acct="remove-parked" data-pid="${p.player_id}">Remove…</button></li>`).join('') + '</ul>';
    }
    if (m) h += `<div class="acct-msg ${m.kind}" role="status">${m.kind === 'pending' ? '<span class="spinner" aria-hidden="true"></span> ' : ''}${esc(m.text)}${m.next ? ' <span class="small">' + esc(m.next) + '.</span>' : ''}${m.kind === 'error' && s && ['not_fresh', 'not_reverified', 'code_invalid', 'code_expired'].includes(m.cat) && acct.stage !== 'code' ? ' <button type="button" class="btn" data-acct="reconfirm">Send a new code</button>' : ''}${m.kind === 'error' ? ` <button type="button" class="link" data-acct="support">Can't get back in?</button>${m.ref ? ' <span class="small">Ref ' + esc(m.ref) + '</span>' : ''}` : ''}</div>`;
    // while a code is being typed, keep that very input: replacing it drops the keyboard and the phone's "code from Mail"
    // suggestion (iPhone) and the typed digits. Everything around it is redrawn.
    const oldCode = $('acctCode'), oldRow = oldCode && oldCode.closest('.acct-row');
    if (oldRow && oldRow.parentNode === panel && h.includes('id="acctCode"')) {
      const t = document.createElement('template'); t.innerHTML = h;
      const kids = [...t.content.childNodes], newRow = t.content.getElementById('acctCode').closest('.acct-row'), i = kids.indexOf(newRow);
      if (i >= 0) {
        const nb = newRow.querySelector('[data-acct=verify]'), ob = oldRow.querySelector('[data-acct=verify]');
        if (nb && ob) { ob.disabled = nb.disabled; ob.textContent = nb.textContent; }
        [...panel.childNodes].forEach((n) => { if (n !== oldRow) n.remove(); });
        oldRow.before(...kids.slice(0, i)); oldRow.after(...kids.slice(i + 1));
        return;
      }
    }
    panel.innerHTML = h;
  }
  if ($('accountPanel')) $('accountPanel').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-acct]'); if (!b || acct.busy) return;
    const a = b.dataset.acct;
    if (a === 'send' || a === 'resend') return acctSendCode(acct.codePurpose || 'sign_in');
    if (a === 'verify') return acctVerify();
    if (a === 'reconfirm') return acctSendCode('sign_in');            // then the remembered step runs (retryAfterCode)
    if (a === 'cancel') {
      const l = store.get(LINK, null); if (l && l.kind === 'action' && !l.confirming) store.set(LINK, null);   // a cancelled step is gone
      acct.stage = 'idle'; acct.codePurpose = null; acct.msg = null; acct.retryAfterCode = null; return renderAccount();
    }
    if (a === 'cancel-signin') { acct.choice = null; await window.SBAuth.signOut('local'); acct.status = null; return say('ok', 'Signed out. Nothing changed on this device.'); }
    if (a === 'link-this') return acctLink('this_device', profile.player_id, profile.secret);
    if (a === 'show-code') { acct.choice = 'code'; return renderAccount(); }
    if (a === 'link-code') {
      const mm = /^([0-9a-f-]{36})\.([0-9a-f]{24,})$/i.exec(($('acctRecovery').value || '').trim());
      if (!mm) return say('error', "That doesn't look like a recovery code.");
      if (mm[1].toLowerCase() !== profile.player_id && hasProgress() &&
          !(await confirmBox('Put this profile aside?', `${profile.handle || 'This guest'} will be put aside on this device (nothing is lost or merged), and the player from the code will be loaded.`, { yes: 'Continue', no: 'Cancel' }))) return;
      return acctLink('recovery_code', mm[1].toLowerCase(), mm[2].toLowerCase());
    }
    if (a === 'name-first') { acct.choice = null; const ok = await askName(); if (ok) { acct.choice = 'link_this'; renderAccount(); $('nameOverlay').hidden = false; } return; }
    if (a === 'do-switch') { acct.choice = null; return acctRestore(); }
    if (a === 'revoke') return acctRevoke(b.dataset.key);
    if (a === 'new-code') return acctHighRisk('new_backup_code');
    if (a === 'others') return acctHighRisk('sign_out_others');
    if (a === 'delete') return acctHighRisk('delete_account');
    if (a === 'signout') return acctSignOut();
    if (a === 'support') return acctSupport();
    if (a === 'dispute') { acct.disputeOpen = true; return renderAccount(); }
    if (a === 'dispute-cancel') { acct.disputeOpen = false; return renderAccount(); }
    if (a === 'dispute-send') return acctDispute();
    if (a === 'seen') { const seen = store.get(NOTICES_SEEN, []) || []; seen.push(Number(b.dataset.id)); store.set(NOTICES_SEEN, seen.slice(-200)); acct.notices = acct.notices.filter((n) => n.id !== Number(b.dataset.id)); return renderAccount(); }
    if (a === 'unpark') {
      if (hasProgress() && !(await confirmBox('Switch profiles?', `${profile.handle || 'This guest'} will be put aside, and the other profile loaded.`, { yes: 'Switch', no: 'Cancel' }))) return;
      if (await doSwitch({ player_id: b.dataset.pid })) location.replace(location.pathname + '?switched=1'); return;
    }
    if (a === 'code-saved') { const l = store.get(LINK, null); if (l && l.kind === 'new_code') store.set(LINK, null); acct.newCode = null; return renderAccount(); }
    if (a === 'remove-parked') {
      const items = window.SBSwitch.parkedItems(b.dataset.pid) || {}, p = items['spellbound.profile'] ? JSON.parse(items['spellbound.profile']) : {};
      const code = p.cred === 'key' ? '' : ` Its recovery code: ${b.dataset.pid}.${p.secret || ''}`;
      if (!(await confirmBox('Remove this profile from this device?', `${p.handle || 'This guest'} will be removed from this device only.${code}`, { yes: 'Remove', no: 'Keep' }))) return;
      window.SBSwitch.remove(b.dataset.pid); return renderAccount();
    }
  });
  // a link or restore whose answer was lost is finished on the next start; then notices and the Auth sign-out retry
  setTimeout(() => {
    if (ACCOUNTS && window.SBAuth.signedIn()) {
      let pend = store.get(LINK, null);
      // an unfinished link holds a pasted recovery code: don't keep it for more than a day (a retry from the start is safe)
      if (pend && pend.kind === 'link' && !(Date.now() - (pend.at || 0) < 86400000)) { store.set(LINK, null); pend = null; }
      if (pend && (pend.kind === 'link' || pend.kind === 'restore')) acctAfterSignIn();
      else {
        if (pend && pend.kind === 'action') acctResumeAction(pend);
        acctLoadStatus().then(() => { if (!$('nameOverlay').hidden) renderAccount(); });
      }
      retryAuthSignout();
    }
    const nc = store.get(LINK, null);
    if (ACCOUNTS && nc && nc.kind === 'new_code' && nc.player_id === profile.player_id) {
      acct.newCode = nc.code; toast('Your new backup code is waiting in ✎ → Account. Save it somewhere safe.', 7000);
    }
    checkNotices(false);
  }, 1500);

  // "Use code" (recovery code on a new device): a profile with progress is put aside first, never overwritten
  $('useCode').onclick = async () => {
    const v = $('recoveryInput').value.trim();
    const mm = /^([0-9a-f-]{36})\.([0-9a-f]{24,})$/i.exec(v);
    if (!mm) { $('recoveryNote').textContent = "That doesn't look like a recovery code."; return; }
    const pid = mm[1].toLowerCase(), secret = mm[2].toLowerCase();
    if (pid === profile.player_id) { $('recoveryNote').textContent = 'That code is for the player already on this device.'; return; }
    // with accounts hidden there is no Account section to switch back from: give this player's own code instead
    const back = ACCOUNTS || profile.cred === 'key' ? 'You can switch back from ✎ → Account.'
      : `To come back to it later, enter its code here: ${profile.player_id}.${profile.secret} (copy it now).`;
    if (hasProgress() && !(await confirmBox('Put this profile aside?', `${profile.handle || 'This guest'} has progress on this device. It will be put aside (nothing is lost or merged), and the player from the code will be loaded. ${back}`, { yes: 'Load the code', no: 'Cancel' }))) return;
    const parked = window.SBSwitch ? window.SBSwitch.parkedItems(pid) : null;
    const items = parked ? Object.assign({}, parked) : {};
    items['spellbound.profile'] = JSON.stringify({ player_id: pid, secret, cred: 'recovery', start: profile.start || 800, restored: true, handle: '' });
    if (window.SBSwitch) { if (await doSwitch({ player_id: pid, items })) location.replace(location.pathname + '?switched=1'); return; }
    profile.player_id = pid; profile.secret = secret; profile.start = profile.start || 800; profile.restored = true;
    store.set('spellbound.profile', profile); syncRewards(); refreshLadder();
  };

  /* ---------- rating tile + ladder ---------- */
  async function refreshLadder() {
    levelCache.clear();
    // v1.1.10: players without a name don't send their random ID (privacy page: unnamed play sends nothing about
    // you). A restored recovery code still looks itself up so the name comes back.
    ladderData = await window.SBLadder.board(profile.handle || profile.restored ? profile.player_id : null);
    if (ladderData.me && !profile.handle) { const top = ladderData.ranked.find((p) => p.player_id === profile.player_id); if (top) profile.handle = top.handle; }
    // v1.3.2: the server's name wins (names are unique; a duplicate may have been renamed, e.g. Filippo2)
    if (ladderData.me && ladderData.me.handle && ladderData.me.handle !== profile.handle) {
      const was = profile.handle; profile.handle = ladderData.me.handle; store.set('spellbound.profile', profile);
      if (was) toast(`Names are now unique, so yours is ${profile.handle}. Change it any time with ✎.`, 6000);
    }
    const live = ladderData.mode === 'live';
    $('chip').textContent = live ? '● LIVE' : '○ LOCAL'; $('chip').classList.toggle('live', live);
    $('ladderNote').textContent = live ? '' : 'Scores are kept in this browser.';
    if (live && ladderData.me && !profile.start) { profile.start = ladderData.me.start || 1200; store.set('spellbound.profile', profile); }
    renderRating(); renderLadder();
  }

  function renderRating() {
    renderJoin();
    const me = myStats();
    $('handle').textContent = profile.handle || 'Unnamed player';
    // v1.12.1: an unnamed player's card says what a name gets them, with the button right there
    $('nameInvite').hidden = !!profile.handle;
    $('rating').textContent = fmt(me.rating) + (me.games > 0 && me.games < window.SBLadder.PROVISIONAL ? '?' : '');
    const last = me.history[me.history.length - 1];
    const d = last ? last.delta : 0;
    const del = $('delta');
    del.className = 'delta ' + (d > 0.5 ? 'good' : d < -0.5 ? 'alert' : 'neutral');
    del.textContent = d > 0.5 ? `▲ +${Math.round(d)}` : d < -0.5 ? `▼ −${Math.abs(Math.round(d))}` : '■ ±0';
    $('record').textContent = `W ${me.w} · D ${me.d} · L ${me.l}`;
    // v1.6 (polished look): no empty rating for someone who hasn't played; the card keeps only the name and ✎
    document.querySelector('.rating-card').classList.toggle('no-games', !!window.SBPolish && !me.games);
    if (!me.games) $('ratingSub').textContent = 'Finish a game to get your rating. You choose a starting level the first time.';
    else {
      const rank = me.rank ? `Rank #${me.rank} of ${ladderData.totalRanked}` : `Ranked after ${window.SBLadder.PROVISIONAL} rated games (${me.games} so far)`;
      // win streak: wins in a row at the end of your history
      let streak = 0; for (let i = me.history.length - 1; i >= 0 && me.history[i].result === 'W'; i--) streak++;
      $('ratingSub').textContent = `${rank}${me.best ? ' · Best win: Level ' + me.best : ''}${streak >= 2 ? ` · 🔥 ${streak} wins in a row` : ''}`;
    }
    renderSpark(me.history);
  }

  $('nameInviteBtn').onclick = () => { track('name-invite'); $('renameBtn').click(); };

  function renderSpark(history) {
    const s = $('spark'); s.innerHTML = '';
    if (history.length < 2) return;
    const vals = [history[0].before].concat(history.map((h) => h.after));
    const lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(20, hi - lo);
    const X = (i) => 30 + (i / (vals.length - 1)) * 380, Y = (v) => 44 - ((v - lo) / span) * 38;
    const ns = 'http://www.w3.org/2000/svg';
    const ref = document.createElementNS(ns, 'line'); ref.setAttribute('class', 'ref');
    ref.setAttribute('x1', 30); ref.setAttribute('x2', 410); ref.setAttribute('y1', Y(vals[0])); ref.setAttribute('y2', Y(vals[0])); s.appendChild(ref);
    const path = document.createElementNS(ns, 'polyline'); path.setAttribute('class', 'line');
    path.setAttribute('points', vals.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')); s.appendChild(path);
    const lbl = (x, y, t, anchor) => { const e = document.createElementNS(ns, 'text'); e.setAttribute('x', x); e.setAttribute('y', y); e.setAttribute('text-anchor', anchor); e.textContent = t; s.appendChild(e); };
    lbl(26, 14, fmt(hi), 'end'); lbl(26, 48, fmt(lo), 'end');
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  let levelPick = null; const levelCache = new Map();
  async function renderLevels(body) {
    if (levelPick === null) levelPick = level;
    const opts = Object.keys(LEVELS).map((k) => `<option value="${k}"${Number(k) === Number(levelPick) ? ' selected' : ''}>${k} · ${LEVELS[k].name} (${LEVELS[k].elo})</option>`).join('');
    body.innerHTML = `<label class="level-pick">Most wins against <select id="levelPick" aria-label="Level">${opts}</select></label><div id="levelTable"><div class="empty">Loading…</div></div>`;
    $('levelPick').onchange = (e) => { levelPick = Number(e.target.value); renderLadder(); };
    const want = levelPick, hit = levelCache.get(want);
    const rows = hit && Date.now() - hit.at < 60000 ? hit.rows : await window.SBLadder.levelBoard(want);
    levelCache.set(want, { at: Date.now(), rows });
    if (ladderTab !== 'levels' || levelPick !== want || !$('levelTable')) return;
    $('levelTable').innerHTML = rows.length
      ? `<table><thead><tr><th class="num">#</th><th>Name</th><th class="num">Wins</th><th class="num">Draws</th><th class="num">Games</th></tr></thead><tbody>${rows.map((r) =>
        `<tr${r.player_id === profile.player_id ? ' class="me"' : ''}><td class="num">${r.rank}</td><td>${esc(r.handle)}</td><td class="num">${Number(r.wins)}</td><td class="num">${Number(r.draws)}</td><td class="num">${Number(r.games)}</td></tr>`).join('')}</tbody></table>`
      : `<div class="empty">Nobody has beaten ${esc(LEVELS[want].name)} yet. Be the first!</div>`;
  }
  function renderLadder() {
    const body = $('ladderBody'); if (!ladderData) { body.innerHTML = ''; return; }
    const me = profile.player_id;
    if (ladderTab === 'levels') { renderLevels($('ladderBody')); return; }
    if (ladderTab === 'puzzle') { renderPuzzleTab($('ladderBody')); return; }
    if (ladderTab === 'mine') {
      if (!ladderData.history.length) { body.innerHTML = '<div class="empty">Your saved games will show here.</div>'; return; }
      const rows = ladderData.history.slice(-20).reverse().map((h) => {
        const g = h, d = h.delta;
        return `<tr><td>${esc(String(g.created_at).slice(0, 10))}</td><td>Lv ${Number(g.level)}</td><td>${g.player_color === 'w' ? 'White' : 'Black'}</td>
          <td>${g.result === 'W' ? 'Win' : g.result === 'D' ? 'Draw' : 'Loss'}</td><td class="num">${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d))}</td></tr>`;
      }).join('');
      body.innerHTML = `<table><thead><tr><th>Date</th><th>Level</th><th>Color</th><th>Result</th><th class="num">Rating</th></tr></thead><tbody>${rows}</tbody></table>`;
      return;
    }
    const list = ladderTab === 'today' ? ladderData.today : ladderData.ranked;
    if (!list.length) {
      body.innerHTML = window.SBPolish   // v1.6: one quiet line instead of an explanation
        ? `<div class="empty quiet">${ladderTab === 'today' ? 'No games yet today.' : `No ranked players yet. Players are ranked after ${window.SBLadder.PROVISIONAL} rated games.`}</div>${provisionalLine()}`
        : `<div class="empty">${ladderTab === 'today' ? 'No saved games yet today.' : `Nobody is ranked yet. Players are ranked after ${window.SBLadder.PROVISIONAL} rated games.`}</div>${provisionalLine()}`;
      return;
    }
    const top = list.slice(0, 10);
    const row = (p, i) => {
      const val = ladderTab === 'today' ? `${p.gain >= 0 ? '+' : '−'}${Math.abs(Math.round(p.gain))}` : fmt(p.rating);
      const best = ladderTab === 'today' ? '' : (p.best ? 'Lv ' + Number(p.best) : '—');
      return `<tr class="${p.player_id === me ? 'me' : ''}"><td class="num">${i + 1}</td><td>${p.player_id === me ? '<b>YOU</b> · ' : ''}${esc(p.handle)}</td>
        <td class="num">${val}</td><td class="num">${Number(p.games)}</td><td class="num">${best}</td></tr>`;
    };
    let rows = top.map(row).join('');
    const mine = ladderData.me;
    if (ladderTab === 'all' && mine && mine.rank && mine.rank > 10) {
      rows += `<tr class="gap"><td colspan="5">⋯</td></tr>` + row({ player_id: me, handle: profile.handle, rating: mine.rating, games: mine.games, best: mine.best }, mine.rank - 1);
    }
    body.innerHTML = `<table><thead><tr><th class="num">#</th><th>Name</th><th class="num">${ladderTab === 'today' ? 'Today' : 'Rating'}</th><th class="num">Games</th><th class="num">${ladderTab === 'today' ? '' : 'Best win'}</th></tr></thead><tbody>${rows}</tbody></table>${provisionalLine()}`;
  }
  /* v1.7: the one rule for being ranked, said the same way everywhere: a player with 1-4 rated games sees where they stand */
  function provisionalLine() {
    const m = ladderData && ladderData.me, P = window.SBLadder.PROVISIONAL;
    if (ladderTab !== 'all' || !m || !(m.games > 0) || m.games >= P) return '';
    return `<div class="provisional-line">You: ${fmt(m.rating)}? after ${m.games} rated game${m.games === 1 ? '' : 's'}. You're ranked after ${P}: ${P - m.games} to go.</div>`;
  }
  document.querySelectorAll('.tab').forEach((b) => { b.onclick = () => { document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === b)); ladderTab = b.dataset.tab; renderLadder(); }; });

  /* ---------- hint ---------- */
  function hintNode() { return !puzzle && !friend && book && game.sanHistory.length <= 10 ? book[game.sanHistory.join(' ')] : null; }
  function updateHint() { $('hintBtn').hidden = !book || !!friend; if (!$('hintPanel').hidden) renderHint(); }
  function renderHint() {
    const panel = $('hintPanel'), node = hintNode();
    R.showArrow(-1);
    if (!node) { panel.innerHTML = '<h3>WHAT REAL PLAYERS DID</h3><div class="small">No recorded games reached this position.</div>'; return; }
    const tot = node.w + node.d + node.b || 1, pct = (x) => Math.round((100 * x) / tot);
    const seg = (cls, v, label) => `<div class="${cls}" style="width:${(100 * v) / tot}%">${pct(v) >= 12 ? label + ' ' + pct(v) + '%' : ''}</div>`;
    panel.innerHTML = `<h3>HOW GAMES FROM HERE ENDED · ${fmt(tot)} games</h3>
      <div class="hint-bar">${seg('w', node.w, 'White')}${seg('d', node.d, 'Draw')}${seg('b', node.b, 'Black')}</div>
      <div class="hint-legend"><span>White ${pct(node.w)}%</span><span>Draw ${pct(node.d)}%</span><span>Black ${pct(node.b)}%</span></div>
      <h3>MOST PLAYED NEXT</h3><div class="hint-next">${(node.next || []).slice(0, 3).map(([san, n]) => `<button data-san="${esc(san)}">${esc(san)} · ${fmt(n)} games</button>`).join('') || '<div class="small">No data.</div>'}</div>`;
    panel.querySelectorAll('button[data-san]').forEach((b) => {
      const show = () => { const m = game.move(b.dataset.san); if (m) { game.undo(); R.showArrow(m.from, m.to); } };
      b.onmouseenter = show; b.onfocus = show; b.onclick = show;
      b.onmouseleave = () => R.showArrow(-1); b.onblur = () => R.showArrow(-1);
    });
  }
  $('hintBtn').onclick = () => { const p = $('hintPanel'); p.hidden = !p.hidden; if (!p.hidden) renderHint(); else R.showArrow(-1); };

  /* ---------- clock mode ---------- */
  const fmtClock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  function initClock() {
    if (settings.clock === 'off' || watching) { clock = null; showClocks(false); return; }
    const [mins, inc] = settings.clock.split('+').map(Number);
    clock = { w: mins * 60000, b: mins * 60000, inc: inc * 1000, run: null, last: 0 }; clockSnaps = [];
    showClocks(true); renderClock();
  }
  function showClocks(on) { $('clockMe').hidden = !on; $('clockThem').hidden = !on; }
  let clockSnaps = [];  // both clocks at the start of each turn, so Undo can put the time back too
  function clockStart(side) { if (!clock || watching) return; clockSnaps[game.sanHistory.length] = { w: clock.w, b: clock.b }; clock.run = side; clock.last = performance.now(); renderClock(); }
  function clockStop(mover, addInc) {
    if (!clock || !clock.run) return;
    clock[clock.run] -= performance.now() - clock.last;
    if (addInc && mover) clock[mover] += clock.inc;
    clock.run = null; renderClock();
  }
  function renderClock() {
    if (!clock) return;
    const now = performance.now();
    const left = (side) => clock[side] - (clock.run === side ? now - clock.last : 0);
    const me = playerColor || 'w', them = me === 'w' ? 'b' : 'w';
    for (const [id, side, label] of [['clockMe', me, 'You'], ['clockThem', them, 'Stones']]) {
      const el = $(id), ms = left(side);
      el.textContent = `${label} ${fmtClock(ms)}`;
      el.classList.toggle('running', clock.run === side); el.classList.toggle('low', ms < 20000);
    }
    return left;
  }
  setInterval(() => {
    if (!clock || !clock.run || phase === 'over') return;
    const left = renderClock();
    const side = clock.run;
    if (left(side) <= 0) {
      clock[side] = 0; clock.run = null; renderClock();
      gameToken++;
      const winner = side === 'w' ? 'b' : 'w';
      endGame(game.canMate(winner) ? (side === 'w' ? '0-1' : '1-0') : '1/2-1/2', 'timeout');
    }
  }, 100);

  function applySpeed() {
    if (R.setSpeed) R.setSpeed(settings.speed === 'fast' ? 0.55 : 1);
    if (R.setCinematic) R.setCinematic(settings.speed === 'cinematic');
    if (R.setCloseups) R.setCloseups(settings.closeups !== 'off');
  }
  if ($('closeSel')) {
    $('closeSel').value = settings.closeups === 'off' ? 'off' : 'on';
    $('closeSel').onchange = () => { settings.closeups = $('closeSel').value; saveSettings(); applySpeed(); };
  }
  $('clockSel').value = settings.clock; $('speedSel').value = settings.speed;
  $('clockSel').onchange = () => { settings.clock = $('clockSel').value; saveSettings(); toast(settings.clock === 'off' ? 'Clock off from your next game.' : `Clock ${settings.clock} from your next game.`); };
  $('speedSel').onchange = () => { settings.speed = $('speedSel').value; saveSettings(); applySpeed(); };
  applySpeed();


  /* a short message over the board itself, where the player is looking (v1.1.4) */
  let bannerTimer = null;
  function showBanner(text, ms, good) {
    const b = $('boardBanner'); if (!b) return;
    b.textContent = text; b.classList.toggle('good', !!good); b.hidden = false;
    b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
    clearTimeout(bannerTimer); bannerTimer = setTimeout(() => { b.hidden = true; }, ms || 2200);
  }
  function hideBanner() { clearTimeout(bannerTimer); const b = $('boardBanner'); if (b) b.hidden = true; }

  /* ---------- daily puzzle (v1.1) ----------
     One position a day for everyone (puzzles.json, chosen by UTC date). The stones play the setup move, you find the
     line; a wrong move is a slip and you try again; a move that gives checkmate always counts. Named players' results
     go to the puzzle leaderboard through the "puzzle" Edge Function, which checks the line, while the database keeps
     the time (it starts when the puzzle opens). Everyone else keeps their results in this browser. */
  const PUZZLE_EPOCH = Date.UTC(2026, 10, 23);              // puzzle #1 = 23 Nov 2026, UTC
  const PUZZLES = 'spellbound.puzzles';                       // { [day]: { solved, ms, mistakes, id, server } }
  const PUZZLE_RUN = 'spellbound.puzzleRun';                 // { day, mistakes, startedAt } for the puzzle in progress
  let puzzle = null, puzzleData = null, puzzleTimer = null, puzzleBoardCache = null;
  const puzzleDay = () => Math.max(1, Math.floor((Date.now() - PUZZLE_EPOCH) / 86400000) + 1);
  const fmtTime = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const toUci = (m) => window.SBRules.sqName(m.from) + window.SBRules.sqName(m.to) + (m.promotion ? typeOf(m.promotion).toLowerCase() : '');
  const fromUci = (u) => ({ from: window.SBRules.sqIndex(u.slice(0, 2)), to: window.SBRules.sqIndex(u.slice(2, 4)), promotion: u[4] || null });
  const puzzleLocalTime = () => new Date(PUZZLE_EPOCH + puzzleDay() * 86400000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  // v1.13.4: one countdown format for both daily resets, rounded to the nearest minute (the puzzle's used to round down)
  const fmtLeft = (ms) => { const mins = Math.max(1, Math.round(ms / 60000)); return mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`; };
  const untilNext = () => fmtLeft(PUZZLE_EPOCH + puzzleDay() * 86400000 - Date.now());
  const puzzleHistory = () => store.get(PUZZLES, {});
  function localStreak(day) {
    const h = puzzleHistory(); let d = h[day] && h[day].solved ? day : day - 1, n = 0;
    while (h[d] && h[d].solved) { n++; d--; }
    return n;
  }
  async function loadPuzzles() {
    if (puzzleData) return puzzleData;
    const v = (window.SB_CONFIG && window.SB_CONFIG.appVersion) || '';
    const r = await fetch(`puzzles.json?v=${v}`);
    if (!r.ok) throw new Error('puzzles.json ' + r.status);
    puzzleData = await r.json();
    return puzzleData;
  }
  function puzzleFor(day) {
    const list = puzzleData.list, e = list[(((day - 1) % list.length) + list.length) % list.length];
    return { id: e.id, fen: e.fen, setup: e.setup, solution: atob(e.sol).split(' '), rating: e.rating, themes: e.themes || [] };
  }
  function updatePuzzleDot() { const h = puzzleHistory()[puzzleDay()]; $('puzzleDot').hidden = !!(h && (h.solved !== undefined)); }

  function endPuzzle() {
    endLesson();
    if (!puzzle) return;
    clearInterval(puzzleTimer); puzzleTimer = null;
    puzzle = null; $('puzzleBar').hidden = true; $('puzzleOverlay').hidden = true; $('puzzleHint').hidden = true;
    document.body.classList.remove('puzzling'); hideBanner();
    syncWake();
    setTimeout(() => offerUpdate(), 2500);
  }

  async function openPuzzle(practice) {
    try { await loadPuzzles(); } catch (e) { toast("Couldn't load today's puzzle. Check your connection and try again."); return; }
    const day = puzzleDay(), e = puzzleFor(day), done = puzzleHistory()[day];
    if (done && done.solved !== undefined && !practice) { showPuzzleResult(day, e, done, true); return; }
    if (puzzle && !puzzle.over) { toast("Today's puzzle is already on the board."); return; }
    if (midGame() && !puzzle) {
      const ratedGame = rated() && profile.handle && !watching && game.sanHistory.length > 1;
      const ok = await confirmBox('Leave this game for the puzzle?', ratedGame ? 'Your rated game counts as a loss.' : 'This game will be dropped.');
      if (!ok) return;
      if (ratedGame) { gameToken++; await endGame(playerColor === 'w' ? '0-1' : '1-0', 'resign'); }
    }
    // to be on the puzzle board you need a name before the clock starts (naming afterwards would skip the clock)
    const live = window.SBLadder.isLiveConfigured();
    // v1.6 (polished look): no question first. Just play; the result card offers the board afterwards.
    if (!window.SBPolish && !practice && live && !profile.handle && store.get('spellbound.joinAsked', 0) !== day) {
      store.set('spellbound.joinAsked', day);            // ask once a day
      const join = await confirmBox("Join today's puzzle board?", 'Pick a leaderboard name first and your time counts. Or just play: your result stays in this browser.');
      if (join) await askName();
    }
    if (!store.get('spellbound.pzIntroSeen', false)) {           // v1.1.4: say how puzzles work, once
      await new Promise((res) => { $('pzIntro').hidden = false; $('pzIntroGo').focus(); $('pzIntroGo').onclick = () => { $('pzIntro').hidden = true; res(); }; });
      store.set('spellbound.pzIntroSeen', true);
    }
    await startPuzzle(day, e, !!practice);
  }

  async function startPuzzle(day, e, practice) {
    track(practice ? 'puzzle-practice' : 'puzzle-start');
    endPuzzle();
    if (friend) { friend = null; mode = settings.mode; }
    if (reviewState) endReview(false);
    reportToken++; $('reportOverlay').hidden = true;
    gameToken++;
    const token = gameToken;
    $('resultOverlay').hidden = true; $('promo').hidden = true; $('hintPanel').hidden = true;
    R.setThinking('w', false); R.setThinking('b', false); R.showArrow(-1);
    watching = false; $('watchBtn').textContent = '▶ Watch';
    clock = null; showClocks(false);
    game = new Game(e.fen); lastMove = null; gameOver = null; selected = null; savedThisGame = true; unrated = true; gameGid = newGid();
    const firstColor = game.turn;
    playerColor = firstColor === 'w' ? 'b' : 'w';               // the stones play the setup move, you answer
    puzzle = { day, e, solution: e.solution, practice, step: 0, mistakes: 0, line: [], t0: 0, over: false, firstColor,
               moveNo: Number(e.fen.split(' ')[5]) || 1, server: null, serverStarted: null };
    if (!practice) {                                           // carry slips and the start time over a reload or reopen
      const run = store.get(PUZZLE_RUN, null);
      if (run && run.day === day) { puzzle.mistakes = run.mistakes || 0; puzzle.resumeAt = run.startedAt || 0; }
      else store.set(PUZZLE_RUN, { day, mistakes: 0, startedAt: 0 });
    }
    const who = playerColor === 'w' ? 'White (Moonstone)' : 'Black (Obsidian)';
    $('puzzleText').textContent = `🧩 Puzzle #${day} · ${practice ? 'practice' : 'rated ' + e.rating}`;
    $('puzzleTimer').textContent = '0:00'; $('puzzleBar').hidden = false; $('puzzleHint').hidden = true;
    document.body.classList.add('puzzling');
    R.setOrientation(playerColor, game.board);
    syncBoard();
    phase = 'animating'; updateButtons();
    setStatus(`Puzzle #${day} · you play ${who}. Watch the stones' move…`);
    // named + online: the server's clock starts now (only the first open of the day counts)
    if (!practice && profile.handle && window.SBLadder.isLiveConfigured()) {
      puzzle.serverStarted = window.SBLadder.puzzleStart(profile, day).then((r) => {
        if (r && r.finished && puzzle && puzzle.day === day) {
          puzzle.practice = true; $('puzzleText').textContent = `🧩 Puzzle #${day} · practice`;
          toast('You already finished this puzzle on another device, so this one is practice.', 4500);
        }
        return r;
      });
    }
    await wait(900);
    if (token !== gameToken || !puzzle) return;
    await playMove(fromUci(e.setup));
  }

  /* ---------- v1.10.0 the tutorial: eight short lessons on the real board, for people who don't play chess ----------
     You always play White. Each lesson sets up a few pieces and asks for one move; a wrong move is explained and
     nothing is played. The stones don't answer, quests and the leaderboard aren't touched. */
  const LESSONS = [
    { t: 'Pawns', fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', goal: { from: 'e2' }, show: 'e2e4',
      say: 'Tap the pawn, then a glowing square. Pawns move straight ahead: one square, or two on their very first move.',
      done: "That's it! Pawns only ever move forward." },
    { t: 'Pawns capture diagonally', fen: '4k3/8/8/8/3p4/4P3/8/4K3 w - - 0 1', goal: { to: 'd4' }, show: 'e3d4',
      say: 'To take an enemy piece, a pawn steps one square diagonally forward. Capture the dark pawn.',
      done: 'Captured! A captured piece leaves the board.' },
    { t: 'The rook', fen: '4k3/8/8/8/R5n1/8/8/4K3 w - - 0 1', goal: { to: 'g4' }, show: 'a4g4',
      say: 'Rooks slide any distance in a straight line: up, down or sideways. Capture the knight.',
      done: 'Rooks are strongest on open lines.' },
    { t: 'The bishop', fen: '4k3/8/8/6p1/8/8/3B4/4K3 w - - 0 1', goal: { to: 'g5' }, show: 'd2g5',
      say: 'Bishops slide diagonally, any distance. Capture the pawn.',
      done: 'Each bishop stays on its own colour of square forever.' },
    { t: 'The knight', fen: '4k3/8/8/8/3r4/3PPP2/4N3/6K1 w - - 0 1', goal: { to: 'd4' }, show: 'e2d4',
      say: 'Knights move in an L: two squares one way, then one to the side. They are the only piece that can jump over others. Capture the rook.',
      done: 'Knights are tricky: always look where they can jump.' },
    { t: 'The queen', fen: '4k3/8/8/7n/8/8/8/3QK3 w - - 0 1', goal: { to: 'h5' }, show: 'd1h5',
      say: 'The queen moves like a rook and a bishop together, any distance. She is your strongest piece. Capture the knight.',
      done: 'Keep her safe: losing your queen is a big blow.' },
    { t: 'Check', fen: '4k3/8/8/8/8/8/8/r3K3 w - - 0 1', goal: { any: true }, show: 'e1e2',
      say: 'The dark rook attacks your king: that is check. You must get out of it. The king moves one square in any direction: step to a safe square.',
      done: 'Safe! Your king may never stay in check or step into it.' },
    { t: 'Checkmate', fen: '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', goal: { mate: true }, show: 'a1a8',
      say: 'Check the king so that it cannot escape, and you win: that is checkmate. The dark king is trapped behind its pawns. Find the checkmate.',
      done: 'Checkmate! That is how you win a game of chess.' },
  ];
  const TUTORIAL_DONE = 'spellbound.tutorialDone';
  let lesson = null;
  function startTutorial(from) {
    track('tutorial-start-' + (from || 'menu'));
    endPuzzle();
    if (friend) { friend = null; mode = settings.mode; }
    if (reviewState) endReview(false);
    if (welcomeOn) endWelcome();
    ['resultOverlay', 'helpOverlay', 'reportOverlay', 'puzzleOverlay'].forEach((id) => { $(id).hidden = true; });
    lesson = { i: 0, done: false };
    document.body.classList.add('in-lesson');
    // the coach sits where the welcome card does: beside the board, or under it on a narrow screen
    const card = $('lessonCard'), bw = document.querySelector('.board-wrap');
    if (window.matchMedia('(max-width: 900px)').matches) { card.classList.remove('in-side'); bw.after(card); }
    else { card.classList.add('in-side'); $('sidePanel').prepend(card); }
    showLesson(0);
  }
  function showLesson(i) {
    const L = LESSONS[i];
    reportToken++; gameToken++;
    R.setThinking('w', false); R.setThinking('b', false); R.showArrow(-1);
    watching = false; clock = null; showClocks(false);
    game = new Game(L.fen); lastMove = null; gameOver = null; selected = null; savedThisGame = true; unrated = true;
    playerColor = 'w'; R.setOrientation('w', game.board); syncBoard();
    lesson.i = i; lesson.done = false;
    $('lessonStep').textContent = `${i + 1} of ${LESSONS.length}`;
    $('lessonTitle').textContent = L.t; $('lessonText').textContent = L.say;
    $('lessonShow').hidden = false; $('lessonNext').hidden = true; $('lessonClose').hidden = true; $('lessonSkip').hidden = false;
    $('lessonCard').hidden = false; $('lessonCard').classList.remove('lc-good', 'lc-final');
    phase = 'player'; updateButtons();
    setStatus(`Tutorial · ${L.t}`);
  }
  function lessonOk(L, tried, mates) {
    const u = toUci(tried);                               // squares are numbers inside the game; goals are names like e2
    if (L.goal.mate) return mates;
    if (L.goal.from) return u.slice(0, 2) === L.goal.from;
    if (L.goal.to) return u.slice(2, 4) === L.goal.to;
    return true;
  }
  async function lessonTry(spec, token) {
    const l = lesson; if (!l || l.done || phase !== 'player') return;
    const L = LESSONS[l.i];
    const tried = game.move(spec); if (!tried) return;
    const st = game.status(), mates = !!st && st.reason === 'checkmate';
    game.undo();
    if (lessonOk(L, tried, mates)) { R.showArrow(-1); await playMove(spec); return; }
    clearSelection(); window.SBAudio.play('thud'); if (R.shake) R.shake(spec.from);
    const why = L.goal.mate ? 'That move is legal, but the king can still escape. Look for a check it can’t get out of.'
      : L.goal.from ? 'Move the pawn this time.' : L.goal.to ? `Not quite. Aim for the piece to capture. Stuck? Tap Show me.` : 'Try another square.';
    $('lessonText').textContent = why;
    showBanner('Not quite. Try again', 1600);
  }
  async function lessonAfterMove(played, token) {
    const l = lesson; if (!l) return;
    const L = LESSONS[l.i];
    l.done = true; phase = 'idle';
    const st = game.status();
    if (st && st.reason === 'checkmate') { const loser = game.turn; if (R.setAlert) R.setAlert('mate', 'w'); await (R.surrender || R.topple)(game.kingSquare(loser)); }
    else window.SBAudio.play('chime');
    if (token !== gameToken || lesson !== l) return;
    $('lessonCard').classList.add('lc-good');
    $('lessonText').textContent = '✓ ' + L.done;
    $('lessonShow').hidden = true;
    if (l.i < LESSONS.length - 1) { $('lessonNext').hidden = false; $('lessonNext').textContent = 'Next lesson'; $('lessonNext').focus({ preventScroll: true }); }
    else finishTutorial();
  }
  function finishTutorial() {
    track('tutorial-done');
    const first = !store.get(TUTORIAL_DONE, false);
    store.set(TUTORIAL_DONE, true);
    if (first) addRunes(25, 'tutorial');
    setTimeout(() => {
      if (!lesson) return;
      $('lessonCard').classList.add('lc-final');
      $('lessonStep').textContent = `${LESSONS.length} of ${LESSONS.length} ✓`; $('lessonSkip').hidden = true;
      $('lessonTitle').textContent = "You're ready!";
      $('lessonText').textContent = 'You know how every piece moves.' + (first ? ' +25 runes for finishing.' : '')
        + ' Castling, promotion and the other special moves are in How to play (?). Level 1, Apprentice, is a gentle first opponent.';
      $('lessonNext').hidden = false; $('lessonNext').textContent = 'Play Level 1'; $('lessonClose').hidden = false;
      $('lessonNext').focus({ preventScroll: true });
    }, 1400);
  }
  function endLesson() {
    if (!lesson) return;
    lesson = null; $('lessonCard').hidden = true; R.showArrow(-1);
    document.body.classList.remove('in-lesson');
  }
  $('lessonShow').onclick = () => {
    const L = lesson && LESSONS[lesson.i]; if (!L) return;
    const m = fromUci(L.show); R.showArrow(m.from, m.to);
    $('lessonText').textContent = L.say + ' Follow the arrow.';
  };
  $('lessonNext').onclick = () => {
    if (!lesson) return;
    if (lesson.i < LESSONS.length - 1 && lesson.done && !$('lessonCard').classList.contains('lc-final')) { showLesson(lesson.i + 1); return; }
    endLesson();                                           // the last card: Level 1, as White, Casual
    $('level').value = '1'; $('color').value = 'w'; settings.level = 1; settings.color = 'w'; settings.mode = 'casual'; saveSettings(); newGame();
  };
  $('lessonClose').onclick = () => { endLesson(); newGame(); };
  $('lessonSkip').onclick = () => { track('tutorial-skip-' + (lesson ? lesson.i + 1 : 0)); endLesson(); newGame(); };
  $('helpLearn').onclick = () => startTutorial('help');

  /* called by playMove after every move while a puzzle is on */
  async function puzzleAfterMove(played, byPlayer, token) {
    const p = puzzle;
    if (!byPlayer) {
      if (p.over) { phase = 'idle'; return; }        // giving up: the solution player takes over from here
      if (!p.t0) {
        p.t0 = p.resumeAt || Date.now();
        if (!p.practice) store.set(PUZZLE_RUN, { day: p.day, mistakes: p.mistakes, startedAt: p.t0 });
        puzzleTimer = setInterval(() => { if (puzzle && !puzzle.over && puzzle.t0) $('puzzleTimer').textContent = fmtTime(Date.now() - puzzle.t0); }, 250);
        if (p.mistakes) $('puzzleText').textContent = `🧩 Puzzle #${p.day} · rated ${p.e.rating} · ${p.mistakes} mistake${p.mistakes === 1 ? '' : 's'}`;
        if (p.mistakes >= 3) $('puzzleHint').hidden = false;
      }
      phase = 'player'; refreshMarks();
      const who = playerColor === 'w' ? 'White' : 'Black';
      setStatus(p.step === 0 ? `Find the best move for ${who}` : `Stones played ${played.san} · keep going`, game.inCheck());
      if (p.step === 0) showBanner(`Your turn: find the best move for ${who}`, 2600, true);
      return;
    }
    p.line.push(toUci(played));
    const st = game.status();
    p.step += 1;
    if ((st && st.reason === 'checkmate') || p.step >= p.solution.length) { await puzzleSolved(st && st.reason === 'checkmate'); return; }
    phase = 'engine'; setStatus(`${played.san}! Correct…`); showBanner('Correct!', 1100, true);
    await wait(420);
    if (token !== gameToken || puzzle !== p) return;
    const reply = fromUci(p.solution[p.step]); p.step += 1;
    await playMove(reply);
  }

  /* the player tried a move: is it the solution (or checkmate)? */
  async function puzzleTry(spec, token) {
    const p = puzzle; if (!p || p.over || phase !== 'player') return;
    const want = p.solution[p.step];
    const tried = game.move(spec); if (!tried) return;
    const mates = (() => { const st = game.status(); return !!st && st.reason === 'checkmate'; })();
    game.undo();
    const u = toUci(tried);
    if (mates || (u.slice(0, 4) === want.slice(0, 4) && (want[4] || 'q') === (u[4] || 'q'))) { await playMove(spec); return; }
    p.mistakes += 1;
    if (!p.practice) store.set(PUZZLE_RUN, { day: p.day, mistakes: p.mistakes, startedAt: p.t0 });
    clearSelection();
    window.SBAudio.play('thud');
    setStatus(`Not quite. ${p.mistakes === 1 ? 'Look again: there is something better.' : `Try again (${p.mistakes} mistakes).`}`);
    showBanner(p.mistakes >= 6 ? 'Not the best move. Stuck? Tap Hint, or Solution to see it.' : p.mistakes >= 3 ? 'Not the best move. Tap Hint if you want help.' : 'Not the best move. Try again.', p.mistakes >= 6 ? 3200 : 2200);
    if (R.shake) R.shake(spec.from);
    if (p.mistakes >= 3) $('puzzleHint').hidden = false;
    $('puzzleText').textContent = `🧩 Puzzle #${p.day} · ${p.practice ? 'practice' : 'rated ' + p.e.rating} · ${p.mistakes} mistake${p.mistakes === 1 ? '' : 's'}`;
  }

  async function puzzleSolved(mate) {
    track('puzzle-solved');
    const p = puzzle; p.over = true; phase = 'over'; updateButtons();
    const localMs = Date.now() - p.t0;
    clearInterval(puzzleTimer); puzzleTimer = null;
    $('puzzleTimer').textContent = fmtTime(localMs);
    setStatus(mate ? 'Checkmate! Puzzle solved' : 'Puzzle solved!');
    if (mate) { const loser = game.turn; if (R.setAlert) R.setAlert('mate', loser === 'w' ? 'b' : 'w'); await (R.surrender || R.topple)(game.kingSquare(loser)); }
    else window.SBAudio.play('chime');
    await finishPuzzle(true, localMs);
  }

  async function giveUpPuzzle() {
    const p = puzzle; if (!p || p.over) return;
    if (!(await confirmBox('Show the solution?', p.practice ? 'The stones will play it out.' : "Today's puzzle will count as not solved."))) return;
    if (puzzle !== p) return;
    p.over = true; p.gaveUp = true;
    const localMs = p.t0 ? Date.now() - p.t0 : 0;
    clearInterval(puzzleTimer); puzzleTimer = null;
    const token = gameToken;
    while (phase === 'animating' || phase === 'engine') { await wait(100); if (token !== gameToken) return; }
    setStatus('The solution…');
    const rest = p.solution.slice(p.step);
    p.step = p.solution.length;
    for (const u of rest) {
      if (token !== gameToken) return;
      const played = game.move(fromUci(u)); if (!played) break;
      phase = 'animating'; updateButtons(); R.showArrow(-1);
      await R.animateMove(played, { celebrate: false });
      if (token !== gameToken) return;
      lastMove = { from: played.from, to: played.to }; syncBoard(false);
      await wait(350);
    }
    phase = 'over'; updateButtons(); setStatus('That was the solution');
    await finishPuzzle(false, localMs);
  }

  async function finishPuzzle(solved, localMs) {
    const p = puzzle, day = p.day;
    let rec = { solved, ms: Math.round(localMs), mistakes: p.mistakes, id: p.e.id, server: false };
    let note = '';
    if (!p.practice) {
      if (p.serverStarted) {
        const started = await p.serverStarted;
        if (started && !started.error && !started.finished) {
          const r = await window.SBLadder.puzzleFinish(profile, day, solved, p.line, p.mistakes);
          if (r && !r.error) {
            rec = { ...rec, ms: Number(r.ms) || rec.ms, server: true, rank: r.rank, of: r.of, streak: r.streak };
            // v1.5.10: a solve faster than a person could manage counts as solved, but isn't ranked on the board
            if (r.ranked === false) note = `Solved! Too quick to rank, though: the board only lists solves of ${Math.round((Number(r.floor_ms) || 5000) / 1000)} seconds or more.`;
          }
          else note = r && r.transient ? "Couldn't reach the puzzle board; your result is saved in this browser." : `Not saved on the board: ${(r && r.error) || 'unknown error'}.`;
        } else if (started && started.error) note = started.transient ? "Couldn't reach the puzzle board; your result is saved in this browser." : `Not on the board: ${started.error}.`;
      }
      const h = puzzleHistory(); h[day] = rec; store.set(PUZZLES, h);
      store.set(PUZZLE_RUN, null);
      updatePuzzleDot();
      p.reward = award(solved ? (p.mistakes === 0 ? 30 : 20) : 5, 'puzzle');   // v1.3.0
      p.reward.what = solved ? (p.mistakes === 0 ? 'solving it first try' : 'solving it') : 'taking part';   // v1.13.3: what the runes were for
      rewardNotes = p.reward.notes = [];                // v1.4.0
      if (solved) { questEvent('puzzle'); earnBadge('puzzle'); if (p.mistakes === 0) earnBadge('clean'); }
      rewardNotes = null;
    }
    if (puzzle !== p) return;
    puzzleBoardCache = null;
    if (ladderTab === 'puzzle') renderLadder();
    await wait(solved ? 700 : 300);
    if (puzzle !== p) return;
    showPuzzleResult(day, p.e, rec, false, note, p.practice, p.reward);
    syncWake();
    setTimeout(() => offerUpdate(), 2500);              // a new version can load now, between puzzle and next game
  }

  function shareText(day, rec) {
    const slips = rec.mistakes === 0 ? 'first try' : `${rec.mistakes} mistake${rec.mistakes === 1 ? '' : 's'}`;
    const streak = rec.streak || localStreak(day);
    return `Spellbound Chess 🧩 #${day}\n${rec.solved ? `✅ ${slips} · ${fmtTime(rec.ms)}` : '❌ not solved'}${streak > 1 ? `\n🧩 solved ${streak} days in a row` : ''}\nluigicicciari.github.io/spellbound-chess`;
  }

  function showPuzzleResult(day, e, rec, already, note, practice, reward) {
    showRewardLine($('puzzleReward'), reward || null);
    $('puzzleTitle').textContent = practice ? (rec.solved ? 'Solved (practice)' : 'Practice over') : rec.solved ? (rec.mistakes === 0 ? 'Solved, first try!' : 'Solved!') : 'Not this time';
    $('puzzleSub').textContent = already ? `You've done today's puzzle #${day}. A new one arrives in ${untilNext()}.`
      : `Puzzle #${day} · rated ${e.rating} on Lichess · ${day < puzzleDay() ? 'a new puzzle is out now' : `next puzzle in ${untilNext()}`}`;
    const streak = rec.streak || localStreak(day);
    const spent = Number(rec.ms) > 0;                   // v1.13.4: time spent shows even when not solved (QA #25061 S-03)
    const cells = [[rec.solved || spent ? fmtTime(rec.ms) : '—', rec.solved ? 'SOLVED IN' : 'TIME SPENT · NOT SOLVED'], [String(rec.mistakes), rec.mistakes === 1 ? 'MISTAKE' : 'MISTAKES'], [`🧩 ${streak}`, 'PUZZLE STREAK']];   // v1.13.3: days in a row solved, not the 🔥 day streak
    if (rec.rank) cells.push([`#${rec.rank}`, `OF ${rec.of} TODAY`]);
    $('puzzleStats').innerHTML = practice ? '' : cells.map(([a, b]) => `<div><b>${esc(a)}</b><span>${esc(b)}</span></div>`).join('');
    $('puzzleShare').hidden = !!practice; $('puzzleShareBtn').hidden = !!practice;
    $('puzzleShare').textContent = shareText(day, rec);
    $('puzzleLichess').href = `https://lichess.org/training/${encodeURIComponent(e.id)}`;
    $('puzzleNameBtn').hidden = !!practice || !!profile.handle || !window.SBLadder.isLiveConfigured();
    $('puzzleNote').textContent = note || (already ? '' : (!practice && !rec.server && !profile.handle ? 'Pick a name before tomorrow’s puzzle and your times count on the board.' : ''));
    $('puzzlePlay').textContent = already ? 'Practice it again' : 'Play a game';
    $('puzzlePlay').onclick = () => { $('puzzleOverlay').hidden = true; if (already) openPuzzle(true); else newGame(); };
    $('puzzleOverlay').hidden = false;
    $('puzzleShareBtn').focus();
  }

  async function renderPuzzleTab(body) {
    const day = puzzleDay();
    body.innerHTML = `<div class="empty">Loading puzzle #${day}…</div>`;
    const data = puzzleBoardCache && puzzleBoardCache.day === day ? puzzleBoardCache.data : await window.SBLadder.puzzleBoard(day, profile.handle ? profile.player_id : null);
    puzzleBoardCache = data ? { day, data } : null;
    if (ladderTab !== 'puzzle') return;
    const mine = puzzleHistory()[day];
    const streak = data && profile.handle ? data.streak : localStreak(day);
    const head = `<div class="small">Puzzle #${day} · new one in ${untilNext()} (${puzzleLocalTime()} your time, 00:00 UTC) · your puzzle streak 🧩 ${streak}${mine && mine.solved !== undefined ? '' : ' · <button class="link" id="puzzleTabGo">solve it now</button>'}</div>`;
    if (!data) { body.innerHTML = head + `<div class="empty">${window.SBLadder.isLiveConfigured() ? "Couldn't load the puzzle board." : 'Puzzle board needs the online leaderboard.'}</div>`; }
    else if (!data.top.length) body.innerHTML = head + '<div class="empty">Nobody has solved today’s puzzle yet. Be the first.</div>';
    else {
      const row = (r) => `<tr class="puzzle-row${r.player_id === profile.player_id ? ' me' : ''}"><td class="num">${r.rank}</td><td>${esc(r.handle)}</td><td class="num">${fmtTime(r.ms)}</td><td class="num">${r.mistakes === 0 ? '✓ first try' : r.mistakes + ' mistake' + (r.mistakes === 1 ? '' : 's')}</td></tr>`;
      let rows = data.top.map(row).join('');
      if (data.me && !data.top.some((r) => r.player_id === profile.player_id)) rows += row({ ...data.me, ms: Number(data.me.ms), mistakes: Number(data.me.mistakes) });
      body.innerHTML = head + `<table><thead><tr><th class="num">#</th><th>Name</th><th class="num">Time</th><th class="num"></th></tr></thead><tbody>${rows}</tbody></table>`;
    }
    const go = $('puzzleTabGo'); if (go) go.onclick = () => openPuzzle(false);
  }

  $('puzzleBtn').onclick = () => openPuzzle(false);
  $('puzzleGiveUp').onclick = () => giveUpPuzzle();
  $('puzzleHint').onclick = () => {                              // lights up the piece to move; counts as a slip
    const p = puzzle; if (!p || p.over || phase !== 'player') return;
    const from = fromUci(p.solution[p.step]).from;
    p.mistakes += 1; p.hints = (p.hints || 0) + 1;
    if (!p.practice) store.set(PUZZLE_RUN, { day: p.day, mistakes: p.mistakes, startedAt: p.t0 });
    $('puzzleText').textContent = `🧩 Puzzle #${p.day} · ${p.practice ? 'practice' : 'rated ' + p.e.rating} · ${p.mistakes} mistake${p.mistakes === 1 ? '' : 's'}`;
    showSelection(from);
    showBanner('Hint: move the highlighted piece. (A hint counts as a mistake.)', 3000, true);
  };
  async function leavePuzzleOk() {
    if (!puzzle || puzzle.over || puzzle.practice || !puzzle.t0) return true;
    return confirmBox('Leave the puzzle?', 'You can come back to it today, but the clock keeps running from when you first opened it, and your mistakes so far still count.');
  }
  $('puzzleExit').onclick = async () => { if (await leavePuzzleOk()) newGame(); };
  $('puzzleShareBtn').onclick = async () => {
    const lines = $('puzzleShare').textContent.split('\n').filter((l) => !/luigicicciari\.github\.io/.test(l));
    shareOut(lines.join('\n'), await inviteLink(), 'puzzle');
  };
  $('puzzleNameBtn').onclick = async () => { $('puzzleOverlay').hidden = true; if (await askName()) toast('Named! Your times count from tomorrow’s puzzle.', 4000); };
  updatePuzzleDot();
  setInterval(updatePuzzleDot, 60000);

  /* ---------- feedback box (v1.1.3) ----------
     One box, one optional name, sent to a private table with the device and what the player was doing, so a report
     can be matched to its situation. Opened from How to play and the game and puzzle result cards; never pops up. */
  let fbWhere = 'help';
  function deviceSummary() {
    const ua = navigator.userAgent || '';
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
      : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'other';
    const br = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'other';
    return `${os} · ${br}`;
  }
  function feedbackContext() {
    let embedded = false; try { embedded = window.top !== window.self; } catch (e) { embedded = true; }
    return {
      device: deviceSummary(), ua: (navigator.userAgent || '').slice(0, 220),
      screen: `${screen.width}x${screen.height}`, viewport: `${innerWidth}x${innerHeight}`,
      landscape: innerWidth > innerHeight, touch: matchMedia('(pointer: coarse)').matches, embedded,
      board: R.is3D ? '3d' : 'flat', flatWhy: flatWhy || null, standalone: matchMedia('(display-mode: standalone)').matches,
      mode, level: settings.level, phase, moves: game.sanHistory.length, watching, puzzleDay: puzzle ? puzzle.day : null,
      rated: !!profile.handle,
    };
  }
  function openFeedback(where) {
    track('feedback-open');
    fbWhere = where;
    $('fbError').textContent = '';
    if (!$('fbName').value && profile.handle) $('fbName').value = profile.handle;
    $('fbOverlay').hidden = false;
    setTimeout(() => $('fbText').focus(), 50);
  }
  function closeFeedback() { $('fbOverlay').hidden = true; }
  $('fbFromHelp').onclick = () => openFeedback('help');
  $('fbFromGame').onclick = () => openFeedback('game');
  $('fbFromPuzzle').onclick = () => openFeedback('puzzle');
  $('fbFromStatus').onclick = () => openFeedback(puzzle ? 'puzzle' : 'status');
  $('fbCancel').onclick = closeFeedback;
  $('fbForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const message = $('fbText').value.trim();
    if (message.length < 2) { $('fbError').textContent = 'Please write a few words.'; return; }
    let cid = store.get('spellbound.fbid', '');
    if (!cid) { cid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''); store.set('spellbound.fbid', cid); }
    $('fbSend').disabled = true; $('fbSend').textContent = 'Sending…';
    const r = await window.SBLadder.feedback({ p_message: message, p_name: $('fbName').value.trim() || null, p_client_id: cid,
      p_player_id: profile.handle ? profile.player_id : null, p_where: fbWhere, p_app_version: myVersionText(), p_context: feedbackContext() });
    $('fbSend').disabled = false; $('fbSend').textContent = 'Send';
    if (r.error) { $('fbError').textContent = `Couldn't send: ${r.error}. Your message is still here, try again in a bit.`; return; }
    $('fbText').value = '';
    closeFeedback();
    toast('Thanks! Your feedback was sent.', 3500);
  });
  function myVersionText() { return (window.SB_CONFIG && window.SB_CONFIG.appVersion) || ''; }

  /* v1.13.3: close the result card to look at the final position; "Show result" (on the board) opens it again.
     Only for the game that just ended: anything that starts something new (a new game, Replay moves, a puzzle) moves
     gameToken on, and the button goes away. */
  let resultClosedFor = -1;
  function syncReopen() {
    const b = $('resultReopen'); if (!b) return;
    b.hidden = !(resultClosedFor === gameToken && gameOver && phase === 'over' && $('resultOverlay').hidden && $('reportOverlay').hidden);
  }
  function closeResult() { resultClosedFor = gameToken; $('resultOverlay').hidden = true; syncReopen(); $('resultReopen').focus(); }
  $('resultClose').onclick = closeResult;
  $('resultReopen').onclick = () => { $('resultOverlay').hidden = false; syncReopen(); };
  new MutationObserver(syncReopen).observe($('resultOverlay'), { attributes: true, attributeFilter: ['hidden'] });
  setInterval(syncReopen, 500);                        // a new game or a replay starting hides it

  /* Escape closes whatever dialog is open */
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (!$('fbOverlay').hidden) closeFeedback();
    else if (!$('pzIntro').hidden) $('pzIntroGo').click();
    else if (!$('nameOverlay').hidden) $('nameCancel').click();
    else if (!$('puzzleOverlay').hidden) $('puzzleOverlay').hidden = true;
    else if (!$('confirmOverlay').hidden) $('confirmNo').click();
    else if (!$('helpOverlay').hidden) $('helpClose').click();
    else if (!$('friendOverlay').hidden) $('friendOverlay').hidden = true;
    else if (!$('questOverlay').hidden) $('questOverlay').hidden = true;
    else if (!$('shopOverlay').hidden) $('shopOverlay').hidden = true;
    else if (!$('reportOverlay').hidden) $('reportClose').click();
    else if (!$('reviewBar').hidden) endReview(true);
    else if (!$('promo').hidden && promoResolve) promoResolve(null);
    else if (!$('hintPanel').hidden) { $('hintPanel').hidden = true; R.showArrow(-1); }
    else if (!$('resultOverlay').hidden) closeResult();   // v1.13.3: the final position stays on the board
    else if (selected !== null && phase === 'player') clearSelection();
  });

  /* ---------- rewards (v1.3.0): runes, play streak, first-game bonus, embers ----------
     Runes are earned by playing and spent only on embers now (stone colours and boards later). An ember is a banked
     coal that relights the streak flame after a missed day; inside the code and the database it is still "shields". They live in
     this browser. Never bought with money and never an advantage. The day follows the player's own clock. */
  const REWARDS = 'spellbound.rewards';
  const SHIELD_COST = 50, SHIELD_MAX = 2, MILESTONES = { 3: 20, 7: 50, 14: 100, 30: 200, 100: 500 };
  let lastReward = null;                               // what the game just finished earned, for the result card
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daysApart = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000);
  function rewards() {
    const r = Object.assign({ runes: 0, earned: 0, streak: 0, best: 0, lastDay: null, shields: 0, bonusDay: null, syncedFor: null, extra: {} }, store.get(REWARDS, {}) || {});
    ['runes', 'earned', 'streak', 'best', 'shields'].forEach((k) => { if (!Number.isFinite(r[k])) r[k] = 0; });
    if (!r.extra || typeof r.extra !== 'object') r.extra = {};
    return r;
  }
  // the streak as it stands today: kept if you played yesterday (or today), or if shields cover the missed days
  function streakToday(r = rewards()) {
    if (!r.lastDay) return 0;
    const gap = daysApart(r.lastDay, dayKey());
    return gap <= 1 || gap - 1 <= r.shields ? r.streak : 0;
  }
  // Record a day of play and add runes. base 0 = counts for the streak only (a move in a friend game).
  function award(base, why) {
    const r = rewards(), today = dayKey();
    let shieldUsed = 0, milestone = 0;
    if (r.lastDay !== today) {
      const gap = r.lastDay ? daysApart(r.lastDay, today) : null;
      if (gap === 1) r.streak += 1;
      else if (gap && gap > 1 && gap - 1 <= r.shields) { shieldUsed = gap - 1; r.shields -= shieldUsed; r.streak += 1; }
      else r.streak = 1;
      r.lastDay = today;
      milestone = MILESTONES[r.streak] || 0;
      r.best = Math.max(r.best, r.streak);
    }
    let n = base, bonus = false;
    if (base > 0 && r.bonusDay !== today) { n = base * 2; bonus = true; r.bonusDay = today; }
    n += milestone;
    r.runes += n; r.earned += n;
    store.set(REWARDS, r);
    renderRewards();
    rwAddPending({ runes: n, earned: n, day: today, bonusDay: bonus ? today : null });
    if (shieldUsed) track('ember-used');
    if (milestone) { track('streak-' + r.streak); }
    if (r.streak >= 7) setTimeout(() => earnBadge('streak7'), 0);
    if (r.streak >= 30) setTimeout(() => earnBadge('streak30'), 0);
    if (r.earned >= 1000) setTimeout(() => earnBadge('runes1000'), 0);
    return { n, base, bonus, streak: r.streak, shieldUsed, milestone, why };
  }
  /* v1.3.1: named players' rewards are saved online, so they follow the player to other devices (recovery code)
     and survive reinstalling the app. This browser keeps its own copy plus what changed since the last save. */
  const RW_PENDING = 'spellbound.rewardsPending';
  let rwBusy = false, rwAgain = false, rwLastFetch = 0, rwRetry = null, rwNameWarned = false;
  const rwOnline = () => !!(profile.player_id && profile.secret && (profile.handle || profile.restored)) && window.SBLadder.isLiveConfigured();
  function rwAddPending(d) {
    if (!rwOnline()) return;
    const p = Object.assign({ runes: 0, earned: 0, shields: 0, days: [], bonusDay: null }, store.get(RW_PENDING, null) || {});
    p.runes += d.runes || 0; p.earned += d.earned || 0; p.shields += d.shields || 0;
    if (d.extra) p.extra = true;
    if (d.day && !p.days.includes(d.day)) p.days.push(d.day);
    if (d.bonusDay && (!p.bonusDay || d.bonusDay > p.bonusDay)) p.bonusDay = d.bonusDay;
    store.set(RW_PENDING, p);
    syncRewards();
  }
  /* v1.4.1: a save is "in flight" until the server answers. It keeps its ID (txn) in this browser, so after a lost
     answer, a closed tab or a crash it is sent again with the same ID, and the server counts it once. Runes earned
     meanwhile wait in pending for the next save; an in-flight save is never put back into pending (that was the
     v1.3.1–v1.4.0 double-count). */
  const RW_INFLIGHT = 'spellbound.rewardsInflight', RW_BUYING = 'spellbound.rewardsBuying';
  const newTxn = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
  const hasPending = (p) => !!(p && (p.runes || p.earned || p.shields || (p.days && p.days.length) || p.bonusDay || p.extra));
  let rwCapWarned = '';
  // returns true when this browser and the server agree (nothing left to send), false when it couldn't save
  async function syncRewards(fetchOnly, force) {
    if (!rwOnline()) return false;
    if (rwBusy) { rwAgain = true; return false; }
    const pid = profile.player_id;
    let fl = store.get(RW_INFLIGHT, null);
    if (fl && fl.pid !== pid) { fl = null; store.set(RW_INFLIGHT, null); }   // another player's save (switched with a recovery code)
    if (!fl) {
      const r = rewards(), pend = store.get(RW_PENDING, null);
      if (r.syncedFor && r.syncedFor !== pid) {
        // another player's balance (written by an older tab): never sent as this player's; this player's comes from the server
        if (window.SBStore && window.SBStore.keepAside) window.SBStore.keepAside('spellbound.rewards', JSON.stringify(r), r.syncedFor);
        store.set(REWARDS, null); return syncRewards(true, true);
      }
      if (r.syncedFor !== pid) fl = { pid, txn: newTxn(), init: { runes: r.runes, earned: r.earned, streak: r.streak, best: r.best, lastDay: r.lastDay, shields: r.shields, bonusDay: r.bonusDay, extra: r.extra || {} } };
      else if (hasPending(pend)) fl = { pid, txn: newTxn(), delta: Object.assign({}, pend, { extra: pend.extra ? (r.extra || {}) : undefined }), pend };
      else if (fetchOnly && !force && Date.now() - rwLastFetch < 60000) return true;
      if (fl) { store.set(RW_INFLIGHT, fl); store.set(RW_PENDING, null); }   // the first save's init already holds everything
    }
    rwBusy = true;
    const res = await window.SBLadder.rewardsSync(profile, fl && fl.init, fl && fl.delta, fl && fl.txn);
    rwBusy = false;
    if (res && res.error) {
      if (credentialRefused(res.error)) return false;   // v1.5.0: kept in flight; parked with the profile
      if (fl && !res.transient) {                      // refused: nothing was saved, so it waits with the rest
        store.set(RW_INFLIGHT, null);
        if (fl.pend) rwAddBack(fl.pend);
      }
      if (/name is taken/.test(res.error) && !rwNameWarned) {   // v1.3.2: a name kept only in this browser, now someone else's
        rwNameWarned = true;
        toast(`Another player already has the name ${profile.handle}. Pick a new one with ✎ to save your runes and streak online.`, 7000);
      }
      if (res.transient && !rwRetry) rwRetry = setTimeout(() => { rwRetry = null; syncRewards(); }, /busy/.test(res.error) ? 3000 : 30000);
      return false;
    }
    if (!res || typeof res !== 'object' || Array.isArray(res) || !Number.isFinite(res.runes)) return false;   // not a rewards state: keep ours, resend later
    if (fl) store.set(RW_INFLIGHT, null);            // saved (now, or by an earlier try whose answer was lost)
    if (profile.player_id !== pid) return false;     // switched player meanwhile
    if (res.duplicate) { rwLastFetch = 0; return syncRewards(true, true); }   // that answer is old: fetch the current state
    rwLastFetch = Date.now();
    applyServerRewards(res, pid);
    if (res.capped > 0 && rwCapWarned !== dayKey()) { rwCapWarned = dayKey(); toast('You reached today’s rune limit. Runes count again tomorrow; your streak and quests still count.', 7000); }
    if (store.get(RW_BUYING, null)) resumeBuy();
    if (rwAgain || (fl && hasPending(store.get(RW_PENDING, null)))) { rwAgain = false; return syncRewards(); }   // then what was earned meanwhile
    return !hasPending(store.get(RW_PENDING, null));
  }
  // the account's state, plus anything earned here while the request was on its way
  function applyServerRewards(res, pid) {
    const later = store.get(RW_PENDING, null), now = rewards();
    const next = { runes: res.runes, earned: res.earned, streak: res.streak, best: res.best, lastDay: res.lastDay, shields: res.shields,
      bonusDay: res.bonusDay, extra: mergeExtra(res.extra || {}, now.extra || {}), syncedFor: pid };   // v1.4.0: keep what this device earned meanwhile
    next.extra.own = Array.isArray((res.extra || {}).own) ? res.extra.own : [];   // v1.4.1: what you own is the server's list
    if (later) {
      next.runes = Math.max(0, next.runes + later.runes); next.earned += later.earned; next.shields = Math.min(SHIELD_MAX, Math.max(0, next.shields + later.shields));
      if (now.lastDay && (!next.lastDay || now.lastDay > next.lastDay)) { next.lastDay = now.lastDay; next.streak = now.streak; next.best = Math.max(next.best, now.best); }
      if (later.bonusDay && (!next.bonusDay || later.bonusDay > next.bonusDay)) next.bonusDay = later.bonusDay;
    }
    store.set(REWARDS, next);
    renderRewards();
  }
  // before buying: send everything earned here, so the server's balance is this browser's balance
  async function rwSettle() {
    for (let i = 0; i < 25; i++) {
      if (rwBusy) { await new Promise((ok) => setTimeout(ok, 200)); continue; }
      if (!store.get(RW_INFLIGHT, null) && !hasPending(store.get(RW_PENDING, null)) && rewards().syncedFor === profile.player_id) return true;
      if (!(await syncRewards(true, true)) && !rwBusy && (store.get(RW_INFLIGHT, null) || hasPending(store.get(RW_PENDING, null)))) return false;
    }
    return false;
  }
  /* v1.4.1: buying goes through the server (rewards_buy): it checks the price and the balance and charges once per
     ID, even if two devices buy at the same moment or the answer is lost. The ID is kept until the server answers. */
  let buyBusy = false;
  async function serverBuy(item) {
    if (buyBusy) return { error: 'busy' };
    buyBusy = true;
    try {
      const pid = profile.player_id;
      let b = store.get(RW_BUYING, null);
      if (b && b.pid === pid && b.item !== item) { const prev = await finishBuy(b); if (prev && prev.error && prev.transient) return prev; b = null; }
      if (!(await rwSettle())) return { error: 'offline', transient: true };
      if (!b || b.pid !== pid || b.item !== item) { b = { pid, txn: newTxn(), item }; store.set(RW_BUYING, b); }
      return await finishBuy(b);
    } finally { buyBusy = false; }
  }
  async function finishBuy(b) {
    const res = await window.SBLadder.rewardsBuy(profile, b.txn, b.item);
    if (res && res.error) { if (!res.transient) store.set(RW_BUYING, null); return res; }
    store.set(RW_BUYING, null);
    if (!res || typeof res !== 'object' || !Number.isFinite(res.runes)) return { error: 'unexpected answer', transient: true };
    if (b.pid !== profile.player_id) return res;
    if (res.duplicate) await syncRewards(true, true); else applyServerRewards(res, b.pid);
    return res;
  }
  function resumeBuy() {   // a purchase whose answer was lost: ask again with the same ID (never charged twice)
    const b = store.get(RW_BUYING, null);
    if (!b || buyBusy) return;
    if (b.pid !== profile.player_id) { store.set(RW_BUYING, null); return; }
    buyBusy = true;
    finishBuy(b).then((res) => { buyBusy = false; if (res && !res.error) { renderRewards(); if (!$('shopOverlay').hidden) renderShop(); } }, () => { buyBusy = false; });
  }
  // the same merge the server does (supabase-update-v1.4.0.sql): nothing earned on either side is lost
  function mergeExtra(a, b) {
    const r = Object.assign({}, a || {});
    b = b || {};
    if (b.b) r.b = Object.assign({}, b.b, r.b || {});
    if (b.lv) r.lv = Array.from(new Set((r.lv || []).concat(b.lv))).filter((x) => x >= 1 && x <= 7).sort((x, y) => x - y);
    if (b.qd) r.qd = Array.from(new Set((r.qd || []).concat(b.qd))).sort().slice(-400);
    if (b.own) r.own = Array.from(new Set((r.own || []).concat(b.own))).sort();
    if (b.eq && (!r.eq || (b.eq.t || 0) >= (r.eq.t || 0))) r.eq = b.eq;
    if (b.q && b.q.day) {
      if (!r.q || !r.q.day || b.q.day > r.q.day) r.q = b.q;
      else if (b.q.day === r.q.day) {
        const p = Object.assign({}, r.q.p || {});
        Object.keys(b.q.p || {}).forEach((k) => { p[k] = Math.max(p[k] || 0, b.q.p[k] || 0); });
        r.q = { day: r.q.day, p, done: Array.from(new Set((r.q.done || []).concat(b.q.done || []))), chest: !!(r.q.chest || b.q.chest) };
      }
    }
    return r;
  }
  function rwAddBack(p) {
    const cur = store.get(RW_PENDING, null);
    if (!cur) { store.set(RW_PENDING, p); return; }
    cur.runes += p.runes; cur.earned += p.earned; cur.shields += p.shields; if (p.extra) cur.extra = true;
    p.days.forEach((d) => { if (!cur.days.includes(d)) cur.days.push(d); });
    if (p.bonusDay && (!cur.bonusDay || p.bonusDay > cur.bonusDay)) cur.bonusDay = p.bonusDay;
    store.set(RW_PENDING, cur);
  }

  // runes for a finished game: short games earn nothing, so instant resigns don't farm
  function gameRunes(res, plies) {
    if (plies < 10) return 0;                           // the same 5 moves each as MIN_PLIES (quests)
    if (friend) return res === 'W' ? 25 : res === 'D' ? 15 : 10;
    const base = res === 'W' ? 10 + 5 * level : res === 'D' ? 10 : 5;
    return base + (rated() ? 5 : 0);
  }
  function rewardText(w) {
    if (!w) return '';
    const parts = [];
    if (w.n > 0) parts.push(`+${w.n} ✦ runes${w.what ? ' for ' + w.what : ''}${w.bonus ? ' (first of the day, doubled)' : ''}`);
    parts.push(`🔥 ${w.streak}-day streak`);
    if (w.milestone) parts.push(`streak bonus +${w.milestone} ✦`);
    if (w.shieldUsed) parts.push(w.shieldUsed === 1 ? 'an ember kept your flame alive' : `${w.shieldUsed} embers kept your flame alive`);
    return parts.join(' · ');
  }
  function showRewardLine(el, w) {
    if (window.SBPolish && w) { showRewardCard(el, w); return; }
    el.classList.remove('rw-card');
    el.textContent = rewardText(w); el.hidden = !w;
    if (w && w.notes && w.notes.length) { const ul = document.createElement('div'); ul.className = 'reward-notes'; ul.textContent = w.notes.join('\n'); el.appendChild(ul); }
  }
  /* v1.6: the rewards a game or puzzle earned, as one big total with the quests and badges as chips */
  function showRewardCard(el, w) {
    const notes = (w.notes || []).map((t) => {
      const m = String(t).match(/^(\S+)\s+(?:Quest done:|Badge:)?\s*(.*?)\s*\+(\d+)\s*✦\s*$/u);
      return m ? { ico: m[1], label: m[2], n: Number(m[3]) } : { ico: '', label: String(t), n: 0 };
    });
    const total = (w.n || 0) + notes.reduce((a, x) => a + x.n, 0);
    const why = [];
    if (w.base > 0) why.push(`${w.bonus ? w.base * 2 : w.base} for ${w.what || (w.why === 'puzzle' ? 'this puzzle' : 'this game')}${w.bonus ? ' (doubled: first today)' : ''}`);
    why.push(`🔥 ${w.streak}-day streak`);   // v1.13.3: the day streak (any game or puzzle), not the puzzle streak
    if (w.milestone) why.push(`streak bonus +${w.milestone}`);
    if (w.shieldUsed) why.push(w.shieldUsed === 1 ? 'an ember kept your flame alive' : `${w.shieldUsed} embers kept your flame alive`);
    el.classList.add('rw-card');
    el.innerHTML = (total > 0 ? `<div class="rw-total"><span class="rw-num">+${total.toLocaleString()}</span><span class="rw-unit">✦ runes</span></div>` : '')
      + `<div class="rw-why">${esc(why.join(' · '))}</div>`
      + (notes.length ? `<div class="rw-chips">${notes.map((x) => `<span class="rw-chip">${esc(x.ico)} ${esc(x.label)}${x.n ? ` <b>+${x.n}</b>` : ''}</span>`).join('')}</div>` : '');
    el.hidden = false;
  }
  function renderRewards() {
    const r = rewards(), st = streakToday(r), today = dayKey();
    $('twStreak').textContent = `🔥 ${st}`;
    $('twRunes').textContent = `✦ ${r.runes.toLocaleString()}`;
    { const q = questState(r), got = Object.keys((r.extra && r.extra.b) || {}).length;
      $('twQuests').textContent = `📜 Quests ${q.done.length}/3 · 🏅 ${got}/${BADGES.length}`; $('twQuests').title = `Today's quests and your badges (${got} of ${BADGES.length})`;
      $('twQuests').classList.toggle('all-done', q.chest); }
    $('twShields').innerHTML = `<i class="ember-ico" aria-hidden="true"></i> ${r.shields}/${SHIELD_MAX}`;
    const played = r.lastDay === today;
    $('twNote').textContent = r.bonusDay !== today ? 'First game or puzzle today: double runes.'
      : played ? `Played today. Back tomorrow for day ${st + 1}.` : '';
    if (window.SBPolish) { renderNextGoal(r, today); $('twNote').hidden = true; }      // the goal line says it instead
    // v1.3.1: unnamed players keep rewards in this browser only; a name saves them online
    $('twSave').hidden = rwOnline() || !window.SBLadder.isLiveConfigured() || !r.earned;
    $('twBuy').title = 'Rune shop: embers, stone styles and boards';
    applyTheme(r);
  }
  /* ---------- polish: the next goal, one line, always in view ----------
     Picks the single most useful thing to do next from what the game already tracks (the shop, today's puzzle, today's
     quests, the levels you've beaten, your streak) and makes it one tap away. Nothing new to earn: it only connects them. */
  function nextGoal(r, today) {
    const lv = (r.extra && r.extra.lv) || [], badges = (r.extra && r.extra.b) || {}, dbl = r.bonusDay !== today;
    const unowned = SHOP.filter((x) => x.price > 0 && x.kind !== 'ember' && !owns(r, x.id)).sort((a, b) => a.price - b.price);
    const cheapest = unowned[0];
    if (cheapest && r.runes >= cheapest.price) return { text: `🛍 You have enough runes for ${cheapest.name}.`, go: 'Open the Shop', act: () => $('twBuy').click() };
    const forShop = cheapest && cheapest.price - r.runes <= 150 ? ` · ${(cheapest.price - r.runes).toLocaleString()} more ✦ for ${cheapest.name}` : '';
    const h = puzzleHistory()[puzzleDay()];
    if (!(h && h.solved !== undefined)) return { text: `🧩 Today's puzzle: up to ${dbl ? 60 : 30} ✦${dbl ? ' (double today)' : ''}${forShop}`, go: 'Play it', act: () => $('puzzleBtn').click() };
    const q = questState(r), open = todaysQuests().filter((x) => !q.done.includes(x.id))
      .map((x) => ({ x, n: q.p[x.id] || 0 })).sort((a, b) => b.n / b.x.goal - a.n / a.x.goal);
    if (open.length) {
      const { x, n } = open[0], left = open.length === 1 ? ` + the ${CHEST_RUNES} ✦ chest` : '';
      return { text: `📜 ${x.text}${x.goal > 1 ? ` (${n}/${x.goal})` : ''}: +${QUEST_RUNES} ✦${left}`, go: 'Quests', act: () => $('twQuests').click() };
    }
    const next = Math.min(7, (lv.length ? Math.max(...lv) : 0) + 1);
    if (!lv.includes(next)) {
      const badge = next === 4 && !badges.level4 ? ' and the 🗿 Stone breaker badge' : next === 7 && !badges.level7 ? ' and the 👑 Guardian slayer badge' : '';
      const name = (($('level').options[next - 1] || {}).text || `Level ${next}`).replace(/\s*\(.*\)/, '');
      return { text: `⚔ Beat ${name}: +${10 + 5 * next} ✦${badge}${forShop}`, go: `Play Level ${next}`,
        act: () => { $('level').value = String(next); settings.level = next; saveSettings(); level = next; toast(`Level ${next} is set for your next game.`); } };
    }
    const st = streakToday(r);
    return { text: r.lastDay === today ? `🔥 Come back tomorrow for a ${st + 1}-day streak${forShop}` : `🔥 Play a game to keep your ${st}-day streak${forShop}`, go: '', act: null };
  }
  function renderNextGoal(r, today) {
    let box = $('nextGoal');
    if (!box) {
      box = document.createElement('div'); box.id = 'nextGoal'; box.className = 'next-goal';
      box.innerHTML = '<span class="ng-text"></span> <button type="button" class="link ng-go"></button>';
      $('twNote').before(box);                                          // in the note's place, beside the ? button
      box.querySelector('.ng-go').addEventListener('click', () => { const g = box._goal; track('next-goal'); if (g && g.act) g.act(); });
    }
    const g = nextGoal(r, today); box._goal = g;
    box.querySelector('.ng-text').textContent = g.text;
    const btn = box.querySelector('.ng-go'); btn.textContent = g.go ? g.go + ' →' : ''; btn.hidden = !g.go;
  }

  /* ---------- the rune shop (v1.4.1) ----------
     Embers, plus a few stone styles and boards. Looks only: every style has the same shapes, sizes, rune colours and
     hit areas, white stays light and black stays dark, and only you see your choice (your opponent sees theirs).
     Never sold for money. Named players buy through the server; unnamed players can bank embers in this browser. */
  const SHOP = [
    { id: 'ember', kind: 'ember', price: SHIELD_COST, name: 'Ember (streak saver)', text: 'Relights your streak flame if you miss a day. Used automatically; hold up to 2.' },
    { id: 'stone-classic', kind: 'stone', price: 0, name: 'Moonstone & Obsidian', text: 'The classic pieces.' },
    { id: 'stone-frost', kind: 'stone', price: 300, name: 'Frost & Deepwater', text: 'Ice-white and midnight blue stone.' },
    { id: 'stone-jade', kind: 'stone', price: 300, name: 'Pale Jade & Forest', text: 'Cream jade and dark green stone.' },
    { id: 'board-classic', kind: 'board', price: 0, name: 'Hall Flagstones', text: 'The classic board.' },
    { id: 'board-marble', kind: 'board', price: 200, name: 'Grey Marble', text: 'Veined grey and slate marble.' },
    { id: 'board-moss', kind: 'board', price: 200, name: 'Mossy Ruins', text: 'Lichen and moss-green stone.' },
    // v1.5.10: rune colours (the glowing marks on the pieces, the floor circle and the embers). Every pair stays easy to
    // tell apart with colour blindness (checked with simulated protan/deutan/tritan vision).
    { id: 'rune-classic', kind: 'rune', price: 0, name: 'Moon & Ember', text: 'The classic blue and orange runes.' },
    { id: 'rune-frost', kind: 'rune', price: 250, name: 'Frost & Gold', text: 'Ice-blue and gold runes.' },
    { id: 'rune-violet', kind: 'rune', price: 250, name: 'Violet & Amber', text: 'Violet and amber runes.' },
    { id: 'rune-jade', kind: 'rune', price: 250, name: 'Jade & Plum', text: 'Jade-green and plum runes.' },
  ];
  const THEMES = {
    'rune-classic': { runes: { w: '#7FB8D8', b: '#F28E2B' } },
    'rune-frost': { runes: { w: '#9FD7F5', b: '#F2C94C' } },
    'rune-violet': { runes: { w: '#A98BE0', b: '#FFB347' } },
    'rune-jade': { runes: { w: '#63D29B', b: '#C46BC9' } },
    'stone-frost': { w: { color: 0xEEF4F8, tex: '#eef4f8', vein: 'rgba(100,135,165,0.35)', trim: 0xA6BAC8 }, b: { color: 0x4a5878, tex: '#b9c4d8', vein: 'rgba(25,35,60,0.4)', trim: 0x2E3850 },
      flat: { w: '#EEF4F8', wl: '#26324A', b: '#202A3E', bl: '#D5DEEA' } },
    'stone-jade': { w: { color: 0xE3EBD9, tex: '#e3ebd9', vein: 'rgba(95,125,95,0.35)', trim: 0xA8B08E }, b: { color: 0x4a5e52, tex: '#bccabe', vein: 'rgba(20,40,28,0.4)', trim: 0x2C3A31 },
      flat: { w: '#E3EBD9', wl: '#24342B', b: '#1C2B24', bl: '#D3E0D2' } },
    'board-marble': { light: { color: 0xB8B5B3, tex: '#c9c6c4', vein: 'rgba(110,105,120,0.45)' }, dark: { color: 0x5A5862, tex: '#85838e', vein: 'rgba(225,225,235,0.22)' },
      flat: { light: ['#B8B5B3', '#A19EA6', '#C8C5C3', '#A8A5A3'], dark: ['#5A5862', '#6C6A75', '#63616B', '#504E58'] } },
    'board-moss': { light: { color: 0xAEB394, tex: '#bcc1a2', vein: 'rgba(80,95,55,0.3)' }, dark: { color: 0x566049, tex: '#7f8b70', vein: 'rgba(20,30,10,0.35)' },
      flat: { light: ['#AEB394', '#9DA384', '#BBC0A2', '#A0A586'], dark: ['#566049', '#4D5741', '#5F6952', '#4B5540'] } },
  };
  const owns = (r, id) => SHOP.some((x) => x.id === id && x.price === 0) || (((r.extra && r.extra.own) || []).includes(id));
  function chosen(r, kind) { const eq = (r.extra && r.extra.eq) || {}; const id = eq[kind]; return id && THEMES[id] && owns(r, id) ? id : `${kind}-classic`; }
  function applyTheme(r = rewards()) {
    if (!R || !R.setTheme) return;
    const st = THEMES[chosen(r, 'stone')] || {}, bd = THEMES[chosen(r, 'board')] || {}, rn = THEMES[chosen(r, 'rune')] || {};
    R.setTheme({ w: st.w, b: st.b, light: bd.light, dark: bd.dark, runes: rn.runes, flat: Object.assign({}, st.flat || {}, bd.flat || {}) });
  }
  function swatch(it) {
    if (it.kind === 'ember') return '<i class="ember-ico" aria-hidden="true"></i>';
    if (it.kind === 'rune') { const ru = (THEMES[it.id] || {}).runes || {}; return `<span class="sw-rune" style="background:${ru.w};box-shadow:0 0 8px ${ru.w}"></span><span class="sw-rune" style="background:${ru.b};box-shadow:0 0 8px ${ru.b}"></span>`; }
    const t = (THEMES[it.id] || {}).flat || {};
    if (it.kind === 'stone') return `<span class="sw-stone" style="background:${t.w || '#E8E2D4'};border-color:${t.wl || '#2B2A2F'}"></span><span class="sw-stone" style="background:${t.b || '#24232A'};border-color:${t.bl || '#D8D2C4'}"></span>`;
    const l = (t.light || ['#B9B3A5'])[0], d = (t.dark || ['#5E5A55'])[0];
    return `<span class="sw-board" style="background:conic-gradient(${l} 0 25%, ${d} 0 50%, ${l} 0 75%, ${d} 0)"></span>`;
  }
  function renderShop() {
    const r = rewards(), online = rwOnline();
    $('shopNote').textContent = `You have ✦ ${r.runes.toLocaleString()} runes. Looks only: every style plays exactly the same, and only you see yours.`
      + (online ? '' : ' Pick a name to buy styles (they are saved with your name).');
    for (const kind of ['ember', 'stone', 'board', 'rune']) {
      if (!$('shop-' + kind)) continue;
      $('shop-' + kind).innerHTML = SHOP.filter((x) => x.kind === kind).map((it) => {
        let btn;
        if (it.kind === 'ember') btn = r.shields >= SHIELD_MAX ? '<button class="btn" disabled>Embers full</button>' : `<button class="btn" data-buy="${it.id}"${r.runes < it.price ? ' disabled' : ''}>Bank · ${it.price} ✦</button>`;
        else if (chosen(r, it.kind) === it.id) btn = '<button class="btn" disabled>In use</button>';
        else if (owns(r, it.id)) btn = `<button class="btn" data-use="${it.id}">Use</button>`;
        else btn = `<button class="btn" data-buy="${it.id}"${!online || r.runes < it.price ? ' disabled' : ''}>Buy · ${it.price} ✦</button>`;
        const extra = it.kind === 'ember' ? ` (you hold ${r.shields}/${SHIELD_MAX})` : '';
        return `<div class="shop-item"><span class="sw">${swatch(it)}</span><span class="si"><b>${esc(it.name)}</b><span class="small">${esc(it.text)}${extra}</span></span>${btn}</div>`;
      }).join('');
    }
  }
  async function buy(id) {
    const it = SHOP.find((x) => x.id === id); if (!it) return;
    const r = rewards();
    if (r.runes < it.price) return;
    if (it.kind === 'ember' && r.shields >= SHIELD_MAX) return;
    const what = it.kind === 'ember' ? 'an ember' : it.name;
    if (!(await confirmBox(it.kind === 'ember' ? 'Bank an ember?' : `Buy ${it.name}?`, `${what[0].toUpperCase() + what.slice(1)} costs ${it.price} runes. ${it.text}`, { yes: `Buy · ${it.price} ✦`, no: 'Not now' }))) return;
    if (!rwOnline()) {            // unnamed: embers stay in this browser, as before
      if (it.kind !== 'ember') return;
      const r2 = rewards(); if (r2.runes < it.price || r2.shields >= SHIELD_MAX) return;
      r2.runes -= it.price; r2.shields += 1; store.set(REWARDS, r2);
      track('ember-banked'); renderRewards(); renderShop(); toast('Ember banked. A missed day won’t put out your flame.');
      return;
    }
    $('shopNote').textContent = 'Buying…';
    const res = await serverBuy(id);
    if (res.error) {
      if (!res.transient) await syncRewards(true, true);   // e.g. another device spent runes: show the real balance
      toast(res.transient ? 'Couldn’t reach the server, so nothing was bought yet. Try again in a moment.'
        : /not enough runes/.test(res.error) ? 'Not enough runes yet (another device may have spent some).' : `Couldn’t buy that: ${res.error}`, 6000);
      renderShop(); return;
    }
    track(it.kind === 'ember' ? 'ember-banked' : 'shop-' + id);
    if (it.kind !== 'ember' && !res.already) equip(id);
    renderRewards(); renderShop();
    toast(it.kind === 'ember' ? 'Ember banked. A missed day won’t put out your flame.' : res.already ? `You already own ${it.name}.` : `${it.name} is yours, and now in use.`);
  }
  function equip(id) {
    const it = SHOP.find((x) => x.id === id), r = rewards();
    if (!it || it.kind === 'ember' || !owns(r, id)) return;
    const eq = Object.assign({}, (r.extra && r.extra.eq) || {}); eq[it.kind] = id; eq.t = Date.now();
    r.extra = Object.assign({}, r.extra, { eq }); store.set(REWARDS, r);
    rwAddPending({ extra: true }); renderRewards();
  }
  /* v1.13.4: a scrolling dialog opens at its top. Focusing its Close button (at the bottom) used to scroll the dialog
     down to it, so the shop opened at the Stone section with its title, balance and embers out of sight (QA #25061 M-01). */
  function openAtTop(overlayId, focusId) {
    const ov = $(overlayId); ov.hidden = false;
    const d = ov.querySelector('.dialog'); if (d) d.scrollTop = 0;
    try { $(focusId).focus({ preventScroll: true }); } catch (e) { $(focusId).focus(); }
    if (d) d.scrollTop = 0;
  }
  $('twBuy').onclick = () => { track('shop-open'); renderShop(); openAtTop('shopOverlay', 'shopClose'); };
  $('shopClose').onclick = () => { $('shopOverlay').hidden = true; };
  $('shopOverlay').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.buy) buy(b.dataset.buy);
    else if (b.dataset.use) { equip(b.dataset.use); renderShop(); }
  });
  $('twSave').onclick = async () => {
    track('rewards-save-name');
    if (await askName({ title: 'Save your runes and streak', text: 'Pick a name and your runes, streak and embers are saved online, so a new phone or the app keeps them (use your recovery code there). 3–16 letters, numbers or _. No sign-up.' })) { renderRewards(); toast('Saved. Your runes and streak now follow your name.'); }
  };
  $('twHelp').onclick = () => toast('Earn ✦ runes by finishing games (more for wins at higher levels), puzzles, quests and friend games. Your first game each day earns double. Play any day to keep your 🔥 streak alive. Spend runes in the 🛍 Shop: embers relight the flame if you miss a day, and stone styles and boards change the look (looks only).', 8000);

  /* ---------- quests and badges (v1.4.0) ----------
     Three quests a day, the same for everyone (picked from the date). Each is worth 15 runes, and all three open a
     40-rune chest. Badges are one-time achievements worth 25 runes each. Both live in rewards().extra and are merged
     with other devices by the server (union / highest count), so nothing earned anywhere is lost. */
  const QUEST_RUNES = 15, CHEST_RUNES = 40, BADGE_RUNES = 25;
  const QUESTS = [
    { id: 'finish', goal: 1, text: 'Finish a game against the stones (5+ moves each)' },
    { id: 'win', goal: 1, text: 'Win a game' },
    { id: 'win3', goal: 1, text: 'Beat Level 3 or higher' },
    { id: 'quick', goal: 1, text: 'Win in 30 moves or fewer' },
    { id: 'puzzle', goal: 1, text: "Solve today's puzzle" },
    { id: 'checks', goal: 5, text: 'Give check 5 times' },
    { id: 'knight', goal: 3, text: 'Capture 3 pieces with knights' },
    { id: 'bishop', goal: 3, text: 'Capture 3 pieces with bishops' },
    { id: 'pawn', goal: 5, text: 'Capture 5 pieces with pawns' },
    { id: 'rook', goal: 2, text: 'Capture 2 pieces with rooks' },
    { id: 'castle', goal: 1, text: 'Castle in a game' },
    { id: 'promote', goal: 1, text: 'Promote a pawn' },
  ];
  const BADGES = [
    { id: 'first-win', icon: '🏆', name: 'First win', text: 'Win any game' },
    { id: 'mate', icon: '♚', name: 'Checkmate', text: 'Win by checkmate' },
    { id: 'quick', icon: '⚡', name: 'Lightning', text: 'Win in 20 moves or fewer' },
    { id: 'level4', icon: '🗿', name: 'Stone breaker', text: 'Beat Level 4' },
    { id: 'level7', icon: '👑', name: 'Guardian slayer', text: 'Beat Level 7' },
    { id: 'all7', icon: '🌟', name: 'All seven', text: 'Beat every level at least once' },
    { id: 'puzzle', icon: '🧩', name: 'Puzzler', text: 'Solve a daily puzzle' },
    { id: 'clean', icon: '💎', name: 'Flawless', text: 'Solve a daily puzzle on the first try' },
    { id: 'streak7', icon: '🔥', name: 'Week of fire', text: 'Play 7 days in a row' },
    { id: 'streak30', icon: '🌋', name: 'Eternal flame', text: 'Play 30 days in a row' },
    { id: 'friend', icon: '👥', name: 'Good game', text: 'Finish a friend game' },
    { id: 'friend-win', icon: '🤝', name: 'Friendly rival', text: 'Beat a friend' },
    { id: 'queen', icon: '♛', name: 'Crowned', text: 'Promote a pawn to a queen' },
    { id: 'knight-promo', icon: '♞', name: 'Odd choice', text: 'Promote a pawn to a knight' },
    { id: 'quests7', icon: '📜', name: 'Questing', text: 'Finish all three quests on 7 days' },
    { id: 'runes1000', icon: '✦', name: 'Rune hoard', text: 'Earn 1,000 runes in all' },
  ];
  let rewardNotes = null;                               // collected while a game or puzzle ends, shown on its card
  function todaysQuests(day = dayKey()) {
    let h = 2166136261;                                 // FNV-1a of the date: the same three for everyone today
    for (const ch of day) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
    const pool = QUESTS.slice(), out = [];
    while (out.length < 3) { h = (Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) + 1; out.push(pool.splice(h % pool.length, 1)[0]); }
    return out;
  }
  function questState(r) {
    const today = dayKey();
    const q = r.extra && r.extra.q;
    return q && q.day === today ? q : { day: today, p: {}, done: [], chest: false };
  }
  function addRunes(n, why) {                           // runes outside a game result: no streak, no daily double
    const r = rewards(); r.runes += n; r.earned += n; store.set(REWARDS, r);
    rwAddPending({ runes: n, earned: n, extra: true });
    if (r.earned >= 1000) earnBadge('runes1000');
    renderRewards();
  }
  function note(text) { if (rewardNotes) rewardNotes.push(text); else toast(text, 4000); }
  function earnBadge(id) {
    const r = rewards(); r.extra = r.extra || {}; r.extra.b = r.extra.b || {};
    if (r.extra.b[id]) return false;
    const b = BADGES.find((x) => x.id === id); if (!b) return false;
    r.extra.b[id] = dayKey(); store.set(REWARDS, r);
    track('badge-' + id);
    note(`${b.icon} Badge: ${b.name} +${BADGE_RUNES} ✦`);
    addRunes(BADGE_RUNES, 'badge');
    return true;
  }
  function questEvent(id, n = 1) {
    const quest = todaysQuests().find((x) => x.id === id); if (!quest) return;
    const r = rewards(); r.extra = r.extra || {};
    const q = questState(r);
    if (q.done.includes(id)) return;
    q.p[id] = Math.min(quest.goal, (q.p[id] || 0) + n);
    let gained = 0, chest = false;
    if (q.p[id] >= quest.goal) { q.done.push(id); gained += QUEST_RUNES; }
    if (q.done.length >= 3 && !q.chest) {
      q.chest = true; chest = true; gained += CHEST_RUNES;
      r.extra.qd = (r.extra.qd || []).filter((d) => d !== q.day).concat(q.day).slice(-400);
    }
    r.extra.q = q; store.set(REWARDS, r);
    rwAddPending({ extra: true });
    if (gained) {
      track(chest ? 'quests-chest' : 'quest-done');
      note(chest ? `📜 Quest done: ${quest.text} · all three done, the chest opens: +${gained} ✦` : `📜 Quest done: ${quest.text} +${gained} ✦`);
      addRunes(gained, 'quest');
      if (chest && (rewards().extra.qd || []).length >= 7) earnBadge('quests7');
    }
    renderRewards(); if (!$('questOverlay').hidden) renderQuests();
  }
  // a move you made in a game (not a puzzle, not Watch)
  function moveQuests(played) {
    if (watching || puzzle) return;
    const t = typeOf(played.piece);
    if (played.captured) questEvent({ N: 'knight', B: 'bishop', P: 'pawn', R: 'rook' }[t] || '_');
    if (/[+#]$/.test(played.san)) questEvent('checks');
    if (played.flags === 'k' || played.flags === 'q') questEvent('castle');
    if (played.promotion) {
      questEvent('promote');
      const pt = typeOf(played.promotion);
      if (pt === 'Q') earnBadge('queen'); else if (pt === 'N') earnBadge('knight-promo');
    }
  }
  // a game that finished here (after its runes): quests and badges, shown on the result card
  const MIN_PLIES = 10;                                 // runes and the "finish a game" quest need 5 moves each (anti-farming)
  function gameQuests(res, reason, plies) {
    if (watching || puzzle) return;
    // v1.13.4: say why a short game earned nothing (QA #25061 M-02). The rule itself is unchanged.
    if (!friend && plies < MIN_PLIES) note('Too short to count: a game earns runes and quests after 5 moves each.');
    if (plies < 2) return;
    const won = res === 'W', moves = Math.ceil(plies / 2);
    if (friend) {
      earnBadge('friend'); if (won) earnBadge('friend-win');
      return;
    }
    if (plies >= MIN_PLIES) questEvent('finish');
    if (!won) return;
    questEvent('win');
    if (level >= 3) questEvent('win3');
    if (moves <= 30) questEvent('quick');
    earnBadge('first-win');
    if (reason === 'checkmate') earnBadge('mate');
    if (moves <= 20) earnBadge('quick');
    if (level >= 4) earnBadge('level4');
    if (level >= 7) earnBadge('level7');
    const r = rewards(); r.extra = r.extra || {};
    r.extra.lv = Array.from(new Set((r.extra.lv || []).concat(level))).sort((a, b) => a - b);
    store.set(REWARDS, r); rwAddPending({ extra: true });
    if (r.extra.lv.length >= 7) earnBadge('all7');
  }

  /* the Quests and badges window */
  function renderQuests() {
    const r = rewards(), q = questState(r), list = todaysQuests();
    $('questList').innerHTML = list.map((x) => {
      const n = q.p[x.id] || 0, done = q.done.includes(x.id);
      return `<li class="${done ? 'done' : ''}"><span class="qk" aria-hidden="true">${done ? '✓' : ''}</span><span class="qt">${esc(x.text)}</span><span class="qn">${done ? `+${QUEST_RUNES} ✦` : x.goal > 1 ? `${n}/${x.goal} · ${QUEST_RUNES} ✦` : `${QUEST_RUNES} ✦`}</span></li>`;
    }).join('');
    $('questChest').textContent = (q.chest ? `All three done today. The chest gave +${CHEST_RUNES} ✦.` : `Finish all three for a chest of +${CHEST_RUNES} ✦.`)
      + ` ${resetTimes()}`;
    const got = (r.extra && r.extra.b) || {};
    $('badgeCount').textContent = `${Object.keys(got).filter((k) => BADGES.some((b) => b.id === k)).length} of ${BADGES.length}`;
    $('badgeGrid').innerHTML = BADGES.map((b) => `<div class="badge${got[b.id] ? ' got' : ''}" title="${esc(b.text)}"><span class="bi" aria-hidden="true">${b.icon}</span><b>${esc(b.name)}</b><span class="small">${got[b.id] ? 'Earned' : esc(b.text)}</span></div>`).join('');
  }
  // v1.13.4: the two daily resets differ: quests at midnight on this device, the puzzle at 00:00 UTC (QA #25061 S-04)
  function resetTimes() {
    return `New quests at midnight your time (in ${untilMidnight()}). The daily puzzle changes at 00:00 UTC, ${puzzleLocalTime()} your time (in ${untilNext()}).`;
  }
  function untilMidnight() {
    const n = new Date(), m = new Date(n); m.setHours(24, 0, 0, 0);   // the next local midnight (23- or 25-hour days included)
    return fmtLeft(m - n);
  }
  $('twQuests').onclick = () => { track('quests-open'); renderQuests(); openAtTop('questOverlay', 'questClose'); };
  $('questClose').onclick = () => { $('questOverlay').hidden = true; };

  /* ---------- play a friend (v1.2.0) ----------
     Turn-based games by link, like Words With Friends. Every move goes through the "friend" Edge Function, which
     replays the game with these same rules before saving it. No clock: you move when you have time. A challenge link
     lasts 7 days; a game with no move for 14 days goes to the player who was waiting. Not rated. While it's the
     other player's turn the page checks for their move every 20 seconds, and again whenever you come back to it. */
  const FRIEND_SEEN = 'spellbound.friendGames';           // this browser has friend games (only then do we ask the server)
  let friendList = null, friendBusy = false, friendShareMsg = null;
  const fcall = (action, extra) => window.SBLadder.friendCall(Object.assign({ action, p_player_id: profile.player_id, p_secret: profile.secret }, extra || {}));
  const named = () => ({ p_handle: profile.handle, p_start_rating: profile.start || 800 });
  const oppOf = (g) => (g.my_color === 'w' ? g.black : g.white) || 'your friend';
  const friendLink = (code) => `${location.origin}${location.pathname}?g=${code}`;
  const ago = (iso) => {
    if (!iso) return '';
    const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  const friendErr = (r) => (r.transient ? "Couldn't reach the server. Check your connection and try again."
    : /name is taken/i.test(r.error) ? NAME_TAKEN
    : /belongs to another browser|not yours/i.test(r.error) ? NEW_DEVICE
    : r.error.charAt(0).toUpperCase() + r.error.slice(1) + '.');

  async function needName(from) {
    if (profile.handle) return true;
    return askName({ title: from ? `Your name for ${from}` : 'Your name for your friend',
      text: `So ${from || 'your friend'} knows who's playing. 3–16 letters, numbers or _. No sign-up.` });
  }

  // v1.2.1: opening a friend game from the list asks before dropping a game or puzzle in progress, as New game does
  async function leaveCurrentOk() {
    if (friend || watching) return true;
    if (puzzle) return leavePuzzleOk();
    if (['player', 'engine', 'animating', 'intro'].includes(phase) && game.sanHistory.length > 1) {
      if (!(await confirmBox('Abandon this game?', rated() && profile.handle ? 'It counts as a loss on the leaderboard.' : 'It counts as a resignation.'))) return false;
      gameToken++;
      await endGame(playerColor === 'w' ? '0-1' : '1-0', 'resign');
    }
    return true;
  }

  /* the board */
  async function openFriendGame(g) {
    endPuzzle();
    if (reviewState) endReview(false);
    reportToken++; $('reportOverlay').hidden = true; $('friendOverlay').hidden = true;
    gameToken++;
    const token = gameToken;
    $('resultOverlay').hidden = true; $('promo').hidden = true; $('hintPanel').hidden = true;
    R.setThinking('w', false); R.setThinking('b', false); R.showArrow(-1); hideBanner();
    watching = false; $('watchBtn').textContent = '▶ Watch';
    const opp = oppOf(g);
    friend = { id: g.id, code: g.code, opp, ply: 0, status: g.status, drawOffer: g.draw_offer, askedDraw: false, server: null, sending: false, lastPoll: Date.now(),
      canRematch: !!(g.white && g.black) && opp !== 'a player who left' };
    mode = 'friend'; clock = null; showClocks(false); unrated = false; savedThisGame = true; gameGid = newGid();
    playerColor = g.my_color || 'w'; gameOver = null; selected = null; lastMove = null; gameStart = Date.now(); phase = 'idle';
    game = new Game();
    const moves = g.moves || [];
    const lastBy = moves.length % 2 === 1 ? 'w' : 'b';               // who played the last move
    const replayLast = moves.length > 0 && lastBy !== playerColor;   // show the friend's latest move happen
    const upto = replayLast ? moves.length - 1 : moves.length;
    for (let i = 0; i < upto; i++) {
      const p = game.move(fromUci(moves[i]));
      if (!p) { toast("This game couldn't be loaded."); friend = null; newGame(); return; }
      lastMove = { from: p.from, to: p.to };
    }
    friend.ply = upto;
    $('friendDot').hidden = !(friendList || []).some((x) => x.my_turn && x.id !== g.id);
    R.setOrientation(playerColor, game.board);
    syncBoard(); updateMode();
    if (replayLast) {
      phase = 'animating'; updateButtons();
      setStatus(`${opp}'s move…`);
      await wait(700);
      if (token !== gameToken) return;
      await friendApply(g, token);
    } else friendSettle(g);
  }

  // Plays the friend's new moves on the board, one by one, then shows where the game stands.
  async function friendApply(g, token) {
    while (friend && token === gameToken && friend.ply < (g.moves || []).length && phase !== 'over') {
      const u = g.moves[friend.ply];
      friend.ply += 1;
      phase = 'engine';
      if (!(await playMove(fromUci(u)))) { friendReload(); return; }
    }
    if (friend && token === gameToken) friendSettle(g);
  }

  function friendSettle(g) {
    if (!friend || phase === 'over') return;
    friend.endedLive = friend.status === 'active' && g.status === 'over';
    friend.status = g.status;
    if (g.draw_offer !== 'theirs') friend.askedDraw = false;
    friend.drawOffer = g.draw_offer;
    if (g.status === 'over') {
      if (!g.result) {                                    // a challenge nobody accepted
        toast(g.termination === 'expired' ? (g.white && g.black ? 'That game expired: no moves were played in 14 days.' : 'That challenge expired before anyone accepted it.') : 'That challenge was cancelled.', 4000);
        newGame(); return;
      }
      endGame(g.result, g.termination);
      return;
    }
    if (g.status === 'waiting') { phase = 'engine'; setStatus('Waiting for your friend to accept the challenge'); updateButtons(); return; }
    if (game.turn === playerColor) {
      phase = 'player';
      const last = game.moveHistory.length ? game.sanHistory[game.sanHistory.length - 1] : null;
      setStatus(game.inCheck() ? 'Check! Your move' : `${last ? friend.opp + ' played ' + last + ' · ' : ''}Your move`, game.inCheck());
      refreshMarks();
      if (g.draw_offer === 'theirs') friendDrawAsk();
    } else {
      phase = 'engine';
      setStatus(`Waiting for ${friend.opp}${g.draw_offer === 'mine' ? ' · you offered a draw' : ''}`);
    }
    updateButtons();
  }
  // v1.2.1: after your move, one tap tells your friend (there are no notifications yet)
  function friendNudgeRow() {
    const show = !!friend && friend.status === 'active' && phase === 'engine';
    $('friendRow').hidden = !show;
    if (show) $('friendNudgeBtn').textContent = `📣 Tell ${friend.opp} it's their move`;
  }
  $('friendNudgeBtn').onclick = () => {
    if (!friend) return;
    track('friend-nudge');
    friendShare(friend.code, `Your move in our Spellbound Chess game, ${friend.opp}!`, `Tell ${friend.opp}:`);
  };

  async function friendSendMove(played, token) {
    phase = 'engine'; updateButtons(); setStatus('Sending your move…');
    const f = friend, uci = toUci(played), ply = f.ply;
    f.sending = true;                                   // v1.2.1: no checks for their move while ours is on its way
    let r;
    try {
      for (let i = 0; i < 3; i++) {
        r = await fcall('move', { game_id: f.id, ply, uci });
        if (!r.error || !r.transient || token !== gameToken) break;
        await wait(1500 * (i + 1));
      }
      // v1.2.1: saved, but the answer got lost (weak signal, double tap): the game shows our move, so it counts
      if (r.error && /moved on/.test(r.error)) {
        const g = await fcall('get', { game_id: f.id });
        if (!g.error && (g.moves || [])[ply] === uci) r = g;
      }
    } finally { f.sending = false; }
    if (token !== gameToken || !friend) return false;
    if (r.error) {
      toast(r.transient ? "Your move couldn't be sent. Check your connection, then play it again." : `That move wasn't saved: ${r.error}.`, 5000);
      friendReload();
      return false;
    }
    if (friend.ply === 0) track('friend-move');
    friend.ply = r.ply; friend.server = r;
    award(0, 'friend move');                            // v1.3.0: a move in a friend game keeps your streak
    return true;
  }

  async function friendReload() {
    if (!friend) return;
    const r = await fcall('get', { game_id: friend.id });
    if (r.error) { toast(friendErr(r)); return; }
    openFriendGame(r);
  }

  async function friendPoll(force) {
    if (!friend || friendBusy || friend.sending || document.hidden || friend.status === 'over') return;
    // v1.5.9: while you wait for your friend, look every 4 s for the first 2 minutes after the last move,
    // then every 15 s up to 10 minutes, then every 30 s. On your own turn, look every minute (resign or draw offer).
    const now = Date.now();
    if (friend.plySeen !== friend.ply) { friend.plySeen = friend.ply; friend.plyAt = now; }
    let gap;
    if (phase === 'player') gap = 60000;
    else if (phase === 'engine') { const w = now - friend.plyAt; gap = w < 120000 ? 4000 : w < 600000 ? 15000 : 30000; }
    else return;
    if (!force && now - (friend.lastPoll || 0) < gap) return;
    friend.lastPoll = now;
    friendBusy = true;
    const token = gameToken, id = friend.id;
    const r = await fcall('get', { game_id: id }).finally(() => { friendBusy = false; });
    if (r.error || !friend || friend.id !== id || token !== gameToken || friend.sending || !['engine', 'player'].includes(phase)) return;
    if ((r.moves || []).length > friend.ply) await friendApply(r, token);
    else if (r.status !== friend.status || r.draw_offer !== friend.drawOffer) friendSettle(r);
  }
  setInterval(() => friendPoll(), 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { friendPoll(true); refreshFriendDot(); renderRewards(); syncRewards(true); } });

  async function friendResign() {
    const waiting = friend.status === 'waiting';
    const ok = await confirmBox(waiting ? 'Cancel this challenge?' : 'Resign?', waiting ? 'The link stops working.' : `${friend.opp} wins the game.`);
    if (!ok || !friend) return;
    const r = await fcall('resign', { game_id: friend.id });
    if (r.error) { toast(friendErr(r)); return; }
    friendSettle(r);
  }

  async function friendDraw() {
    if (friend.status !== 'active') return;
    if (friend.drawOffer === 'theirs') { friend.askedDraw = false; friendDrawAsk(); return; }
    if (friend.drawOffer === 'mine') { toast(`You've offered a draw. ${friend.opp} can accept it on their turn.`); return; }
    if (!(await confirmBox('Offer a draw?', `${friend.opp} can accept, or play on.`))) return;
    const r = await fcall('draw', { game_id: friend.id, draw: 'offer' });
    if (r.error) { toast(friendErr(r)); return; }
    if (r.draw_offer === 'mine') toast('Draw offered.');
    friendSettle(r);
  }

  async function friendDrawAsk() {
    if (!friend || friend.askedDraw) return;
    friend.askedDraw = true;
    const id = friend.id;
    const yes = await confirmBox(`${friend.opp} offers a draw`, 'Accept and the game ends in a draw, or play on.', { yes: 'Accept draw', no: 'Play on' });
    if (!friend || friend.id !== id || friend.status !== 'active') return;
    const r = await fcall('draw', { game_id: id, draw: yes ? 'accept' : 'decline' });
    if (r.error) { toast(friendErr(r)); return; }
    friendSettle(r);
  }

  let rematchBusy = false;
  async function friendRematch() {
    if (!friend || rematchBusy) return;
    rematchBusy = true; $('againBtn').disabled = true;
    const opp = friend.opp, r = await fcall('create', Object.assign({ rematch_of: friend.id }, named()));
    rematchBusy = false; $('againBtn').disabled = false;
    if (r.error) { toast(friendErr(r)); return; }
    track('friend-rematch');
    await openFriendGame(r);
    friendShare(r.code, r.my_color === 'b' ? `Rematch! You're White this time, ${opp}: your move in our Spellbound Chess game.`
      : `Rematch! I'm White this time, ${opp}. Watch for my first move in our Spellbound Chess game.`, 'Rematch started. Let them know:');
  }

  /* the "Play a friend" window: new challenge, share, your games */
  async function openFriends() {
    $('friendOverlay').hidden = false; $('friendError').textContent = '';
    $('friendShare').hidden = true;
    renderFriendList();
    renderInviteBox(); checkInviteNews();
    if (profile.handle && store.get(FRIEND_SEEN, false)) { refreshPeople(); await refreshFriendDot(); }
    else { friendList = friendList || []; renderFriendList(); }
  }
  $('friendBtn').onclick = () => { track('friend-open'); openFriends(); };
  $('friendClose').onclick = () => { $('friendOverlay').hidden = true; };

  $('friendCreate').onclick = async () => {
    $('friendError').textContent = '';
    if (!(await needName())) return;
    const pick = document.querySelector('input[name=fcolor]:checked');
    $('friendCreate').disabled = true;
    const r = await fcall('create', Object.assign({ color: pick ? pick.value : 'r' }, named()));
    $('friendCreate').disabled = false;
    if (r.error) { $('friendOverlay').hidden = false; $('friendError').textContent = friendErr(r); return; }
    store.set(FRIEND_SEEN, true);
    track('friend-challenge');
    friendShare(r.code, `${profile.handle} challenges you to a game of Spellbound Chess! Tap the link to accept. Move whenever you have time.`, 'Send this link to your friend:');
    refreshFriendDot();
  };

  function friendShare(code, msg, label) {
    $('friendOverlay').hidden = false;
    friendShareMsg = { text: msg, url: friendLink(code) };
    $('friendShareLabel').textContent = label;
    $('friendShareText').value = `${msg} ${friendShareMsg.url}`;
    $('friendShareNote').textContent = '';
    $('friendShareBtn').hidden = !navigator.share;
    $('friendShare').hidden = false;
    $('friendError').textContent = '';
    renderFriendList();
    setTimeout(() => $('friendShare').scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 350);   // in view, also in the phone sheet
    ($('friendShareBtn').hidden ? $('friendCopyBtn') : $('friendShareBtn')).focus({ preventScroll: true });
  }
  $('friendShareBtn').onclick = async () => {
    if (!friendShareMsg) return;
    try { await navigator.share({ title: 'Spellbound Chess', text: friendShareMsg.text, url: friendShareMsg.url }); track('friend-share'); $('friendShareNote').textContent = 'Sent!'; }
    catch (e) { if (e && e.name !== 'AbortError') $('friendCopyBtn').click(); }
  };
  $('friendCopyBtn').onclick = async () => {
    const t = $('friendShareText');
    try { await navigator.clipboard.writeText(t.value); $('friendShareNote').textContent = 'Copied. Paste it into a text or chat.'; track('friend-share'); }
    catch (e) { t.focus(); t.select(); $('friendShareNote').textContent = 'Press Ctrl+C (or ⌘C) to copy.'; }
  };

  async function refreshFriendDot() {
    if (!profile.handle || !store.get(FRIEND_SEEN, false) || !window.SBLadder.isLiveConfigured()) return;
    const r = await fcall('list');
    if (!Array.isArray(r)) { if (!$('friendOverlay').hidden && r.error && !friendList) { $('friendList').innerHTML = `<div class="small">${esc(friendErr(r))}</div>`; } return; }
    friendList = r;
    $('friendDot').hidden = !r.some((g) => g.my_turn);
    if (!$('friendOverlay').hidden) renderFriendList();
  }
  setInterval(() => { if (!document.hidden) refreshFriendDot(); }, 120000);

  /* v1.8.1: your friends: one row per person you played (last 30 days), head-to-head score, and one button: play the game
     you have going, or Challenge, which starts a new game at once (a rematch of your last game, colours swapped) */
  function friendPeople(list) {
    const by = new Map();
    for (const g of list || []) {
      if (g.status === 'waiting' || !g.my_color) continue;
      const name = oppOf(g); if (!name || name === 'a player who left') continue;
      const p = by.get(name) || { name, w: 0, d: 0, l: 0, active: null, last: null, at: '' };
      if (g.status === 'active') { if (!p.active || (g.my_turn && !p.active.my_turn)) p.active = g; }
      else if (g.result) {
        const won = (g.result === '1-0' && g.my_color === 'w') || (g.result === '0-1' && g.my_color === 'b');
        if (g.result === '1/2-1/2') p.d++; else if (won) p.w++; else p.l++;
        if (!p.last || (g.ended_at || '') > (p.last.ended_at || '')) p.last = g;
      }
      const t = g.last_move_at || g.ended_at || g.started_at || g.created_at || '';
      if (t > p.at) p.at = t;
      by.set(name, p);
    }
    const rank = (p) => (p.active && p.active.my_turn ? 2 : p.active ? 1 : 0);
    return [...by.values()].filter((p) => p.active || p.last).sort((a, b) => rank(b) - rank(a) || (b.at > a.at ? 1 : b.at < a.at ? -1 : 0));
  }
  let peopleSrv = null, peopleOpen = null;      // v1.8.2: all-time list from the server; which row shows its colour choice
  async function refreshPeople() {
    if (!profile.handle || !window.SBLadder.isLiveConfigured()) return;
    const r = await fcall('people');
    if (Array.isArray(r)) { peopleSrv = r; renderFriendPeople(); }
  }
  function serverPeople() {
    return peopleSrv.map((x) => ({ name: x.handle, w: x.wins, l: x.losses, d: x.draws, active: x.active, ref: x.ref, at: x.last_at || '',
      last: { ended_at: x.last_at } }));
  }
  function renderFriendPeople() {
    const people = peopleSrv ? serverPeople() : friendPeople(friendList).map((p) => Object.assign(p, { ref: p.last && p.last.id, rematch: true }));
    const foot = document.querySelector('#friendPeopleWrap .friend-foot');
    if (foot) foot.textContent = peopleSrv ? 'Scores count all your friend games. Challenge starts a game straight away; no link needed.'
      : 'Scores count friend games from the last 30 days. Challenge starts a game straight away, colours swapped; no link needed.';
    $('friendPeopleWrap').hidden = !people.length;
    $('friendPeople').innerHTML = people.map((p) => {
      const n = (k, one, many) => `<b>${k}</b> ${k === 1 ? one : many}`;
      const score = `<span class="fp-score">You: ${n(p.w, 'win', 'wins')} · ${n(p.l, 'loss', 'losses')}${p.d ? ` · ${n(p.d, 'draw', 'draws')}` : ''}</span>`;
      const status = p.active ? (p.active.my_turn ? 'Your move' : `${esc(p.name)}'s move`) : `last game ${ago(p.last.ended_at)}`;
      const btn = p.active ? `<button class="btn${p.active.my_turn ? ' primary' : ''}" data-act="open" data-id="${p.active.id}">${p.active.my_turn ? 'Play' : 'Open'}</button>`
        : `<button class="btn primary" data-act="challenge" data-id="${p.ref}" aria-expanded="${peopleOpen === p.ref}">Challenge</button>`;
      // with the server's challenge you pick your colour; the 30-day fallback (a rematch) swaps colours
      const pick = !p.active && peopleOpen === p.ref ? `<div class="fp-pick" role="group" aria-label="Your colour against ${esc(p.name)}"><span class="small">You play</span>`
        + (p.rematch ? `<button class="btn primary" data-act="go" data-id="${p.ref}" data-color="r">Start (colours swapped)</button>`
          : ['w:White', 'b:Black', 'r:Random'].map((c) => { const [k, t] = c.split(':'); return `<button class="btn" data-act="go" data-id="${p.ref}" data-color="${k}">${t}</button>`; }).join('')) + '</div>' : '';
      return `<div class="fp-row${p.active && p.active.my_turn ? ' my-turn' : ''}"><span class="fp-who"><span class="fp-name"><b>${esc(p.name)}</b> <span class="small">${status}</span></span>${score}</span><span class="fg-btns">${btn}</span>${pick}</div>`;
    }).join('');
  }
  async function friendChallengeAsk(id, color) { if (await leaveCurrentOk()) friendChallenge(id, color); }
  async function friendChallenge(id, color) {
    if (friendBusy) return;
    friendBusy = true; $('friendError').textContent = '';
    const p = (peopleSrv ? serverPeople() : []).find((x) => x.ref === id), g = (friendList || []).find((x) => x.id === id);
    const opp = p ? p.name : g ? oppOf(g) : 'your friend';
    let r = peopleSrv ? await fcall('challenge', Object.assign({ with_game: id, color }, named())) : { error: 'unknown action' };
    if (r.error && /unknown action/i.test(r.error)) r = await fcall('create', Object.assign({ rematch_of: id }, named()));   // older server
    peopleOpen = null;
    friendBusy = false;
    if (r.error) { $('friendOverlay').hidden = false; $('friendError').textContent = friendErr(r); return; }
    track('friend-challenge-again');
    await openFriendGame(r);
    refreshFriendDot(); refreshPeople();
    friendShare(r.code, r.my_color === 'b' ? `New game, ${opp}! You're White: your move in our Spellbound Chess game.`
      : `New game, ${opp}! I'm White. Watch for my first move in our Spellbound Chess game.`, 'Game started. Let them know:');
  }
  $('friendPeople').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-act]'); if (!b) return;
    if (b.dataset.act === 'challenge') { peopleOpen = peopleOpen === b.dataset.id ? null : b.dataset.id; renderFriendPeople(); return; }
    if (b.dataset.act === 'go') { friendChallengeAsk(b.dataset.id, b.dataset.color); return; }
    const g = (friendList || []).find((x) => x.id === b.dataset.id) || (peopleSrv || []).map((x) => x.active).find((x) => x && x.id === b.dataset.id);
    if (g) friendOpen(g, b);
  });

  function renderFriendList() {
    renderFriendPeople(); if (typeof renderPush === 'function') renderPush();
    const box = $('friendList');
    if (!friendList) { box.innerHTML = '<div class="small">Loading your games…</div>'; return; }
    if (!friendList.length) { box.innerHTML = '<div class="small">No friend games yet. Create a link above and send it to someone.</div>'; return; }
    box.innerHTML = friendList.map((g) => {
      const opp = oppOf(g);
      let line, btns;
      if (g.status === 'waiting') {
        line = `<span class="fg-name"><b>Waiting for a friend</b></span><span class="small">Challenge sent ${ago(g.created_at)}</span>`;
        btns = `<button class="btn" data-act="share" data-id="${g.id}">Share link</button><button class="btn" data-act="cancel" data-id="${g.id}">Cancel</button>`;
      } else if (g.status === 'active') {
        line = `<span class="fg-name">vs <b>${esc(opp)}</b></span><span class="small">${g.my_turn ? 'Your move' : `${esc(opp)}'s move`}${g.draw_offer === 'theirs' ? ' · draw offered' : ''} · ${ago(g.last_move_at || g.created_at)}</span>`;
        btns = g.my_turn ? `<button class="btn primary" data-act="open" data-id="${g.id}">Play</button>`
          : `<button class="btn" data-act="open" data-id="${g.id}">Open</button><button class="btn" data-act="nudge" data-id="${g.id}">Nudge</button>`;
      } else {
        const won = (g.result === '1-0' && g.my_color === 'w') || (g.result === '0-1' && g.my_color === 'b');
        const res = !g.result ? (g.termination === 'cancelled' ? 'Cancelled' : 'Expired, no moves played') : g.result === '1/2-1/2' ? 'Draw' : won ? 'You won' : 'You lost';
        line = `<span class="fg-name">vs <b>${esc(opp)}</b></span><span class="small">${res} ${g.result ? REASONS[g.termination] || '' : ''} · ${ago(g.ended_at)}</span>`;
        btns = g.result ? `<button class="btn" data-act="open" data-id="${g.id}">View</button>` : '';
      }
      return `<div class="fg-row${g.my_turn ? ' my-turn' : ''}"><span class="fg-who">${line}</span><span class="fg-btns">${btns}</span></div>`;
    }).join('');
  }
  $('friendList').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-act]'); if (!b) return;
    const g = (friendList || []).find((x) => x.id === b.dataset.id); if (!g) return;
    const act = b.dataset.act;
    if (act === 'share') friendShare(g.code, `${profile.handle} challenges you to a game of Spellbound Chess! Tap the link to accept. Move whenever you have time.`, 'Send this link to your friend:');
    else if (act === 'nudge') { track('friend-nudge'); friendShare(g.code, `Your move in our Spellbound Chess game, ${oppOf(g)}!`, `Nudge ${oppOf(g)}:`); }
    else if (act === 'cancel') {
      if (!(await confirmBox('Cancel this challenge?', 'The link stops working.'))) return;
      const r = await fcall('resign', { game_id: g.id });
      if (r.error) { $('friendError').textContent = friendErr(r); return; }
      if (friend && friend.id === g.id) newGame();
      refreshFriendDot();
    } else if (act === 'open') friendOpen(g, b);
  });
  async function friendOpen(g, b) {
    if (!(friend && friend.id === g.id) && !(await leaveCurrentOk())) return;
    b.disabled = true;
    const r = await fcall('get', { game_id: g.id });
    b.disabled = false;
    if (r.error) { $('friendError').textContent = friendErr(r); return; }
    openFriendGame(r);
  }

  /* opening a challenge link: ?g=CODE */
  async function handleFriendLink() {
    const m = /[?&]g=([A-Za-z0-9]{8})\b/.exec(location.search);
    if (!m) return;
    const code = m[1];
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    if (!window.SBLadder.isLiveConfigured()) return;
    if (profile.handle) {                                            // one of my own games? open it (v1.13.1: even on a phone
                                                                     // that never opened Friends, e.g. a new app install)
      const r = await fcall('list');
      const mine = Array.isArray(r) && r.find((g) => g.code === code);
      if (mine) {
        if (mine.status === 'waiting') { friendShare(code, `${profile.handle} challenges you to a game of Spellbound Chess! Tap the link to accept. Move whenever you have time.`, "Nobody has accepted yet. Send the link again:"); return; }
        const full = await fcall('get', { game_id: mine.id });
        if (!full.error) openFriendGame(full);
        return;
      }
    }
    const p = await window.SBLadder.friendCall({ action: 'peek', code });
    if (p.error) { toast(friendErr(p), 5000); return; }
    if (p.status !== 'waiting') { toast(p.termination === 'expired' ? 'That challenge expired. Ask your friend for a new link.' : p.status === 'active' ? 'That game already has two players.' : 'That challenge is no longer open.', 5000); return; }
    const from = p.from || 'A friend', side = p.their_color === 'w' ? 'Black' : 'White';
    const yes = await confirmBox(`${from} challenges you`, `You'd play ${side}. Moves are saved, so you can each play whenever you have time. Friend games aren't rated.`, { yes: 'Accept', no: 'Not now' });
    if (!yes) return;
    if (!profile.handle && !store.get(INVITE_BY, null)) store.set(INVITE_BY, { game: code, at: Date.now() });   // v1.9.0
    if (!(await needName(from))) return;
    const r = await fcall('join', Object.assign({ code }, named()));
    if (r.error) { toast(friendErr(r), 5000); return; }
    store.set(FRIEND_SEEN, true);
    track('friend-join');
    claimInvite();
    openFriendGame(r);
    refreshFriendDot();
  }

  /* ---------- v1.9.0 invites and sharing ----------
     Your invite link is the game's address with ?i=CODE. A new player who arrives through it (or through a friend's
     challenge link), picks a name and finishes a first game earns you both runes; the server checks all of it. */
  const INVITE_BY = 'spellbound.invitedBy', INVITE_CODE = 'spellbound.inviteCode';
  const siteLink = () => `${location.origin}${location.pathname}`;
  let invitesOff = false;                               // an older database without invites: hide it all
  async function myInviteCode() {
    if (!profile.handle || invitesOff || !window.SBLadder.isLiveConfigured()) return null;
    const c = store.get(INVITE_CODE, null);
    if (c && c.pid === profile.player_id && c.code) return c.code;
    const r = await window.SBLadder.inviteCode(profile);
    if (r && r.code) { store.set(INVITE_CODE, { pid: profile.player_id, code: r.code }); return r.code; }
    if (r && r.missing) invitesOff = true;
    return null;
  }
  async function inviteLink() { const c = await myInviteCode(); return c ? `${siteLink()}?i=${c}` : siteLink(); }
  async function shareOut(text, url, what) {
    track('share-' + what);
    try { if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ text: `${text}\n${url}` }); return; } }
    catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Copied. Paste it anywhere.', 3000); }
    catch (e) { toast('Could not copy here. Your link: ' + url, 8000); }
  }
  // arriving with ?i=CODE: remember it (a week) and say who invited you
  async function handleInviteLink() {
    const m = /[?&]i=([A-Za-z0-9]{8})\b/.exec(location.search);
    if (!m) return;
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    if (!window.SBLadder.isLiveConfigured()) return;
    if (!profile.handle) store.set(INVITE_BY, { code: m[1], at: Date.now() });
    const p = await window.SBLadder.invitePeek(m[1]);
    if (p && p.handle && !profile.handle) {
      track('invite-arrive');
      const line = `🎁 ${p.handle} invited you. Pick a name and finish a game: you both get ${p.runes} runes.`;
      const wc = document.querySelector('#welcomeCard .wc-small');
      if (wc && !window.SBPhone) { const d = document.createElement('div'); d.className = 'wc-invite'; d.textContent = line; wc.before(d); } else toast(line, 7000);
    } else if (p && p.handle && profile.handle && p.handle !== profile.handle) toast(`Invites are for new players. You can still challenge ${p.handle} from Friends.`, 5000);
  }
  async function claimInvite() {
    const by = store.get(INVITE_BY, null);
    if (!by || !profile.handle || invitesOff) return;
    if (!by.at || Date.now() - by.at > 7 * 864e5) { store.set(INVITE_BY, null); return; }
    const r = await window.SBLadder.inviteClaim(profile, by);
    if (r && r.error) { if (r.missing) { invitesOff = true; store.set(INVITE_BY, null); } return; }   // offline: try next time
    store.set(INVITE_BY, null);
    if (r && r.status === 'ok') { track('invite-claimed'); toast(`Welcome! Finish your first game and you and ${r.inviter} both get ${r.runes} runes.`, 6000); }
  }
  // rewards earned through invites: announce each once, and fetch the new balance
  let inviteState = null;
  async function checkInviteNews() {
    if (!profile.handle || invitesOff || !window.SBLadder.isLiveConfigured()) return null;
    const r = await window.SBLadder.inviteStatus(profile);
    if (!r || r.error) { if (r && r.missing) invitesOff = true; return null; }
    inviteState = r;
    const news = Array.isArray(r.news) ? r.news : [];
    if (news.length) {
      const n = news[0];
      toast(n.as === 'inviter' ? (n.runes > 0 ? `🎁 ${n.handle} finished their first game. You both got ${n.runes} runes!` : `🎁 ${n.handle} finished their first game. (You've reached this month's invite rewards.)`)
        : `🎁 Your first game is done: you and ${n.handle || 'your friend'} both got ${n.runes} runes!`, 6000);
      syncRewards(true, true);
    }
    renderInviteBox();
    return r;
  }
  function renderInviteBox() {
    const box = $('inviteBox'); if (!box) return;
    box.hidden = invitesOff || !window.SBLadder.isLiveConfigured();
    if (box.hidden) return;
    const s = inviteState;
    if (s && s.runes) $('inviteRunes').textContent = s.runes;
    const inv = s && Array.isArray(s.invited) ? s.invited : [];
    const got = inv.filter((x) => x.rewarded).length;
    $('inviteNote').textContent = !profile.handle ? 'Pick a name first; it takes a second.'
      : inv.length ? `${inv.length} joined · ${got} played a first game${s.left_this_month === 0 ? ' · monthly limit reached' : ''}` : 'Up to 10 rewards a month.';
  }
  $('inviteShareBtn').onclick = async () => {
    if (!profile.handle && !(await askName())) return;
    const url = await inviteLink();
    if (!/\?i=/.test(url)) { toast('Could not make your invite link right now. Try again in a moment.', 4000); return; }
    shareOut(`I'm playing Spellbound Chess, chess with spells and 3D armies. Pick a name, finish a game, and we both get runes:`, url, 'invite');
  };

  /* ---------- v1.11.0 feels like an app: offline, home screen, connection notes ----------
     sw.js keeps the game's files on the phone (not in an embed such as Tableau, and only on https or this computer). */
  const inEmbed = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
  const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  if (standalone()) { document.documentElement.classList.add('standalone'); track('launch-homescreen'); }
  const nativeApp = !!(window.SBNative && window.SBNative.app);          // the Android/iPhone app: files are already on the phone
  if ('serviceWorker' in navigator && !inEmbed && !nativeApp && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    const v = (window.SB_CONFIG && window.SB_CONFIG.appVersion) || '0';
    navigator.serviceWorker.register('sw.js?v=' + encodeURIComponent(v)).then(() => navigator.serviceWorker.ready).then((reg) => {
      // what this page loaded before the helper ran: save it for offline use (and the level 1-3 engine with its rules)
      const here = location.origin + location.pathname.replace(/[^/]*$/, '');
      const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.startsWith(location.origin) && !/[?&]check=/.test(u));
      urls.push(location.origin + location.pathname, here + 'engine.worker.js?v=1.5.8', here + 'rules.js?v=1.5.8', here + 'engine.js?v=1.5.8',
        here + 'manifest.webmanifest', here + 'icon-192.png', here + 'apple-touch-icon.png');
      if (reg.active) reg.active.postMessage({ type: 'warm', urls: [...new Set(urls)] });
    }).catch(() => { /* offline support is optional */ });
  }
  window.addEventListener('offline', () => toast("You're offline. Casual games against levels 1–3 still work; rated games, friends and the leaderboard come back with the connection.", 6000));
  window.addEventListener('online', () => { toast('Back online.', 2500); try { syncRewards(); } catch (e) { /* ignore */ } });

  // the home-screen tip: after your third finished game, on a phone, not already installed; "Not now" waits two weeks
  const INSTALL_TIP = 'spellbound.installTip', GAMES_DONE = 'spellbound.gamesDone';
  let installEvent = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
  window.addEventListener('appinstalled', () => { track('installed'); $('installBar').hidden = true; store.set(INSTALL_TIP, { done: true }); });
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function maybeInstallTip() {
    if (inEmbed || standalone() || nativeApp || !(window.matchMedia && window.matchMedia('(pointer: coarse)').matches)) return;
    const t = store.get(INSTALL_TIP, {}) || {};
    if (t.done || (t.later && Date.now() - t.later < 14 * 864e5)) return;
    if ((store.get(GAMES_DONE, 0) || 0) < 3) return;
    if (!installEvent && !isIOS) return;                   // nothing we can offer on this browser
    $('installHow').textContent = installEvent ? 'Full screen, its own icon, and it works offline.'
      : 'Tap the Share button, then “Add to Home Screen”. Full screen, its own icon, and it works offline.';
    $('installBtn').hidden = !installEvent;
    $('installBar').hidden = false; track('install-tip');
  }
  $('installBtn').onclick = async () => {
    if (!installEvent) return;
    installEvent.prompt();
    const r = await installEvent.userChoice.catch(() => null);
    installEvent = null; $('installBar').hidden = true;
    store.set(INSTALL_TIP, r && r.outcome === 'accepted' ? { done: true } : { later: Date.now() });
  };
  $('installLater').onclick = () => { $('installBar').hidden = true; store.set(INSTALL_TIP, { later: Date.now() }); };
  // count finished games; offer the tip once the result card is closed
  new MutationObserver(() => {
    if ($('resultOverlay').hidden) { if (gameOver && !watching) setTimeout(maybeInstallTip, 1200); }
    else if (gameOver && !watching && !gameOver.counted) { gameOver.counted = true; store.set(GAMES_DONE, (store.get(GAMES_DONE, 0) || 0) + 1); }
  }).observe($('resultOverlay'), { attributes: true, attributeFilter: ['hidden'] });

  /* ---------- v1.12.0 notifications ----------
     This phone subscribes to Web Push (with the game's public key) and tells the server, tied to this player. The
     server decides what to send: your move in a friend game (if you've been away a few minutes), challenges, game over,
     and one 6 pm reminder when a streak of 2+ days is at risk. iPhones need the game on the Home Screen first. */
  const PUSH = 'spellbound.push';
  const pushKey = (window.SB_CONFIG && window.SB_CONFIG.vapidPublicKey) || '';
  // v1.13.0: in the Android/iPhone app, notifications come through Firebase (native.js), not the browser
  const appPush = () => (window.SBNative && window.SBNative.app && window.SBNative.push) || null;
  const pushCan = () => window.SBLadder.isLiveConfigured() && (appPush() ? true
    : !inEmbed && !!pushKey && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);
  const pushNeedsHome = () => !appPush() && isIOS && !standalone();   // iPhone/iPad website: notifications only from the Home Screen app
  const keyBytes = (b) => { const s = atob(b.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b.length + 3) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
  function pushState() {
    const st = store.get(PUSH, null);
    const ap = appPush();
    const perm = ap ? ap.permission : ('Notification' in window ? Notification.permission : 'default');
    return { can: pushCan() && !pushNeedsHome(), needsHome: pushNeedsHome(), denied: perm === 'denied',
      on: !!(st && st.on && st.pid === profile.player_id && perm === 'granted'),
      prefs: (st && st.prefs) || { move: true, daily: true } };
  }
  async function pushOn(prefs) {
    if (!pushCan() || pushNeedsHome()) return { error: 'unsupported' };
    // v1.13.3: notifications belong to a player on the server (the streak reminder reads the day streak saved there,
    // and friend games know players by name), and the server keeps a player only with a name. So the name is asked
    // for first, saying why; Cancel leaves notifications off and says so.
    if (!profile.handle && !(await askName({ title: 'Pick a name for notifications',
      text: 'Notifications are linked to a player name: it is how the game knows whose friend games and streak to remind you about. 3–16 letters, numbers or _. Other players see it in friend games, and on the leaderboards if you play Rated games or the daily puzzle.' }))) {
      toast('Notifications stay off until you pick a name.', 4000);
      return { error: 'name' };
    }
    const ap = appPush();
    if (ap) {                                                          // the app: ask Android/iOS, then register with Firebase
      const perm = await ap.request();
      if (perm !== 'granted') { track('push-declined'); renderPush(); return { error: perm }; }
      try {
        const token = await ap.token(), p = prefs || pushState().prefs;
        const r = await window.SBLadder.pushSubscribeApp(profile, token, window.SBNative.platform, p);
        if (r && r.error) { toast("Couldn't turn on notifications right now. Try again in a moment.", 4000); return r; }
        store.set(PUSH, { on: true, pid: profile.player_id, endpoint: 'fcm:' + token, prefs: p });
        track('push-on-app'); renderPush();
        return { ok: true };
      } catch (e) { toast("Couldn't turn on notifications right now. Try again in a moment.", 4000); return { error: String(e) }; }
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { track('push-declined'); renderPush(); return { error: perm }; }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) });
      const p = prefs || pushState().prefs;
      const r = await window.SBLadder.pushSubscribe(profile, sub.toJSON(), p);
      if (r && r.error) { toast("Couldn't turn on notifications right now. Try again in a moment.", 4000); return r; }
      store.set(PUSH, { on: true, pid: profile.player_id, endpoint: sub.endpoint, prefs: p });
      track('push-on'); renderPush();
      return { ok: true };
    } catch (e) { toast("This browser couldn't turn on notifications.", 4000); return { error: String(e) }; }
  }
  async function pushOff() {
    const st = store.get(PUSH, null);
    if (appPush()) await appPush().off();
    else { try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) { /* ignore */ } }
    if (st && st.endpoint) window.SBLadder.pushUnsubscribe(profile, st.endpoint);
    store.set(PUSH, { on: false, dismissed: true }); track('push-off'); renderPush();
  }
  async function pushPref(k, v) { const p = Object.assign({}, pushState().prefs, { [k]: !!v }); return pushOn(p); }
  // keep the server's copy current (a phone's address can change; a different player may now use this browser)
  setTimeout(async () => {
    const st = store.get(PUSH, null);
    if (!st || !st.on || !pushCan() || !profile.handle) return;
    const ap = appPush();
    if (ap) {                                                          // the app: Firebase may hand out a new address
      try { if ((await ap.check()) !== 'granted') return renderPush(); const token = await ap.token();
        if ('fcm:' + token !== st.endpoint || st.pid !== profile.player_id) await pushOn(st.prefs); } catch (e) { /* try next time */ }
      return;
    }
    if (Notification.permission !== 'granted') return;
    try {
      const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
      if (!sub || sub.endpoint !== st.endpoint || st.pid !== profile.player_id) await pushOn(st.prefs);
    } catch (e) { /* try next time */ }
  }, 6000);
  // the ask in Friends: once you have a friend game, while notifications are off and not refused
  function renderPush() {
    const a = $('pushAsk'); if (!a) return;
    const s = pushState(), st = store.get(PUSH, null);
    a.hidden = !(s.can && !s.on && !s.denied && profile.handle && friendList && friendList.length && !(st && st.dismissed));
    if (window.SBPhoneSettings) window.SBPhoneSettings();
  }
  $('pushAskBtn').onclick = () => pushOn();
  $('pushAskNo').onclick = () => { store.set(PUSH, Object.assign({}, store.get(PUSH, {}) || {}, { dismissed: true })); track('push-not-now'); renderPush(); };
  window.SBPush = { state: pushState, on: pushOn, off: pushOff, pref: pushPref, hasName: () => !!profile.handle };
  // a notification's link: ?open=puzzle opens today's puzzle
  if (/[?&]open=puzzle\b/.test(location.search)) {
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    setTimeout(() => { track('push-open-puzzle'); if (welcomeOn) endWelcome(); $('puzzleBtn').click(); }, 1500);
  }
  // v1.13.1: the app opens a tapped notification's link in place (no page reload): ?g=CODE or ?open=puzzle
  window.SBOpenLink = (url) => {
    let u; try { u = new URL(url, location.href); } catch (e) { return false; }
    if (u.origin !== location.origin) return false;
    if (/[?&]g=[A-Za-z0-9]{8}\b/.test(u.search)) {
      try { history.replaceState(null, '', u.pathname + u.search); } catch (e) { /* ignore */ }
      if (welcomeOn) endWelcome();
      track('push-open-game'); handleFriendLink(); return true;
    }
    if (/[?&]open=puzzle\b/.test(u.search)) { track('push-open-puzzle'); if (welcomeOn) endWelcome(); $('puzzleBtn').click(); return true; }
    return false;
  };
  if (window.SBNative && window.SBNative.pendingLink) { const l = window.SBNative.pendingLink; window.SBNative.pendingLink = null; setTimeout(() => window.SBOpenLink(l), 1200); }

  /* Test hook: start from a given position (used for automated checks; doesn't affect normal play). */
  // v1.7: the phone layout loads after the game is set up (only with ?phone=1 on a phone; see the flag above)
  if (window.SBPhone) { const ps = document.createElement('script'); ps.src = 'phone.js?v=' + encodeURIComponent((window.SB_CONFIG && window.SB_CONFIG.appVersion) || ''); document.body.appendChild(ps); }
  /* v1.7: what the phone layout needs to know, read-only (phone.js asks a few times a second) */
  window.SBState = () => ({ phase, moves: game.sanHistory.length, over: !!gameOver, result: gameOver ? gameOver.res : null,
    mode, rated: rated(), friend: !!friend, puzzle: !!puzzle || !!lesson, lesson: !!lesson, watching, review: !!reviewState, level, welcome: welcomeOn,
    resultOpen: !$('resultOverlay').hidden, nextStep: !$('nextStep').hidden ? $('nextStepBtn').textContent : '',
    again: $('againBtn').hidden ? '' : $('againBtn').textContent });
  window.SBHurry = () => { if (R && R.hurry) R.hurry(); };
  window.__spellbound = {
    setClock(ms) { if (clock) { clock.w = ms; clock.b = ms; } },
    loadFen(fen, color, pad) {
      gameToken++; $('resultOverlay').hidden = true; friend = null;
      game = new Game(fen); playerColor = color || game.turn; lastMove = null; gameOver = null; savedThisGame = false; gameGid = newGid();
      if (pad) for (let i = 0; i < pad; i++) game.sanHistory.push('…');   // tests: pretend the game is already this many plies old
      level = Number($('level').value);
      R.setOrientation(playerColor, game.board); syncBoard();
      if (game.turn === playerColor) { phase = 'player'; setStatus('Your move'); } else engineTurn();
    },
  };

  /* ---------- start ---------- */
  applySound();

  /* ---------- new version check ----------
     Visitors often leave the game open for hours. Every 10 minutes (and when the tab comes back into view) the page
     asks the site which version is live. If it's newer, a bar offers a reload, but only between games, never mid-move. */
  const myVersion = (window.SB_CONFIG && window.SB_CONFIG.appVersion) || '';
  let newerVersion = null, updateDismissed = false, lastCheck = 0;
  const midGame = () => (puzzle && !puzzle.over) || (!watching && !friend && ['player', 'engine', 'animating', 'intro'].includes(phase) && game.sanHistory.length > 0);
  function offerUpdate() {
    if (!newerVersion || updateDismissed || midGame()) return;
    $('updateBar').hidden = false;
  }
  async function checkVersion() {
    if (!myVersion || Date.now() - lastCheck < 60000) return;
    lastCheck = Date.now();
    try {
      const txt = await fetch(`config.js?check=${Date.now()}`, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : ''));
      const live = (/appVersion:\s*'([^']+)'/.exec(txt) || [])[1];
      if (live && live !== myVersion) { newerVersion = live; offerUpdate(); }
    } catch (e) { /* offline: try again later */ }
  }
  $('updateBtn').onclick = () => location.reload();
  $('updateLater').onclick = () => { updateDismissed = true; $('updateBar').hidden = true; };
  setTimeout(checkVersion, 30000);
  setInterval(checkVersion, 10 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
  if (!R.is3D && flatWhy) setTimeout(() => toast(`Showing the flat board: ${flatWhy}.`, 7000), 1200); // says why, so it can be fixed
  const newVisitor = !settings.seenHelp && !profile.handle && !(store.get('spellbound.games.v1', []) || []).length;
  if (window.SBPolish && newVisitor && !/[?&]g=/.test(location.search)) showWelcome();   // polish: a calm first screen
  else if (!settings.seenHelp && !/[?&]g=/.test(location.search)) showHelp(false);   // v1.2.1: a challenge link goes straight to the challenge
  refreshLadder().then(() => flushPending(false));
  renderRewards();
  syncRewards(true);
  newGame();
  handleFriendLink();
  handleInviteLink().then(() => claimInvite());
  setTimeout(() => checkInviteNews(), 4000);
  refreshFriendDot();
})();
