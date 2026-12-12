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

  /* ---------- SBStore: reads as before; per-player writes are refused once another tab has switched player ---------- */
  const myGen = raw.get(GEN) || '0';
  let stale = false, onStale = () => { try { root.location.reload(); } catch (e) { /* ignore */ } };
  function isStale() { if (!stale && (raw.get(GEN) || '0') !== myGen) stale = true; return stale; }
  const SBStore = {
    PLAYER_KEYS,
    get(k, d) { return parse(raw.get(k), d); },
    set(k, v) {
      if (PLAYER_KEYS.includes(k) && isStale()) { onStale(); return false; }   // a stale tab never writes a player's items
      return raw.set(k, JSON.stringify(v));
    },
    isStale,
    onStale(fn) { onStale = fn; },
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
    'no_player', 'session_ended', 'session_cut_off', 'not_signed_in', 'expired', 'saved_to_account', 'bad_request', 'unknown'];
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
  const SBAuth = {
    available: live,
    session() { return SBVault.get(SESSION); },
    signedIn() { return !!SBVault.get(SESSION); },
    onChange(fn) { listeners.push(fn); },
    // sends a 6-digit code; the screen looks the same for a new email and a known one
    async startEmail(email) { await authFetch('otp', { email, create_user: true }); return { ok: true }; },
    async verifyEmail(email, code) {
      const s = await authFetch('verify', { type: 'email', email, token: String(code).replace(/\D/g, '') });
      saveSession(s); return { ok: true };
    },
    // a valid access token, refreshed when it is about to expire (refreshing never makes a session "fresh")
    async token() {
      const s = SBVault.get(SESSION); if (!s) return null;
      if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
      if (!refreshing) {
        refreshing = authFetch('token?grant_type=refresh_token', { refresh_token: s.refresh_token })
          .then((n) => { saveSession(n); return n.access_token; })
          .catch((e) => { if (e.status === 400 || e.status === 401) saveSession(null); throw e; })
          .finally(() => { refreshing = null; });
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

  /* ---------- SBSwitch: parking and switching profiles on this device ---------- */
  function snapshot() {
    const items = {};
    PLAYER_KEYS.forEach((k) => { const v = raw.get(k); if (v !== null) items[k] = v; });
    return items;
  }
  function parkedAll() { return parse(raw.get(PARKED), {}) || {}; }
  async function withLock(fn) {
    if (root.navigator && root.navigator.locks && root.navigator.locks.request) return root.navigator.locks.request('spellbound-profile', fn);
    return fn();
  }
  const SBSwitch = {
    parked() {
      const all = parkedAll();
      return Object.keys(all).map((pid) => ({ player_id: pid, handle: all[pid].handle, at: all[pid].at, revoked: !!all[pid].revoked }));
    },
    // Switch this device to another profile. `incoming` = { player_id, items } (items: key -> JSON string), or
    // { player_id } to bring back a parked one, or null for a fresh guest. The outgoing profile is parked whole.
    async switchTo(incoming, opts) {
      opts = opts || {};
      return withLock(async () => {
        const out = parse(raw.get('spellbound.profile'), null);
        const journal = { from: out && out.player_id, to: incoming && incoming.player_id, step: 'start', at: Date.now() };
        raw.set(JOURNAL, JSON.stringify(journal));
        const all = parkedAll();
        if (out && out.player_id && !opts.discardOutgoing) {
          all[out.player_id] = { handle: out.handle || null, at: Date.now(), revoked: !!opts.markRevoked, items: snapshot() };
          raw.set(PARKED, JSON.stringify(all));
          const back = parkedAll()[out.player_id];                    // read back before touching the active items
          if (!back || JSON.stringify(back.items) !== JSON.stringify(all[out.player_id].items)) {
            raw.del(JOURNAL); throw new Error('park_failed');
          }
        }
        journal.step = 'parked'; raw.set(JOURNAL, JSON.stringify(journal));
        let items = (incoming && incoming.items) || null;
        if (incoming && !items && all[incoming.player_id]) items = all[incoming.player_id].items;
        PLAYER_KEYS.forEach((k) => raw.del(k));
        if (items) Object.keys(items).forEach((k) => { if (PLAYER_KEYS.includes(k)) raw.set(k, items[k]); });
        raw.set(GEN, String(Date.now()));                              // other tabs see this and reload
        journal.step = 'done'; journal.profile = raw.get('spellbound.profile'); raw.set(JOURNAL, JSON.stringify(journal));
        // only now drop the incoming profile's parked copy: until 'done', that copy may be its only one
        if (incoming && all[incoming.player_id]) { const left = parkedAll(); delete left[incoming.player_id]; raw.set(PARKED, JSON.stringify(left)); }
        return true;
      });
    },
    // drop a parked profile (the caller shows its recovery code first and asks)
    remove(pid) { const all = parkedAll(); delete all[pid]; raw.set(PARKED, JSON.stringify(all)); },
    parkedItems(pid) { const p = parkedAll()[pid]; return p ? p.items : null; },
    // on start: finish or undo a half-done switch; and notice an old (v1.4.1) tab writing over a finished one
    recover() {
      const j = parse(raw.get(JOURNAL), null); if (!j) return null;
      // another tab may be switching right now (recover runs without the lock): leave a fresh journal to that tab
      if (j.step !== 'done' && Date.now() - j.at < 15000) return null;
      const all = parkedAll();
      if (j.step === 'start') { raw.del(JOURNAL); return 'undone'; }                       // nothing was changed yet
      if (j.step === 'parked') {                                                          // active items half-written: restore the outgoing
        if (j.from && all[j.from]) { PLAYER_KEYS.forEach((k) => raw.del(k)); const it = all[j.from].items; Object.keys(it).forEach((k) => raw.set(k, it[k]));
          delete all[j.from]; raw.set(PARKED, JSON.stringify(all)); }
        raw.set(GEN, String(Date.now())); raw.del(JOURNAL); return 'restored';
      }
      if (j.step === 'done' && j.profile && raw.get('spellbound.profile') !== j.profile) {
        const now = parse(raw.get('spellbound.profile'), null);
        if (now && j.from && now.player_id === j.from) {                                   // an old tab wrote the parked profile back
          raw.set('spellbound.profile', j.profile); raw.set(GEN, String(Date.now())); return 'overwritten';
        }
      }
      if (j.step === 'done' && Date.now() - j.at > 86400000) raw.del(JOURNAL);   // watched for a day
      return null;
    },
  };

  const SBAccount = { SBStore, SBVault, SBAuth, SBDiag, SBSwitch, category, platform, CATEGORIES };
  Object.assign(root, SBAccount);
  if (typeof module !== 'undefined' && module.exports) module.exports = SBAccount;
})(typeof window !== 'undefined' ? window : globalThis);
