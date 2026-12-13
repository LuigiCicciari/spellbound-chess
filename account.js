/* Spellbound Chess — accounts layer (v1.5.0): credential storage, sign-in, diagnostics, guarded storage, parking.
   Nothing here runs a chess rule or changes gameplay. Everything is optional: guests never touch the sign-in parts.

   SBVault  — where credentials live. Web: this browser's storage. The Capacitor app will swap in the phone's secure
              storage (Keychain / Keystore) behind the same get/set/remove.
   SBAuth   — sign-in with an emailed 6-digit code, through Supabase Auth's HTTP API (no third-party script).
              Provider sign-in (Google, Apple) has a slot here and is not offered in v1.5.0.
   SBDiag   — one diagnostic row per account step: operation, outcome, error category, version, platform, time taken.
              Never a code, secret, key, token, email or player id.
   SBStore  — the game's storage, with a guard: per-player items can't be written by a tab whose profile is out of date.
   SBSwitch — parking and switching profiles on this device: lock, switch record, snapshot, read-back, generation. */
(function (root) {
  'use strict';
  const LS = (() => { try { return root.localStorage; } catch (e) { return null; } })();
  const raw = {
    get(k) { try { return LS ? LS.getItem(k) : null; } catch (e) { return null; } },
    set(k, v) { try { if (LS) LS.setItem(k, v); return true; } catch (e) { return false; } },
    del(k) { try { if (LS) LS.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const parse = (v, d) => { if (v === null || v === undefined || v === '') return d; try { return JSON.parse(v); } catch (e) { return d; } };

  /* ---------- per-player items: everything that belongs to one player and travels with a parked profile ---------- */
  const PLAYER_KEYS = ['spellbound.profile', 'spellbound.rewards', 'spellbound.rewardsPending', 'spellbound.rewardsInflight',
    'spellbound.rewardsBuying', 'spellbound.pendingGames', 'spellbound.pending', 'spellbound.puzzles', 'spellbound.puzzleRun',
    'spellbound.friendGames', 'spellbound.games.v1', 'spellbound.report', 'spellbound.noticesSeen'];
  // (spellbound.link — a sign-in step in progress — belongs to this device, not to a player, so it is never parked)
  const GEN = 'spellbound.gen', PARKED = 'spellbound.parked', JOURNAL = 'spellbound.switch';

  /* ---------- ownership: which player the per-player items belong to ----------
     A v1.5.0 tab writes through SBStore, which records a fingerprint of every per-player item and keeps a backup of the
     small, critical ones. An older tab (v1.4.1) still open from before a profile switch writes without either. On read,
     an item whose fingerprint doesn't match is never used for the active player: it goes to its own player's parked
     copy when it says whose it is, otherwise to a kept-aside list, and the active player's backup is put back. */
  const OWNER = 'spellbound.owner', QUARANTINE = 'spellbound.keptAside';
  const SHADOW_KEYS = ['spellbound.profile', 'spellbound.pendingGames', 'spellbound.pending', 'spellbound.rewardsPending',
    'spellbound.rewardsInflight', 'spellbound.rewardsBuying'];
  const WATCH_MS = 30 * 86400000;                      // after a switch, older tabs are watched for 30 days
  function fp(str) {                                   // FNV-1a, not for security: only "is this exactly what we wrote?"
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16) + ':' + str.length;
  }
  const pidOfProfile = (str) => { const p = parse(str, null); return p && p.player_id ? String(p.player_id) : null; };
  // whose is this value, when the value itself says so
  function selfId(k, str) {
    const v = parse(str, null); if (!v || typeof v !== 'object') return null;
    if (k === 'spellbound.profile') return v.player_id || null;
    if (k === 'spellbound.rewards') return v.syncedFor || null;
    if (k === 'spellbound.rewardsInflight' || k === 'spellbound.rewardsBuying') return v.pid || null;
    if (k === 'spellbound.pendingGames') {
      const ids = [...new Set(Object.values(v).map((r) => r && r.player_id).filter(Boolean))];
      return ids.length === 1 ? ids[0] : null;
    }
    return null;
  }
  function ownerGet() { return parse(raw.get(OWNER), null); }
  // a failed write of the index removes it, so the next read trusts storage again rather than misjudging it
  function ownerPut(o) { if (raw.set(OWNER, JSON.stringify(o))) return true; raw.del(OWNER); return false; }
  function ownerFrom(pid, items, switchedAt) {
    const o = { pid: pid || null, switchedAt: switchedAt || null, sig: {}, shadow: {} };
    PLAYER_KEYS.forEach((k) => { const v = items[k]; if (v === undefined || v === null) return; o.sig[k] = fp(v); if (SHADOW_KEYS.includes(k)) o.shadow[k] = v; });
    return o;
  }
  function currentItems() { const it = {}; PLAYER_KEYS.forEach((k) => { const v = raw.get(k); if (v !== null) it[k] = v; }); return it; }
  function stamp(k, str) {
    const o = ownerGet(); if (!o) return;               // no index yet: the first read builds it
    if (str === null) { delete o.sig[k]; delete o.shadow[k]; }
    else { o.sig[k] = fp(str); if (SHADOW_KEYS.includes(k)) o.shadow[k] = str; }
    if (k === 'spellbound.profile') o.pid = str === null ? null : pidOfProfile(str);
    ownerPut(o);
  }
  let foreignSeen = 0;
  function keepAside(k, str, guess) {
    if (str === null || str === 'null' || str === '{}' || str === '[]') return;
    const all = parse(raw.get(PARKED), {}) || {};
    if (guess && all[guess] && all[guess].items) {      // it belongs to a parked player: give it back to that player
      const it = all[guess].items;
      if (k === 'spellbound.pendingGames') it[k] = JSON.stringify(Object.assign(parse(it[k], {}) || {}, parse(str, {}) || {}));
      else it[k] = str;
      if (raw.set(PARKED, JSON.stringify(all))) return;
    }
    const q = parse(raw.get(QUARANTINE), []) || [];
    q.push({ key: k, value: str, player: guess || null, at: Date.now() });
    while (q.length > 20) q.shift();
    raw.set(QUARANTINE, JSON.stringify(q));
  }
  // the value to use for a per-player item; repairs it if an older tab wrote over it
  function verified(k) {
    const str = raw.get(k);
    let o = ownerGet();
    if (!o) { const it = currentItems(); ownerPut(ownerFrom(pidOfProfile(it['spellbound.profile']), it, null)); return str; }
    const watching = o.switchedAt && Date.now() - o.switchedAt < WATCH_MS;
    if (str !== null && o.sig[k] === fp(str)) return str;
    if (str === null && o.sig[k] === undefined) return str;
    const owner = str === null ? null : selfId(k, str);
    if (!watching || (owner && owner === o.pid) || (k === 'spellbound.profile' && str !== null && pidOfProfile(str) === o.pid)) {
      stamp(k, str); return str;                       // no switch to worry about, or it says it is the active player's
    }
    if (str === null && !o.shadow[k]) { stamp(k, null); return null; }   // removed, and nothing to put back
    // written by a tab that isn't the active player's: keep it for its owner, put the active player's value back
    foreignSeen++;
    keepAside(k, str, owner);
    const back = o.shadow[k];
    if (back !== undefined) { raw.set(k, back); return back; }
    raw.del(k); delete o.sig[k]; ownerPut(o); return null;
  }

  /* ---------- SBStore: reads as before; per-player writes are refused once another tab has switched player ---------- */
  const myGen = raw.get(GEN) || '0';
  let stale = false, holding = false, onStale = () => { try { root.location.reload(); } catch (e) { /* ignore */ } };
  function isStale() { if (!stale && (raw.get(GEN) || '0') !== myGen) stale = true; return stale; }
  const SBStore = {
    PLAYER_KEYS,
    get(k, d) { return parse(PLAYER_KEYS.includes(k) ? verified(k) : raw.get(k), d); },
    set(k, v) {
      if (PLAYER_KEYS.includes(k)) {
        if (holding) return false;                     // a switch is being finished: nothing is written meanwhile
        if (isStale()) { onStale(); return false; }    // a stale tab never writes a player's items
        const str = JSON.stringify(v);                 // as before (null is stored as "null")
        const ok = raw.set(k, str);
        if (ok) stamp(k, str === undefined ? null : str);
        return ok;
      }
      return raw.set(k, JSON.stringify(v));
    },
    isStale,
    onStale(fn) { onStale = fn; },
    foreignWrites() { return foreignSeen; },
    keptAside() { return parse(raw.get(QUARANTINE), []) || []; },
    keepAside(k, str, guess) { foreignSeen++; keepAside(k, str, guess); },
  };
  try {
    root.addEventListener('storage', (e) => { if (e.key === GEN && e.newValue !== myGen) { stale = true; onStale(); } });
  } catch (e) { /* not a browser */ }

  /* ---------- SBVault: credentials (the Auth session today; the app moves device keys here too) ---------- */
  const SBVault = {
    get(k) { return parse(raw.get('spellbound.vault.' + k), null); },
    set(k, v) { return raw.set('spellbound.vault.' + k, JSON.stringify(v)); },
    remove(k) { raw.del('spellbound.vault.' + k); },
  };

  /* ---------- platform ---------- */
  function platform() {
    if (root.Capacitor && root.Capacitor.getPlatform) { const p = root.Capacitor.getPlatform(); if (p === 'android' || p === 'ios') return p; }
    try { if (root.top !== root.self) return 'tableau'; } catch (e) { return 'tableau'; }
    return 'web';
  }
  const cfg = () => root.SB_CONFIG || {};
  const version = () => String(cfg().appVersion || '').replace(/[^0-9.]/g, '').slice(0, 12);
  const baseUrl = () => String(cfg().supabaseUrl || '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  const pubKey = () => String(cfg().supabaseAnonKey || '').trim();
  const live = () => !!(baseUrl() && pubKey());

  /* ---------- error categories (the same names the database uses) ---------- */
  const CATEGORIES = ['offline', 'rate_limited', 'code_invalid', 'code_expired', 'email_not_delivered', 'not_fresh', 'not_reverified',
    'already_linked_other', 'account_has_player', 'recovery_invalid', 'revoked', 'deleted', 'held', 'auth_unavailable', 'needs_name',
    'no_player', 'session_ended', 'session_cut_off', 'not_signed_in', 'expired', 'saved_to_account', 'bad_request', 'session_changed', 'unknown'];
  function category(err) {
    if (!err) return 'unknown';
    if (typeof err === 'string') err = { message: err };
    const m = String(err.error || err.message || '');
    const first = m.split(/[:\s]/)[0];
    if (CATEGORIES.includes(first)) return first;
    if (err.status === 0 || err.offline || /Failed to fetch|NetworkError|network|abort/i.test(m)) return 'offline';
    if (err.status === 429 || /rate limit|too many/i.test(m)) return 'rate_limited';
    if (/expired/i.test(m)) return 'code_expired';
    if (/invalid|token|otp/i.test(m) && err.auth) return 'code_invalid';
    if (/not authorized|smtp|sending|confirmation email|email/i.test(m) && err.auth) return 'email_not_delivered';
    if (/belongs to another browser|not yours/i.test(m)) return 'revoked';
    if (/was deleted/i.test(m)) return 'deleted';
    if (err.status >= 500 && err.auth) return 'auth_unavailable';
    return 'unknown';
  }

  /* ---------- SBDiag ---------- */
  const OPS = ['sign_in', 'verify', 'link', 'restore', 'revoke', 'new_backup_code', 'sign_out_others', 'delete', 'sign_out', 'notices', 'dispute', 'switch'];
  const SBDiag = {
    sent: [],                                   // what was sent this page (tests check it carries nothing secret)
    log(op, outcome, cat, ms) {
      if (!OPS.includes(op) || !live()) return;
      const body = { p_op: op, p_outcome: outcome, p_category: cat && CATEGORIES.includes(cat) ? cat : null,
        p_app_version: version() || null, p_platform: platform(), p_ms: Math.max(0, Math.round(ms || 0)) };
      SBDiag.sent.push(body);
      try {
        root.fetch(baseUrl() + '/rest/v1/rpc/account_diag_log', { method: 'POST', keepalive: true,
          headers: { apikey: pubKey(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
      } catch (e) { /* diagnostics never break the game */ }
    },
    // wraps one account step: started / succeeded / failed, with its category and duration
    async step(op, fn) {
      const t0 = Date.now(); SBDiag.log(op, 'started', null, 0);
      try {
        const r = await fn();
        if (r && r.error) { SBDiag.log(op, 'failed', category(r), Date.now() - t0); return r; }
        SBDiag.log(op, 'succeeded', null, Date.now() - t0); return r;
      } catch (e) {
        const cat = category(e); SBDiag.log(op, 'failed', cat, Date.now() - t0);
        return { error: cat, detail: e && e.message };
      }
    },
  };

  /* ---------- SBAuth: email code sign-in over Supabase Auth's HTTP API ---------- */
  const SESSION = 'auth.session';
  const listeners = [];
  async function authFetch(path, body, token) {
    if (!live()) { const e = new Error('auth_unavailable'); e.status = 503; e.auth = true; throw e; }
    const headers = { apikey: pubKey(), 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ac && setTimeout(() => ac.abort(), 20000);
    let res;
    try { res = await root.fetch(baseUrl() + '/auth/v1/' + path, { method: 'POST', headers, body: JSON.stringify(body || {}), signal: ac ? ac.signal : undefined }); }
    catch (e) { const err = new Error('offline'); err.status = 0; err.auth = true; throw err; }
    finally { if (timer) clearTimeout(timer); }
    const text = await res.text(); const data = parse(text, {});
    if (!res.ok) {
      const err = new Error(data.msg || data.message || data.error_description || data.error || ('auth ' + res.status));
      err.status = res.status; err.auth = true; err.code = data.error_code || data.code;
      if (err.code === 'otp_expired') err.message = 'code_invalid: ' + err.message;   // Supabase uses one code for wrong and expired
      throw err;
    }
    return data;
  }
  function saveSession(s) {
    if (!s || !s.access_token) { SBVault.remove(SESSION); }
    else {
      SBVault.set(SESSION, { access_token: s.access_token, refresh_token: s.refresh_token,
        expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600),
        email: (s.user && s.user.email) || (SBVault.get(SESSION) || {}).email || null, user_id: (s.user && s.user.id) || null });
    }
    listeners.forEach((f) => { try { f(SBAuth.session()); } catch (e) { /* ignore */ } });
  }
  let refreshing = null;
  // Several tabs share one stored session. Every write of it is compare-and-set: an answer is saved only if the stored
  // session is still the one the request started from, so a late answer can't sign a signed-out device back in or
  // replace another account's session. Refreshes are serialized across tabs where the browser has locks.
  const stored = () => SBVault.get(SESSION);
  const who = (s) => (s ? s.user_id || s.email || 'unknown' : null);
  const isFresh = (s) => s && s.expires_at - 60 > Date.now() / 1000;
  function sidOf(token) {                       // the session id inside an access token (not verified here; only compared)
    try { const part = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(root.atob(part)).session_id || null; }
    catch (e) { return null; }
  }
  function withAuthLock(fn) {
    if (root.navigator && root.navigator.locks && root.navigator.locks.request) return root.navigator.locks.request('spellbound-auth', fn);
    return fn();
  }
  function changedErr() { const e = new Error('session_changed'); e.status = 409; e.auth = true; return e; }
  async function endQuietly(s) { try { await authFetch('logout?scope=local', {}, s.access_token); } catch (e) { /* it expires anyway */ } }
  const SBAuth = {
    available: live,
    session() { return stored(); },
    signedIn() { return !!stored(); },
    onChange(fn) { listeners.push(fn); },
    // sends a 6-digit code; the screen looks the same for a new email and a known one
    async startEmail(email) { await authFetch('otp', { email, create_user: true }); return { ok: true }; },
    async verifyEmail(email, code) {
      const before = who(stored());
      const s = await authFetch('verify', { type: 'email', email, token: String(code).replace(/\D/g, '') });
      // another tab signed in, out, or as someone else while this was on its way: don't overwrite that
      if (who(stored()) !== before) { await endQuietly(s); throw changedErr(); }
      saveSession(s); return { ok: true };
    },
    // a valid access token, refreshed when it is about to expire (refreshing never makes a session "fresh")
    async token() {
      const s = stored(); if (!s) return null;
      if (isFresh(s)) return s.access_token;
      if (!refreshing) {
        refreshing = withAuthLock(async () => {
          const cur = stored(); if (!cur) return null;                  // signed out meanwhile
          if (isFresh(cur)) return cur.access_token;                    // another tab refreshed it
          const rt = cur.refresh_token;
          let n;
          try { n = await authFetch('token?grant_type=refresh_token', { refresh_token: rt }); }
          catch (e) {
            const now = stored();
            if (now && now.refresh_token !== rt && isFresh(now)) return now.access_token;   // another tab won the race
            if ((e.status === 400 || e.status === 401) && now && now.refresh_token === rt) saveSession(null);   // ours, and dead
            throw e;
          }
          const now = stored();
          if (!now || now.refresh_token !== rt) {                       // something changed while this was on its way
            if (now && sidOf(now.access_token) && sidOf(now.access_token) === sidOf(n.access_token)) {
              return now.access_token;                                  // another tab refreshed the same session: keep its
            }
            await endQuietly(n);                                        // signed out, or another session: this one is left over
            throw changedErr();
          }
          saveSession(n); return n.access_token;
        }).finally(() => { refreshing = null; });
      }
      return refreshing;
    },
    // scope: 'local' (this device), 'others' (every other session of this account)
    async signOut(scope) {
      const s = SBVault.get(SESSION);
      if (s) { try { await authFetch('logout?scope=' + (scope || 'local'), {}, await SBAuth.token()); } catch (e) { if (scope === 'others') throw e; } }
      if (!scope || scope === 'local') saveSession(null);
      return { ok: true };
    },
    forget() { saveSession(null); },
    async startProvider(name) { const e = new Error('auth_unavailable'); e.provider = name; throw e; },   // Google / Apple: later
  };

  /* ---------- SBSwitch: parking and switching profiles on this device ----------
     Order, each write checked and read back:
       1. stage   both profiles in the parked list (outgoing, and incoming when it isn't there yet), verified;
       2. journal 'writing';
       3. replace the active items, verified item by item; ownership index; generation (other tabs reload);
       4. journal 'committed', then remove the incoming profile's parked copy, journal 'done'.
     Any failure before 4 puts the outgoing profile back (also verified). If even that fails, the journal stays and the
     next start finishes the job from the parked copies, which are never removed before the switch is verified. */
  const SWITCH_SETTLE_MS = 5000;        // a switch is one synchronous step; an unfinished one older than this was interrupted
  function snapshot() {
    const items = {};
    PLAYER_KEYS.forEach((k) => { const v = verified(k); if (v !== null) items[k] = v; });
    return items;
  }
  function parkedAll() { return parse(raw.get(PARKED), {}) || {}; }
  const sameItems = (a, b) => PLAYER_KEYS.every((k) => (a[k] === undefined ? null : a[k]) === (b[k] === undefined ? null : b[k]));
  function writeChecked(k, v) { return raw.set(k, v) && raw.get(k) === v; }
  // replace the active per-player items with `items`; true only when every item reads back exactly
  function applyItems(items) {
    PLAYER_KEYS.forEach((k) => raw.del(k));
    for (const k of PLAYER_KEYS) { if (items[k] !== undefined && items[k] !== null && !writeChecked(k, items[k])) return false; }
    return sameItems(currentItems(), items);
  }
  function setJournal(j) { return writeChecked(JOURNAL, JSON.stringify(j)); }
  async function withLock(fn) {
    if (root.navigator && root.navigator.locks && root.navigator.locks.request) return root.navigator.locks.request('spellbound-profile', fn);
    return fn();
  }
  // finish an unfinished switch from its journal and the parked copies; 'undone' | 'restored' | 'finished' | 'failed' | null
  function settle(j) {
    const all = parkedAll();
    const outCopy = j.from && all[j.from] && all[j.from].items;
    const inCopy = j.to && all[j.to] && all[j.to].items;
    if (j.step === 'start') { raw.del(JOURNAL); return 'undone'; }                       // nothing active was touched
    if (j.step === 'writing' || j.step === 'committed') {
      const target = j.to ? inCopy : {};
      if (target && sameItems(currentItems(), target)) {                                  // the switch itself completed
        ownerPut(ownerFrom(j.to, target, Date.now()));
        if (!writeChecked(GEN, String(Date.now()))) return 'failed';
        if (j.to && j.stagedIn) { const left = parkedAll(); delete left[j.to]; raw.set(PARKED, JSON.stringify(left)); }
        raw.del(JOURNAL); return 'finished';
      }
      if (outCopy || !j.from) {                                                          // put the outgoing profile back
        const back = outCopy || {};
        if (!applyItems(back)) return 'failed';
        ownerPut(ownerFrom(j.from, back, Date.now()));
        if (!writeChecked(GEN, String(Date.now()))) return 'failed';
        if (j.from) { const left = parkedAll(); delete left[j.from]; raw.set(PARKED, JSON.stringify(left)); }   // active again
        raw.del(JOURNAL); return 'restored';
      }
      if (target) {                                                                      // outgoing was being discarded: go forward
        if (!applyItems(target)) return 'failed';
        ownerPut(ownerFrom(j.to, target, Date.now()));
        if (!writeChecked(GEN, String(Date.now()))) return 'failed';
        if (j.to && j.stagedIn) { const left = parkedAll(); delete left[j.to]; raw.set(PARKED, JSON.stringify(left)); }
        raw.del(JOURNAL); return 'finished';
      }
      return 'failed';
    }
    return null;
  }
  const SBSwitch = {
    parked() {
      const all = parkedAll();
      return Object.keys(all).map((pid) => ({ player_id: pid, handle: all[pid].handle, at: all[pid].at, revoked: !!all[pid].revoked }));
    },
    // Switch this device to another profile. `incoming` = { player_id, items } (items: key -> JSON string), or
    // { player_id } to bring back a parked one, or null for a fresh guest. The outgoing profile is parked whole
    // unless opts.discardOutgoing. Throws 'storage_full' (nothing changed, or put back) or 'incoming_invalid'.
    async switchTo(incoming, opts) {
      opts = opts || {};
      return withLock(() => {
        const prevParked = raw.get(PARKED);
        const outItems = snapshot();
        const outPid = pidOfProfile(outItems['spellbound.profile']);
        const all = parkedAll();
        let inItems = {};
        if (incoming) {
          inItems = incoming.items || (all[incoming.player_id] && all[incoming.player_id].items) || null;
          if (!inItems || pidOfProfile(inItems['spellbound.profile']) !== String(incoming.player_id)) throw new Error('incoming_invalid');
          if (String(incoming.player_id) === outPid) throw new Error('incoming_invalid');   // already the active profile
        }
        // 1. stage: every profile involved has a verified copy in the parked list before anything active changes
        const keepOut = !!(outPid && !opts.discardOutgoing);
        const stagedIn = !!(incoming && !all[incoming.player_id]);
        if (keepOut) all[outPid] = { handle: (parse(outItems['spellbound.profile'], {}) || {}).handle || null, at: Date.now(), revoked: !!opts.markRevoked, items: outItems };
        if (stagedIn) all[incoming.player_id] = { handle: (parse(inItems['spellbound.profile'], {}) || {}).handle || null, at: Date.now(), staged: true, items: inItems };
        if (keepOut || stagedIn) {
          const back = raw.set(PARKED, JSON.stringify(all)) && parkedAll();
          const ok = back && (!keepOut || (back[outPid] && sameItems(back[outPid].items, outItems)))
                          && (!stagedIn || (back[incoming.player_id] && sameItems(back[incoming.player_id].items, inItems)));
          if (!ok) { if (prevParked === null) raw.del(PARKED); else raw.set(PARKED, prevParked); throw new Error('storage_full'); }
        }
        // 2. journal
        const j = { from: outPid, to: incoming ? String(incoming.player_id) : null, keptOut: keepOut, stagedIn, step: 'writing', at: Date.now() };
        if (!setJournal(j)) { if (prevParked === null) raw.del(PARKED); else raw.set(PARKED, prevParked); throw new Error('storage_full'); }
        // 3. active items, ownership, generation
        const done = applyItems(inItems) && ownerPut(ownerFrom(j.to, inItems, Date.now())) && writeChecked(GEN, String(Date.now()));
        if (!done) {
          const r = settle(Object.assign({}, j, { to: '\u0000none' }));   // can't count as complete: put the outgoing back
          if (r === 'restored') { if (prevParked === null) raw.del(PARKED); else raw.set(PARKED, prevParked); }   // as before the switch
          throw new Error('storage_full');                                // if not restored, the journal stays for the next start
        }
        // 4. commit, then tidy up (failures here only leave a harmless extra parked copy)
        j.step = 'committed'; setJournal(j);
        if (incoming && all[incoming.player_id]) { const left = parkedAll(); delete left[incoming.player_id]; raw.set(PARKED, JSON.stringify(left)); }
        j.step = 'done'; j.profile = raw.get('spellbound.profile'); setJournal(j);
        return true;
      });
    },
    // drop a parked profile (the caller shows its recovery code first and asks)
    remove(pid) { const all = parkedAll(); delete all[pid]; return writeChecked(PARKED, JSON.stringify(all)) || raw.get(PARKED) === JSON.stringify(all); },
    parkedItems(pid) { const p = parkedAll()[pid]; return p ? p.items : null; },
    // On start, before the game reads anything. Returns null (nothing to do), a settle result, or 'wait': an unfinished
    // switch too recent to judge. Then nothing is written, the game doesn't start, and the page reloads once it's settled.
    recover() {
      const j = parse(raw.get(JOURNAL), null); if (!j) return null;
      if (j.step === 'done') { if (Date.now() - j.at > 86400000) raw.del(JOURNAL); return null; }
      const hasLocks = !!(root.navigator && root.navigator.locks && root.navigator.locks.request);
      if (!hasLocks && Date.now() - (j.at || 0) >= SWITCH_SETTLE_MS) {
        const r = settle(j); if (r === 'failed') { holding = true; SBSwitch.blocked = true; } return r;
      }
      holding = true;
      const finish = () => {
        const now = parse(raw.get(JOURNAL), null);
        const r = now && now.step !== 'done' ? settle(now) : null;
        if (r !== 'failed') { try { root.location.reload(); } catch (e) { /* ignore */ } }
        else { SBSwitch.blocked = true; try { root.dispatchEvent(new root.Event('sb-switch-blocked')); } catch (e) { /* ignore */ } }
      };
      if (hasLocks) withLock(finish);              // a crashed or closed tab has released the lock; a live one finishes first
      else setTimeout(finish, Math.max(0, SWITCH_SETTLE_MS - (Date.now() - (j.at || 0))));
      return 'wait';
    },
    _settle: settle,                               // for tests
  };

  const SBAccount = { SBStore, SBVault, SBAuth, SBDiag, SBSwitch, category, platform, CATEGORIES };
  Object.assign(root, SBAccount);
  if (typeof module !== 'undefined' && module.exports) module.exports = SBAccount;
})(typeof window !== 'undefined' ? window : globalThis);
