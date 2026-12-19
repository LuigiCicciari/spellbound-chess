// Runs the real submit-game Edge Function (index.ts) under Node, with its database calls against local Postgres.
// RPC calls -> SQL functions; GET /rest/v1/<table>?select=..&col=eq.v&col=gt.v&limit=n -> a SELECT.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import ts from '/opt/node22/lib/node_modules/typescript/lib/typescript.js';
const src = readFileSync(process.env.SG_SRC, 'utf8');
writeFileSync('/tmp/sg_fn.mjs', ts.transpileModule(src, { compilerOptions: { target: 'es2022', module: 'es2022' } }).outputText);
const DB = process.env.DB || 't150z_1510';
const psql = (sql) => execFileSync('sudo', ['-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const lit = (v) => v === null || v === undefined ? 'null' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('bad ident ' + s); return s; };
let handler;
const env = { SUPABASE_URL: 'http://db', SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}' };
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (f) => { handler = f; } };
globalThis.fetch = async (url, opts = {}) => {
  if ((opts.headers || {}).apikey !== 'sb_secret_x') throw new Error('no key');
  try {
    if (url.includes('/rpc/')) {
      const name = ident(url.split('/rpc/')[1]); const args = JSON.parse(opts.body);
      return new Response(psql(`select public.${name}(${Object.entries(args).map(([k, v]) => `${ident(k)} => ${lit(v)}`).join(', ')})::text`) || 'null', { status: 200 });
    }
    const u = new URL(url); const table = ident(u.pathname.split('/rest/v1/')[1]);
    let cols = '*', limit = '', where = [];
    for (const [k, v] of u.searchParams) {
      if (k === 'select') cols = v.split(',').map(ident).join(', ');
      else if (k === 'limit') limit = ` limit ${Number(v) | 0}`;
      else { const m = /^(eq|gt|lt)\.(.*)$/s.exec(v); where.push(`${ident(k)} ${{ eq: '=', gt: '>', lt: '<' }[m[1]]} ${lit(m[2])}`); }
    }
    const out = psql(`select coalesce(json_agg(t), '[]') from (select ${cols} from public.${table}${where.length ? ' where ' + where.join(' and ') : ''}${limit}) t`);
    return new Response(out, { status: 200 });
  } catch (e) {
    const m = /ERROR:\s+(.*)/.exec(String(e.stderr || e)); return new Response(JSON.stringify({ message: m ? m[1] : 'db error' }), { status: 400 });
  }
};
await import('/tmp/sg_fn.mjs');
createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const r = await handler(new Request('http://x/submit-game', { method: 'POST', headers: { apikey: 'sb_publishable_zT-gV7iMkd6PRbAbU0WGGA_MJBMTk5K', 'Content-Type': 'application/json' }, body }));
  res.writeHead(r.status, { 'Content-Type': 'application/json' }); res.end(await r.text());
}).listen(8798, () => console.log('submit-game on 8798'));
