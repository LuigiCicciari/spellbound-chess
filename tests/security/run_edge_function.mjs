// Run a real Edge Function file under Node: Deno.serve and Deno.env stubbed; database calls go to a local PostgREST-like
// stand-in that runs the SQL directly on a local copy (DB env). Usage: node --experimental-strip-types run_fn.mjs <fn> <body.json>
import { execFileSync } from 'node:child_process';
import { readFileSync, copyFileSync, mkdirSync } from 'node:fs';
const [fn, bodyFile] = process.argv.slice(2);
const DB = process.env.DB || 't158';
const sql = (q) => execFileSync('sudo', ['-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const lit = (v) => v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`;
let handler = null;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'http://db.local', SUPABASE_SERVICE_ROLE_KEY: 'eyJservice' }[k] ?? null) }, serve: (h) => { handler = h; } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith('http://db.local/rest/v1/rpc/')) {
    const name = url.split('/rpc/')[1], args = JSON.parse(init.body || '{}');
    const call = `select public.${name}(${Object.entries(args).map(([k, v]) => `${k} => ${typeof v === 'number' ? v : typeof v === 'object' && v !== null ? lit(JSON.stringify(v)) : lit(v)}`).join(', ')})`;
    try { return new Response(sql(call) || 'null', { status: 200 }); }
    catch (e) { return new Response(JSON.stringify({ message: String(e.stderr || e).split('\n')[0].replace(/^ERROR:\s*/, '') }), { status: 400 }); }
  }
  if (url.startsWith('http://db.local/rest/v1/games')) return new Response('[]', { status: 200 });   // duplicate check: none
  if (url.includes('puzzles.json')) return new Response(readFileSync('/home/claude/repo/puzzles.json'), { status: 200 });
  return realFetch(url, init);
};
mkdirSync('/tmp/cheat/fn', { recursive: true });
copyFileSync(`/home/claude/repo/supabase/functions/${fn}/index.ts`, `/tmp/cheat/fn/${fn}.ts`);   // run the real file, unchanged
await import(`/tmp/cheat/fn/${fn}.ts`);
const res = await handler(new Request('http://fn.local/', { method: 'POST', headers: { apikey: 'sb_publishable_zT-gV7iMkd6PRbAbU0WGGA_MJBMTk5K', 'Content-Type': 'application/json' }, body: readFileSync(bodyFile, 'utf8') }));
console.log(res.status, await res.text());
