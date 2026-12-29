// Local CPU of the app worker, request by request (run by hand). Not a pass or fail test, and NOT Cloudflare's billed CPU:
// only a staging deployment shows that. It compares versions on one machine; part of every figure is workerd's own HTTP and
// sockets, so neither the milliseconds nor the shares say what Cloudflare counts.
//
//   node tests/cloud/cpu_bench.mjs [--against <git ref>] [--n 300] [--cold 14] [--routes equip,move] [--wait 40]
//
// The bundled worker runs alone in its own workerd process. The database (SQLite with the real schema) and the fake Bungie
// run in this process, so their work is not counted. Counted is the CPU time of workerd's event loop thread (cpu_clock.py);
// time spent waiting is not in it. (Until Dec 28 2026 this file added up profiler samples that contained waiting: with a
// Bungie that answered 40 ms later, one equip "cost" 82 instead of 22 ms. Figures from before then are not CPU time.)
// --against: the same requests against another version, taking turns, plus the same code a second time: that difference is
// the noise. --cold: a new process for every sample, its first and second request. --wait: slower answers, as a check that
// waiting does not count. Needs: npm ci in worker/app, Python.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import readline from 'node:readline';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { fakeBungie, migrationStatements, key } from './harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = path.resolve(HERE, '../..'), APP = path.join(REPO, 'worker/app');
const require = createRequire(path.join(APP, 'package.json')), esbuild = require('esbuild'), WORKERD = require('workerd').default;
const arg = (name, or) => { const i = process.argv.indexOf('--' + name); return i < 0 ? or : process.argv[i + 1]; };
const N = +arg('n', 100), COLD = +arg('cold', 0), WAIT = +arg('wait', 0), REF = arg('against', '');
const sleep = ms => new Promise(r => setTimeout(r, ms)), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'd2rc-cpu-'));
const at = (list, p) => { const a = [...list].sort((x, y) => x - y); return a[Math.max(0, Math.ceil(p * a.length) - 1)]; };

/* ---------- the clock ---------- */
const py = spawn(process.platform === 'win32' ? 'python' : 'python3', [path.join(HERE, 'cpu_clock.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = readline.createInterface({ input: py.stdout })[Symbol.asyncIterator](); await lines.next();
const cpu = async pid => { py.stdin.write(pid + '\n'); return +(await lines.next()).value; };

/* ---------- the worker's code ---------- */
function sourceOf(ref){
  if (!ref) return path.join(APP, 'src');
  const dir = path.join(TMP, 'ref'); fs.mkdirSync(dir, { recursive: true });
  for (const f of execFileSync('git', ['ls-tree', '-r', '--name-only', ref, 'worker/app/src', 'loadouts.js'], { cwd: REPO, encoding: 'utf8' }).trim().split('\n')){
    const to = path.join(dir, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, execFileSync('git', ['show', ref + ':' + f], { cwd: REPO, maxBuffer: 1 << 26 }));
  }
  return path.join(dir, 'worker/app/src');
}
async function bundle(src){
  const r = await esbuild.build({ entryPoints: [path.join(src, 'index.js')], bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', write: false, logLevel: 'silent', keepNames: false,
    nodePaths: [path.join(APP, 'node_modules')], conditions: ['workerd', 'worker', 'browser'], mainFields: ['browser', 'module', 'main'], external: ['node:*', 'cloudflare:*'], define: { D2CC_BUILD: '"bench"' } });
  return r.outputFiles[0].text;
}

/* ---------- one worker process with its database and its Bungie ---------- */
const body = q => new Promise(res => { const p = []; q.on('data', d => p.push(d)); q.on('end', () => res(Buffer.concat(p))); });
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const agent = new http.Agent({ keepAlive: true, maxSockets: 4 });
const KEYS = { t: key(), h: key() };
const count = { trips: 0, calls: 0 };
function backing(){   // what survives a cold start: the database, the fake Bungie, the browser's sign-in
  const db = new DatabaseSync(':memory:'); for (const s of migrationStatements()) db.exec(s);
  const B = fakeBungie(); B.user('100');
  return { db, B, jar: {}, csrf: '', owner: '', op: 0 };
}
async function start(text, S){
  const cache = new Map(), changed = S.db.prepare('SELECT total_changes() AS n, last_insert_rowid() AS r');
  const query = ({ sql, params }) => {
    let st = cache.get(sql); if (!st){ st = S.db.prepare(sql); st.setReturnArrays(true); cache.set(sql, st); }
    const b = changed.get(), rows = st.all(...(params || [])), a = changed.get();
    return { success: true, results: { columns: st.columns().map(c => c.name), rows }, meta: { duration: 0.1, changes: a.n - b.n, last_row_id: a.r, changed_db: a.n !== b.n, size_after: 1, rows_read: rows.length, rows_written: a.n - b.n } };
  };
  const d1 = http.createServer(async (q, s) => {
    const j = JSON.parse(await body(q)); count.trips++; let out;
    S.db.exec('BEGIN'); try { out = (Array.isArray(j) ? j : [j]).map(query); S.db.exec('COMMIT'); } catch (e){ S.db.exec('ROLLBACK'); out = { success: false, error: String(e.message) }; }
    if (WAIT) await sleep(WAIT); s.writeHead(200, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(Array.isArray(j) || !Array.isArray(out) ? out : out[0]));
  });
  const bungie = http.createServer(async (q, s) => {
    const b = await body(q); count.calls++; if (WAIT) await sleep(WAIT);
    const r = await S.B.fetch('https://www.bungie.net' + q.url, { method: q.method, headers: q.headers, body: b.length ? b.toString() : undefined }); s.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=0' }); s.end(await r.text());
  });
  const dp = await listen(d1), bp = await listen(bungie), probe = http.createServer(), port = await listen(probe); await new Promise(r => probe.close(r));
  const dir = fs.mkdtempSync(path.join(TMP, 'w-')); fs.writeFileSync(path.join(dir, 'w.js'), text);
  const vars = { APP_ORIGIN: 'https://app.test', BUNGIE_CLIENT_ID: '4242', BUNGIE_CLIENT_SECRET: 'not-a-real-key', BUNGIE_API_KEY: 'fake-api-key', TOKEN_KEY_CURRENT: '1', TOKEN_KEY_V1: KEYS.t, HASH_KEY: KEYS.h, WRITES_ENABLED: 'true' };
  fs.writeFileSync(path.join(dir, 'c.capnp'), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = ( services = [ (name="app", worker=( modules=[(name="w.js", esModule=embed "w.js")], compatibilityDate="2026-11-01", globalOutbound="bungie",
  bindings=[ ${Object.entries(vars).map(([k, v]) => `(name=${JSON.stringify(k)}, text=${JSON.stringify(v)})`).join(', ')},
    (name="DB", wrapped=(moduleName="cloudflare-internal:d1-api", innerBindings=[(name="fetcher", service="d1")])) ])),
  (name="d1", external=(address="127.0.0.1:${dp}", http=())), (name="bungie", external=(address="127.0.0.1:${bp}", http=())) ],
  sockets=[(name="http", address="127.0.0.1:${port}", http=(forwardedProtoHeader="X-Forwarded-Proto"), service="app")] );`);
  const wd = spawn(WORKERD, ['serve', path.join(dir, 'c.capnp')], { stdio: ['ignore', 'ignore', 'pipe'] }); let err = ''; wd.stderr.on('data', d => { err += d; });
  const X = { pid: wd.pid };
  X.call = (method, p, b, h) => new Promise((res, rej) => {
    const H = Object.assign({ Host: 'app.test', 'X-Forwarded-Proto': 'https', Cookie: Object.entries(S.jar).map(x => x.join('=')).join('; '), 'CF-Connecting-IP': '203.0.113.7', 'X-D2RC-CSRF': S.csrf, 'X-D2RC-Owner': S.owner }, method === 'POST' ? { Origin: 'https://app.test', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b || '') } : {}, h);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: H, agent }, async s => {
      const t = (await body(s)).toString();
      for (const c of s.headers['set-cookie'] || []){ const kv = c.split('; ')[0], i = kv.indexOf('='); if (/Max-Age=0/.test(c)) delete S.jar[kv.slice(0, i)]; else S.jar[kv.slice(0, i)] = kv.slice(i + 1); }
      res({ status: s.statusCode, location: s.headers.location, text: t });
    }); r.on('error', rej); r.end(b);
  });
  for (let i = 0; ; i++){ try { await new Promise((res, rej) => { const c = net.connect(port, '127.0.0.1', () => { c.destroy(); res(); }); c.on('error', rej); }); break; } catch { if (i > 100) throw new Error('the worker did not start: ' + err.slice(0, 600)); await sleep(50); } }
  X.signIn = async () => {
    const l = await X.call('POST', '/auth/login', 'trusted=1', { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': 9 });
    await X.call('GET', '/auth/callback?code=' + S.B.code('100') + '&state=' + new URL(l.location).searchParams.get('state'));
    const s = JSON.parse((await X.call('GET', '/api/session')).text); S.csrf = s.csrf; S.owner = s.owner;
    await X.call('POST', '/api/settings/game-changes', JSON.stringify({ owner: S.owner, on: true }));
  };
  const act = (name, b) => X.call('POST', '/api/actions/' + name, JSON.stringify(Object.assign({ owner: S.owner, opId: 'bench-op-' + String(++S.op).padStart(12, '0'), characterId: '100501', itemId: '1009001' }, b)));
  const move = b => act('transferItem', Object.assign({ itemReferenceHash: 111, stackSize: 1, transferToVault: true }, b));
  X.routes = {
    router: [404, () => X.call('GET', '/nothing')], session: [200, () => X.call('GET', '/api/session')], read: [200, () => X.call('GET', '/api/bungie/profile?components=102,200,201,205')], item: [200, () => X.call('GET', '/api/bungie/item?item=1009001&components=307')],
    renewal: [200, () => { S.db.exec('UPDATE grants SET access_exp = ' + (Date.now() + 120e3)); return X.call('GET', '/api/bungie/profile?components=200'); }],
    equip: [200, () => act('equipItem')], lock: [200, () => act('setLockState', { state: true })], move: [200, () => move()], moveOut: [200, () => move({ itemId: '1009002', itemReferenceHash: 222, transferToVault: false })],
    pull: [200, () => act('pullFromPostmaster', { itemReferenceHash: 111, stackSize: 1 })], refused: [409, () => move({ transferToVault: false })], syncState: [200, () => X.call('GET', '/api/sync/state')]
  };
  X.measure = async name => {   // CPU of one request, waiting time beside it
    const [want, go] = X.routes[name]; S.db.exec('DELETE FROM limits'); S.B.writes.length = S.B.calls.length = 0;
    const a = await cpu(X.pid), t = performance.now(), r = await go(), wall = performance.now() - t; await sleep(3); const b = await cpu(X.pid);
    if (r.status !== want) throw new Error(name + ' answered ' + r.status + ' ' + r.text.slice(0, 200));
    return { cpu: b - a, wall };
  };
  X.stop = async () => { const gone = new Promise(r => wd.on('exit', r)); wd.kill(); for (const s of [d1, bungie]){ s.close(); s.closeAllConnections(); } await gone; };
  return X;
}

/* ---------- measuring ---------- */
const ROUTES = arg('routes', 'router,session,read,item,renewal,equip,lock,move,moveOut,pull,refused,syncState').split(',');
const now = await bundle(sourceOf('')), versions = REF ? { ['before (' + REF.slice(0, 12) + ')']: await bundle(sourceOf(REF)), now, 'now, again': now } : { now }, names = Object.keys(versions);
const ms = x => x.toFixed(2).padStart(7), row = (r, v, l, extra) => console.log(r.padEnd(10), v.padEnd(24), 'n', String(l.length).padStart(4), ' p50', ms(at(l, .5)), ' p90', ms(at(l, .9)), ' p95', ms(at(l, .95)), ' max', ms(at(l, 1)), extra || '');
// 95 % range of the difference of two medians, by drawing again from the samples
const range = (a, b) => { const d = [], pick = l => at(Array.from(l, () => l[Math.floor(Math.random() * l.length)]), .5); for (let i = 0; i < 1500; i++) d.push(pick(b) - pick(a)); return [at(d, .025), at(d, .975)]; };
const versus = (a, b) => { const [lo, hi] = range(a, b), d = at(b, .5) - at(a, .5); return '| ' + (d > 0 ? '+' : '') + d.toFixed(2) + ' ms (' + lo.toFixed(2) + ' to ' + hi.toFixed(2) + '), ' + (d / at(a, .5) * 100).toFixed(0) + ' %'; };
console.log(new Date().toISOString(), 'node', process.version, process.platform, os.cpus()[0].model.trim(), '| CPU ms of the event loop thread, waiting not included' + (WAIT ? ', every answer ' + WAIT + ' ms later' : ''));

const P = {}; for (const v of names){ const S = backing(), X = await start(versions[v], S); await X.signIn(); P[v] = X; }
const D = {};
for (let i = -40; i < N; i++) for (const r of ROUTES){   // 40 rounds first, not counted; then the versions take turns, in changing order
  const order = names.map((_, k) => names[(k + i + 40 * names.length) % names.length]); if (i & 1) order.reverse();
  for (const v of order){ const m = await P[v].measure(r); if (i >= 0) ((D[r] ||= {})[v] ||= []).push(m); }
}
console.log('\nWARM'); const far = [];
for (const r of ROUTES) for (const v of names){
  count.trips = count.calls = 0; await P[v].measure(r); const l = D[r][v].map(m => m.cpu);
  for (const m of D[r][v]) if (m.cpu > 10 * at(l, .5)) far.push(r + ' ' + v + ': ' + m.cpu.toFixed(1) + ' ms CPU, ' + m.wall.toFixed(1) + ' ms wall');
  row(r, v, l, '| ' + count.trips + ' trips, ' + count.calls + ' calls | wall p50 ' + at(D[r][v].map(m => m.wall), .5).toFixed(0) + ' ms ' + (v === names[0] ? '' : versus(v === names[1] ? D[r][names[0]].map(m => m.cpu) : D[r][names[1]].map(m => m.cpu), l)));
}
if (far.length) console.log('\nMore than ten times the median:\n  ' + far.join('\n  '));
for (const v of names) await P[v].stop();
if (COLD){
  console.log('\nCOLD: a new process for every sample, its first two requests (starting the process and loading the code come before them)');
  const S = backing(); { const X = await start(now, S); await X.signIn(); await X.stop(); } const K = {};
  for (let i = 0; i < COLD; i++) for (const r of ROUTES.filter(x => ['equip', 'move', 'read'].includes(x))) for (const v of i & 1 ? [...names].reverse() : names){
    const X = await start(versions[v], S), k = (K[r] ||= {})[v] ||= { first: [], second: [] }; k.first.push((await X.measure(r)).cpu); k.second.push((await X.measure(r)).cpu); await X.stop();
  }
  for (const r in K) for (const w of ['first', 'second']) for (const v of names) row(r + ' ' + (w === 'first' ? '1st' : '2nd'), v, K[r][v][w], v === names[1] ? versus(K[r][names[0]][w], K[r][v][w]) : '');
}
py.kill(); agent.destroy(); await sleep(200); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* Windows lets go of it later */ }
process.exit(0);
