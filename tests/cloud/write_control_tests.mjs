// The global write switch (worker/app/src/writemode.js): off by default, owner only, everyone; what an emergency off stops and
// what it cannot; a server stopped in the middle of a change; the pause after an unfinished change; the console route and the
// prepared alert. Real worker modules, local D1 (workerd), fake Bungie, mocked Access. No network, no real credential.
import fs from 'node:fs';
import { world, suite, ORIGIN, gate } from './harness.mjs';
import { accessTeam, accessEnv, accessTarget } from './access.mjs';
import { authenticator, makeCode } from './passkey.mjs';
import { STALE_MS } from '../../worker/app/src/writemode.js';
const { ok, done } = suite();
const T = await accessTeam(), HOOK = 'https://discord.com/api/webhooks/1/test-only';
const posts = [];
let B, PK = null;
const W = await world({ closed: true, env: Object.assign({ WRITES_ENABLED: 'true', ADMIN_BNET_IDS: '100' }, accessEnv), deps: { fetch: (u, i) => {
  if (String(u).startsWith('https://discord.com/')){ posts.push({ url: u, body: JSON.parse(i.body) }); return Promise.resolve(new Response(null, { status: 204 })); }
  if (accessTarget(u) === 'certs') return Promise.resolve(T.certs());
  return B.fetch(u, i);
} } });
B = W.B;
let n = 0;
const opId = () => 'write-control-op-' + String(++n).padStart(8, '0');
const run = (sql, ...v) => W.db.prepare(sql).bind(...v).run();
const mode = v => run("INSERT OR REPLACE INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('*', '*', ?1, ?2)", v, W.now());
const noRow = () => run("DELETE FROM game_changes WHERE owner = '*'");
const checked = () => run("INSERT OR REPLACE INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('*checked', '*checked', 0, ?1)", W.now() - STALE_MS - 1);
const consent = own => run('INSERT OR REPLACE INTO game_changes (owner, bnet_id, allow, updated_at) VALUES (?1, ?2, 1, ?3)', own, own.split(':')[0], W.now());
async function player(bnet, on = true){
  const p = await W.signIn(bnet);
  p.owner = (await p.post('/api/account/select', { membershipId: bnet + '001' })).json.owner;
  if (on) await consent(p.owner);
  return p;
}
const lock = (p, extra, id) => p.post('/api/actions/setLockState', Object.assign({ owner: p.owner, opId: id || opId(), characterId: p.bnet + '501', itemId: p.bnet + '9001', state: true }, extra));
const outcomes = async () => (await W.db.prepare('SELECT outcome, COUNT(*) AS n FROM action_ops GROUP BY outcome ORDER BY outcome').all()).results.map(r => r.outcome + ':' + r.n).join(' ');
const off = r => r.status === 403 && r.json.error === 'writes_disabled' && r.json.sent === false;
const read = async p => (await p.get('/api/settings/game-changes')).json;
const act = async () => (await W.db.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM limits WHERE expires_at > ?1 AND count > 0").bind(W.now()).first()).n;
async function fresh(){ await W.reset(); W.offset = 0; B.writes.length = 0; posts.length = 0; PK = null; delete W.env.ALERT_WEBHOOK_URL; }

console.log('1. off by default: no row, any other value, or a database that cannot be read');
{
  await fresh();
  const p = await player('100'), before = await act();
  let r = await lock(p);
  ok(off(r) && !B.writes.length && await outcomes() === '' && await act() === before, 'no switch row: refused, nothing sent, claimed or counted, although the account turned changes on', r.json);
  let s = await read(p);
  ok(s.on === true && s.writesEnabled === false, 'the page is told that changes are not available', s);
  for (const v of [0, 1, -1, 4, 2.5, 'everyone', 'owner', '']){
    await mode(v); r = await lock(p);
    if (!off(r) || (await read(p)).writesEnabled !== false) ok(false, 'a switch holding ' + JSON.stringify(v) + ' is off', r.json);
  }
  ok(!B.writes.length, 'any value but 2 and 3 is off, also the 1 a statement meant for players\' rows would leave');
  const q = await player('200', false);
  r = await q.post('/api/settings/game-changes', { owner: q.owner, on: true });
  ok(r.status === 403 && r.json.error === 'writes_disabled' && await W.count('game_changes', "owner = '" + q.owner + "'") === 0, 'while closed no new "on" is stored: nothing is waiting to start when it opens', r.json);
  r = await p.post('/api/settings/game-changes', { owner: p.owner, on: false });
  ok(r.status === 200 && r.json.on === false, 'turning off always works');
  await fresh();
  const u = await player('100'); await mode(3);
  const real = W.env.DB, broken = m => Object.assign(Object.create(null), { prepare: q => real.prepare(q), batch: async () => { throw new Error(m); } });
  r = await W.app.fetch(new Request(ORIGIN + '/api/actions/setLockState', { method: 'POST', headers: { Origin: ORIGIN, Cookie: Object.entries(u.jar).map(x => x.join('=')).join('; '), 'X-D2RC-CSRF': u.csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner: u.owner, opId: opId(), characterId: '100501', itemId: '1009001', state: true }) }), Object.assign({}, W.env, { DB: broken('down') }), W.ctx).then(async x => ({ status: x.status, json: await x.json() }));
  ok(r.status === 503 && r.json.error === 'storage_unavailable' && r.json.sent === false && !B.writes.length, 'the database cannot be read: nothing is sent', r.json);
}

console.log('2. owner only: the Bungie id of the sign-in, never anything the request says');
{
  await fresh(); await mode(2);
  const me = await player('100'), them = await player('200');
  let r = await lock(me);
  ok(r.status === 200 && r.json.outcome === 'ok', 'the owner can send', r.json);
  r = await lock(them);
  ok(off(r) && B.writes.length === 1, 'another account cannot, with its own setting on', r.json);
  ok((await read(me)).writesEnabled === true && (await read(them)).writesEnabled === false, 'and each page is told so');
  for (const extra of [{ isOwner: true }, { mode: 'everyone' }, { bnetId: '100' }]){ r = await lock(them, extra); if (r.status === 200) ok(false, 'a claimed owner field is refused', extra); }
  r = await lock(them, { owner: me.owner });
  ok(B.writes.length === 1, 'naming the owner\'s account, or any owner flag, sends nothing', r.json);
  const keep = W.env.ADMIN_BNET_IDS;
  for (const ids of [undefined, '', 'abc', '1000, 10']){ W.env.ADMIN_BNET_IDS = ids; if (!off(await lock(me))) ok(false, 'no owner configured as ' + ids); }
  W.env.ADMIN_BNET_IDS = keep;
  ok(B.writes.length === 1, 'no owner list, or one without this id: nobody');
  await mode(3);
  ok((await lock(them)).json.outcome === 'ok', 'everyone: the other account sends too');
  const third = await player('300', false);
  r = await lock(third);
  ok(r.status === 403 && r.json.error === 'changes_off', 'a new account stays read only until it turns changes on itself', r.json);
  W.env.WRITES_ENABLED = 'false';
  ok(off(await lock(me)) && (await read(me)).writesEnabled === false, 'the deployment setting still has to be on as well');
  W.env.WRITES_ENABLED = 'true';
}

console.log('3. emergency off: what it stops, and what is already on its way');
{
  await fresh(); await mode(3);
  const p = await player('100');
  B.queue('item', async () => { await mode(0); });
  let r = await lock(p);
  ok(off(r) && !B.writes.length && await outcomes() === 'not_sent:1', 'turned off while the item is being checked: not sent, and recorded as not sent', r.json);
  await mode(3); W.hooks.dispatch = [async () => { await mode(0); }];
  r = await lock(p);
  ok(r.status === 200 && r.json.outcome === 'ok' && B.writes.length === 1, 'turned off after the last check: the change is on its way and is reported as what it was, never as cancelled', r.json);
  r = await lock(p);
  ok(off(r) && B.writes.length === 1, 'the next request is refused', r.json);
  await mode(3); B.queue('write', async () => { await mode(0); });
  r = await lock(p);
  ok(r.status === 200 && r.json.outcome === 'ok', 'turned off while Bungie is answering: the answer is still reported', r.json);
  // two requests held at the same point: the one past its last check is sent, the other not
  await mode(3); const g = gate(); W.hooks.open = [g.wait]; const held = lock(p); await g.reached; await mode(0); g.open();
  r = await held;
  ok(off(r), 'turned off before its first database read: refused', r.json);
}

console.log('4. the server stops in the middle of a change (a CPU limit, a crash): simulated at each point');
const stop = async () => { throw new Error('stopped'); };
{
  await fresh(); await mode(3); const p = await player('100');
  W.hooks.open = [stop];
  let r = await lock(p);
  ok(r.status === 500 && r.json.sent === undefined && !B.writes.length && await outcomes() === '', 'before the claim: nothing sent, nothing stored; the page is not told "nothing was sent" and holds the item', r.json);
  for (const [point, writes] of [['dispatch', 0], ['answered', 1]]){
    await fresh(); await mode(3); const u = await player('100'), id = opId();
    W.hooks[point] = [stop];
    r = await lock(u, null, id);
    ok(r.status === 500 && r.json.sent === undefined && B.writes.length === writes && await outcomes() === 'pending:1', (point === 'dispatch' ? 'after the claim, before the send' : 'after Bungie took it, before it is recorded') + ': the claim stays open, the outcome is not claimed', [r.json, await outcomes()]);
    r = await lock(u, null, id);
    ok(r.status === 409 && r.json.error === 'duplicate_operation' && B.writes.length === writes, 'the same request again is never sent', r.json);
    W.advance(STALE_MS + 1000);
    r = await lock(u);
    ok(r.status === 403 && r.json.error === 'change_unresolved' && r.json.sent === false && B.writes.length === writes, 'once it is old enough to be certain, the account takes no further change', r.json);
    const other = await player('200'); ok((await lock(other)).json.outcome === 'ok', 'other accounts are not affected');
    await mode(0); await mode(3);
    ok((await lock(u)).json.error === 'change_unresolved', 'turning changes off and on again does not lift the pause: nobody has looked yet');
    await checked();
    ok((await lock(u)).json.outcome === 'ok', 'the owner saying "checked" does');
  }
  await fresh(); await mode(3); const v = await player('100');
  B.queue('write', 'timeout');
  let id = opId(); r = await lock(v, null, id);
  ok(r.json.outcome === 'ambiguous' && (await lock(v, null, id)).json.error === 'duplicate_operation', 'no answer from Bungie: ambiguous, and never sent again under its id', r.json);
  W.advance(STALE_MS + 1000);
  ok((await lock(v)).json.outcome === 'ok', 'an ambiguous outcome is a finished record (the page holds that item): it does not pause the account');
  // a check covers only what was already certain: a change stopped just before it still counts later
  await fresh(); await mode(3); const x = await player('100'); W.hooks.dispatch = [stop]; await lock(x);
  W.advance(30e3); await checked(); W.advance(STALE_MS);
  ok((await lock(x)).json.error === 'change_unresolved', 'a change too young to have been seen still counts');
  // the player closes the page: the change goes on to its record
  await fresh(); await mode(3); const y = await player('100'); W.waits.length = 0; const g = gate(); W.hooks.dispatch = [g.wait];
  const going = lock(y); await g.reached;
  const held = await Promise.race([Promise.all(W.waits).then(() => 'over'), new Promise(r => setTimeout(r, 200, 'running'))]);
  ok(held === 'running', 'the whole change is registered to run to its end also when the request is gone', [held, W.waits.length]);
  g.open(); await going; await Promise.all(W.waits.splice(0));
  ok(await outcomes() === 'ok:1', 'and it is recorded');
  // a retention period never ends a pause on its own
  await fresh(); await mode(3); const z = await player('100'); W.hooks.dispatch = [stop]; await lock(z); await lock(await player('200'));
  W.advance(3 * 864e5); W.env.OPS_DAYS = '1'; await W.app.scheduled({}, W.env); delete W.env.OPS_DAYS;
  ok(await outcomes() === 'pending:1', 'old records are deleted, the unchecked unfinished one is kept', await outcomes());
}

console.log('5. the history cannot be trusted or is gone');
{
  await fresh(); await mode(3); const p = await player('100'); W.hooks.dispatch = [stop]; await lock(p);
  const r = await p.post('/api/account/delete', { confirm: 'DELETE' });
  ok(r.status === 200 && await W.count('action_ops') === 0 && await W.count('game_changes', "owner = '*'") === 1, 'deleting cloud data removes the records and leaves the switch', r.json);
  const again = await player('100', false);
  ok((await lock(again)).json.error === 'changes_off', 'the account is read only again until it opts in: no change follows by itself');
}

console.log('6. the console: who can set it, what is recorded, how fast it counts');
async function stepped(bnet){
  const b = await W.signIn(bnet), h = async () => ({ headers: { 'Cf-Access-Jwt-Assertion': await T.token(W.now()) } });
  if (!PK){
    PK = authenticator(); W.env.ADMIN_WA_ENROLL_CODE = makeCode('e', '100', 'app.test', W.now() + 59 * 60e3);
    const o = await b.post('/api/admin/wa/options', { purpose: 'register', code: W.env.ADMIN_WA_ENROLL_CODE }, await h());
    await b.post('/api/admin/wa/verify', { purpose: 'register', response: PK.create(o.json.options, ORIGIN), nickname: 'Phone' }, await h());
  }
  const o = await b.post('/api/admin/wa/options', { purpose: 'authenticate' }, await h());
  const s = await b.post('/api/admin/wa/verify', { purpose: 'authenticate', response: PK.get(o.json.options, ORIGIN) }, await h());
  if (s.status !== 200) throw new Error('step-up failed ' + JSON.stringify(s.json));
  b.h = h;
  return b;
}
{
  await fresh();
  const p = await player('100'), body = { mode: 'everyone', from: 'off' };
  let r = await p.post('/api/admin/writes', body, { headers: { 'Cf-Access-Jwt-Assertion': await T.token(W.now()) } });
  ok(r.status === 403 && r.json.error === 'webauthn_required', 'the owner without the second factor cannot set it', r.json);
  const q = await player('200');
  r = await q.post('/api/admin/writes', body, { headers: { 'Cf-Access-Jwt-Assertion': await T.token(W.now()) } });
  ok(r.status === 403 && r.json.error === 'not_admin' && await W.count('game_changes', "owner = '*'") === 0, 'another account cannot', r.json);
  const me = await stepped('100'); me.owner = p.owner;
  const get = async () => (await me.get('/api/admin/writes', await me.h())).json;
  // as the console sends it: opening carries the state and the time the page saw
  const set = async (m, from, at) => me.post('/api/admin/writes', from === undefined ? { mode: m } : { mode: m, from, changedAt: at === undefined ? (await get()).changedAt : at }, await me.h());
  let s = await get();
  ok(s.mode === 'off' && s.changedAt === null && s.deployment === 'on' && s.owners === 1 && s.unresolved === 0 && s.alerts === 'off', 'it shows off before it was ever set', s);
  r = await set('everyone', 'off', null);
  ok(r.status === 200 && r.json.mode === 'everyone', 'the owner opens it for everyone', r.json);
  ok((await set('owner', 'off')).json.error === 'changed_meanwhile', 'a page that saw another state cannot change it');
  ok((await set('everyone', 'nonsense')).status === 409 && (await set('1', 'everyone')).status === 400 && (await set('toString', 'everyone')).status === 400, 'unknown values are refused');
  r = await set('owner', 'everyone'); ok(r.json.mode === 'owner', 'and narrows it to the owner');
  const q2 = await player('200');
  ok(off(await lock(q2)), 'which counts for the next request');
  r = await set('everyone', 'owner'); const t0 = performance.now(); ok((await lock(q2)).json.outcome === 'ok', 'open again');
  await set('off'); const t1 = performance.now(); const after = await lock(p), t2 = performance.now();
  ok(off(after), 'off needs no knowledge of the state, and the very next request is refused', after.json);
  console.log('       measured locally: off took ' + (t1 - t0).toFixed(0) + ' ms with the request before it, the refusal came ' + (t2 - t1).toFixed(0) + ' ms later; no cache and no delay in between');
  const ev = (await W.db.prepare("SELECT outcome, actor FROM events WHERE type = 'write_mode' ORDER BY n").all()).results;
  ok(ev.map(e => e.outcome).join() === 'everyone,owner,everyone,off' && ev.every(e => e.actor && e.actor !== '100'), 'every change of the switch is one event with a keyed account', ev.map(e => e.outcome));
  ok((await set('off')).status === 200, 'off again is fine');
  // a page that saw "off" before the switch was opened and closed again must not open it
  const old = (await get()).changedAt; await set('everyone', 'off'); await set('off');
  r = await set('everyone', 'off', old);
  ok(r.status === 409 && (await get()).mode === 'off', 'an old page cannot reopen it after an emergency off', r.json);
  r = await set('everyone', 'off', null);
  ok(r.status === 409 && (await get()).mode === 'off', 'nor one that saw it never set', r.json);
  const times = (await W.db.prepare("SELECT outcome FROM events WHERE type = 'write_mode' ORDER BY n").all()).results.map(e => e.outcome);
  ok(times.join() === 'everyone,owner,everyone,off,off,everyone,off', 'a refused setting leaves no event', times);
  // "checked": only what the page had seen, and only from the console
  W.hooks.dispatch = [stop]; await set('everyone', 'off'); await lock(p); W.advance(STALE_MS + 1000);
  s = await get(); const seen = s.lastUnresolvedAt;
  ok(s.unresolved === 1 && seen > 0, 'the console shows the unfinished change', s);
  await set('off'); ok((await get()).unresolved === 1, 'emergency off keeps the count and its time');
  const mark = async v => me.post('/api/admin/writes/checked', { seen: v }, await me.h());
  ok((await mark(W.now())).status === 400 && (await mark(0)).status === 400 && (await mark('x')).status === 400, 'nothing that could not have been seen is accepted');
  ok((await q.post('/api/admin/writes/checked', { seen }, { headers: { 'Cf-Access-Jwt-Assertion': await T.token(W.now()) } })).json.error === 'not_admin', 'another account cannot say it');
  r = await mark(seen);
  ok(r.status === 200 && r.json.unresolved === 0 && r.json.mode === 'off', '"checked" clears the count and leaves the switch', r.json);
  await set('everyone', 'off'); ok((await lock(p)).json.outcome === 'ok', 'and the account works again');
  W.hooks.dispatch = [stop]; await lock(p); W.advance(STALE_MS + 1000); await mark(seen);
  ok((await lock(p)).json.error === 'change_unresolved' && (await get()).unresolved === 1, 'an older check does not cover a newer unfinished change');
  await set('off');
  const noCsrf = await me.post('/api/admin/writes', { mode: 'everyone', from: 'off' }, { headers: { 'Cf-Access-Jwt-Assertion': await T.token(W.now()), 'X-D2RC-CSRF': 'x' } });
  ok(noCsrf.status === 403 && (await get()).mode === 'off', 'without the page token nothing changes', noCsrf.json);
}

console.log('7. the alert: prepared, silent without the secret, a count only');
{
  await fresh(); await mode(3); const p = await player('100'); W.hooks.dispatch = [stop]; await lock(p);
  W.advance(STALE_MS + 1000);
  await lock(p); await Promise.all(W.waits.splice(0)); await W.app.scheduled({}, W.env);
  ok(!posts.length, 'no webhook set: nothing leaves the server');
  W.env.ALERT_WEBHOOK_URL = 'https://evil.example/api/webhooks/1';
  await W.app.scheduled({}, W.env);
  ok(!posts.length, 'another address than Discord is never called');
  W.env.ALERT_WEBHOOK_URL = HOOK;
  await lock(p); await Promise.all(W.waits.splice(0)); await lock(p); await Promise.all(W.waits.splice(0)); await W.app.scheduled({}, W.env);
  const text = posts.length ? posts[0].body.content : '';
  ok(posts.length === 1 && /1 change/.test(text) && !/100|synthetic|SetLock|9001|write-control-op/.test(text) && posts[0].body.allowed_mentions.parse.length === 0, 'one message an hour, with a count and nothing about the account', posts);
  W.advance(3600e3 + 1000); await checked(); await W.app.scheduled({}, W.env);
  ok(posts.length === 1, 'after "checked" there is nothing to tell');
}

console.log('8. one way out to Bungie');
{
  const dir = new URL('../../worker/app/src/', import.meta.url);
  const users = fs.readdirSync(dir).filter(f => /platformPost\(/.test(fs.readFileSync(new URL(f, dir), 'utf8').replace(/export const platformPost[^\n]*\n/, '')));
  ok(users.join() === 'actions.js', 'only actions.js sends a change, so every write passes the switch', users);
}
process.exit(done() ? 1 : 0);
