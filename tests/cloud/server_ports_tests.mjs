// The local test server (server.mjs) never asks for a port number it does not hold: node tests/cloud/server_ports_tests.mjs
// Twelve page tests start it, several at once. It used to pick a free port, close it and open it again; another program took the
// port in between (Page tests run 51736349358). Run by e2e_cloud_unit.py with the other suites of this folder.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { suite } from './harness.mjs';
import { start, holdPort } from './server.mjs';
const { ok, done } = suite();
const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));

const listen = port => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(port, '127.0.0.1', () => res(s)); });
const shut = s => new Promise(r => s.close(r));
const isFree = async port => { try { await shut(await listen(port)); return true; } catch { return false; } };
// an answer, or 'no answer' when the time is up: a check then fails by its name instead of hanging
const within = (p, ms = 20e3) => { let t; return Promise.race([p, new Promise(r => { t = setTimeout(() => r('no answer'), ms); })]).finally(() => clearTimeout(t)); };
// the certificate the local servers use (localhost, 127.0.0.1), as their package ships it: every answer is checked against it
const CERT = (/-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/.exec(fs.readFileSync(createRequire(new URL('../../worker/app/package.json', import.meta.url)).resolve('miniflare'), 'utf8')) || [''])[0];
const get = (url, headers, method, ca = CERT) => new Promise((res, rej) => https.request(url, { method: method || 'GET', timeout: 20e3, ca, agent: false, headers, lookup: (h, o, cb) => o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4) },
  r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res({ status: r.statusCode, location: r.headers.location || '', body: b })); }).on('timeout', function(){ this.destroy(new Error('no answer in 20 s')); }).on('error', rej).end());
const sockets = () => process.getActiveResourcesInfo().filter(x => /^(TCP|Pipe|Process)/.test(x)).length;
const portOf = u => +new URL(u).port;
const tidy = dir => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch (e){ console.log('  could not remove ' + dir + ': ' + e.code); } };   // must not hide what really failed
// until no more than `want` are open, 5 s at most: closing is finished by the system a moment after it was asked for
const settle = async want => { for (let i = 0; i < 100 && sockets() > want; i++) await new Promise(r => setTimeout(r, 50)); return sockets(); };

// ---- the gap: another program tries to take the number between the choice and the use ----
{ const steal = async claim => { const c = await claim(); let thief = null; try { thief = await listen(c.port); } catch { /* it is held */ }
    let usable = true; if (!c.held){ try { await shut(await listen(c.port)); } catch (e){ usable = e.code; } }
    if (thief) await shut(thief); if (c.held) await c.held.close(); return { taken: !!thief, usable }; };
  const old = await steal(async () => { const s = await listen(0), port = s.address().port; await shut(s); return { port }; });
  ok(old.taken && old.usable === 'EADDRINUSE', 'negative control: a port that is chosen, closed and opened again can be taken in between, and this check sees it', old);
  const now = await steal(async () => { const held = await holdPort(); return { port: held.port, held }; });
  ok(!now.taken, 'a held port cannot be taken before the server behind it is up', now);
  const src = fs.readFileSync(SERVER, 'utf8'), ports = [...src.matchAll(/\bport: ([^,}]+),/g)].map(m => m[1]).filter(x => x !== 'srv.address().port' && x !== 'target');   // target: where the held port connects to
  ok(ports.length === 2 && ports.every(x => x === '0') && (src.match(/\.listen\(/g) || []).length === 1, 'server.mjs lets the system choose every port when it is opened', ports); }

// ---- the held port itself ----
{ const base = sockets(), many = await Promise.all(Array.from({ length: 40 }, holdPort));
  ok(new Set(many.map(x => x.port)).size === 40, '40 ports held at once are 40 different ports');
  await Promise.all(many.map(x => x.close()));
  ok(await settle(base) <= base && (await Promise.all(many.map(x => isFree(x.port)))).filter(Boolean).length >= 38, 'and all are given back when closed', [sockets(), base]);
  const h = await holdPort(), early = await within(new Promise(r => { const c = net.connect(h.port, '127.0.0.1'); c.on('close', () => r('closed')); c.on('error', () => {}); }));
  ok(early === 'closed', 'a connection before the app is up is refused, not left waiting');
  const big = Buffer.alloc(20e6, 'x'), behind = net.createServer(c => { c.on('error', () => {}); c.once('data', () => c.end(big)); });
  await new Promise(r => behind.listen(0, '127.0.0.1', r)); h.forward(behind.address().port);
  const slow = await within(new Promise(r => { let n = 0; const c = net.connect(h.port, '127.0.0.1', () => c.write('go')); c.on('data', d => { n += d.length; c.pause(); setImmediate(() => c.resume()); }); c.on('close', () => r(n)); }));
  ok(slow === big.length, 'a large answer to a slow reader arrives whole', slow);
  const half = await within(new Promise(r => { let n = 0; const c = net.connect({ port: h.port, host: '127.0.0.1', allowHalfOpen: true }, () => c.end('go')); c.on('data', d => n += d.length); c.on('end', () => r(n)); }));
  ok(half === big.length, 'also to a reader that has already ended its own side', half);
  await shut(behind);
  const dead = await within(new Promise(r => { const c = net.connect(h.port, '127.0.0.1'); c.on('close', () => r('closed')); c.on('error', () => {}); }));
  ok(dead === 'closed', 'when the app behind it is gone, a connection ends');
  const held = net.connect(h.port, '127.0.0.1'); held.on('error', () => {}); const closed = await within(h.close());
  ok(closed !== 'no answer' && h.connections() === 0, 'closing ends open connections too', closed);
  held.destroy(); }

// ---- several servers at once, each its own process, as the page tests run them ----
{ const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'd2rc-ports-')), N = 5;
  const run = () => { const p = spawn(process.execPath, [SERVER, '--site'], { stdio: ['pipe', 'pipe', 'pipe'], env: Object.assign({}, process.env, { TMPDIR: tmp, TEMP: tmp, TMP: tmp }) });
    let buf = '', err = ''; const wait = []; p.stderr.on('data', d => err += d);
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0){ const l = buf.slice(0, i); buf = buf.slice(i + 1); const w = wait.shift(); if (w) w(l); } });
    const gone = new Promise(r => p.on('exit', c => { r(c); wait.splice(0).forEach(w => w('')); })), line = () => new Promise(r => wait.push(r));
    return { p, gone, ready: line().then(l => { if (!l) throw new Error('did not start: ' + err.slice(-400)); return JSON.parse(l); }), ask: t => { const l = line(); p.stdin.write(t + '\n'); return l.then(JSON.parse); } }; };
  const all = Array.from({ length: N }, run);
  try {
    const info = await within(Promise.all(all.map(x => x.ready)), 90e3);   // 9 s on a single busy core
    if (info === 'no answer') throw new Error(N + ' servers were not all up after 90 s');
    const ports = info.flatMap(i => [portOf(i.origin), i.bungiePort]);
    ok(new Set(ports).size === 2 * N && ports.every(p => p > 0), N + ' servers started at once: every port is a different one', ports);
    const page = await Promise.all(info.map(i => get(i.origin + '/index.html'))), ses = await Promise.all(info.map(i => get(i.origin + '/api/session')));
    ok(page.every(r => r.status === 200 && /<!doctype html/i.test(r.body)) && ses.every(r => r.status === 200 && JSON.parse(r.body).signedIn === false), 'each answers on its own address: site and app');
    const blind = await get(info[0].origin + '/index.html', undefined, 'GET', []).then(() => 'accepted', e => e.code);
    ok(CERT && /CERT/.test(blind), 'the held port leaves TLS alone: the certificate is the server\'s own, and a client that does not know it refuses', blind);
    const login = (from) => Promise.all(info.map((i, k) => get(i.origin + '/auth/login', { Origin: info[(k + from) % N].origin, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': 0 }, 'POST')));
    const mine = await login(0), other = await login(1);
    const back = await Promise.all(info.map(i => get('https://127.0.0.1:' + i.bungiePort + '/en/OAuth/Authorize?state=abc')));
    ok(back.every((r, k) => r.status === 302 && r.location.startsWith(info[k].origin + '/auth/callback?')), 'each sign-in stand in sends the browser back to its own app', back.map(r => r.location));
    ok(mine.every(r => r.status === 303) && other.every(r => r.status === 403), 'each app starts a sign-in for its own address and refuses the address of another one', [mine, other].map(x => x.map(r => [r.status, r.body.slice(0, 60)])));
    await all[0].ask("sql INSERT INTO events (at, type, actor, outcome) VALUES (1, 'only_here', 'x', 'ok')");
    const seen = await Promise.all(all.map(x => x.ask("sql SELECT count(*) AS n FROM events WHERE type = 'only_here'")));
    ok(seen.map(r => r[0].n).join() === [1].concat(Array(N - 1).fill(0)).join(), 'what one stores, the others do not have', seen);
    all.forEach(x => x.p.stdin.end());
    const codes = await within(Promise.all(all.map(x => x.gone)));
    ok(Array.isArray(codes) && codes.every(c => c === 0), 'all stop cleanly when their input closes', codes);
    ok((await Promise.all(ports.map(isFree))).filter(Boolean).length >= 2 * N - 1, 'and their ports are free again');
    ok(!fs.readdirSync(tmp).some(f => f.startsWith('d2rc-site-')), 'no site folder is left behind', fs.readdirSync(tmp));
  } catch (e){ ok(false, 'the servers started at once can be used', String(e && e.stack).slice(0, 500)); }
  finally { all.forEach(x => x.p.kill()); await within(Promise.all(all.map(x => x.gone))); tidy(tmp); } }

// ---- again and again in one process, and a start that fails half way ----
{ const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'd2rc-ports-')), keep = {}; for (const k of ['TMPDIR', 'TEMP', 'TMP']){ keep[k] = process.env[k]; process.env[k] = tmp; }
  const left = () => fs.readdirSync(tmp).filter(f => f.startsWith('d2rc-site-')).length;
  try {
    const first = await start({}, { site: true }); await first.stop(); const base = await settle(0), used = [];   // the first run opens what the libraries keep
    for (let i = 0; i < 4; i++){ const s = await start({}, { site: true }); try { used.push(portOf(s.origin)); const r = await get(s.origin + '/api/session'); if (r.status !== 200) used.push('status ' + r.status); } finally { await s.stop(); await s.stop(); } }
    const after = await settle(base);
    ok(used.length === 4 && after <= base && left() === 0, 'four starts and stops leave no socket, process or folder behind (a second stop is harmless)', { used, base, after, left: left() });
    let failed = ''; try { await start({ BROKEN: () => {} }, { site: true }); } catch (e){ failed = e.name; }
    const rest = await settle(base);
    ok(failed && rest <= base && left() === 0, 'a start that fails half way gives back its port and its folder', { failed, rest, base, left: left() });
  } catch (e){ ok(false, 'servers can be started and stopped again and again', String(e && e.stack).slice(0, 500)); }
  finally { for (const k in keep) if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; tidy(tmp); } }
process.exit(done() ? 1 : 0);
