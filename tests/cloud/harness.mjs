// Shared harness for the app worker tests (05I): the real worker modules, a real local D1 (Miniflare / workerd),
// a fake Bungie and fake keys. No network, no real credential, no live Bungie call. Needs: npm ci in worker/app.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createApp } from '../../worker/app/src/app.js';

const require = createRequire(new URL('../../worker/app/package.json', import.meta.url));
export const { Miniflare, convertV4MiniflareOptions } = require('miniflare');
export const ORIGIN = 'https://app.test';
export const key = () => randomBytes(32).toString('base64');

/* SQL text to statements: comments removed and statements split on ';' outside quoted text, whatever the line endings
   (a Windows checkout may hold CRLF). The migrations use no triggers (BEGIN ... END). */
export function splitSql(text){
  const out = []; let cur = '', i = 0; const n = text.length;
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  while (i < n){
    const c = text[i];
    if (c === '-' && text[i + 1] === '-'){ while (i < n && text[i] !== '\n' && text[i] !== '\r') i++; continue; }
    if (c === '/' && text[i + 1] === '*'){ const e = text.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; cur += ' '; continue; }
    if (c === "'" || c === '"'){
      let j = i + 1;
      while (j < n){ if (text[j] === c){ if (text[j + 1] === c){ j += 2; continue; } break; } j++; }
      cur += text.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === ';'){ push(); i++; continue; }
    if (c === '\r'){ if (text[i + 1] !== '\n') cur += '\n'; i++; continue; }
    cur += c; i++;
  }
  push();
  return out;
}
export const MIGRATIONS = new URL('../../worker/app/migrations/', import.meta.url);
export const migrationFiles = () => fs.readdirSync(MIGRATIONS).filter(f => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();
// eol: rewrite the files' line endings first (tests); without it they are read as checked out
export const migrationStatements = eol => migrationFiles().flatMap(f => {
  let t = fs.readFileSync(new URL(f, MIGRATIONS), 'utf8');
  if (eol) t = t.replace(/\r\n?/g, '\n').replace(/\n/g, eol);
  return splitSql(t);
});
export async function applySchema(db, eol){ for (const s of migrationStatements(eol)) await db.prepare(s).run(); }

let mfSeq = 0;
export async function makeD1(o){
  const mf = new Miniflare(convertV4MiniflareOptions({ cf: false, modules: true, script: 'export default { fetch(){ return new Response("") } }', compatibilityDate: '2026-11-01', d1Databases: { DB: 'test-' + (++mfSeq) } }));
  const db = await mf.getD1Database('DB');
  if (!(o && o.empty)) await applySchema(db);
  return { mf, db };
}

/* A fake Bungie: users with memberships, characters and items; authorization codes; rotating refresh tokens (each one
   works once). `next` queues a behavior for the next call of a kind: 'timeout' | 'network' | 'http500' | 'html' |
   'invalid_grant' | 'invalid_client' | 'norefresh' | a function. */
export function fakeBungie(){
  const B = {
    users: {}, codes: new Map(), access: new Map(), refresh: new Map(), calls: [], sentRefresh: [], writes: [], issued: [],
    next: {}, expiresIn: 3600, refreshExpiresIn: 7776000, delay: 0, onPreflight: null, writeAnswer: null,
    user(bnet, o){ this.users[bnet] = Object.assign({ memberships: [{ membershipId: bnet + '001', membershipType: 3 }], primary: null,
      characters: { [bnet + '501']: {} }, items: { [bnet + '9001']: { itemHash: 111, characterId: bnet + '501' }, [bnet + '9002']: { itemHash: 222 } } }, o); return this.users[bnet]; },
    code(bnet){ const c = 'code-' + randomBytes(9).toString('hex'); this.codes.set(c, bnet); return c; },
    issue(bnet, o){
      const t = { access_token: 'AT-' + randomBytes(24).toString('hex'), token_type: 'Bearer', expires_in: this.expiresIn, membership_id: bnet };
      this.access.set(t.access_token, bnet); this.issued.push(t.access_token);
      if (!(o && o.norefresh)){ t.refresh_token = 'RT-' + randomBytes(24).toString('hex'); t.refresh_expires_in = this.refreshExpiresIn; this.refresh.set(t.refresh_token, bnet); this.issued.push(t.refresh_token); }
      return t;
    },
    take(kind){ const q = this.next[kind]; return q && q.length ? q.shift() : null; },
    queue(kind, ...b){ (this.next[kind] = this.next[kind] || []).push(...b); },
    tokenCalls(){ return this.calls.filter(c => c.kind === 'refresh').length; }
  };
  /* Test only: a Bungie that answers late. Moves and equips really change where a copy is; the single item read shows where
     it was B.late.ms ago. A change from a place the copy is not in is refused (a model: what the real one does in every such
     case is not established). B.late = null: nothing ever moves by itself, as before. */
  B.late = null;
  const track = id => (B.late.at[id] = B.late.at[id] || [{ t: 0, c: (Object.values(B.users).map(u => u.items[id]).find(Boolean) || {}).characterId || '' }]);
  const nowAt = id => track(id)[track(id).length - 1].c;
  B.moveTo = (id, c) => track(id).push({ t: Date.now(), c });
  const lateWrite = (path, b) => {
    const cid = String(b.characterId), id = String(b.itemId), op = path.split('/').filter(Boolean).pop();
    const need = op === 'EquipItem' || b.transferToVault ? cid : '';
    if (op !== 'EquipItem' && op !== 'TransferItem') return null;
    if (nowAt(id) !== need) return { ErrorCode: 1623, ErrorStatus: 'DestinyItemNotFound', Message: 'The item requested was not found.' };
    if (op === 'TransferItem') B.moveTo(id, b.transferToVault ? '' : cid);
    return null;
  };
  const lateItem = (id, it) => { const seen = track(id).filter(x => x.t <= Date.now() - B.late.ms).pop() || track(id)[0]; return Object.assign({}, it, { characterId: seen.c || undefined }); };
  const J = (o, s, h) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, h) });
  const misbehave = how => {
    if (how === 'timeout') throw new DOMException('timed out', 'TimeoutError');
    if (how === 'network') throw new TypeError('network connection lost');
    if (how === 'http500') return J({ error: 'server_error' }, 500);
    if (how === 'html') return new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
    if (how === 'invalid_grant') return J({ error: 'invalid_grant' }, 400);
    if (how === 'invalid_client') return J({ error: 'invalid_client' }, 401);
    return null;
  };
  B.fetch = async (url, init) => {
    const u = new URL(url), h = new Headers(init.headers);
    if (u.origin !== 'https://www.bungie.net') throw new Error('outbound call to another host: ' + u.origin);
    if (B.delay) await new Promise(r => setTimeout(r, B.delay));
    if (u.pathname === '/Platform/App/OAuth/Token/'){
      const form = new URLSearchParams(init.body), kind = form.get('grant_type') === 'refresh_token' ? 'refresh' : 'exchange';
      B.calls.push({ kind, headers: h, method: init.method });
      if (kind === 'refresh') B.sentRefresh.push(form.get('refresh_token'));
      const how = B.take(kind);
      if (typeof how === 'function') await how();
      else if (how && how !== 'norefresh'){ if (kind === 'refresh' && /timeout|network|http500|html/.test(how)) B.refresh.delete(form.get('refresh_token')); return misbehave(how); }
      if (!/^Basic /.test(h.get('Authorization') || '')) return J({ error: 'invalid_client' }, 401);
      if (kind === 'exchange'){
        const bnet = B.codes.get(form.get('code')); B.codes.delete(form.get('code'));
        return bnet ? J(B.issue(bnet)) : J({ error: 'invalid_grant' }, 400);
      }
      const old = form.get('refresh_token'), bnet = B.refresh.get(old); B.refresh.delete(old);
      return bnet ? J(B.issue(bnet, { norefresh: how === 'norefresh' })) : J({ error: 'invalid_grant' }, 400);
    }
    const bnet = B.access.get((h.get('Authorization') || '').replace(/^Bearer /, ''));
    // Phase B: these four are genuinely public on the real Bungie API -- no Authorization header is ever sent
    // (platformGetPublic), and none is required here either.
    const PUBLIC_KIND = u.pathname === '/Platform/Destiny2/Manifest/' ? 'manifest'
      : /^\/Platform\/Destiny2\/Manifest\/[A-Za-z]+\/\d+\/$/.test(u.pathname) ? 'definition'
      : u.pathname === '/Platform/Destiny2/Milestones/' ? 'milestones'
      : /^\/Platform\/User\/GetMembershipsById\/\d+\/254\/$/.test(u.pathname) ? 'membershipsById'
      : null;
    if (PUBLIC_KIND){
      B.calls.push({ kind: PUBLIC_KIND, path: u.pathname, search: u.search, headers: h, method: init.method, bnet: null });
      const how = B.take(PUBLIC_KIND);
      if (typeof how === 'function'){ const r = await how(); if (r) return r; }
      else if (how){ const r = misbehave(how); if (r) return r; }
      if (PUBLIC_KIND === 'manifest') return J({ ErrorCode: 1, Response: B.manifest || { version: 'm-1', jsonWorldComponentContentPaths: { en: {} } } });
      if (PUBLIC_KIND === 'definition') return J({ ErrorCode: 1, Response: B.definitions && B.definitions[u.pathname] || { hash: 0 } });
      if (PUBLIC_KIND === 'milestones') return J({ ErrorCode: 1, Response: B.milestones || {} });
      // GetMembershipsById: find the bnet.net account that owns this Destiny membership, same shape memberships gives
      const want = u.pathname.match(/\/GetMembershipsById\/(\d+)\//)[1];
      const owner = Object.entries(B.users).find(([, usr]) => usr.memberships.some(x => x.membershipId === want));
      if (!owner) return J({ ErrorCode: 1, Response: { destinyMemberships: [], primaryMembershipId: '' } });
      return J({ ErrorCode: 1, Response: { bungieNetUser: { membershipId: owner[0] }, destinyMemberships: owner[1].memberships, primaryMembershipId: owner[1].primary } });
    }
    const kind = u.pathname.includes('/Actions/') ? 'write' : u.pathname.includes('/Item/') ? 'item' : /\/Profile\/\d+\/$/.test(u.pathname) ? 'profile' : u.pathname.includes('Memberships') ? 'memberships' : 'other';
    // Phase B: a profile read with no Authorization header at all is the public (another account's) lookup --
    // real Bungie answers these for any publicly-visible profile, keyed but never OAuth-gated. Found by the
    // membership id in the path, never by an access token.
    if (kind === 'profile' && !h.has('Authorization')){
      const m = u.pathname.match(/\/Destiny2\/\d+\/Profile\/(\d+)\//);
      B.calls.push({ kind: 'publicProfile', path: u.pathname, search: u.search, headers: h, method: init.method, bnet: null });
      const how = B.take('publicProfile');
      if (typeof how === 'function'){ const r = await how(); if (r) return r; }
      else if (how){ const r = misbehave(how); if (r) return r; }
      const owner = Object.values(B.users).find(usr => usr.memberships.some(x => x.membershipId === m[1]));
      if (!owner) return J({ ErrorCode: 1601, ErrorStatus: 'DestinyAccountNotFound' }, 500);
      return J({ ErrorCode: 1, Response: owner.profile || { characters: { data: owner.characters } } });
    }
    B.calls.push({ kind, path: u.pathname, search: u.search, headers: h, method: init.method, bnet, body: init.body });
    const how = B.take(kind);
    if (typeof how === 'function'){ const r = await how(); if (r) return r; }
    else if (how){ const r = misbehave(how); if (r) return r; }
    if (!bnet) return J({ ErrorCode: 99, ErrorStatus: 'WebAuthRequired', Message: 'no' }, 401);
    const user = B.users[bnet];
    if (kind === 'memberships') return J({ ErrorCode: 1, Response: { bungieNetUser: { membershipId: bnet }, destinyMemberships: user.memberships, primaryMembershipId: user.primary } });
    const m = u.pathname.match(/\/Destiny2\/\d+\/Profile\/(\d+)\//);
    if (m && !user.memberships.some(x => x.membershipId === m[1])) return J({ ErrorCode: 1601, ErrorStatus: 'DestinyAccountNotFound' }, 500);
    if (kind === 'write'){ B.writes.push({ path: u.pathname, body: JSON.parse(init.body), bnet, at: Date.now() }); const no = B.late && lateWrite(u.pathname, JSON.parse(init.body)); if (no) return J(no, 500); return J(B.writeAnswer || { ErrorCode: 1, ErrorStatus: 'Success', Response: 0 }); }
    if (kind === 'item'){
      const iid = u.pathname.match(/\/Item\/(\d+)\//)[1], it = B.late && user.items[iid] ? lateItem(iid, user.items[iid]) : user.items[iid];
      if (!it) return J({ ErrorCode: 1623, ErrorStatus: 'DestinyItemNotFound', Message: 'The item requested was not found.' }, 500);
      return J({ ErrorCode: 1, Response: Object.assign({ item: { data: Object.assign({ itemHash: it.itemHash, itemInstanceId: iid }, it.state !== undefined ? { state: it.state } : {}) } },
        it.equipped !== undefined ? { instance: { data: { isEquipped: it.equipped } } } : {}, it.characterId ? { characterId: it.characterId } : {}) });
    }
    if (kind === 'profile') return J({ ErrorCode: 1, Response: user.profile || { characters: { data: user.characters } } });
    return J({ ErrorCode: 1, Response: { echo: u.pathname + u.search } });
  };
  return B;
}

/* One test world: app + D1 + fake Bungie + a controllable clock, and "browsers" with their own cookie jars. */
export async function world(o){
  o = o || {};
  const d1 = o.d1 || await makeD1();
  const B = fakeBungie();
  const W = { B, mf: d1.mf, db: d1.db, offset: 0, hooks: {}, mfa: false, seen: [], waits: [] };
  W.now = () => Date.now() + W.offset;
  W.advance = ms => { W.offset += ms; };
  W.env = Object.assign({ DB: d1.db, APP_ORIGIN: ORIGIN, BUNGIE_CLIENT_ID: '4242', BUNGIE_CLIENT_SECRET: 'not-a-real-key', BUNGIE_API_KEY: 'fake-api-key',
    TOKEN_KEY_CURRENT: '1', TOKEN_KEY_V1: key(), HASH_KEY: key() }, o.env);
  W.app = createApp(Object.assign({ fetch: (u, i) => B.fetch(u, i), now: W.now,
    hook: async (name, info) => { const f = W.hooks[name] && W.hooks[name].shift(); if (f) await f(info); } }, o.deps));
  W.ctx = { waitUntil: p => W.waits.push(p) };
  W.resetTables = async () => { for (const t of ['grants', 'sessions', 'oauth_states', 'game_changes', 'action_ops', 'sync_owners', 'records', 'retired', 'sync_ops', 'limits', 'events', 'admin_reviews', 'admin_wa_users', 'admin_wa_credentials', 'admin_wa_challenges', 'admin_wa_codes_used', 'admin_wa_restores']) await W.db.prepare('DELETE FROM ' + t).run(); };
  // The global switch (worker/app/src/writemode.js) is off unless somebody opens it. Tests of everything else run with it open
  // for everyone, as a deployment that sends changes does; write_control_tests asks for { closed: true } and sets it itself.
  W.openSwitch = async () => { if (!o.closed) await W.db.prepare("INSERT OR REPLACE INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('*', '*', 3, 0)").run(); };
  W.reset = async () => { await W.resetTables(); await W.openSwitch(); };
  await W.openSwitch();
  W.browser = () => browser(W);
  W.signIn = async (bnet, opts) => { const b = browser(W); await b.signIn(bnet, opts); return b; };
  W.grant = bnet => W.db.prepare('SELECT * FROM grants WHERE bnet_id = ?1').bind(bnet).first();
  W.count = async (t, where) => (await W.db.prepare('SELECT COUNT(*) AS n FROM ' + t + (where ? ' WHERE ' + where : '')).first()).n;
  return W;
}
function browser(W){
  const jar = {};
  const b = {
    jar, csrf: '', owner: null, bnet: '', ip: '203.0.113.7',
    async raw(method, path, o){
      o = o || {};
      const h = new Headers(o.headers || {});
      if (o.cookies !== false && Object.keys(jar).length && !h.has('Cookie')) h.set('Cookie', Object.entries(jar).map(([k, v]) => k + '=' + v).join('; '));
      if (method === 'POST' && o.origin !== null) h.set('Origin', o.origin || ORIGIN);
      h.set('CF-Connecting-IP', this.ip);
      const res = await W.app.fetch(new Request((o.base || ORIGIN) + path, { method, headers: h, body: o.body }), o.env || W.env, W.ctx);
      const text = await res.text(), set = res.headers.getSetCookie();
      for (const c of set){ const [kv, ...attrs] = c.split('; '); const i = kv.indexOf('='); if (attrs.some(a => a === 'Max-Age=0')) delete jar[kv.slice(0, i)]; else jar[kv.slice(0, i)] = kv.slice(i + 1); }
      let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
      const out = { status: res.status, headers: res.headers, cookies: set, text, json, location: res.headers.get('Location') || '' };
      W.seen.push(text + '\n' + [...res.headers].map(x => x.join(': ')).join('\n'));
      return out;
    },
    get(path, o){ o = o || {}; return this.raw('GET', path, Object.assign({}, o, { headers: Object.assign({ 'X-D2RC-CSRF': this.csrf, 'X-D2RC-Owner': this.owner || '' }, o.headers) })); },
    post(path, body, o){ o = o || {}; return this.raw('POST', path, Object.assign({}, o, { headers: Object.assign({ 'X-D2RC-CSRF': this.csrf, 'Content-Type': 'application/json' }, o.headers), body: typeof body === 'string' ? body : JSON.stringify(body || {}) })); },
    login(fields, o){ return this.raw('POST', '/auth/login', Object.assign({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields || {}).toString() }, o)); },
    async signIn(bnet, opts){
      opts = opts || {};
      if (!W.B.users[bnet]) W.B.user(bnet);
      const l = await this.login(Object.assign(opts.trusted ? { trusted: '1' } : {}, opts.return ? { return: opts.return } : {}));
      const state = new URL(l.location).searchParams.get('state');
      const r = await this.raw('GET', '/auth/callback?code=' + W.B.code(bnet) + '&state=' + state);
      await this.load(); this.bnet = bnet;
      return r;
    },
    async load(){ const r = await this.get('/api/session'); this.csrf = (r.json || {}).csrf || ''; this.owner = (r.json || {}).owner || null; return r.json; },
    profile(){ return this.get('/api/bungie/profile?components=200'); }
  };
  return b;
}

export function suite(){
  process.exitCode = 97;   // unfinished: only the suite's own process.exit(done() ? 1 : 0) at its end replaces it
  let pass = 0, fail = 0;
  const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x).slice(0, 600) : ''); } };
  const done = () => { if (!pass && !fail){ fail++; console.log('  FAIL nothing was checked'); } console.log('\n' + pass + ' passed, ' + fail + ' failed'); return fail; };
  return { ok, done };
}
// a gate a test can hold open: wait() blocks the code under test, reached resolves when it got there
export function gate(){
  let open, hit; const p = new Promise(r => open = r), reached = new Promise(r => hit = r);
  return { wait: async () => { hit(); await p; }, open, reached };
}
