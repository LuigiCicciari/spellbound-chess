// Spellbound Chess: friend (Supabase Edge Function), v1.2.0 (people and challenge added in v1.8.2)
//
// Turn-based games against a friend, by link. Every action goes through here; the database functions
// (supabase-update-v1.2.0.sql) can only be called with the server key. For a move, this function loads the game,
// replays every move from the start with the game's own rules, checks the new move is legal and that it is the
// player's turn, works out whether it ends the game (checkmate, stalemate, repetition…), and only then saves it.
//
// Actions: peek {code} · create {color, rematch_of?} · join {code} · list · get {game_id}
//          move {game_id, ply, uci} · resign {game_id} · draw {game_id, draw: offer|accept|decline}
//          people (v1.8.2: everyone you have played, all-time score) · challenge {with_game, color} (v1.8.2)
// Every action except peek sends p_player_id + p_secret (and p_handle/p_start_rating for create and join).
//
// Deploy: Supabase dashboard → Edge Functions → Deploy a new function → Via Editor, name it  friend ,
// paste this whole file, Deploy. Then in its Settings turn OFF "Verify JWT" (the game checks its own key).

const RULES_HOST: Record<string, any> = {};
// ---- the game's chess rules (copied from rules.js) ----
/* Spellbound Chess — chess rules (move generation, SAN, game-over detection).
   Board: 64 squares, index = row*8 + col, row 0 = rank 8, col 0 = file a.
   Pieces: 'PNBRQK' white, 'pnbrqk' black, null = empty. */
(function (root) {
  'use strict';

  const FILES = 'abcdefgh';
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const ORTHO = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  const sqName = (s) => FILES[s & 7] + (8 - (s >> 3));
  const sqIndex = (n) => (8 - parseInt(n[1], 10)) * 8 + FILES.indexOf(n[0]);
  const colorOf = (p) => (p ? (p === p.toUpperCase() ? 'w' : 'b') : null);
  const typeOf = (p) => (p ? p.toUpperCase() : null);
  const onBoard = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

  class Game {
    constructor(fen) { this.load(fen || START_FEN); }

    load(fen) {
      const [placement, turn, castle, ep, half, full] = fen.trim().split(/\s+/);
      this.board = new Array(64).fill(null);
      let s = 0;
      for (const ch of placement) {
        if (ch === '/') continue;
        if (/\d/.test(ch)) s += parseInt(ch, 10);
        else this.board[s++] = ch;
      }
      this.turn = turn || 'w';
      this.castling = { K: false, Q: false, k: false, q: false };
      if (castle && castle !== '-') for (const ch of castle) this.castling[ch] = true;
      this.ep = ep && ep !== '-' ? sqIndex(ep) : -1;
      this.halfmove = parseInt(half || '0', 10);
      this.fullmove = parseInt(full || '1', 10);
      this.stack = [];
      this.sanHistory = [];
      this.moveHistory = [];
      this.repetition = new Map();
      this._bump(this.key(), 1);
    }

    fen() {
      let out = '';
      for (let r = 0; r < 8; r++) {
        let empty = 0;
        for (let c = 0; c < 8; c++) {
          const p = this.board[r * 8 + c];
          if (!p) { empty++; continue; }
          if (empty) { out += empty; empty = 0; }
          out += p;
        }
        if (empty) out += empty;
        if (r < 7) out += '/';
      }
      const cs = ['K', 'Q', 'k', 'q'].filter((k) => this.castling[k]).join('') || '-';
      return `${out} ${this.turn} ${cs} ${this.ep >= 0 ? sqName(this.ep) : '-'} ${this.halfmove} ${this.fullmove}`;
    }

    key() {
      const cs = ['K', 'Q', 'k', 'q'].filter((k) => this.castling[k]).join('');
      return this.board.map((p) => p || '.').join('') + this.turn + cs + this.ep;
    }

    _bump(k, d) { this.repetition.set(k, (this.repetition.get(k) || 0) + d); }

    kingSquare(color) {
      const k = color === 'w' ? 'K' : 'k';
      return this.board.indexOf(k);
    }

    attacked(sq, by) {
      const r = sq >> 3, c = sq & 7, b = this.board;
      // pawns
      const pr = by === 'w' ? r + 1 : r - 1;
      const pawn = by === 'w' ? 'P' : 'p';
      for (const dc of [-1, 1]) if (onBoard(pr, c + dc) && b[pr * 8 + c + dc] === pawn) return true;
      const N = by === 'w' ? 'N' : 'n', K = by === 'w' ? 'K' : 'k';
      for (const [dr, dc] of KNIGHT) if (onBoard(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === N) return true;
      for (const [dr, dc] of KING) if (onBoard(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === K) return true;
      const slide = (dirs, set) => {
        for (const [dr, dc] of dirs) {
          let rr = r + dr, cc = c + dc;
          while (onBoard(rr, cc)) {
            const p = b[rr * 8 + cc];
            if (p) { if (colorOf(p) === by && set.includes(typeOf(p))) return true; break; }
            rr += dr; cc += dc;
          }
        }
        return false;
      };
      return slide(DIAG, 'BQ') || slide(ORTHO, 'RQ');
    }

    inCheck(color) {
      const c = color || this.turn;
      const k = this.kingSquare(c);
      return k >= 0 && this.attacked(k, c === 'w' ? 'b' : 'w');
    }

    pseudoMoves() {
      const moves = [], b = this.board, us = this.turn, them = us === 'w' ? 'b' : 'w';
      const add = (from, to, piece, flags, promotion) => {
        const captured = flags === 'e' ? (us === 'w' ? 'p' : 'P') : b[to];
        moves.push({ from, to, piece, captured: captured || null, flags, promotion: promotion || null });
      };
      for (let s = 0; s < 64; s++) {
        const p = b[s];
        if (!p || colorOf(p) !== us) continue;
        const t = typeOf(p), r = s >> 3, c = s & 7;
        if (t === 'P') {
          const dir = us === 'w' ? -1 : 1, startRow = us === 'w' ? 6 : 1, lastRow = us === 'w' ? 0 : 7;
          const one = (r + dir) * 8 + c;
          const pushPromo = (to, flags) => {
            if ((to >> 3) === lastRow) for (const pr of 'QRBN') add(s, to, p, flags + 'p', us === 'w' ? pr : pr.toLowerCase());
            else add(s, to, p, flags);
          };
          if (onBoard(r + dir, c) && !b[one]) {
            pushPromo(one, 'n');
            const two = (r + 2 * dir) * 8 + c;
            if (r === startRow && !b[two]) add(s, two, p, 'b');
          }
          for (const dc of [-1, 1]) {
            if (!onBoard(r + dir, c + dc)) continue;
            const to = (r + dir) * 8 + c + dc;
            if (b[to] && colorOf(b[to]) === them) pushPromo(to, 'c');
            else if (to === this.ep) add(s, to, p, 'e');
          }
        } else if (t === 'N' || t === 'K') {
          for (const [dr, dc] of t === 'N' ? KNIGHT : KING) {
            if (!onBoard(r + dr, c + dc)) continue;
            const to = (r + dr) * 8 + c + dc;
            if (!b[to]) add(s, to, p, 'n');
            else if (colorOf(b[to]) === them) add(s, to, p, 'c');
          }
          if (t === 'K') {
            const row = us === 'w' ? 7 : 0, kSide = us === 'w' ? 'K' : 'k', qSide = us === 'w' ? 'Q' : 'q';
            if (s === row * 8 + 4 && !this.attacked(s, them)) {
              if (this.castling[kSide] && !b[row * 8 + 5] && !b[row * 8 + 6] && b[row * 8 + 7] === (us === 'w' ? 'R' : 'r')
                && !this.attacked(row * 8 + 5, them) && !this.attacked(row * 8 + 6, them)) add(s, row * 8 + 6, p, 'k');
              if (this.castling[qSide] && !b[row * 8 + 3] && !b[row * 8 + 2] && !b[row * 8 + 1] && b[row * 8] === (us === 'w' ? 'R' : 'r')
                && !this.attacked(row * 8 + 3, them) && !this.attacked(row * 8 + 2, them)) add(s, row * 8 + 2, p, 'q');
            }
          }
        } else {
          const dirs = t === 'B' ? DIAG : t === 'R' ? ORTHO : DIAG.concat(ORTHO);
          for (const [dr, dc] of dirs) {
            let rr = r + dr, cc = c + dc;
            while (onBoard(rr, cc)) {
              const to = rr * 8 + cc;
              if (!b[to]) add(s, to, p, 'n');
              else { if (colorOf(b[to]) === them) add(s, to, p, 'c'); break; }
              rr += dr; cc += dc;
            }
          }
        }
      }
      return moves;
    }

    makeMove(m) {
      const b = this.board, us = this.turn;
      this.stack.push({ m, castling: { ...this.castling }, ep: this.ep, halfmove: this.halfmove, fullmove: this.fullmove });
      b[m.to] = m.promotion || m.piece;
      b[m.from] = null;
      if (m.flags === 'e') b[m.to + (us === 'w' ? 8 : -8)] = null;
      if (m.flags === 'k') { b[m.to - 1] = b[m.to + 1]; b[m.to + 1] = null; }
      if (m.flags === 'q') { b[m.to + 1] = b[m.to - 2]; b[m.to - 2] = null; }
      // castling rights
      if (typeOf(m.piece) === 'K') { if (us === 'w') this.castling.K = this.castling.Q = false; else this.castling.k = this.castling.q = false; }
      const touch = (sq) => {
        if (sq === 63) this.castling.K = false; if (sq === 56) this.castling.Q = false;
        if (sq === 7) this.castling.k = false; if (sq === 0) this.castling.q = false;
      };
      touch(m.from); touch(m.to);
      this.ep = m.flags === 'b' ? (m.from + m.to) / 2 : -1;
      this.halfmove = typeOf(m.piece) === 'P' || m.captured ? 0 : this.halfmove + 1;
      if (us === 'b') this.fullmove++;
      this.turn = us === 'w' ? 'b' : 'w';
    }

    unmakeMove() {
      const st = this.stack.pop(); if (!st) return null;
      const { m } = st, b = this.board;
      this.turn = this.turn === 'w' ? 'b' : 'w';
      const us = this.turn;
      b[m.from] = m.piece;
      b[m.to] = m.flags === 'e' ? null : m.captured;
      if (m.flags === 'e') b[m.to + (us === 'w' ? 8 : -8)] = m.captured;
      if (m.flags === 'k') { b[m.to + 1] = b[m.to - 1]; b[m.to - 1] = null; }
      if (m.flags === 'q') { b[m.to - 2] = b[m.to + 1]; b[m.to + 1] = null; }
      this.castling = st.castling; this.ep = st.ep; this.halfmove = st.halfmove; this.fullmove = st.fullmove;
      return m;
    }

    legalMoves() {
      const us = this.turn, out = [];
      for (const m of this.pseudoMoves()) {
        this.makeMove(m);
        if (!this.inCheck(us)) out.push(m);
        this.unmakeMove();
      }
      return out;
    }

    san(m, legal) {
      legal = legal || this.legalMoves();
      let s;
      if (m.flags === 'k') s = 'O-O';
      else if (m.flags === 'q') s = 'O-O-O';
      else {
        const t = typeOf(m.piece);
        s = '';
        if (t === 'P') { if (m.captured) s = FILES[m.from & 7]; }
        else {
          s = t;
          const rivals = legal.filter((o) => o.to === m.to && o.from !== m.from && o.piece === m.piece);
          if (rivals.length) {
            const sameFile = rivals.some((o) => (o.from & 7) === (m.from & 7));
            const sameRank = rivals.some((o) => (o.from >> 3) === (m.from >> 3));
            if (!sameFile) s += FILES[m.from & 7];
            else if (!sameRank) s += 8 - (m.from >> 3);
            else s += sqName(m.from);
          }
        }
        if (m.captured) s += 'x';
        s += sqName(m.to);
        if (m.promotion) s += '=' + typeOf(m.promotion);
      }
      this.makeMove(m);
      if (this.inCheck()) s += this.legalMoves().length ? '+' : '#';
      this.unmakeMove();
      return s;
    }

    /* Play a move for real (keeps SAN history and repetition counts). Accepts a move object,
       a SAN string ("Nf3"), or coordinates ("e2e4", "e7e8q"). Returns the move with .san, or null. */
    move(input) {
      const legal = this.legalMoves();
      let m = null;
      if (typeof input === 'object') {
        m = legal.find((o) => o.from === input.from && o.to === input.to
          && (!o.promotion || typeOf(o.promotion) === typeOf(input.promotion || 'Q')));
      } else {
        const txt = String(input).trim();
        // Normalize without losing case: "Bxc6" (bishop) and "bxc6" (b-pawn) are different moves.
        const norm = (x) => x.replace(/[+#?!]/g, '').replace(/e\.p\./gi, '').replace(/0/g, 'O').replace(/\s+/g, '')
          .replace(/^([a-h](?:x[a-h])?[18])=?([QRBNqrbn])$/, (mm, sq, p) => `${sq}=${p.toUpperCase()}`);
        const sans = legal.map((o) => [o, norm(this.san(o, legal))]);
        const want = norm(txt);
        m = (sans.find(([, s]) => s === want) || [])[0] || null;
        if (!m) { // forgiving fallback for casual typing ("nf3", "o-o"), only when it can mean exactly one move
          const loose = sans.filter(([, s]) => s.toLowerCase() === want.toLowerCase());
          if (loose.length === 1) m = loose[0][0];
        }
        if (!m && /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(txt)) {
          const from = sqIndex(txt.slice(0, 2).toLowerCase()), to = sqIndex(txt.slice(2, 4).toLowerCase());
          const promo = txt[4] ? txt[4].toUpperCase() : 'Q';
          m = legal.find((o) => o.from === from && o.to === to && (!o.promotion || typeOf(o.promotion) === promo));
        }
      }
      if (!m) return null;
      const san = this.san(m, legal);
      this.makeMove(m);
      this._bump(this.key(), 1);
      this.sanHistory.push(san);
      const played = { ...m, san, fromName: sqName(m.from), toName: sqName(m.to) };
      this.moveHistory.push(played);
      return played;
    }

    undo() {
      if (!this.moveHistory.length) return null;
      this._bump(this.key(), -1);
      this.unmakeMove();
      this.sanHistory.pop();
      return this.moveHistory.pop();
    }

    insufficientMaterial() {
      const others = [];
      for (let s = 0; s < 64; s++) {
        const p = this.board[s];
        if (p && typeOf(p) !== 'K') others.push({ t: typeOf(p), s });
      }
      if (others.length === 0) return true;
      if (others.length === 1 && (others[0].t === 'N' || others[0].t === 'B')) return true;
      if (others.every((o) => o.t === 'B')) {
        const shade = (s) => ((s >> 3) + (s & 7)) % 2;
        return others.every((o) => shade(o.s) === shade(others[0].s));
      }
      return false;
    }

    /* null while the game is on; otherwise { over: true, result: '1-0'|'0-1'|'1/2-1/2', reason } */
    status() {
      const legal = this.legalMoves();
      if (!legal.length) {
        if (this.inCheck()) return { over: true, result: this.turn === 'w' ? '0-1' : '1-0', reason: 'checkmate' };
        return { over: true, result: '1/2-1/2', reason: 'stalemate' };
      }
      if (this.insufficientMaterial()) return { over: true, result: '1/2-1/2', reason: 'insufficient' };
      if (this.halfmove >= 100) return { over: true, result: '1/2-1/2', reason: 'fifty_move' };
      if ((this.repetition.get(this.key()) || 0) >= 3) return { over: true, result: '1/2-1/2', reason: 'threefold' };
      return null;
    }

    pgn() {
      const parts = [];
      this.sanHistory.forEach((s, i) => { if (i % 2 === 0) parts.push(`${i / 2 + 1}.`); parts.push(s); });
      return parts.join(' ');
    }

    /* Squares the piece on sq attacks (pins ignored): used to show which pieces just came under threat. */
    attacksFrom(sq) {
      const p = this.board[sq]; if (!p) return [];
      const r = sq >> 3, c = sq & 7, t = typeOf(p), col = colorOf(p), out = [];
      const push = (rr, cc) => { if (onBoard(rr, cc)) out.push(rr * 8 + cc); };
      if (t === 'P') { const dir = col === 'w' ? -1 : 1; push(r + dir, c - 1); push(r + dir, c + 1); }
      else if (t === 'N' || t === 'K') for (const [dr, dc] of t === 'N' ? KNIGHT : KING) push(r + dr, c + dc);
      else {
        const dirs = t === 'B' ? DIAG : t === 'R' ? ORTHO : DIAG.concat(ORTHO);
        for (const [dr, dc] of dirs) {
          let rr = r + dr, cc = c + dc;
          while (onBoard(rr, cc)) { out.push(rr * 8 + cc); if (this.board[rr * 8 + cc]) break; rr += dr; cc += dc; }
        }
      }
      return out;
    }

    /* False when this side has only a king, or king plus one bishop or knight: it can never checkmate.
       (Used so a player who runs out of time draws instead of losing when the opponent can't win.) */
    canMate(color) {
      const mine = this.board.filter((p) => p && colorOf(p) === color && typeOf(p) !== 'K').map(typeOf);
      if (mine.length === 0) return false;
      if (mine.length === 1 && (mine[0] === 'B' || mine[0] === 'N')) return false;
      return true;
    }

    perft(depth) {
      if (depth === 0) return 1;
      let n = 0;
      for (const m of this.legalMoves()) { this.makeMove(m); n += this.perft(depth - 1); this.unmakeMove(); }
      return n;
    }
  }

  /* Replay a move list (SAN, space separated, move numbers allowed). Returns the Game or null if any move is illegal. */
  function replay(pgn) {
    const g = new Game();
    const tokens = String(pgn || '').split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));
    for (const t of tokens) if (!g.move(t.replace(/^\d+\.+/, ''))) return null;
    return g;
  }

  const api = { Game, replay, START_FEN, sqName, sqIndex, colorOf, typeOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SBRules = api;
})(RULES_HOST);

// ---- end of rules ----

const { Game, sqIndex } = RULES_HOST.SBRules;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, content-type, authorization, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const PUBLIC_KEY = Deno.env.get('SPELLBOUND_PUBLIC_KEY') || 'sb_publishable_zT-gV7iMkd6PRbAbU0WGGA_MJBMTk5K';
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const CODE = /^[A-Za-z0-9xyz]{8}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toMove = (u: string) => ({ from: sqIndex(u.slice(0, 2)), to: sqIndex(u.slice(2, 4)), promotion: u[4] ? u[4].toUpperCase() : null });

class Refused extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

function serverKey(): string | null {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    const k = keys.default || Object.values(keys)[0];
    if (typeof k === 'string' && k) return k;
  } catch { /* not set */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || null;
}

/* Call a database function; returns its JSON, or throws Refused with the database's own message.
   "too many" / "busy" answers become 429 so the game knows to try again later rather than give up. */
/* v1.12.1: the visitor's network address, passed to the database so it can limit how many NEW players one network
   creates (Cloudflare's header first: it can't be set by the visitor). Only our server's own calls are trusted with it. */
function clientAddr(req: Request): string {
  const h = (n: string) => (req.headers.get(n) || '').split(',')[0].trim();
  return (h('cf-connecting-ip') || h('x-real-ip') || h('x-forwarded-for')).slice(0, 64);
}

async function rpc(name: string, args: Record<string, unknown>, client = ''): Promise<any> {
  const service = serverKey();
  if (!service) throw new Refused(500, 'server key missing');
  const headers: Record<string, string> = { apikey: service, 'Content-Type': 'application/json' };
  if (service.startsWith('eyJ')) headers.Authorization = `Bearer ${service}`;
  if (client) headers['x-sb-client'] = client;
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = (data && data.message) || 'the friend games service is unavailable right now';
    throw new Refused(/too many|busy/i.test(msg) ? 429 : res.status >= 500 ? 503 : 400, msg);
  }
  return data;
}

/* Replay the saved moves; check the new one; return how the game stands after it (null = still going). */
function checkMove(moves: string[], myColor: string, uci: string) {
  const g = new Game();
  for (const m of moves) if (!g.move(toMove(m))) throw new Refused(500, 'this game could not be replayed');
  if (g.turn !== myColor) throw new Refused(400, 'it is not your turn');
  if (g.status()) throw new Refused(400, 'this game is over');
  if (!g.move(toMove(uci))) throw new Refused(400, 'that move is not legal');
  return g.status();
}

Deno.serve(async (req) => {
  const client = clientAddr(req);
  const call = (n: string, a: Record<string, unknown>) => rpc(n, a, client);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { message: 'POST only' });
  if ((req.headers.get('apikey') || '') !== PUBLIC_KEY) return reply(401, { message: 'unknown client' });
  let b: any;
  try { const raw = await req.text(); if (raw.length > 4000) return reply(413, { message: 'too long' }); b = JSON.parse(raw); }
  catch { return reply(400, { message: 'bad request' }); }
  if (!b || typeof b !== 'object') return reply(400, { message: 'bad request' });

  const who = { p_player_id: b.p_player_id ?? null, p_secret: b.p_secret ?? null };
  const named = { ...who, p_handle: typeof b.p_handle === 'string' ? b.p_handle : null, p_start_rating: Number(b.p_start_rating) || 800 };
  const gameId = typeof b.game_id === 'string' && UUID.test(b.game_id) ? b.game_id : null;
  const code = typeof b.code === 'string' && CODE.test(b.code) ? b.code : null;
  try {
    if (b.action !== 'peek' && (typeof who.p_player_id !== 'string' || !UUID.test(who.p_player_id))) throw new Refused(400, 'pick a name first');
    switch (b.action) {
      case 'peek':
        if (!code) throw new Refused(400, 'that challenge link is not valid');
        return reply(200, await call('friend_peek', { p_code: code }));
      case 'create': {
        const color = ['w', 'b', 'r'].includes(b.color) ? b.color : 'r';
        const rematch = typeof b.rematch_of === 'string' && UUID.test(b.rematch_of) ? b.rematch_of : null;
        return reply(200, await call('friend_create', { ...named, p_color: color, p_rematch_of: rematch }));
      }
      case 'join':
        if (!code) throw new Refused(400, 'that challenge link is not valid');
        return reply(200, await call('friend_join', { ...named, p_code: code }));
      case 'list':
        return reply(200, await call('friend_list', who));
      case 'people':
        return reply(200, await call('friend_people', who));
      case 'challenge': {
        const withGame = typeof b.with_game === 'string' && UUID.test(b.with_game) ? b.with_game : null;
        if (!withGame) throw new Refused(400, 'you can only challenge someone you have played');
        const color = ['w', 'b', 'r'].includes(b.color) ? b.color : 'r';
        return reply(200, await call('friend_challenge', { ...named, p_with_game: withGame, p_color: color }));
      }
      case 'get':
        if (!gameId) throw new Refused(400, 'game not found');
        return reply(200, await call('friend_get', { ...who, p_game_id: gameId }));
      case 'resign':
        if (!gameId) throw new Refused(400, 'game not found');
        return reply(200, await call('friend_resign', { ...who, p_game_id: gameId }));
      case 'draw':
        if (!gameId || !['offer', 'accept', 'decline'].includes(b.draw)) throw new Refused(400, 'bad request');
        return reply(200, await call('friend_draw', { ...who, p_game_id: gameId, p_action: b.draw }));
      case 'move': {
        const uci = typeof b.uci === 'string' ? b.uci.toLowerCase() : '';
        if (!gameId || !UCI.test(uci) || !Number.isInteger(b.ply)) throw new Refused(400, 'bad move');
        const g = await call('friend_get', { ...who, p_game_id: gameId });
        if (g.status !== 'active') throw new Refused(400, 'this game is over');
        if (!g.my_color) throw new Refused(400, 'game not found');
        if (b.ply !== g.ply) throw new Refused(409, 'the game moved on; reload it');
        const end = checkMove(g.moves || [], g.my_color, uci);
        return reply(200, await call('friend_move', { ...who, p_game_id: gameId, p_ply: g.ply, p_uci: uci,
          p_result: end ? end.result : null, p_termination: end ? end.reason : null }));
      }
      default:
        throw new Refused(400, 'unknown action');
    }
  } catch (e) {
    if (e instanceof Refused) return reply(e.status, { message: e.message });
    return reply(503, { message: String((e as Error).message || e) });
  }
});
