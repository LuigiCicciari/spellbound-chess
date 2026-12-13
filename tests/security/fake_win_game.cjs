const api = require('/home/claude/repo/rules.js'); const Game = api.Game || api;
// a "win" against level 7: the black side (supposedly Stockfish at full strength) just shuffles and walks into mate
const moves = ['e4','a6','a3','a5','h3','h6','b3','Ra6','g3','Rh7','Bc4','Ra7','a4','Nc6','Nc3','Nb8','Rb1','Nc6','Rh2','Nb8','Qh5','Rh8','Qxf7#'];
const g = new Game(); const out = [];
for (const m of moves) { const r = g.move(m.replace('?','')); if (!r) { console.log('illegal', m, 'after', out.join(' ')); process.exit(1); } out.push(m.replace('?','')); }
console.log(JSON.stringify({ plies: out.length, status: g.status(), pgn: out.map((m, i) => (i % 2 ? '' : (i / 2 + 1) + '. ') + m).join(' ') }));
