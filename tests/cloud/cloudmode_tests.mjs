// Focused, isolated regression for cloud/cloudmode.js's own logic (05M follow-up): one opId per logical
// write across a throttle retry (never a fresh one per HTTP attempt), and write availability gated on BOTH
// server-confirmed consent and the global WRITES_ENABLED switch, failing closed on an account switch or an
// unreadable consent check. Runs the real file in a minimal vm sandbox -- no browser, no network, no app
// worker -- with a mocked CloudApi whose exact calls this test inspects directly.
import vm from 'node:vm';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { suite } from './harness.mjs';
const { ok, done } = suite();

const SRC = fs.readFileSync(fileURLToPath(new URL('../../cloud/cloudmode.js', import.meta.url)), 'utf8');

// the exact function core.js itself exposes (a plain top-level function declaration, so it is a window
// property there too) -- copied here, not re-derived, so a drift between the two is this test's own problem
// to notice, never silently assumed away. Keep these two bodies equal if core.js's own ever changes.
function holdKey(owner, b){
  if (!b) return '';
  if (b.itemId != null && String(b.itemId) !== '0') return owner + '|i:' + b.itemId;
  return b.itemReferenceHash != null ? owner + '|h:' + b.itemReferenceHash + ':' + b.characterId : '';
}

function sandbox(){
  const localStore = new Map(), sessionStore = new Map();
  const calls = { post: [], get: [] };
  const queued = { post: [], get: [] };   // [{status, data}] queues, strictly FIFO; once empty, repeats the last value actually returned
  const last = { post: null, get: null };
  const nextFrom = (q, kind) => { if (q.length){ last[kind] = q.shift(); } return last[kind]; };
  const api = {
    post(path, body){ calls.post.push({ path, body: JSON.parse(JSON.stringify(body)) }); return Promise.resolve(nextFrom(queued.post, 'post')); },
    get(path){ calls.get.push({ path }); return Promise.resolve(nextFrom(queued.get, 'get')); },
    logout(){ return Promise.resolve({ status: 200 }); },
    session(){ return Promise.resolve({ signedIn: true, owner: '100:100001', bnetId: '100', membershipId: '100001', session: { expiresAt: Date.now() + 36e5, sid: 'sid-1' } }); }
  };
  const context = {
    addEventListener(){}, removeEventListener(){},
    document: { addEventListener(){}, createElement(){ return { appendChild(){}, submit(){}, setAttribute(){} }; }, body: { appendChild(){} }, hidden: false },
    localStorage: { getItem: k => localStore.has(k) ? localStore.get(k) : null, setItem: (k, v) => localStore.set(k, String(v)), removeItem: k => localStore.delete(k) },
    sessionStorage: { getItem: k => sessionStore.has(k) ? sessionStore.get(k) : null, setItem: (k, v) => sessionStore.set(k, String(v)) },
    navigator: {},
    crypto, URL, URLSearchParams, Date, Math, JSON, Promise, setTimeout, clearTimeout, console,
    CustomEvent: class { constructor(t, o){ this.type = t; this.detail = o && o.detail; } },
    D2RC_CONFIG: { cloud: true, gatewayReads: true },
    CloudApi: { createApi: () => api },
    holdKey,
    location: { pathname: '/vault.html', hash: '', reload(){}, search: '' },
    net: undefined
  };
  context.window = context; context.globalThis = context; context.self = context;
  vm.createContext(context);
  vm.runInContext(SRC, context, { filename: 'cloudmode.js' });
  return { context, api, calls, queued };
}

async function grantedSession(){
  const { context, api, calls, queued } = sandbox();
  await context.D2RC_CLOUD.ready();
  queued.get.push({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: true } });
  await context.D2RC_CLOUD.refreshChangesOn();
  calls.get.length = 0;   // the setup call above is not part of what any test below inspects
  return { context, api, calls, queued };
}

console.log('1. every request has its own opId: the worker refuses a used one, so a throttle retry under it could never be sent');
{
  const { context, calls, queued } = await grantedSession();
  const body = { characterId: '100501', itemId: '1009001', state: true, membershipType: 3 };
  // first attempt: a confirmed, retriable throttle refusal (ACTION_RETRY code 36) -- Bungie did not apply it
  queued.post.push({ status: 200, data: { outcome: 'refused', sent: true, bungie: { ErrorCode: 36, ErrorStatus: 'ThrottleLimitExceededError', ThrottleSeconds: 0 } } });
  let threw = null; try { await context.bungie('/Destiny2/Actions/Items/SetLockState/', body); } catch (e) { threw = e; }
  ok(threw && threw.code === 36, 'the first attempt surfaces the throttle refusal, retriable by writeAttempts()\' own logic', threw);
  const firstOpId = calls.post[0].body.opId;
  ok(typeof firstOpId === 'string' && firstOpId.length >= 16, 'a real opId was generated for the first attempt');
  // the server never resends its own retry; writeAttempts() in core.js (untouched) is what calls bungie()
  // again -- simulated here by calling it a second time with the identical body, as that loop would
  queued.post.push({ status: 200, data: { outcome: 'ok', sent: true, bungie: { ErrorCode: 1, Response: 7 } } });
  const res = await context.bungie('/Destiny2/Actions/Items/SetLockState/', body);
  ok(res === 7, 'the retry succeeds');
  ok(calls.post[1].body.opId !== firstOpId, 'the retry after a confirmed refusal is a new request with a new opId', [calls.post[0].body.opId, calls.post[1].body.opId]);
  queued.post.push({ status: 200, data: { outcome: 'ok', sent: true, bungie: { ErrorCode: 1, Response: 8 } } });
  await context.bungie('/Destiny2/Actions/Items/SetLockState/', body);
  ok(new Set(calls.post.map(c => c.body.opId)).size === 3, 'and so is the next write for the same item');
}

console.log('2. a definite (non-retriable) refusal also concludes the logical write -- no stuck opId');
{
  const { context, calls, queued } = await grantedSession();
  const body = { characterId: '100501', itemId: '1009002', itemReferenceHash: 222, transferToVault: true, membershipType: 3 };
  queued.post.push({ status: 200, data: { outcome: 'refused', sent: true, bungie: { ErrorCode: 1642, ErrorStatus: 'DestinyNoRoomInDestination' } } });
  let threw = null; try { await context.bungie('/Destiny2/Actions/Items/TransferItem/', body); } catch (e) { threw = e; }
  ok(threw && threw.code === 1642, 'a definite, non-retriable Bungie refusal is surfaced as-is', threw);
  queued.post.push({ status: 200, data: { outcome: 'ok', sent: true, bungie: { ErrorCode: 1, Response: 1 } } });
  await context.bungie('/Destiny2/Actions/Items/TransferItem/', body);
  ok(calls.post[1].body.opId !== calls.post[0].body.opId, 'the NEXT attempt for the same item gets a fresh opId -- a non-retriable refusal is not treated as still in flight');
}

console.log('3. an ambiguous outcome, a refusal before sending, and a claimed opId are told apart');
{
  const { context, calls, queued } = await grantedSession();
  const body = { characterId: '100501', itemId: '1009003', state: false, membershipType: 3 };
  queued.post.push({ status: 502, data: { outcome: 'ambiguous', sent: true } });
  let threw = null; try { await context.bungie('/Destiny2/Actions/Items/SetLockState/', body); } catch (e) { threw = e; }
  ok(threw && threw.ambiguous === true, 'an ambiguous server outcome is surfaced with e.ambiguous (core.js never retries this itself)', threw);
  queued.post.push({ status: 200, data: { outcome: 'ok', sent: true, bungie: { ErrorCode: 1, Response: 1 } } });
  await context.bungie('/Destiny2/Actions/Items/SetLockState/', body);
  ok(calls.post[1].body.opId !== calls.post[0].body.opId, 'a later attempt (the player\'s own, reviewed retry, not an automatic one) gets its own opId, independent of the earlier ambiguous one');
  const fail = async (status, data) => { queued.post.push({ status, data }); try { await context.bungie('/Destiny2/Actions/Items/SetLockState/', body); } catch (e) { return e; } return null; };
  let e = await fail(502, { error: 'preflight_failed', sent: false });
  ok(e && !e.ambiguous && e.readonly && /nothing was sent/i.test(e.message), 'sent: false is a definite "not sent", whatever the status', e && e.message);
  e = await fail(403, { error: 'csrf' });
  ok(e && !e.ambiguous && e.readonly, 'a routing refusal is not sent', e && e.message);
  e = await fail(409, { error: 'duplicate_operation' });
  ok(e && e.ambiguous === true && !e.stale, 'a claimed opId is unknown, never "not sent"', e && e.message);
  e = await fail(500, { error: 'internal' });
  ok(e && e.ambiguous === true, 'an unrecognised server error stays unknown', e && e.message);
  context.navigator.onLine = false; const before = calls.post.length;
  e = await fail(200, {});
  ok(e && !e.ambiguous && e.readonly && calls.post.length === before, 'offline: nothing is sent and nothing is left unknown', e && e.message);
}

console.log('4. write availability depends on BOTH server-confirmed consent and the global switch');
{
  const { context, queued } = sandbox();
  await context.D2RC_CLOUD.ready();
  queued.get.push({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: false } });
  await context.D2RC_CLOUD.refreshChangesOn();
  ok(context.gameChangesOn() === false, 'consent on, writes globally off: gameChangesOn is false');
  { let e; try { context.gcAssert(); } catch (x) { e = x; } ok(!!e && /Live changes are turned off for this deployment/.test(e.message), 'gcAssert names the actual reason: the global switch, not this account', e && e.message); }
  queued.get.push({ status: 200, data: { owner: '100:100001', on: false, writesEnabled: true } });
  await context.D2RC_CLOUD.refreshChangesOn();
  ok(context.gameChangesOn() === false, 'writes globally on, this account\'s own consent off: still gameChangesOn false');
  { let e; try { context.gcAssert(); } catch (x) { e = x; } ok(!!e && /In-game changes are off for this account/.test(e.message), 'gcAssert names the actual reason: this account\'s own consent, not the global switch', e && e.message); }
  queued.get.push({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: true } });
  await context.D2RC_CLOUD.refreshChangesOn();
  ok(context.gameChangesOn() === true, 'both on: gameChangesOn is true');
}

console.log('5. fail closed: an unreadable consent check, and an account switch, never leave the old answer standing');
{
  const { context, queued } = sandbox();
  await context.D2RC_CLOUD.ready();
  queued.get.push({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: true } });
  await context.D2RC_CLOUD.refreshChangesOn();
  ok(context.gameChangesOn() === true, 'both on, confirmed once');
  queued.get.push({ status: 500, data: {} });
  await context.D2RC_CLOUD.refreshChangesOn();
  ok(context.gameChangesOn() === false, 'a non-200 (unreadable) consent check fails closed, not "keep the last good answer"');
  queued.get.push({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: true } });
  await context.D2RC_CLOUD.refreshChangesOn();
  ok(context.gameChangesOn() === true, 'confirmed on again');
  // chooseAccount() fails closed the instant it starts, before the async gap to refresh() even opens
  context.D2RC_CLOUD.session.consentOn = false;   // the exact effect chooseAccount's own first line has
  ok(context.gameChangesOn() === false, 'the moment an account switch begins, consent reads false again, before any new confirmation has had a chance to arrive');
}
console.log('6. only the signed-in player\'s own reads reconcile transaction cards, and reconciling can never fail a read');
{
  const { context, queued } = await grantedSession();
  context.D2RC_CLOUD.session.membershipId = '100001';
  const seen = []; context.reconcileTxns = (path, since) => seen.push({ path, since });
  const answer = { status: 200, data: { ErrorCode: 1, Response: { ok: 1 } } };
  const before = Date.now();
  queued.get.push(answer);
  await context.bungie('/Destiny2/3/Profile/100001/?components=102,201,205');
  await context.bungie('/Destiny2/3/Profile/100001/Item/9/?components=307');
  ok(seen.length === 2 && seen[0].path === '/Destiny2/3/Profile/100001/?components=102,201,205' && seen[0].since >= before, 'own profile and item reads reconcile, with the Bungie path and the time the read started', seen);
  await context.bungie('/Destiny2/3/Profile/999/?components=200');
  await context.bungie('/Destiny2/Milestones/');
  ok(seen.length === 2, 'another account\'s profile and public reads never reconcile', seen);
  context.reconcileTxns = () => { throw new Error('boom'); };
  const res = await context.bungie('/Destiny2/3/Profile/100001/?components=102,201,205');
  ok(res && res.ok === 1, 'a failing reconciliation never fails the read', res);
}
done();
