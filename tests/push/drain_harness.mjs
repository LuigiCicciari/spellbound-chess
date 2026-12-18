// Runs the push Edge Function's drain() under Node with a fake Deno; database calls go to local Postgres (env DB).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import ts from '/opt/node22/lib/node_modules/typescript/lib/typescript.js';
const src = readFileSync(new URL('../../supabase/functions/push/index.ts', import.meta.url), 'utf8');
writeFileSync('/tmp/push_fn.mjs', ts.transpileModule(src, { compilerOptions: { target: 'es2022', module: 'es2022' } }).outputText);
const env = { SUPABASE_URL: 'http://db', SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}', VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: 'mailto:test@example.com', FCM_SERVICE_ACCOUNT: process.env.FCM_SERVICE_ACCOUNT, FCM_API_BASE: process.env.FCM_API_BASE };
globalThis.Deno = { env: { get: (k) => env[k] }, serve: () => {} };
const realFetch = globalThis.fetch;
const lit = (v) => v === null || v === undefined ? 'null' : Array.isArray(v) ? `array[${v.map((x) => `'${String(x).replace(/'/g, "''")}'`).join(',')}]::text[]` : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
globalThis.fetch = async (url, opts) => {
  if (!String(url).startsWith('http://db/')) return realFetch(url, opts);
  const name = url.split('/rpc/')[1]; const args = JSON.parse(opts.body);
  const sql = `select public.${name}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ')})::text`;
  try {
    const out = execFileSync('sudo', ['-u', 'pgt', 'psql', '-h', '/tmp', '-p', '5499', '-U', 'postgres', '-d', process.env.DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
    return new Response(out || 'null', { status: 200 });
  } catch (e) { return new Response(JSON.stringify({ message: String(e.stderr) }), { status: 400 }); }
};
const fn = await import('/tmp/push_fn.mjs');
console.log(JSON.stringify(await fn.drain()));
