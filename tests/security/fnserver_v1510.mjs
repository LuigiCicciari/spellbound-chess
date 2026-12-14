// Runs the REAL submit-game and puzzle Edge Function files (Deno stubbed); their database calls run as SQL on local DB.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFileSync, copyFileSync, mkdirSync } from 'node:fs';
const DB = process.env.DB || 't1510', REPO = process.env.REPO || '/home/claude/repo';
const sql = (q) => execFileSync('sudo', ['-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const lit = (v) => v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`;
const handlers = {}; let current = null;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'http://db.local', SUPABASE_SERVICE_ROLE_KEY: 'eyJservice' }[k] ?? null) }, serve: (h) => { handlers[current] = h; } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith('http://db.local/rest/v1/rpc/')) {
    const name = url.split('/rpc/')[1], args = JSON.parse(init.body || '{}');
    const call = `select public.${name}(${Object.entries(args).map(([k, v]) => `${k} => ${typeof v === 'number' ? v : typeof v === 'boolean' ? v : typeof v === 'object' && v !== null ? lit(JSON.stringify(v)) : lit(v)}`).join(', ')})`;
    try { return new Response(sql(call) || 'null', { status: 200 }); }
    catch (e) { return new Response(JSON.stringify({ message: String(e.stderr || e).split('\n')[0].replace(/^ERROR:\s*/, '') }), { status: 400 }); }
  }
  if (url.startsWith('http://db.local/rest/v1/games')) return new Response('[]', { status: 200 });
  if (url.includes('puzzles.json')) return new Response(readFileSync(REPO + '/puzzles.json'), { status: 200 });
  return realFetch(url, init);
};
mkdirSync('/tmp/fn1510/fn', { recursive: true });
for (const fn of ['submit-game', 'puzzle']) { copyFileSync(`${REPO}/supabase/functions/${fn}/index.ts`, `/tmp/fn1510/fn/${fn}.ts`); current = fn; await import(`/tmp/fn1510/fn/${fn}.ts`); }
let offline = false;
createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  if (req.url === '/test/offline') { offline = true; return res.end('ok'); }
  if (req.url === '/test/online') { offline = false; return res.end('ok'); }
  const fn = req.url.split('/functions/v1/')[1];
  const h = handlers[fn];
  if (!h) { res.writeHead(404); return res.end('{}'); }
  if (offline) { res.writeHead(503); return res.end('{"message":"offline"}'); }
  const r = await h(new Request('http://fn.local/', { method: 'POST', headers: { apikey: req.headers.apikey || '', 'Content-Type': 'application/json' }, body }));
  res.writeHead(r.status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(await r.text());
}).listen(8798, () => console.log('fn server on 8798'));
