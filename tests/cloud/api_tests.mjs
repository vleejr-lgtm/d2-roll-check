// The Bungie boundary (reads and live changes), the admin gate and account operations. No live Bungie call exists here.
import { world, suite, gate, ORIGIN } from './harness.mjs';
import { OPS, PHASE1_OPS } from '../../worker/app/src/actions.js';
const { ok, done } = suite();
const W = await world();
const { B } = W;
const A = '100', C = '100501', ITEM = '1009001', VAULT = '1009002';
let n = 0; const opId = () => 'op-test-' + String(++n).padStart(12, '0');
async function fresh(envPatch){
  await W.reset(); B.calls.length = 0; B.writes.length = 0; B.next = {}; W.hooks = {}; B.writeAnswer = null;
  W.env.WRITES_ENABLED = 'false'; Object.assign(W.env, envPatch);
  delete B.users[A]; B.user(A);
  return W.signIn(A);
}
const allow = (b, on = true) => b.post('/api/settings/game-changes', { owner: b.owner, on });
const equip = (b, over) => b.post('/api/actions/equipItem', Object.assign({ owner: b.owner, opId: opId(), characterId: C, itemId: ITEM }, over));

console.log('1. reads: named operations only');
{
  const a = await fresh();
  const r = await a.get('/api/bungie/profile?components=102,200,300');
  const c = B.calls.filter(x => x.kind === 'other' || x.kind === 'profile').pop();
  ok(r.status === 200 && c.path === '/Platform/Destiny2/3/Profile/100001/' && c.search === '?components=102,200,300', 'profile: path and membership come from the session', c);
  ok(!c.headers.has('Origin') && !c.headers.has('Cookie') && c.headers.get('X-API-Key') === 'fake-api-key' && /^Bearer AT-/.test(c.headers.get('Authorization')), 'upstream call: server token and key, no Origin, no browser cookie');
  ok((await a.get('/api/bungie/item?item=' + ITEM + '&components=300,305')).status === 200 && (await a.get('/api/bungie/vendors?character=' + C + '&components=400,402')).status === 200 &&
    (await a.get('/api/bungie/vendor?character=' + C + '&vendor=672118013&components=402')).status === 200, 'item and vendor reads');
  ok((await a.get('/api/bungie/memberships', { headers: { 'X-D2RC-Owner': '' } })).status === 200, 'memberships needs no account yet');
  const k = B.calls.length;
  for (const [q, why] of [
    ['/api/bungie/profile?components=200,900', 'a component outside the list'], ['/api/bungie/profile', 'no components'], ['/api/bungie/profile?components=200%26x%3D1', 'injected query'],
    ['/api/bungie/item?item=../../App&components=300', 'a path in an id'], ['/api/bungie/item?item=1e9&components=300', 'a non numeric id'],
    ['/api/bungie/search?q=x', 'an unknown operation'], ['/api/bungie/constructor', 'a prototype name'], ['/api/bungie/User/GetMembershipsForCurrentUser/', 'a raw Bungie path'], ['/api/bungie/https://evil.example', 'a URL']]){
    const x = await a.get(q); if (x.status < 400 || x.status >= 500) ok(false, why + ' refused', x.status);
  }
  ok(B.calls.length === k, 'unknown operations, ids, components and paths are refused with no upstream call');
  ok((await a.get('/api/bungie/profile?components=200&membershipId=999')).status === 200 && B.calls.pop().path.includes('/100001/'), 'a client supplied membership id is ignored');
  ok((await a.get('/api/bungie/profile?components=200', { headers: { 'X-D2RC-Owner': '101:101001' } })).json.error === 'account_mismatch', 'a tab expecting another account is refused');
  ok((await a.get('/api/bungie/profile?components=200', { headers: { 'X-D2RC-Owner': '' } })).json.error === 'account_mismatch', 'no stated account: refused');
  ok((await W.browser().get('/api/bungie/profile?components=200')).status === 401, 'signed out: 401');
  B.queue('profile', () => new Response('{"ErrorCode":36,"ThrottleSeconds":2}', { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '2' } }));
  const t = await a.get('/api/bungie/profile?components=200');
  ok(t.status === 429 && t.json.ErrorCode === 36 && t.headers.get('Retry-After') === '2' && t.headers.get('Cache-Control') === 'no-store', 'upstream answers keep their status, body and Retry-After, never cached');
  B.queue('profile', 'timeout'); const u = await a.get('/api/bungie/profile?components=200');
  ok(u.status === 504 && u.json.error === 'upstream_timeout', 'upstream timeout is reported, not retried');
  W.env.READ_LIMITER = { limit: async ({ key }) => ({ success: !key.startsWith('read|') }) };
  ok((await a.profile()).status === 429, 'the rate limit binding is honoured when configured');
  delete W.env.READ_LIMITER;
}

console.log('1b. Bungie reads are bounded even without the platform rate limiting binding (checkpoint 5, L2)');
{
  const a = await fresh();
  let last;
  W.advance(60e3 - (W.now() % 60e3) + 50);   // start of a rate limit window, so the loop stays inside one (a boundary mid-loop restarts the count: section 27 of docs/05i-checkpoint-5-review.md)
  for (let i = 0; i < 301; i++) last = await a.get('/api/bungie/profile?components=200');
  ok(last.status === 429 && last.json.error === 'rate_limited', 'the 301st read in a 60 second window is refused without READ_LIMITER configured', last.json);
}

console.log('2. live changes: off by default');
{
  const a = await fresh();
  await allow(a);
  const r = await equip(a);
  ok(r.status === 403 && r.json.error === 'writes_disabled' && !B.writes.length, 'WRITES_ENABLED off: refused even with Allow In-Game Changes on');
  for (const v of [undefined, '', '1', 'TRUE', 'yes']){ W.env.WRITES_ENABLED = v; if ((await equip(a)).json.error !== 'writes_disabled') ok(false, 'only the exact value "true" enables writes: ' + v); }
  ok(!B.writes.length, 'only the exact value "true" enables writes');
}

console.log('3. Allow In-Game Changes and account identity are enforced by the server');
{
  const a = await fresh({ WRITES_ENABLED: 'true' });
  ok((await a.get('/api/settings/game-changes')).json.on === false, 'server setting: off until the account turns it on');
  const off = await equip(a, { gameChanges: true });
  ok(off.status === 400, 'a client cannot assert the setting in the request');
  ok((await equip(a)).json.error === 'changes_off' && !B.writes.length && !B.calls.some(c => c.kind === 'item'), 'off: refused before any Bungie call, whatever the browser thinks');
  ok((await a.post('/api/settings/game-changes', { owner: '101:101001', on: true })).json.error === 'account_mismatch', 'cannot change another account\'s setting');
  ok((await a.post('/api/settings/game-changes', { owner: a.owner, on: 'yes' })).status === 400, 'the setting is a boolean');
  await allow(a);
  const r = await equip(a);
  ok(r.status === 200 && r.json.outcome === 'ok' && B.writes.length === 1, 'on: one dispatch', r.json);
  const w = B.writes[0];
  ok(w.path === '/Platform/Destiny2/Actions/Items/EquipItem/' && JSON.stringify(w.body) === JSON.stringify({ membershipType: 3, characterId: C, itemId: ITEM }), 'the server builds the body, membershipType included', w);
  const b = await W.signIn('101'); B.writes.length = 0;
  ok((await equip(b, { owner: a.owner })).json.error === 'account_mismatch', 'another session naming this account: refused');
  ok((await equip(b, { opId: opId(), characterId: C, itemId: ITEM })).json.error === 'changes_off', 'the other account has its own setting (off)');
  await allow(b);
  ok((await equip(b)).json.error === 'not_your_character' && !B.writes.length, 'another account\'s character refused');
  ok((await equip(b, { characterId: '101501' })).json.error === 'item_not_found' && !B.writes.length, 'another account\'s item copy refused');
  // a page of one player while another one has signed in on the same browser: the page's token and account, the new cookie
  const page = W.browser(); page.jar['__Host-d2rc_s'] = b.jar['__Host-d2rc_s']; page.csrf = a.csrf; page.owner = a.owner;
  const left = await equip(page, { owner: a.owner });
  ok(left.status === 403 && left.json.error === 'csrf' && !B.writes.length, 'a page left open while another player signs in: its change is refused, for either account', left.json);
  ok((await equip(a, { owner: undefined })).json.error === 'account_mismatch' && (await equip(a, { membershipType: 1 })).json.error === 'unknown_field' && (await equip(a, { membershipId: '999' })).json.error === 'unknown_field', 'owner required; membership fields refused');
  ok((await equip(a, { itemId: '0' })).status === 400 && (await equip(a, { itemId: 1009001 })).status === 400 && (await equip(a, { characterId: 'x' })).status === 400 && (await equip(a, { opId: 'short' })).status === 400, 'ids are digit strings; operation id required');
  ok((await a.post('/api/actions/insertSocketPlug', { owner: a.owner })).status === 404 && (await a.post('/api/actions/constructor', { owner: a.owner })).status === 404, 'only the named operations exist');
  ok((await a.post('/api/actions/equipItem', { owner: a.owner, opId: opId(), characterId: C, itemId: ITEM }, { origin: 'https://evil.example' })).status === 403, 'other origins refused');
  ok((await a.post('/api/actions/equipItem', { owner: a.owner, opId: opId(), characterId: C, itemId: ITEM }, { headers: { 'X-D2RC-CSRF': '' } })).json.error === 'csrf', 'CSRF token required');
  // the same sign-in, another Destiny account picked in another tab: this page still names the first one
  await W.db.prepare("UPDATE sessions SET membership_id = '100002' WHERE bnet_id = '100'").run();
  await W.db.prepare("INSERT INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('100:100002', '100', 1, 1)").run(); B.writes.length = 0;
  const old = await equip(a);
  ok(old.status === 409 && old.json.error === 'account_mismatch' && !B.writes.length, 'another Destiny account picked meanwhile: the old page\'s change is refused, also when changes are on for the new one', old.json);
  await W.db.prepare("UPDATE sessions SET membership_id = '100001' WHERE bnet_id = '100'").run();
  await allow(a, false); B.writes.length = 0;
  ok((await equip(a)).json.error === 'changes_off' && !B.writes.length, 'turned off again: refused at once');
}

console.log('4. exact copy checks in a fresh read');
{
  const a = await fresh({ WRITES_ENABLED: 'true' }); await allow(a);
  const T = o => a.post('/api/actions/transferItem', Object.assign({ owner: a.owner, opId: opId(), characterId: C, itemId: VAULT, itemReferenceHash: 222, stackSize: 1, transferToVault: false }, o));
  ok((await T()).json.outcome === 'ok', 'vault copy to a character');
  ok((await T({ itemReferenceHash: 223 })).json.error === 'item_mismatch', 'definition does not match the copy: refused');
  ok((await T({ transferToVault: true })).json.error === 'item_moved', 'moving to the vault a copy that is not on that character: refused');
  ok((await T({ itemId: ITEM, itemReferenceHash: 111 })).json.error === 'item_moved', 'pulling from the vault a copy that is on a character: refused');
  ok((await equip(a, { itemId: VAULT })).json.error === 'item_moved', 'equipping a vault copy: refused');
  ok((await T({ itemId: ITEM, itemReferenceHash: 111, transferToVault: true })).json.outcome === 'ok', 'character copy to the vault');
  const before = B.writes.length;
  for (const how of ['timeout', 'network', 'html', 'http500']){ B.queue('item', how); const r = await equip(a); if (r.json.error !== 'preflight_failed') ok(false, 'preflight ' + how, r.json); }
  // a copy in the vault names no character, so the list decides, and a list that cannot be read stops the change
  B.queue('profile', 'timeout'); ok((await a.post('/api/actions/setLockState', { owner: a.owner, opId: opId(), characterId: C, itemId: VAULT, state: true })).json.error === 'preflight_failed' && B.writes.length === before, 'a failed preflight read sends nothing');
}

console.log('5. every operation maps to its one endpoint -- Phase 1 only (05M)');
{
  const a = await fresh({ WRITES_ENABLED: 'true' }); await allow(a);
  const bodies = { transferItem: { itemId: VAULT, itemReferenceHash: 222, stackSize: 1, transferToVault: false }, equipItem: { itemId: ITEM }, setLockState: { itemId: VAULT, state: true },
    pullFromPostmaster: { itemId: '0', itemReferenceHash: 333, stackSize: 5 }, insertSocketPlugFree: { itemId: ITEM, plug: { socketIndex: 3, plugItemHash: 444 } },
    equipLoadout: { loadoutIndex: 0 }, clearLoadout: { loadoutIndex: 1 }, snapshotLoadout: { loadoutIndex: 2, colorHash: 1, iconHash: 2, nameHash: 3 }, updateLoadoutIdentifiers: { loadoutIndex: 3, colorHash: 1, iconHash: 2, nameHash: 3 } };
  ok(Object.keys(bodies).sort().join() === Object.keys(OPS).sort().join(), 'the test covers every operation defined in OPS, Phase 1 and beyond alike');
  for (const [name, body] of Object.entries(bodies)){
    B.writes.length = 0;
    const r = await a.post('/api/actions/' + name, Object.assign({ owner: a.owner, opId: opId(), characterId: C }, body));
    const w = B.writes[0] || {};
    if (PHASE1_OPS.has(name)){
      ok(r.json.outcome === 'ok' && B.writes.length === 1 && w.path === '/Platform/Destiny2/Actions/' + OPS[name].path + '/' && w.body.membershipType === 3 && w.body.characterId === C,
        name + ' (Phase 1): dispatched to its one endpoint', [r.json, w]);
    } else {
      // 05M: insertSocketPlugFree and every loadout operation are defined in OPS (so validate()/preflight()
      // are exercised above, by the Phase 1 assertions reusing this same loop) but refused, unconditionally
      // and independent of WRITES_ENABLED, until the server enforces which plugs are free, selectable and
      // reversible for a socket -- the documented "M2" gap. Enabling them later is its own, separate PR.
      ok(r.status === 403 && r.json.error === 'operation_not_enabled' && B.writes.length === 0, name + ' (not yet enabled): refused before dispatch, regardless of an otherwise valid body', [r.json, w]);
    }
  }
  // the field level protection against a client choosing its own socketArrayType (act() always overwrites it
  // to 0) is unreachable through a live request while insertSocketPlugFree itself is refused earlier -- this
  // confirms the CURRENT, correct refusal reason, not that the deeper field protection was removed (it is
  // still in act(), untouched; a dedicated test for it belongs with whatever PR re-enables this operation).
  ok((await a.post('/api/actions/insertSocketPlugFree', { owner: a.owner, opId: opId(), characterId: C, itemId: ITEM, plug: { socketIndex: 3, plugItemHash: 444, socketArrayType: 1 } })).json.error === 'operation_not_enabled', 'insertSocketPlugFree stays refused as not-yet-enabled even with a crafted socketArrayType, before that field is ever looked at');
}

console.log('6. single dispatch');
{
  const a = await fresh({ WRITES_ENABLED: 'true' }); await allow(a);
  const id = opId(); B.delay = 20;
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => equip(a, { opId: id })));
  B.delay = 0;
  ok(B.writes.length === 1 && rs.filter(r => r.status === 200).length === 1 && rs.filter(r => r.json.error === 'duplicate_operation').length === 4, 'five identical requests at once: sent once', rs.map(r => r.json));
  ok((await equip(a, { opId: id })).json.error === 'duplicate_operation' && B.writes.length === 1, 'a later repeat of the same operation: not sent');
  for (const how of ['timeout', 'network', 'html', () => new Response('{"ErrorCode":99,"ErrorStatus":"WebAuthRequired"}', { status: 401 }), () => new Response('', { status: 503 })]){
    B.writes.length = 0; B.calls.length = 0; B.queue('write', how); const k = opId();
    const r = await equip(a, { opId: k });
    const sends = B.calls.filter(c => c.kind === 'write').length;
    ok(r.status === 502 && r.json.outcome === 'ambiguous' && sends === 1 && B.tokenCalls() === 0, 'ambiguous (' + (typeof how === 'string' ? how : 'status') + '): one send, no retry, no token refresh', [r.json, sends]);
    ok((await equip(a, { opId: k })).json.error === 'duplicate_operation', 'and it cannot be sent again under the same operation');
  }
  B.queue('write', () => new Response(JSON.stringify({ ErrorCode: 1642, ErrorStatus: 'DestinyNoRoomInDestination', Message: 'There is no room.' }), { status: 500 }));
  const r = await equip(a);
  ok(r.status === 200 && r.json.outcome === 'refused' && r.json.bungie.ErrorCode === 1642 && r.json.bungie.Message === 'There is no room.', 'a Bungie refusal (even with HTTP 500) is definite and passed on', r.json);
  B.writeAnswer = { ErrorCode: 36, ErrorStatus: 'ThrottleLimitExceeded', ThrottleSeconds: 5, Message: 'slow down' }; B.calls.length = 0;
  const th = await equip(a);
  ok(th.json.outcome === 'refused' && th.json.bungie.ThrottleSeconds === 5 && B.calls.filter(c => c.kind === 'write').length === 1, 'a throttle refusal is passed on; the server never retries');
  const outcomes = (await W.db.prepare('SELECT outcome, COUNT(*) AS n FROM action_ops GROUP BY outcome').all()).results;
  ok(outcomes.some(x => x.outcome === 'ambiguous') && !outcomes.some(x => x.outcome === 'pending'), 'every claimed operation has a recorded outcome', outcomes);
}

console.log('7. changes made while the preflight runs');
for (const [what, patch, err] of [
  ['the setting is turned off', a => W.db.prepare('UPDATE game_changes SET allow = 0 WHERE owner <> \'*\'').run(), 'changes_off'],
  ['the session is revoked', a => W.db.prepare('DELETE FROM sessions').run(), 'signin_required'],
  ['the account selection changes', a => W.db.prepare("UPDATE sessions SET membership_id = '100002'").run(), 'signin_required'],
  ['the Bungie grant ends', a => W.db.prepare("UPDATE grants SET status = 'reauth_required'").run(), 'reauth_required']]){
  const a = await fresh({ WRITES_ENABLED: 'true' }); await allow(a);
  const hold = gate(); B.queue('item', async () => { await hold.wait(); });
  const p = equip(a); await hold.reached; await patch(a); hold.open();
  const r = await p;
  ok(r.json.error === err && !B.writes.length, what + ' during the preflight: nothing is sent', r.json);
  ok((await W.db.prepare('SELECT outcome FROM action_ops').first()).outcome === 'not_sent', 'recorded as not sent');
}
{
  const a = await fresh({ WRITES_ENABLED: 'true' }); await allow(a);
  await W.db.prepare("UPDATE grants SET status = 'reauth_required', access_enc = NULL").run();
  ok((await equip(a)).json.error === 'reauth_required' && !B.writes.length, 'no usable Bungie sign-in: nothing is sent');
}

console.log('8. admin: closed');
{
  const paths = ['/admin', '/admin/', '/Admin/', '/ADMIN/index.html', '//admin', '/%61dmin/', '/admin.html', '/api/admin', '/api/admin/sync', '/api/Admin/events', '/api/x/admin/y'];
  const out = W.browser();
  const check = async (br, status, err, headers) => {
    const bad = [];
    for (const p of paths) for (const m of ['GET', 'POST']){ if (m === 'GET' && p === '/admin/'){ const q = await br.get(p, { headers }); if (q.status !== 308 || q.headers.get('location') !== '/admin' || q.text) bad.push('GET /admin/ is only a bare 308 to /admin: ' + q.status); continue; } const r = await (m === 'GET' ? br.get(p, { headers }) : br.post(p, {}, { headers })); if (r.status !== status || r.json.error !== err) bad.push(m + ' ' + p + ' ' + r.status + ' ' + r.text); }
    return bad;
  };
  await fresh();
  W.env.ADMIN_BNET_IDS = '100';
  let bad = await check(out, 401, 'signin_required'); ok(!bad.length, 'signed out: 401 on every admin address and method', bad);
  const player = await W.signIn('101');
  bad = await check(player, 403, 'not_admin'); ok(!bad.length, 'an ordinary player: 403', bad);
  const forged = { 'X-Bungie-Id': '100', 'X-D2RC-Admin': '1', 'Cf-Access-Authenticated-User-Email': 'owner@example.com', 'Cf-Access-Jwt-Assertion': 'eyJhbGciOiJub25lIn0.eyJhbXIiOlsibWZhIl19.' };
  bad = await check(player, 403, 'not_admin', forged); ok(!bad.length, 'forged identity and MFA headers change nothing', bad);
  const owner = await W.signIn('100');
  bad = await check(owner, 403, 'access_unavailable', forged); ok(!bad.length, 'the listed owner, freshly signed in: still refused, no verified Access identity exists', bad);
  W.advance(16 * 60e3);
  bad = await check(owner, 403, 'fresh_signin_required'); ok(!bad.length, 'an older sign-in: fresh sign-in required', bad);
  W.env.ADMIN_BNET_IDS = '';
  await owner.signIn('100'); ok((await owner.get('/api/admin/sync')).json.error === 'not_admin', 'empty allow list: nobody (also after removing an admin)');
  // the order of the gate, with a test only verifier: even fully passed, there is no handler behind it yet
  const bad2 = [];
  for (const v of ['yes', true, {}, { iss: 'x' }, { iss: 'x', sub: '' }, { iss: '', sub: 'u' }, { iss: 'x', sub: 7 }]){
    const Wv = await world({ d1: { mf: W.mf, db: W.db }, deps: { verifyAccess: async () => v } });
    await Wv.reset(); Wv.env.ADMIN_BNET_IDS = '100'; const ov = await Wv.signIn('100');
    if ((await ov.get('/api/admin/sync')).json.error !== 'access_unavailable') bad2.push(v);
  }
  ok(!bad2.length, 'a verifier must answer an identity with a nonempty issuer and subject', bad2);
  const W3 = await world({ d1: { mf: W.mf, db: W.db }, deps: { verifyAccess: async () => ({ iss: 'https://t.cloudflareaccess.com', sub: 'u-1', email: 'o@x' }) } });
  await W3.reset(); W3.env.ADMIN_BNET_IDS = '100'; const o3 = await W3.signIn('100');
  ok((await o3.get('/api/admin/sync')).json.error === 'webauthn_required' && (await o3.post('/api/admin/sync', {}, { origin: 'https://evil.example' })).status === 403, 'past Access the passkey step-up still stands in front of every admin route, and writes still need our Origin');
}

console.log('9. disconnect, delete, export');
{
  const a = await fresh({ WRITES_ENABLED: 'true' });
  await a.post('/api/settings/game-changes', { owner: a.owner, on: true });
  const st = (await a.get('/api/sync/state')).json;
  await a.post('/api/sync/push', { owner: a.owner, epoch: st.epoch, cursor: 0, ops: [{ opId: opId(), kind: 'note', id: '7', baseRev: 0, deleted: false, body: { note: 'mine' } }] });
  const ex = (await a.get('/api/account/export')).json;
  ok(ex.owner === a.owner && ex.records.length === 1 && ex.records[0].body.note === 'mine' && ex.allowInGameChanges === true && !/AT-|RT-|_enc|id_hash/.test(JSON.stringify(ex)), 'export: your records and settings, no tokens', ex);
  W.advance(16 * 60e3);
  ok((await a.post('/api/account/delete', { confirm: 'DELETE' })).json.error === 'fresh_signin_required' && (await a.post('/api/account/disconnect')).json.error === 'fresh_signin_required', 'delete and disconnect need a fresh sign-in');
  await a.signIn(A);
  ok((await a.post('/api/account/delete', {})).json.error === 'confirmation_required' && (await W.count('records')) === 1, 'delete needs the confirmation');
  const other = await W.signIn('101'); const os = (await other.get('/api/sync/state')).json;
  await other.post('/api/sync/push', { owner: other.owner, epoch: os.epoch, cursor: 0, ops: [{ opId: opId(), kind: 'note', id: '7', baseRev: 0, deleted: false, body: { note: 'theirs' } }] });
  const second = await W.signIn(A);
  ok((await a.post('/api/account/delete', { confirm: 'DELETE' })).status === 200, 'deleted');
  for (const t of ['records', 'sync_owners', 'sync_ops', 'retired', 'game_changes', 'action_ops']) if ((await W.count(t, "owner LIKE '100:%'")) !== 0) ok(false, 'rows left in ' + t);
  ok((await W.count('grants', "bnet_id = '100'")) === 0 && (await W.count('sessions', "bnet_id = '100'")) === 0 && (await second.profile()).status === 401, 'everything of the account is gone, every device signed out');
  ok((await W.count('records', "owner LIKE '101:%'")) === 1 && (await other.profile()).status === 200, 'another account is untouched');
  await a.signIn(A);
  const st2 = (await a.get('/api/sync/state')).json;
  ok(st2.epoch !== st.epoch && st2.head === 0 && (await a.get('/api/settings/game-changes')).json.on === false, 'a new sign-in starts empty with a new epoch and changes off');
  await a.post('/api/account/disconnect');
  ok((await W.count('grants', "bnet_id = '100'")) === 0 && (await W.count('sync_owners', "bnet_id = '100'")) === 1, 'disconnect forgets the Bungie sign-in and keeps synced data');
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
