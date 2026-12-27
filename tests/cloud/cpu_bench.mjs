// Local CPU measurement of the app worker (run by hand: node tests/cloud/cpu_bench.mjs). Not a pass / fail test.
// The bundled worker runs in workerd (Miniflare) with a local D1 and a fake Bungie. Two numbers per scenario:
//   isolate  time the V8 CPU profiler saw the worker's own isolate busy (samples that are not idle), per request
//   process  CPU time of the whole workerd process per request: an upper bound that also holds the D1 emulator,
//            the TLS-less HTTP server and Miniflare's own proxy workers, none of which Cloudflare bills as Worker CPU
// Neither is Cloudflare's billed CPU time. Only a staging deployment can measure that.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fakeBungie, key, applySchema, Miniflare, convertV4MiniflareOptions } from './harness.mjs';
import { bundle } from './server.mjs';
import { accessTeam, accessEnv, TEAM } from './access.mjs';
import { authenticator, makeCode } from './passkey.mjs';
const require = createRequire(new URL('../../worker/app/package.json', import.meta.url));
const { Response: MfResponse } = require('miniflare');
const L = createRequire(import.meta.url)('../../loadouts.js');

const B = fakeBungie(), ORIGIN = 'https://app.test', T = await accessTeam(), CODE = makeCode('e', '100', 'app.test', Date.now() + 59 * 60e3);
B.user('100');
let profileBytes = 3 * 1024 * 1024;
const bigProfile = () => JSON.stringify({ ErrorCode: 1, Response: { characters: { data: B.users['100'].characters }, filler: 'x'.repeat(profileBytes) } });
let cached = bigProfile();
const freePort = 9400 + Math.floor(Math.random() * 400);
const mf = new Miniflare(convertV4MiniflareOptions({ cf: false, name: 'app', modules: true, script: await bundle(), compatibilityDate: '2026-11-01', inspectorPort: freePort, d1Databases: { DB: 'cpu' },
  bindings: { ...accessEnv, ADMIN_BNET_IDS: '100', ADMIN_WA_ENROLL_CODE: CODE, TOMBSTONE_DAYS: '180', AUDIT_DAYS: '90', APP_ORIGIN: ORIGIN, BUNGIE_CLIENT_ID: '4242', BUNGIE_CLIENT_SECRET: 'fake', BUNGIE_API_KEY: 'fake', TOKEN_KEY_CURRENT: '1', TOKEN_KEY_V1: key(), HASH_KEY: key(), WRITES_ENABLED: 'true' },
  outboundService: async req => {
    if (new URL(req.url).hostname === TEAM){ const c = T.certs(); return new MfResponse(await c.text(), { headers: { 'Content-Type': 'application/json' } }); }
    if (/\/Profile\/\d+\/$/.test(new URL(req.url).pathname) && new URL(req.url).searchParams.get('components') !== '200') return new MfResponse(cached, { headers: { 'Content-Type': 'application/json' } });
    const r = await B.fetch(req.url, { method: req.method, headers: Object.fromEntries(req.headers), body: req.method === 'POST' ? await req.text() : undefined });
    return new MfResponse(await r.text(), { status: r.status, headers: Object.fromEntries(r.headers) });
  } }));
await mf.ready;
const db = await mf.getD1Database('DB'); await applySchema(db);

// the inspector: attach to the user worker's isolate
const targets = await (await fetch('http://127.0.0.1:' + freePort + '/json')).json();
const target = targets.find(t => /core:user:app$/.test(t.id) || /user:app/.test(t.webSocketDebuggerUrl)) || targets[0];
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let msgId = 0; const waiting = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); const w = typeof m.id === 'number' ? waiting.get(m.id) : undefined; if (typeof w === 'function'){ waiting.delete(m.id); w(m.result); } };
const cdp = (method, params) => new Promise(res => { const id = ++msgId; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
await cdp('Profiler.enable'); await cdp('Profiler.setSamplingInterval', { interval: 50 });

const processCpuMs = () => process.platform === 'win32'
  ? +execFileSync('powershell', ['-NoProfile', '-Command', '((Get-Process workerd -ErrorAction SilentlyContinue | Where-Object { $_.Id } | Measure-Object -Property CPU -Sum).Sum) * 1000'], { encoding: 'utf8' }).trim()
  : NaN;

const jar = {}; let csrf = '', owner = '';
async function call(method, path, body, headers){
  const h = Object.assign({ Cookie: Object.entries(jar).map(x => x.join('=')).join('; '), 'CF-Connecting-IP': '203.0.113.' + Math.floor(Math.random() * 250), 'X-D2RC-CSRF': csrf, 'X-D2RC-Owner': owner }, headers);
  if (method === 'POST'){ h.Origin = ORIGIN; if (!h['Content-Type']) h['Content-Type'] = 'application/json'; }
  const r = await mf.dispatchFetch(ORIGIN + path, { method, headers: h, body, redirect: 'manual' });
  for (const c of r.headers.getSetCookie()){ const [kv] = c.split('; '); const i = kv.indexOf('='); if (/Max-Age=0/.test(c)) delete jar[kv.slice(0, i)]; else jar[kv.slice(0, i)] = kv.slice(i + 1); }
  return { status: r.status, location: r.headers.get('Location'), text: await r.text() };
}
async function signIn(){
  const l = await call('POST', '/auth/login', 'trusted=1', { 'Content-Type': 'application/x-www-form-urlencoded' });
  const state = new URL(l.location).searchParams.get('state');
  await call('GET', '/auth/callback?code=' + B.code('100') + '&state=' + state);
  const s = JSON.parse((await call('GET', '/api/session')).text); csrf = s.csrf; owner = s.owner;
}
await signIn();
const state = async () => JSON.parse((await call('GET', '/api/sync/state')).text);
const makeBuild = (i, notes) => { const b = L.blank({ cls: 1, name: 'Bench ' + i, account: { membershipType: 3, membershipId: '100001' } });
  b.id = 'lo_bench0_' + String(i).padStart(8, '0'); b.notes = 'n'.repeat(notes);
  b.items = ['subclass', 'kinetic', 'energy', 'power', 'helmet', 'arms', 'chest', 'legs', 'class', 'ghost'].map((slot, k) => ({ slot, hash: 1000 + k, id: '69175290000' + String(i * 100 + k).padStart(8, '0'), res: 'exact', sockets: Array.from({ length: 12 }, (_, z) => 200000000 + z) }));
  return L.normalize(b); };
let op = 0; const opId = () => 'bench-op-' + String(++op).padStart(12, '0');
let made = 0;
let cursorState = null;
async function pushBuilds(count, notes){
  const s = cursorState || await state();
  const ops = Array.from({ length: count }, () => { const b = makeBuild(++made % 450, notes); return { opId: opId(), kind: 'build', id: b.id, baseRev: 0, deleted: false, body: b }; });
  // a mix of creates and updates against what exists
  const have = new Map((await db.prepare("SELECT id, rev FROM records WHERE kind = 'build'").all()).results.map(r => [r.id, r.rev]));
  for (const x of ops) x.baseRev = have.get(x.id) || 0;
  const r = await call('POST', '/api/sync/push', JSON.stringify({ owner, epoch: s.epoch, cursor: s.head, ops }));
  if (r.status !== 200) throw new Error('push ' + r.status + ' ' + r.text.slice(0, 200));
  if (cursorState) cursorState = { epoch: s.epoch, head: JSON.parse(r.text).head };
}
await call('POST', '/api/settings/game-changes', JSON.stringify({ owner, on: true }));

const reset = () => db.prepare('DELETE FROM limits').run();
async function measure(name, n, fn, prepare){
  const times = [];
  // isolate time: profile each measured request on its own, so setup requests are left out
  let busy = 0; const by = {};
  for (let i = 0; i < n; i++){
    await reset(); if (prepare) await prepare();
    await cdp('Profiler.start');
    const t0 = performance.now(); await fn(); times.push(performance.now() - t0);
    const { profile } = await cdp('Profiler.stop');
    const idle = new Set(profile.nodes.filter(x => /^\((idle)\)$/.test(x.callFrame.functionName)).map(x => x.id));
    busy += profile.samples.reduce((s, id, k) => s + (idle.has(id) ? 0 : Math.max(0, profile.timeDeltas[k] || 0)), 0) / 1000;
    if (process.env.BREAKDOWN){ const names = new Map(profile.nodes.map(x => [x.id, x.callFrame.functionName || '(anonymous)'])); profile.samples.forEach((id, k) => { const f = names.get(id); by[f] = (by[f] || 0) + Math.max(0, profile.timeDeltas[k] || 0) / 1000 / n; }); }
  }
  let proc = NaN;
  if (!prepare){ await reset(); const a = processCpuMs(); for (let i = 0; i < n * 3; i++){ if (i % 20 === 0) await reset(); await fn(); } proc = (processCpuMs() - a) / (n * 3); }
  times.sort((a, b) => a - b);
  if (process.env.BREAKDOWN) console.log(name, Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 16).map(([f, v]) => f + ' ' + v.toFixed(2)).join(' | '));
  return { scenario: name, n, isolateMsAvg: +(busy / n).toFixed(2), processMsAvg: Number.isFinite(proc) ? +proc.toFixed(1) : null, wallP95ms: +times[Math.floor(n * 0.95)].toFixed(1) };
}
const rows = [];
for (let i = 0; i < 20; i++) await call('GET', '/api/session');   // warm up
rows.push(await measure('unknown route (router only)', 40, () => call('GET', '/nothing')));
rows.push(await measure('GET /api/session', 40, () => call('GET', '/api/session')));
rows.push(await measure('public read, no session', 40, () => call('GET', '/api/public/manifest')));
rows.push(await measure('Bungie read, small answer', 40, () => call('GET', '/api/bungie/profile?components=200')));
rows.push(await measure('Bungie read, 3 MB answer streamed', 20, () => call('GET', '/api/bungie/profile?components=102,201')));
profileBytes = 12 * 1024 * 1024; cached = bigProfile();
rows.push(await measure('Bungie read, 12 MB answer streamed', 10, () => call('GET', '/api/bungie/profile?components=102,201')));
rows.push(await measure('Bungie read with token refresh', 20, () => call('GET', '/api/bungie/profile?components=200'),
  async () => { await db.prepare('UPDATE grants SET access_exp = ?1').bind(Date.now() + 120e3).run(); }));
rows.push(await measure('sign-in (login + callback + session)', 20, () => signIn()));
let pending = '';
rows.push(await measure('sign-in callback alone', 20, () => call('GET', pending),
  async () => { const l = await call('POST', '/auth/login', 'trusted=1', { 'Content-Type': 'application/x-www-form-urlencoded' }); pending = '/auth/callback?code=' + B.code('100') + '&state=' + new URL(l.location).searchParams.get('state'); }));
{ const s2 = JSON.parse((await call('GET', '/api/session')).text); csrf = s2.csrf; }
await call('POST', '/api/settings/game-changes', JSON.stringify({ owner, on: true }));
rows.push(await measure('live change (equipItem)', 20, () => call('POST', '/api/actions/equipItem', JSON.stringify({ owner, opId: opId(), characterId: '100501', itemId: '1009001' }))));
const size = n => JSON.stringify(makeBuild(1, n)).length;
cursorState = await state();
for (const count of [5, 10, 20]) rows.push(await measure('sync push, ' + count + ' builds', 20, () => pushBuilds(count, 0)));
rows.push(await measure('sync push, 1 build (' + size(0) + ' B)', 20, () => pushBuilds(1, 0)));
rows.push(await measure('sync push, 50 builds (' + Math.round(50 * size(0) / 1024) + ' kB)', 15, () => pushBuilds(50, 0)));
rows.push(await measure('sync push, 50 builds with long notes (' + Math.round(50 * size(4000) / 1024) + ' kB)', 15, () => pushBuilds(50, 4000)));
const s = await state();
rows.push(await measure('sync pull, page of 50 builds', 20, () => call('GET', '/api/sync/pull?owner=' + owner + '&epoch=' + s.epoch + '&cursor=0&base=' + s.floor)));
rows.push(await measure('account export, first page', 20, () => call('GET', '/api/account/export?owner=' + owner)));
// the owner dashboard: every request verifies the Access token (RS256) and reads the key set
await signIn();
const token = await T.token(Date.now()), adm = { 'Cf-Access-Jwt-Assertion': token };
const must = async p => { const r = await p; if (r.status !== 200) throw new Error('admin ' + r.status + ' ' + r.text.slice(0, 200)); return r; };
// admin passkeys (05I): enroll an ES256 key with the code, add an RS256 key's public key directly, then measure
const PK = authenticator(), RK = authenticator({ alg: -257 });
const waOpts = async purpose => JSON.parse((await must(call('POST', '/api/admin/wa/options', JSON.stringify({ purpose }), adm))).text).options;
{ const o = JSON.parse((await must(call('POST', '/api/admin/wa/options', JSON.stringify({ purpose: 'register', code: CODE }), adm))).text).options;
  await must(call('POST', '/api/admin/wa/verify', JSON.stringify({ purpose: 'register', response: PK.create(o, ORIGIN), nickname: 'k' }), adm)); }
await db.prepare("INSERT INTO admin_wa_credentials (cred_id, bnet_id, rp_id, public_key, alg, counter, transports, backup_eligible, backed_up, nickname, created_at) VALUES (?1, '100', 'app.test', ?2, -257, 0, '[]', 0, 0, 'r', ?3)").bind(RK.id, RK.cose, Date.now()).run();
let pendingAssert = null;
rows.push(await measure('passkey options (authenticate)', 20, () => must(call('POST', '/api/admin/wa/options', JSON.stringify({ purpose: 'authenticate' }), adm))));
rows.push(await measure('passkey step-up verify, ES256', 20, () => must(call('POST', '/api/admin/wa/verify', pendingAssert, adm)),
  async () => { pendingAssert = JSON.stringify({ purpose: 'authenticate', response: PK.get(await waOpts('authenticate'), ORIGIN) }); }));
rows.push(await measure('passkey step-up verify, RS256', 20, () => must(call('POST', '/api/admin/wa/verify', pendingAssert, adm)),
  async () => { pendingAssert = JSON.stringify({ purpose: 'authenticate', response: RK.get(await waOpts('authenticate'), ORIGIN) }); }));
await db.batch(Array.from({ length: 100 }, (_, i) => db.prepare('INSERT INTO events (at, type, actor, outcome) VALUES (?1, ?2, ?3, ?4)').bind(Date.now() - i, 'signin', 'x'.repeat(16), 'ok')));
rows.push(await measure('admin overview (Access token and passkey step-up checked)', 20, () => must(call('GET', '/api/admin/overview', undefined, adm))));
rows.push(await measure('admin events, 100 rows', 20, () => must(call('GET', '/api/admin/events', undefined, adm))));
let rv = 0;
rows.push(await measure('admin mark handled', 20, () => must(call('POST', '/api/admin/review', JSON.stringify({ id: 'news:' + (++rv), state: 'acknowledged' }), adm))));
const worker = await mf.getWorker();
const old = Date.now() - 400 * 864e5;
rows.push(await measure('daily cleanup, 2,000 expired events', 10, () => worker.scheduled({ cron: '17 4 * * *' }),
  async () => { for (let k = 0; k < 20; k++) await db.batch(Array.from({ length: 100 }, (_, i) => db.prepare('INSERT INTO events (at, type, actor, outcome) VALUES (?1, ?2, ?3, ?4)').bind(old - i, 'signin', 'x'.repeat(16), 'ok'))); }));
console.table(rows);
console.log(JSON.stringify({ at: new Date().toISOString(), node: process.version, platform: process.platform, rows }));
ws.close(); await mf.dispose(); process.exit(0);
