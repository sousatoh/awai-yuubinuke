// あわいの郵便受け：節気の朝に「おたよりが届いています」を送る。
// 届け先としてしまうのは、ブラウザが出す宛先（URL）だけ。名前もメールアドレスも受け取らない。
const APP = 'https://sousatoh.github.io';
const LETTERS = APP + '/awai-yuubinuke/letters.json';
const PER_RUN = 40; // 無料の範囲で、一度に外へ送れる数（50）におさめる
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

// 中身は送らない。文面は、受け取ったスマホの側で letters.json から組み立てる
async function send(ep, k, sign) {
  const r = await fetch(ep, { method: 'POST', headers: { TTL: '172800', Urgency: 'normal', Authorization: `vapid t=${await sign(new URL(ep).origin)}, k=${k.pub}` } });
  await r.body?.cancel();
  return r.status;
}

const okEndpoint = s => {
  if (typeof s !== 'string' || s.length > 900) return false;
  try { const u = new URL(s); return u.protocol === 'https:' && !u.port && !u.username && HOSTS.some(h => h.test(u.hostname)); } catch { return false; }
};
const idOf = async ep => 's:' + b64u(await crypto.subtle.digest('SHA-256', enc.encode(ep)));

async function morning(env, now = Date.now()) {
  const today = new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
  const r = await fetch(LETTERS + '?d=' + today);
  if (!r.ok) throw new Error('letters.json ' + r.status);
  if (!(await r.json()).some(l => l.date === today)) return 0;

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
      const s = await send(metadata.ep, k, sign);
      if (s === 404 || s === 410) await env.TODOKE.delete(name); // 受け取りをやめた宛先
      else if (s >= 200 && s < 300) { await env.TODOKE.put(name, '1', { metadata: { ep: metadata.ep, sent: today } }); return 1; }
      else console.log('push', s, new URL(metadata.ep).hostname);
    } catch (e) { console.log('push', String(e)); }
    return 0;
  }));
  return done.reduce((a, b) => a + b, 0);
}

export default {
  async fetch(req, env) {
    const cors = { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Methods': 'GET,POST,DELETE', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
    const say = (o, status = 200) => Response.json(o, { status, headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const { pathname } = new URL(req.url);
    if (req.method === 'GET' && pathname === '/') return say({ key: (await keys(env)).pub });
    if (pathname !== '/todoke' || !['POST', 'DELETE'].includes(req.method)) return say({ ok: false }, 404);
    if (req.headers.get('Origin') !== APP) return say({ ok: false }, 403);

    let ep;
    try { const t = await req.text(); ep = t.length < 2000 && JSON.parse(t).endpoint; } catch {}
    if (!okEndpoint(ep)) return say({ ok: false }, 400);
    const id = await idOf(ep);
    if (req.method === 'DELETE') { await env.TODOKE.delete(id); return say({ ok: true }); }

    const had = await env.TODOKE.getWithMetadata(id);
    if (had.metadata) return say({ ok: true });
    // 受け取れることを、その場で一度だけ確かめてからしまう
    const k = await keys(env);
    const s = await send(ep, k, signer(k));
    if (s < 200 || s > 299) { console.log('first', s); return say({ ok: false }, 502); }
    await env.TODOKE.put(id, '1', { metadata: { ep } });
    return say({ ok: true });
  },
  async scheduled(ev, env) { await morning(env, ev.scheduledTime); },
};
