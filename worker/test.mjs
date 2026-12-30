// node worker/test.mjs で動く確かめ（外へは何も送らない）
import assert from 'node:assert/strict';
import w from './index.mjs';
const db = new Map();
const env = { TODOKE: {
  async get(k, t) { const v = db.get(k); return v ? (t === 'json' ? JSON.parse(v.v) : v.v) : null; },
  async getWithMetadata(k) { const v = db.get(k); return { value: v?.v ?? null, metadata: v?.m ?? null }; },
  async put(k, v, o) { assert(JSON.stringify(o?.metadata ?? '').length <= 1024); db.set(k, { v, m: o?.metadata }); },
  async delete(k) { db.delete(k); },
  async list({ prefix, cursor }) { const a = [...db].filter(([k]) => k.startsWith(prefix)); const i = +(cursor || 0); return { keys: a.slice(i, i + 30).map(([name, x]) => ({ name, metadata: x.m })), list_complete: i + 30 >= a.length, cursor: String(i + 30) }; },
} };
let sent = [], reply = () => 201;
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.includes('letters.json')) return Response.json([{ date: '2026-12-22' }, { date: '2027-01-05' }]);
  sent.push({ u, h: o.headers }); return new Response(null, { status: reply(u) });
};
const O = 'https://sousatoh.github.io';
const call = (m, p, b, origin = O) => w.fetch(new Request('https://x.workers.dev' + p, { method: m, headers: { Origin: origin }, body: b && JSON.stringify(b) }), env);
const { key } = await (await call('GET', '/')).json();
assert.equal(Buffer.from(key, 'base64url').length, 65);
assert.equal((await (await call('GET', '/')).json()).key, key, '鍵は変わらない');

const A = 'https://web.push.apple.com/abc';
assert.equal((await call('POST', '/todoke', { endpoint: A })).status, 200);
assert.equal(sent.length, 1);
const [, t, k] = sent[0].h.Authorization.match(/^vapid t=(.+), k=(.+)$/);
assert.equal(k, key);
const [h, p, s] = t.split('.');
const pub = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
assert(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(s, 'base64url'), Buffer.from(h + '.' + p)));
const c = JSON.parse(Buffer.from(p, 'base64url'));
assert.equal(c.aud, 'https://web.push.apple.com'); assert(c.exp - Date.now() / 1000 <= 86400);
await call('POST', '/todoke', { endpoint: A }); assert.equal(sent.length, 1, '二度目は送らない');

for (const bad of ['http://web.push.apple.com/a', 'https://evil.example/a', 'https://push.apple.com.evil.example/', 'https://fcm.googleapis.com:8443/a', 'https://fcm.googleapis.com/' + 'a'.repeat(900), 5, null])
  assert.equal((await call('POST', '/todoke', { endpoint: bad })).status, 400);
assert.equal((await call('POST', '/todoke', { endpoint: A }, 'https://evil.example')).status, 403);
assert.equal((await call('POST', '/nope', {})).status, 404);
reply = () => 403; assert.equal((await call('POST', '/todoke', { endpoint: A + 'z' })).status, 502); reply = () => 201;
assert.equal(db.size, 2, '届かなかった宛先はしまわない');

for (let i = 0; i < 99; i++) await call('POST', '/todoke', { endpoint: 'https://fcm.googleapis.com/fcm/send/' + i });
const run = async iso => { sent = []; await w.scheduled({ scheduledTime: Date.parse(iso) }, env); return sent.length; };
assert.equal(await run('2027-01-03T23:00:00Z'), 0, '1月4日は送らない');
reply = u => u.endsWith('/7') ? 410 : 201;
const n = []; for (let m = 0; m < 5; m++) n.push(await run(`2027-01-04T23:${String(m * 5).padStart(2, '0')}:00Z`));
assert.deepEqual(n, [40, 40, 20, 0, 0], '日本時間1月5日の朝に、40通ずつ、ひとり一度だけ');
assert.equal(db.size, 100, '受け取りをやめた宛先は消える');
assert.equal((await call('DELETE', '/todoke', { endpoint: A })).status, 200); assert.equal(db.size, 99);
console.log('ok');
