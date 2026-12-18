// Spellbound Chess: push (Supabase Edge Function), v1.13.0
//
// Sends the notifications the database has queued (push_outbox) to the phones that asked for them (push_subs):
// browsers through the Web Push standard (RFC 8291 message encryption, RFC 8292 VAPID), and the Android/iPhone app
// through Firebase Cloud Messaging (HTTP v1, signed in with the FCM_SERVICE_ACCOUNT secret), with nothing but the
// runtime's own WebCrypto.
// The database decides what to send and to whom; this only delivers. Anyone may call it: it sends only what is already
// queued, each message once.
//
// Settings (Supabase → Edge Functions → Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (base64url, P-256), VAPID_SUBJECT
// (mailto: address); FCM_SERVICE_ACCOUNT (the Firebase service account's JSON key, for the app). Deploy: Edge Functions → Deploy a new function → Via Editor, name it  push , paste this file,
// Deploy; then in its Settings turn OFF "Verify JWT" (like the friend function).

const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Uint8Array): string => {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s: string): Uint8Array => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(t); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
};
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; } return out;
};

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

// RFC 8291: the message, readable only by the phone that subscribed
export async function encrypt(payload: Uint8Array, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPublic = unb64u(p256dh), authSecret = unb64u(auth);
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, pair.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]);                                // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, sealed);
}

// RFC 8292: proves to the push service that the message comes from this game
export async function vapidHeader(endpoint: string, pub: string, priv: string, subject: string): Promise<string> {
  const p = unb64u(pub);
  const jwk = { kty: 'EC', crv: 'P-256', d: priv, x: b64u(p.slice(1, 33)), y: b64u(p.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${pub}`;
}

// ---------- Firebase Cloud Messaging (the app) ----------
// Google sign-in for servers: a short JWT signed with the service account's RSA key, swapped for an access token (1 hour).
let fcmAuth: { token: string; until: number; project: string } | null = null;
function pemToDer(pem: string): Uint8Array {
  return unb64u(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
}
export async function fcmAccess(): Promise<{ token: string; project: string } | null> {
  if (fcmAuth && fcmAuth.until > Date.now() + 60000) return fcmAuth;
  let sa: Record<string, string>;
  try { sa = JSON.parse(Deno.env.get('FCM_SERVICE_ACCOUNT') || ''); } catch (_) { return null; }
  if (!sa || !sa.private_key || !sa.client_email || !sa.project_id) return null;
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const body = b64u(enc.encode(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: tokenUri, iat: now, exp: now + 3600 })));
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${head}.${body}`));
  const res = await fetch(tokenUri, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${head}.${body}.${b64u(sig)}` });
  if (!res.ok) throw new Error(`firebase sign-in: ${res.status} ${(await res.text()).slice(0, 160)}`);
  const j = await res.json();
  fcmAuth = { token: j.access_token, until: Date.now() + (Number(j.expires_in) || 3600) * 1000, project: sa.project_id };
  return fcmAuth;
}
// one message to one app phone; 'sent', 'gone' (the app was removed or the address is no longer valid) or 'failed'
export async function sendFcm(endpoint: string, m: { title: string; body: string; url: string; tag: string }): Promise<'sent' | 'gone' | 'failed'> {
  const auth = await fcmAccess();
  if (!auth) return 'failed';                                     // the secret isn't set yet: try again later, don't forget the phone
  const base = Deno.env.get('FCM_API_BASE') || 'https://fcm.googleapis.com';      // tests point this at a stand-in
  const tag = String(m.tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'spellbound';
  const res = await fetch(`${base}/v1/projects/${auth.project}/messages:send`, { method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: {
      token: endpoint.slice(4),
      notification: { title: m.title, body: m.body },
      data: { url: String(m.url), tag },
      android: { priority: 'HIGH', ttl: '86400s', collapse_key: tag, notification: { tag, channel_id: 'moves', icon: 'ic_stat_spellbound', color: '#7FB8D8' } },
      apns: { headers: { 'apns-collapse-id': tag, 'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400) }, payload: { aps: { sound: 'default', 'thread-id': tag } } },
    } }) });
  if (res.ok) return 'sent';
  const txt = await res.text();
  if (res.status === 404 || /UNREGISTERED|registration token is not a valid|SENDER_ID_MISMATCH/.test(txt)) return 'gone';
  if (res.status === 401) fcmAuth = null;                         // sign in again next time
  return 'failed';
}

function serverKey(): string | null {
  try { const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); const k = keys.default || Object.values(keys)[0]; if (k) return String(k); } catch (_) { /* fall back */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || null;
}
async function rpc(name: string, args: Record<string, unknown>): Promise<any> {
  const key = serverKey(); if (!key) throw new Error('server key missing');
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
  const txt = await res.text();
  if (!res.ok) throw new Error(`${name}: ${res.status} ${txt.slice(0, 200)}`);
  return txt ? JSON.parse(txt) : null;
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, content-type, authorization', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

export async function drain(): Promise<{ messages: number; sent: number; gone: number; failed: number }> {
  const pub = Deno.env.get('VAPID_PUBLIC_KEY') || '', priv = Deno.env.get('VAPID_PRIVATE_KEY') || '', subject = Deno.env.get('VAPID_SUBJECT') || 'mailto:spellbound@spicyflamingo.studio';
  if (!pub || !priv) throw new Error('not configured');
  const out = { messages: 0, sent: 0, gone: 0, failed: 0 };
  for (let round = 0; round < 4; round++) {                                     // up to 100 messages a call
    const batch = (await rpc('push_claim', { p_limit: 25 })) || [];
    if (!batch.length) break;
    for (const m of batch) {
      out.messages++;
      const gone: string[] = [], failed: string[] = [];
      const payload = enc.encode(JSON.stringify({ title: m.title, body: m.body, url: m.url, tag: m.tag }));
      for (const s of m.subs || []) {
        if (s.kind === 'fcm') {                                     // the app: through Firebase
          try { const r = await sendFcm(s.endpoint, m); if (r === 'sent') out.sent++; else (r === 'gone' ? gone : failed).push(s.endpoint); }
          catch (_) { failed.push(s.endpoint); }
          continue;
        }
        try {
          const res = await fetch(s.endpoint, { method: 'POST', headers: {
            Authorization: await vapidHeader(s.endpoint, pub, priv, subject), 'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal', Topic: String(m.tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'spellbound',
          }, body: await encrypt(payload, s.p256dh, s.auth) });
          if (res.status === 404 || res.status === 410) gone.push(s.endpoint);
          else if (!res.ok) failed.push(s.endpoint);
          else out.sent++;
        } catch (_) { failed.push(s.endpoint); }
      }
      out.gone += gone.length; out.failed += failed.length;
      await rpc('push_done', { p_id: m.id, p_gone: gone, p_failed: failed });
    }
  }
  return out;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return reply(405, { message: 'POST only' });
  try { return reply(200, await drain()); }
  catch (e) { const msg = (e as Error).message || 'error'; return reply(msg === 'not configured' ? 503 : 500, { message: msg }); }
});
