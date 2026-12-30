// node worker/test.mjs で動く確かめ（外へは何も送らない）
import assert from 'node:assert/strict';
import { createECDH, hkdfSync, createDecipheriv, randomBytes } from 'node:crypto';
globalThis.TEST_WAIT = 0;
const { default: w } = await import('./index.mjs');
const db = new Map();
const env = { TODOKE: {
  async get(k, t) { const v = db.get(k); return v ? (t === 'json' ? JSON.parse(v.v) : v.v) : null; },
  async getWithMetadata(k) { const v = db.get(k); return { value: v?.v ?? null, metadata: v?.m ?? null }; },
  async put(k, v, o) { assert(JSON.stringify(o?.metadata ?? '').length <= 1024); db.set(k, { v, m: o?.metadata }); },
  async delete(k) { db.delete(k); },
  async list({ prefix, cursor }) { const a = [...db].filter(([k]) => k.startsWith(prefix)); const i = +(cursor || 0); return { keys: a.slice(i, i + 30).map(([name, x]) => ({ name, metadata: x.m })), list_complete: i + 30 >= a.length, cursor: String(i + 30) }; },
} };
const bg = [], settle = async () => { while (bg.length) await bg.shift(); };
let sent = [], reply = () => 201;
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.includes('letters.json')) return Response.json([{ date: '2026-12-22' }, { date: '2027-01-05', when: '小寒' }]);
  sent.push({ u, h: o.headers, b: o.body }); return new Response(null, { status: reply(u) });
};
const O = 'https://sousatoh.github.io';
const call = (m, p, b, origin = O) => w.fetch(new Request('https://x.workers.dev' + p, { method: m, headers: { Origin: origin }, body: b && JSON.stringify(b) }), env, { waitUntil: p => bg.push(p) });
const { key } = await (await call('GET', '/')).json();
assert.equal(Buffer.from(key, 'base64url').length, 65);
assert.equal((await (await call('GET', '/')).json()).key, key, '鍵は変わらない');

// 受け取る端末のかわり
const phone = createECDH('prime256v1'); phone.generateKeys();
const auth = randomBytes(16), K = { p: phone.getPublicKey('base64url'), a: auth.toString('base64url') };
const open = b => { // RFC 8291 を、送る側とは別の道具で解く
  b = Buffer.from(b); const salt = b.subarray(0, 16), as = b.subarray(21, 86), box = b.subarray(86);
  const ikm = Buffer.from(hkdfSync('sha256', phone.computeSecret(as), auth, Buffer.concat([Buffer.from('WebPush: info\0'), phone.getPublicKey(), as]), 32));
  const d = createDecipheriv('aes-128-gcm', Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16)), Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12)));
  d.setAuthTag(box.subarray(-16)); const x = Buffer.concat([d.update(box.subarray(0, -16)), d.final()]);
  assert.equal(x.at(-1), 2); return JSON.parse(x.subarray(0, -1));
};
const A = 'https://web.push.apple.com/abc';
assert.equal((await call('POST', '/todoke', { endpoint: A, ...K })).status, 200); await settle();
assert.equal(sent.length, 0, '頼まれなければ、確かめは送らない');
await call('POST', '/todoke', { endpoint: A, ...K, tameshi: true }); await settle();
assert.equal(sent.length, 1);
assert.match(open(sent[0].b).notification.title, /受け取れるように/);
const [, t, k] = sent[0].h.Authorization.match(/^vapid t=(.+), k=(.+)$/);
assert.equal(k, key);
const [h, p, s] = t.split('.');
const pub = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
assert(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(s, 'base64url'), Buffer.from(h + '.' + p)));
const c = JSON.parse(Buffer.from(p, 'base64url'));
assert.equal(c.aud, 'https://web.push.apple.com'); assert(c.exp - Date.now() / 1000 <= 86400);

for (const bad of ['http://web.push.apple.com/a', 'https://evil.example/a', 'https://push.apple.com.evil.example/', 'https://fcm.googleapis.com:8443/a', 'https://fcm.googleapis.com/' + 'a'.repeat(900), 5, null])
  assert.equal((await call('POST', '/todoke', { endpoint: bad, ...K })).status, 400);
assert.equal((await call('POST', '/todoke', { endpoint: A, p: 'x', a: 'y' })).status, 400);
assert.equal((await call('POST', '/todoke', { endpoint: A }, 'https://evil.example')).status, 403);
assert.equal((await call('POST', '/nope', {})).status, 404);
reply = () => 410; await call('POST', '/todoke', { endpoint: A + 'z', ...K, tameshi: true }); await settle(); reply = () => 201;
assert.equal(db.size, 2, '届かない宛先はしまわない');
db.set('s:mukashi', { v: '1', m: { ep: 'https://web.push.apple.com/mukashi' } }); // 鍵のない、はじめのころの宛先

for (let i = 0; i < 99; i++) await call('POST', '/todoke', { endpoint: 'https://fcm.googleapis.com/fcm/send/' + i, ...K });
const run = async iso => { sent = []; await w.scheduled({ scheduledTime: Date.parse(iso) }, env); all.push(...sent); return sent.length; };
const all = [];
assert.equal(await run('2027-01-03T23:00:00Z'), 0, '1月4日は送らない');
reply = u => u.endsWith('/7') ? 410 : 201;
const n = []; for (let m = 0; m < 7; m++) n.push(await run(`2027-01-04T23:${String(m * 3).padStart(2, '0')}:00Z`));
assert.deepEqual(n, [20, 20, 20, 20, 20, 1, 0], '日本時間1月5日の朝に、20通ずつ、ひとり一度だけ');
for (const x of all) if (x.b) { const n = open(x.b); assert.equal(n.web_push, 8030); assert.equal(n.notification.title, '小寒のおたよりが届いています'); assert.equal(n.notification.app_badge, '1'); }
assert.equal(all.filter(x => !x.b).length, 1);
assert.equal(db.size, 101, '受け取りをやめた宛先は消える');
assert.equal((await call('DELETE', '/todoke', { endpoint: A })).status, 200); assert.equal(db.size, 100);
console.log('ok');
