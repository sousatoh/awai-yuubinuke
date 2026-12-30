// あわいの郵便受け：節気の朝に「おたよりが届いています」を送る。
// 届け先としてしまうのは、ブラウザが出す宛先（URLと暗号の鍵）だけ。名前もメールアドレスも受け取らない。
const APP = 'https://sousatoh.github.io';
const HOME = APP + '/awai-yuubinuke/';
const LETTERS = HOME + 'letters.json';
const PER_RUN = 20; // 無料の範囲（一度に外へ50件、計算は10ミリ秒）におさめる
const WAIT = globalThis.TEST_WAIT ?? 8000;
const HOSTS = [/^([a-z0-9-]+\.)*push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)+notify\.windows\.com$/];

const enc = new TextEncoder();
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const EC = { name: 'ECDSA', namedCurve: 'P-256' };

async function keys(env) {
  const saved = await env.TODOKE.get('key', 'json');
  if (saved) return saved;
  const p = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']);
  const k = { pub: b64u(await crypto.subtle.exportKey('raw', p.publicKey)), jwk: await crypto.subtle.exportKey('jwk', p.privateKey) };
  await env.TODOKE.put('key', JSON.stringify(k));
  return k;
}

// 同じ相手先（Apple、Googleなど）には、同じ署名を使いまわす
function signer(k) {
  const made = new Map();
  let priv;
  return aud => {
    if (!made.has(aud)) made.set(aud, (async () => {
      priv ??= crypto.subtle.importKey('jwk', k.jwk, EC, false, ['sign']);
      const part = o => b64u(enc.encode(JSON.stringify(o)));
      const body = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud, exp: Math.floor(Date.now() / 1000) + 43200, sub: 'https://awai.space' });
      return body + '.' + b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await priv, enc.encode(body)));
    })());
    return made.get(aud);
  };
}

// 文面の形は Declarative Web Push。iPhone（18.4以降）は、アプリの側が動かなくてもこのまま表示する
const words = (title, body, badge) => JSON.stringify({ web_push: 8030, notification: { title, body, lang: 'ja', navigate: HOME, tag: 'tayori', ...(badge ? { app_badge: '1' } : {}) } });
const HAJIME = words('お知らせを受け取れるようになりました', '次のおたよりが届いたら、お知らせします', false);

const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
// 受け取る端末だけが読めるように暗号にする（RFC 8291）
export async function seal(text, p, a) {
  const DH = { name: 'ECDH', namedCurve: 'P-256' };
  const to = unb64(p);
  const me = await crypto.subtle.generateKey(DH, true, ['deriveBits']);
  const mine = new Uint8Array(await crypto.subtle.exportKey('raw', me.publicKey));
  const pub = await crypto.subtle.importKey('raw', to, DH, false, []);
  const both = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, me.privateKey, 256));
  const ikm = await hkdf(unb64(a), both, cat(enc.encode('WebPush: info\0'), to, mine), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cek, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), mine, box);
}

// 鍵のない古い宛先には、中身のない合図だけを送る（文面はスマホの側で組み立てる）
async function send({ ep, p, a }, text, k, sign) {
  const headers = { TTL: '172800', Urgency: 'normal', Authorization: `vapid t=${await sign(new URL(ep).origin)}, k=${k.pub}` };
  let body;
  if (p && a) { body = await seal(text, p, a); headers['Content-Encoding'] = 'aes128gcm'; headers['Content-Type'] = 'application/octet-stream'; }
  const r = await fetch(ep, { method: 'POST', headers, body });
  await r.body?.cancel();
  return r.status;
}

const okEndpoint = s => {
  if (typeof s !== 'string' || s.length > 800) return false;
  try { const u = new URL(s); return u.protocol === 'https:' && !u.port && !u.username && HOSTS.some(h => h.test(u.hostname)); } catch { return false; }
};
const okKey = (s, n) => { try { return typeof s === 'string' && s.length < 100 && unb64(s).length === n; } catch { return false; } };
const idOf = async ep => 's:' + b64u(await crypto.subtle.digest('SHA-256', enc.encode(ep)));

async function morning(env, now = Date.now()) {
  const today = new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
  const r = await fetch(LETTERS + '?d=' + today);
  if (!r.ok) throw new Error('letters.json ' + r.status);
  const letter = (await r.json()).find(l => l.date === today);
  if (!letter) return 0;
  const text = words(`${letter.when ? letter.when + 'の' : ''}おたよりが届いています`, 'あわいの郵便受け', true);

  const wait = [];
  let cursor;
  do {
    const l = await env.TODOKE.list({ prefix: 's:', cursor });
    for (const x of l.keys) if (x.metadata?.ep && x.metadata.sent !== today) wait.push(x);
    cursor = l.list_complete ? null : l.cursor;
  } while (cursor);
  if (!wait.length) return 0;
  // うまく届かない宛先が、いつも先頭をふさがないように混ぜる
  for (let i = wait.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [wait[i], wait[j]] = [wait[j], wait[i]]; }

  const k = await keys(env), sign = signer(k);
  const done = await Promise.all(wait.slice(0, PER_RUN).map(async ({ name, metadata }) => {
    try {
      const s = await send(metadata, text, k, sign);
      if (s === 404 || s === 410) await env.TODOKE.delete(name); // 受け取りをやめた宛先
      else if (s >= 200 && s < 300) { await env.TODOKE.put(name, '1', { metadata: { ...metadata, sent: today } }); return 1; }
      else console.log('push', s, new URL(metadata.ep).hostname);
    } catch (e) { console.log('push', String(e)); }
    return 0;
  }));
  return done.reduce((a, b) => a + b, 0);
}

export default {
  async fetch(req, env, ctx) {
    const cors = { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Methods': 'GET,POST,DELETE', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
    const say = (o, status = 200) => Response.json(o, { status, headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const { pathname } = new URL(req.url);
    if (req.method === 'GET' && pathname === '/') return say({ key: (await keys(env)).pub });
    if (pathname !== '/todoke' || !['POST', 'DELETE'].includes(req.method)) return say({ ok: false }, 404);
    if (req.headers.get('Origin') !== APP) return say({ ok: false }, 403);

    let o = {};
    try { const t = await req.text(); if (t.length < 2000) o = JSON.parse(t) || {}; } catch {}
    const { endpoint: ep, p, a, tameshi } = o;
    if (!okEndpoint(ep)) return say({ ok: false }, 400);
    const id = await idOf(ep);
    if (req.method === 'DELETE') { await env.TODOKE.delete(id); return say({ ok: true }); }

    if (!okKey(p, 65) || !okKey(a, 16)) return say({ ok: false }, 400);
    const had = (await env.TODOKE.getWithMetadata(id)).metadata;
    const to = { ...had, ep, p, a };
    if (!had || had.p !== p || had.a !== a) await env.TODOKE.put(id, '1', { metadata: to });
    // 確かめのお知らせは、画面を閉じる間をおいてから送る
    if (tameshi) ctx.waitUntil((async () => {
      await new Promise(r => setTimeout(r, WAIT));
      const k = await keys(env), s = await send(to, HAJIME, k, signer(k));
      console.log('tameshi', s, new URL(ep).hostname);
      if (s === 404 || s === 410) await env.TODOKE.delete(id);
    })());
    return say({ ok: true });
  },
  async scheduled(ev, env) { await morning(env, ev.scheduledTime); },
};
