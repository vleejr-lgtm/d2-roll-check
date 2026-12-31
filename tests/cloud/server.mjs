// The real bundled app worker running inside workerd (Miniflare) over HTTPS on localhost, with a local D1 and a fake
// Bungie in front of every outbound call. Used by e2e_cloud.py (real browser cookies) and by hand. A second local
// worker stands in for bungie.net's sign-in page. Nothing leaves this machine. Prints one JSON line when ready and
// stops when stdin closes.
//   node tests/cloud/server.mjs            serve
//   node tests/cloud/server.mjs --bundle   bundle only (checks the worker builds for workerd)
// --admin also sets up a mocked Cloudflare Access team (access.mjs); the stdin command `access` prints a token.
import { createRequire } from 'node:module';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBungie, key, applySchema, Miniflare, convertV4MiniflareOptions } from './harness.mjs';
import { accessTeam, accessEnv, TEAM } from './access.mjs';
import { makeCode } from './passkey.mjs';

const require = createRequire(new URL('../../worker/app/package.json', import.meta.url));
const esbuild = require('esbuild');
// read wrangler.toml's own keep_names, never hardcode it here: the point is that this test bundle tracks the real
// deployment's config, so a future flip of that one line (confirmed Dec 1 2026 to break src/adminpage.js, see its
// own header) is caught here too, not only by a real `wrangler deploy --dry-run` nobody runs on every change.
// Wrangler's own default (undocumented in this file, confirmed empirically) is true when the line is absent.
function wranglerKeepNames(){
  const text = fs.readFileSync(new URL('../../worker/app/wrangler.toml', import.meta.url), 'utf8');
  const m = /^\s*keep_names\s*=\s*(true|false)\s*$/m.exec(text);
  return m ? m[1] === 'true' : true;
}
export async function bundle(edge){
  const idx = fileURLToPath(new URL('../../worker/app/src/index.js', import.meta.url)), eg = fileURLToPath(new URL('./edgeworker.js', import.meta.url));
  // --edge: the same worker behind a stand in for the two Cloudflare Access applications (edgeworker.js), tests only
  const r = await esbuild.build({ ...(edge ? { stdin: { contents: 'import app from ' + JSON.stringify(idx) + '; import { makeEdge } from ' + JSON.stringify(eg) + '; export default makeEdge(app);', resolveDir: path.dirname(idx), sourcefile: 'edge-entry.js' } } : { entryPoints: [idx] }), bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', write: false, logLevel: 'silent',
    keepNames: wranglerKeepNames(),
    // resolve packages the way Wrangler does for Workers (the passkey library's dependencies need it)
    conditions: ['workerd', 'worker', 'browser'], mainFields: ['browser', 'module', 'main'] });
  return r.outputFiles[0].text;
}
// The app must know its own address before it starts, so its port has to be known first. Asking for a free port, closing it and
// opening it again leaves a gap in which any other connection can take it (Page tests run 51736349358). So the port is opened
// once, by this process, on a number the system chooses, and stays open: it passes the bytes on, TLS and all, to the app, which
// listens on a port of its own that the system chose as well. No number is ever given back and asked for again.
export function holdPort(){
  let target = 0; const open = new Set();
  const track = x => { open.add(x); x.on('close', () => open.delete(x)); return x; };
  const srv = net.createServer({ allowHalfOpen: true }, c => {
    track(c).on('error', () => {});
    if (!target){ c.destroy(); return; }   // nothing behind it yet: refused, never left waiting
    const up = track(net.connect({ port: target, host: '127.0.0.1', allowHalfOpen: true }));
    up.on('error', () => c.destroy()); c.on('close', () => up.destroy());
    c.pipe(up); up.pipe(c);   // each direction ends by itself, after its last byte, as it would without this in between
  });
  return new Promise((res, rej) => { srv.once('error', rej); srv.listen(0, '127.0.0.1', () => res({ port: srv.address().port, forward: p => { target = p; }, connections: () => open.size,
    close: () => Promise.all([new Promise(done => srv.close(done)), ...[...open].map(x => new Promise(done => { x.once('close', done); x.destroy(); }))]) })); });
}
const portOf = url => +new URL(url).port;   // the port a server really got, read after it was opened

export async function start(extra, opts = {}){
  const undo = [];   // what is running, newest last: also cleaned up when a later step fails
  const stop = async () => { let bad; while (undo.length){ try { await undo.pop()(); } catch (e){ bad = bad || e; } } if (bad) throw bad; };
  try { return await startAll(extra, opts, undo, stop); }
  catch (e){ await stop().catch(() => {}); throw e; }
}
async function startAll(extra, opts, undo, stop){
  const { Response: MfResponse } = require('miniflare');
  const front = await holdPort(); undo.push(() => front.close());
  const B = fakeBungie(), origin = 'https://localhost:' + front.port;
  B.user('100');
  const bindings = Object.assign({ APP_ORIGIN: origin, BUNGIE_CLIENT_ID: '4242', BUNGIE_CLIENT_SECRET: 'not-a-real-key', BUNGIE_API_KEY: 'fake-api-key',
    TOKEN_KEY_CURRENT: '1', TOKEN_KEY_V1: key(), HASH_KEY: key(), WRITES_ENABLED: 'false' }, extra);
  const access = opts.admin ? await accessTeam() : null;
  // --admin: a first passkey enrollment code for this local origin (localhost), as the owner would set it
  if (access && opts.edge) bindings.EDGE = { team: TEAM, aud: accessEnv.ACCESS_AUD, email: accessEnv.ADMIN_ACCESS_EMAILS, kid: access.jwk.kid, privateJwk: access.privateJwk };
  if (access) Object.assign(bindings, accessEnv, { ADMIN_BNET_IDS: '100', ADMIN_WA_ENROLL_CODE: makeCode('e', '100', 'localhost', Date.now() + 59 * 60e3) });
  // --site: the real site files too, built as the worker would serve them (with their security headers).
  // --site --gateway-reads (Phase B acceptance): the same real build() path, but with build-site.mjs's own
  // --gateway-reads option (no apiKey field in config.js at all) -- an actual gateway-only build, not a
  // simulation of one, served by the real worker exactly as a production deployment would.
  let assets;
  if (opts.site){
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2rc-site-')); undo.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const { build } = await import('../../worker/app/build-site.mjs');
    build(opts.gatewayReads ? { out: dir, build: 'e2e', gatewayReads: true } : { out: dir, build: 'e2e', local: true });
    assets = { directory: dir, binding: 'ASSETS', run_worker_first: ['/', '/api/*', '/auth/*', '/admin', '/admin/*'], routerConfig: { has_user_worker: true }, assetConfig: { html_handling: 'none', not_found_handling: 'none' } };
  }
  const mf = new Miniflare(convertV4MiniflareOptions({ cf: false, modules: true, script: await bundle(opts.edge), compatibilityDate: '2026-11-01', port: 0, host: '127.0.0.1', https: true,
    d1Databases: { DB: 'e2e' }, bindings, ...(assets ? { assets } : {}),
    outboundService: async req => {
      const u = new URL(req.url), body = req.method === 'POST' ? await req.text() : undefined;
      if (access && u.hostname === TEAM && u.pathname === '/cdn-cgi/access/certs'){ const c = access.certs(); return new MfResponse(await c.text(), { status: c.status, headers: Object.fromEntries(c.headers) }); }
      // the fake Bungie issues a code the first time it sees it, as if its sign-in page had
      if (u.pathname === '/Platform/App/OAuth/Token/'){ const c = new URLSearchParams(body).get('code'); if (c && c.startsWith('web-')) B.codes.set(c, c.split('-')[1]); }
      const r = await B.fetch(req.url, { method: req.method, headers: Object.fromEntries(req.headers), body });
      return new MfResponse(await r.text(), { status: r.status, headers: Object.fromEntries(r.headers) });
    } }));
  undo.push(() => mf.dispose());
  front.forward(portOf(await mf.ready));
  await applySchema(await mf.getD1Database('DB'));
  // the global write switch (writemode.js), open for everyone as on a deployment that sends changes; off by itself
  await (await mf.getD1Database('DB')).prepare("INSERT INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('*', '*', 3, 0)").run();
  // stands in for www.bungie.net/en/OAuth/Authorize: approves at once and sends the browser back with a code
  const site = new Miniflare(convertV4MiniflareOptions({ cf: false, modules: true, port: 0, host: '127.0.0.1', https: true, compatibilityDate: '2026-11-01',
    script: `export default { fetch(req){ const u = new URL(req.url);
      if (u.pathname !== '/en/OAuth/Authorize') return new Response('<!doctype html><title>other site</title>', { headers: { 'Content-Type': 'text/html' } });
      const back = '${origin}/auth/callback?code=web-100-' + crypto.randomUUID() + '&state=' + encodeURIComponent(u.searchParams.get('state') || '');
      return new Response(null, { status: 302, headers: { Location: back } }); } }` }));
  undo.push(() => site.dispose());
  const bungiePort = portOf(await site.ready);
  return { origin, bungiePort, B, mf, site, access, enrollCode: bindings.ADMIN_WA_ENROLL_CODE || '', front, stop };
}

if (process.argv[1] && process.argv[1].endsWith('server.mjs')){
  if (process.argv.includes('--bundle')){ console.log('bundle ok: ' + (await bundle()).length + ' bytes'); process.exit(0); }
  // --writes-enabled (05M Phase 1): the real toggle staging alone carries, never a simulation of it
  const extra = process.argv.includes('--writes-enabled') ? { WRITES_ENABLED: 'true' } : {};
  const s = await start(extra, { site: process.argv.includes('--site'), admin: process.argv.includes('--admin'), edge: process.argv.includes('--edge'), gatewayReads: process.argv.includes('--gateway-reads') });
  console.log(JSON.stringify({ origin: s.origin, bungiePort: s.bungiePort, enrollCode: s.enrollCode }));
  process.stdin.resume();
  let part = '';   // a long command arrives in several pieces: only whole lines are run
  process.stdin.on('data', async d => {
    const lines = (part + String(d)).split('\n'); part = lines.pop();
    for (const line of lines.map(x => x.trim()).filter(Boolean)){
      if (line === 'tokens') console.log(JSON.stringify({ issued: s.B.issued, writes: s.B.writes.length, tokenCalls: s.B.tokenCalls() }));
      else if (line === 'access') console.log(JSON.stringify({ token: s.access ? await s.access.token(Date.now()) : '' }));
      // test only: tokens the real Access edge would make (older than the one hour limit, expired, for another application)
      else if (line.startsWith('access ')){ const k = line.slice(7), sec = Math.floor(Date.now() / 1000);
        const claims = k === 'stale' ? { iat: sec - 3700, exp: sec + 3600 } : k === 'expired' ? { iat: sec - 7300, exp: sec - 10 } : k === 'other-app' ? { aud: ['c'.repeat(64)] } : {};
        console.log(JSON.stringify({ token: s.access ? await s.access.token(Date.now(), claims) : '' })); }
      // test only: the next outbound call of one kind misbehaves (harness.mjs misbehave names)
      else if (line.startsWith('next ')){ const [, kind, how] = line.split(' ');
        // 'code:<n>' answers that call with a Bungie refusal of that ErrorCode
        const c = /^code:(\d+)(?:\/(\d+))?$/.exec(how);   // code:36/3 = and asks for 3 seconds
        s.B.queue(kind, c ? () => new Response(JSON.stringify({ ErrorCode: +c[1], ErrorStatus: 'Fixture' + c[1], Message: 'Fixture refusal ' + c[1], ThrottleSeconds: +c[2] || 0 }), { headers: { 'Content-Type': 'application/json' } }) : how);
        console.log('{"ok":true}'); }
      else if (line.startsWith('items ')){ Object.assign(s.B.users['100'].items, JSON.parse(line.slice(6))); console.log('{"ok":true}'); }
      else if (line === 'writes') console.log(JSON.stringify(s.B.writes.map(w => ({ op: w.path.split('/').filter(Boolean).pop(), id: String(w.body.itemId || '') }))));
      // test only: the same with the account whose sign-in carried it; and another player, or this one's memberships
      else if (line === 'writers') console.log(JSON.stringify(s.B.writes.map(w => ({ op: w.path.split('/').filter(Boolean).pop(), id: String(w.body.itemId || ''), bnet: w.bnet, at: w.at }))));
      else if (line.startsWith('user ')){ const [, id, o] = /^user (\d+) (.*)$/.exec(line); if (s.B.users[id]) Object.assign(s.B.users[id], JSON.parse(o)); else s.B.user(id, JSON.parse(o)); console.log('{"ok":true}'); }
      // test only: a Bungie whose single item read is <ms> behind (off: 'late off'), a move made in another app, what it was asked
      else if (line.startsWith('late ')){ const v = line.slice(5); s.B.late = v === 'off' ? null : { ms: +v, at: {} }; console.log('{"ok":true}'); }
      else if (line.startsWith('lag ')){ s.B.late.ms = +line.slice(4); console.log('{"ok":true}'); }   // only the delay: what was moved stays moved
      else if (line.startsWith('elsewhere ')){ const [, id, c] = line.split(' '); s.B.moveTo(id, c === 'vault' ? '' : c); console.log('{"ok":true}'); }
      else if (line === 'where') console.log(JSON.stringify(Object.fromEntries(Object.entries(s.B.late ? s.B.late.at : {}).map(([k, v]) => [k, v[v.length - 1].c || 'vault']))));
      else if (line === 'itemreads') console.log(JSON.stringify(s.B.calls.filter(c => c.kind === 'item').length));
      else if (line.startsWith('profile ')){ s.B.users['100'].profile = JSON.parse(line.slice(8)); console.log('{"ok":true}'); }
      // Phase B: the manifest pointer, milestones and single-definition lookups now go through this app's own
      // /api/public/* worker route (server-side, via the outboundService hook above), never a direct browser
      // call -- so a test that relies on specific manifest content (content paths, a definition's shape) must
      // set it here, the same way `profile` already works, instead of only mocking the browser's own fetch.
      else if (line.startsWith('manifest ')){ s.B.manifest = JSON.parse(line.slice(9)); console.log('{"ok":true}'); }
      else if (line.startsWith('definitions ')){ s.B.definitions = JSON.parse(line.slice(12)); console.log('{"ok":true}'); }
      else if (line.startsWith('milestones ')){ s.B.milestones = JSON.parse(line.slice(11)); console.log('{"ok":true}'); }
      else if (line.startsWith('sql ')){ const db = await s.mf.getD1Database('DB'); console.log(JSON.stringify((await db.prepare(line.slice(4)).all()).results)); }
    }
  });
  process.stdin.on('end', async () => { await s.stop(); process.exit(0); });
}
