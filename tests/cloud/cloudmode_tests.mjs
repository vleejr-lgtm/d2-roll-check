// Focused, isolated regression for cloud/cloudmode.js's own logic (05M follow-up): one opId per logical
// write across a throttle retry (never a fresh one per HTTP attempt), and write availability gated on BOTH
// server-confirmed consent and the global WRITES_ENABLED switch, failing closed on an account switch or an
// unreadable consent check. Runs the real file in a minimal vm sandbox -- no browser, no network, no app
// worker -- with a mocked CloudApi whose exact calls this test inspects directly.
import vm from 'node:vm';
import { createRequire } from 'node:module';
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

function sandbox(page){   // page: what core.js had put on the page before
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
    net: undefined, gcUntold: () => 0, gcHalt: () => false, gcAsking: () => false
  };
  context.window = context; context.globalThis = context; context.self = context;
  Object.assign(context, page);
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

console.log('3b. 05M Phase 2A: "not sent" only when the server says so or the refusal comes before dispatch; refusals are not Bungie errors');
{
  const { context, calls, queued } = await grantedSession();
  const notes = [], refused = [], unknown = [];
  context.opsNote = (cls, ms, outcome) => notes.push(outcome);
  context.latRefused = (code, itemRead) => refused.push([code, itemRead]);
  context.latUnknown = code => unknown.push(code);
  const body = { characterId: '100501', itemId: '1009003', transferToVault: true, itemReferenceHash: 1, stackSize: 1, membershipType: 3 };
  const run = async (status, data) => {
    notes.length = refused.length = unknown.length = 0; queued.post.push({ status, data });
    const posts = calls.post.length; let err = null;
    try { await context.bungie('/Destiny2/Actions/Items/TransferItem/', body); } catch (e) { err = e; }
    ok(calls.post.length === posts + 1, 'sent to the app server once, never again (' + status + ' ' + (data.error || data.outcome) + ')');
    return err;
  };
  let e = await run(409, { error: 'item_moved', sent: false, itemRead: 'answered' });
  ok(e.stale && !e.ambiguous && /item check shows something else/.test(e.message) && /Nothing was sent/.test(e.message), 'item_moved: its own words, the same error properties as before', e.message);
  ok(notes.length === 0 && refused.join() === 'item_moved,answered' && unknown.length === 0, 'counted as the app\'s refusal, not as a Bungie error', [notes, refused]);
  e = await run(409, { error: 'item_not_found', sent: false, itemRead: 'throttled' });
  ok(/Bungie could not be asked about this item/.test(e.message) && e.stale, 'a failed item check says Bungie could not be asked', e.message);
  for (const [status, data] of [[409, { error: 'item_moved' }], [409, { error: 'somethingNew' }], [500, { error: 'internal' }], [500, {}], [502, { error: 'preflight_failed' }],
    [200, { nonsense: true }], [403, { error: 'somethingNew' }], [409, { error: 'duplicate_operation' }]]){
    e = await run(status, data);
    ok(e.ambiguous && !e.readonly && !e.stale && !/nothing was sent/i.test(e.message), status + ' ' + (data.error || '(no error)') + ' without sent: false stays unknown', e.message);
    ok(notes.length === 0 && refused.length === 0 && unknown.length === 1, 'and is counted as unknown, neither as a refusal nor as a Bungie error', [notes, refused, unknown]);
  }
  e = await run(502, { outcome: 'ambiguous', sent: true });
  ok(e.ambiguous && notes.join() === 'unknown' && unknown.join() === 'bungie_unclear' && refused.length === 0, 'sent with no clear answer: unknown, counted apart from Bungie\'s errors', [notes, unknown]);
  // a success or refusal that carries no usable Bungie code, or contradicts itself, is not Bungie's word
  for (const [name, data] of [['ok with no bungie', { outcome: 'ok', sent: true }], ['refused with no bungie', { outcome: 'refused', sent: true }],
    ['refused with bungie null', { outcome: 'refused', sent: true, bungie: null }], ['refused with no code', { outcome: 'refused', sent: true, bungie: { ErrorStatus: 'x' } }],
    ['refused with a text code', { outcome: 'refused', sent: true, bungie: { ErrorCode: '1642' } }], ['ok with a text code', { outcome: 'ok', sent: true, bungie: { ErrorCode: '1', Response: 0 } }],
    ['refused with code 0', { outcome: 'refused', sent: true, bungie: { ErrorCode: 0 } }], ['refused with code 1.5', { outcome: 'refused', sent: true, bungie: { ErrorCode: 1.5 } }],
    ['ok with an error code', { outcome: 'ok', sent: true, bungie: { ErrorCode: 1642 } }], ['refused with the success code', { outcome: 'refused', sent: true, bungie: { ErrorCode: 1, Response: 0 } }],
    ['refused that says not sent', { outcome: 'refused', sent: false }], ['ok with its code that says not sent', { outcome: 'ok', sent: false, bungie: { ErrorCode: 1, Response: 0 } }], ['ok that says not sent', { outcome: 'ok', sent: false, error: 'item_moved' }]]){
    for (const status of [200, 409]){
      e = await run(status, data);
      ok(e.ambiguous && !e.readonly && !e.stale && e.code === undefined && !/nothing was sent/i.test(e.message), status + ' ' + name + ': unknown, never a rejection', e.message);
      ok(notes.join() === 'unknown' && unknown.join() === 'bad_answer' && refused.length === 0, status + ' ' + name + ': counted as unknown', [notes, unknown, refused]);
    }
  }
  for (const [status, data] of [[403, { outcome: 'refused', error: 'writes_disabled' }], [401, { outcome: 'ok', error: 'reauth_required' }]]){
    e = await run(status, data);
    ok(e.ambiguous && !e.readonly && !e.stale, data.error + ' on an answer that also claims an outcome stays unknown', e.message);
  }
  ok(context.D2RC_CLOUD.session.signedIn === true, 'and does not sign the page out');
  e = await run(200, { outcome: 'ambiguous', sent: false });
  ok(e.ambiguous && unknown.join() === 'bungie_unclear', 'ambiguous that says not sent stays unknown', e.message);
  for (const status of [500, 200]){
    e = await run(status, { error: 'weird secret 100501' });
    ok(e.ambiguous && /\((unknown)\)\./.test(e.message) && !e.message.includes('secret'), 'an unclear answer never shows the server\'s text either (' + status + ')', e.message);
  }
  // what Loadouts, the perk panel and Apply make of each refusal marked stale: never rate limiting, a sign-in or the network
  const require = createRequire(import.meta.url), AP = require('../../applyplan.js');
  globalThis.ApplyPlan = AP; globalThis.ModRules = require('../../modrules.js');
  const AL = require('../../applyloadout.js');
  for (const [code, itemRead] of [['item_moved', 'answered'], ['item_not_found', 'throttled'], ['item_not_found', 'not_found'], ['item_mismatch', 'answered'], ['account_mismatch'], ['account_not_selected'], ['somethingNew']]){
    e = await run(409, { error: code, sent: false, itemRead });
    for (const [name, classify] of [['perks', AP.classify], ['apply', AL.classify]]){
      const c = classify(e);
      ok(c.code === 'bungie' && c.why === e.message && !/Bungie refused/.test(c.why), name + ': ' + code + ' keeps code "bungie" and says what the app said', c);
    }
  }
  e = await run(418, { error: 'weird secret 100501', sent: false });
  ok(e.readonly && !e.ambiguous && /\(unknown\)\. Nothing was sent/.test(e.message) && !e.message.includes('secret'), 'a code outside the list is shown as unknown, never its text', e.message);
  for (const code of ['not_your_character', 'account_mismatch', 'account_not_selected', 'preflight_failed', 'refresh_busy', 'rate_limited', 'storage_unavailable', 'signin_unavailable', 'not_transferrable', 'actions_not_allowed', 'pull_needs_game']){
    e = await run(code.startsWith('account') ? 409 : 403, { error: code, sent: false });
    ok(!e.ambiguous && (e.stale || e.readonly) && /nothing was sent|This item cannot|Bungie does not allow|Visit the Postmaster/i.test(e.message) && !/\(unknown\)/.test(e.message), code + ' has its own words', e.message);
  }
  for (const [status, code] of [[403, 'writes_disabled'], [403, 'changes_off'], [403, 'operation_not_enabled'], [403, 'csrf']]){
    e = await run(status, { error: code });
    ok(e.readonly && !e.ambiguous && refused.length === 1 && notes.length === 0, code + ': a refusal known to come before dispatch', e.message);
  }
  e = await run(200, { outcome: 'refused', sent: true, bungie: { ErrorCode: 1642 } });
  ok(e && notes.join() === 'error' && refused.length === 0, 'Bungie\'s own refusal is still a Bungie error', [notes, refused]);
  await run(200, { outcome: 'ok', sent: true, bungie: { ErrorCode: 1, Response: 0 } });
  ok(notes.join() === '' && notes.length === 1 && refused.length === 0, 'and a success is counted as before', notes);
  // a Bungie code that does not say what happened is an open outcome, not a Bungie error
  context.UNKNOWN_OUTCOME = new Set([1651]);
  e = await run(200, { outcome: 'refused', sent: true, bungie: { ErrorCode: 1651 } });
  ok(e.code === 1651 && notes.join() === 'unknown' && unknown.join() === 'bungie_unclear', 'an unclear Bungie code keeps its code and is counted as unknown', [e.code, notes, unknown]);
  // the app server does not answer at all: its own transport failure, not an error from Bungie
  notes.length = unknown.length = 0;
  const post = context.D2RC_CLOUD.api.post;
  context.D2RC_CLOUD.api.post = () => Promise.reject(new Error('cut'));
  let lost = null; try { await context.bungie('/Destiny2/Actions/Items/TransferItem/', body); } catch (err) { lost = err; }
  context.D2RC_CLOUD.api.post = post;
  ok(lost && lost.ambiguous && lost.lost && notes.join() === 'transport' && unknown.join() === 'no_answer', 'no answer from the app server: unknown, counted as transport', [notes, unknown]);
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
  context.D2RC_CLOUD.session.consentOn = false;   // the same by hand (the real picker: part 5b)
  ok(context.gameChangesOn() === false, 'the moment an account switch begins, consent reads false again, before any new confirmation has had a chance to arrive');
}
console.log('5b. not known yet is not off: nothing is sent, the reason is true, and it is asked again within limits');
{
  const say = c => { try { c.gcAssert(); return ''; } catch (e){ return e.readonly ? e.message : 'not readonly'; } };
  const { context, queued, calls } = sandbox(), M = context.D2RC_CLOUD, reads = () => calls.get.filter(x => x.path === '/api/settings/game-changes').length;
  context.D2RC_TIMEOUT_SCALE = 1; context.timeoutMs = ms => ms / 100;   // the waits between tries, a hundred times shorter
  queued.get.push({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: true } });
  await M.ready(); await M.refreshChangesOn();
  ok(context.gameChangesOn() && !context.changesUnknown(), 'known and on');
  let give; const real = M.api.get; M.api.get = path => { calls.get.push({ path }); return new Promise(r => { give = r; }); };
  const back = M.refresh();   // the page came back to the front: the session is read again
  await back; ok(context.changesUnknown() && !context.gameChangesOn(), 'read again: not known, and never on');
  ok(/could not be checked just now. Nothing was sent/.test(say(context)) && !/turned off|are off/.test(say(context)), 'and it does not say that changes are off', say(context));
  give({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: false } }); await new Promise(r => setTimeout(r, 5));
  ok(!context.changesUnknown() && /turned off for this deployment/.test(say(context)), 'known to be off for this version: says so', say(context));
  // an old answer comes in after the player switched changes off
  M.api.get = path => { calls.get.push({ path }); return new Promise(r => { give = r; }); };
  M.refreshChangesOn(); const slow = give;
  queued.post.push({ status: 200, data: { owner: '100:100001', on: false, writesEnabled: true } });
  await context.setGameChanges('100:100001', false, 'user'); slow({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: true } }); await new Promise(r => setTimeout(r, 5));
  ok(!context.gameChangesOn() && /off for this account/.test(say(context)), 'an answer older than the player\'s own switch changes nothing', say(context));
  // and one for a session that is gone
  M.refreshChangesOn(); const gone = give; M.session = Object.assign({}, M.session, { owner: '200:200001', consentOn: undefined, writesEnabled: undefined }); gone({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: true } }); await new Promise(r => setTimeout(r, 5));
  ok(context.changesUnknown() && !context.gameChangesOn(), 'nor does one that was asked for another account');
  M.session.owner = '100:100001';
  for (const [what, answer, want] of [['fails every time', () => Promise.reject(new Error('offline')), 4], ['speaks of another account', () => Promise.resolve({ status: 200, data: { owner: '300:300001', on: true, writesEnabled: true } }), 4], ['is unreadable', () => Promise.resolve({ status: 200, data: { on: 'yes' } }), 4], ['is refused (401)', () => Promise.resolve({ status: 401, data: {} }), 1], ['is refused as too many (429)', () => Promise.resolve({ status: 429, data: {} }), 1]]){
    M.api.get = path => { calls.get.push({ path }); return answer(); };
    const n = reads(); await M.refreshChangesOn(); await new Promise(r => setTimeout(r, 400));
    ok(reads() - n === want && context.changesUnknown() && !context.gameChangesOn(), 'a read that ' + what + ': asked ' + want + ' time' + (want > 1 ? 's' : '') + ', then it stops, not known and nothing sent', reads() - n);
  }
  M.api.get = path => { calls.get.push({ path }); return Promise.resolve({ status: 200, data: { owner: '100:100001', on: true, writesEnabled: true } }); };
  let n = reads(); context.recheckChanges(); await new Promise(r => setTimeout(r, 20)); ok(reads() - n === 1 && context.gameChangesOn(), 'somebody waiting asks again', reads() - n);
  n = reads(); for (let k = 0; k < 5; k++) context.recheckChanges(); ok(reads() === n, 'but not while it is known');
  void real;
}
{
  // the account picker is open, and then closed without a choice
  let close; const { context, queued } = sandbox({ chooseAccount: () => new Promise((_, no) => { close = no; }) }), M = context.D2RC_CLOUD, on = { status: 200, data: { owner: '100:100001', on: true, writesEnabled: true } };
  context.timeoutMs = ms => ms / 100; queued.get.push(on); await M.ready(); await M.refreshChangesOn();
  let e = null; const p = context.chooseAccount([]).catch(x => { e = x; });
  ok(context.changesUnknown() && !context.gameChangesOn(), 'while another account is picked nothing is known to be on');
  close(new Error('closed')); await p; ok(!!e && context.gameChangesOn() && !context.changesUnknown(), 'picker closed: the account that stays keeps its answer', String(e));
  const M2 = sandbox(); await M2.context.D2RC_CLOUD.ready(); M2.queued.get.push({ status: 401, data: { error: 'signin_required' } }); await M2.context.D2RC_CLOUD.refreshChangesOn();
  ok(!M2.context.D2RC_CLOUD.session.signedIn && !M2.context.changesUnknown(), 'the server says signed out: the page is signed out, not checking for ever');
}
console.log('6. only the signed-in player\'s own reads reconcile transaction cards, and reconciling can never fail a read');
{
  const { context, queued } = await grantedSession();
  context.D2RC_CLOUD.session.membershipId = '100001';
  const seen = []; context.reconcileTxns = (path, since) => seen.push({ path, since });
  const unlocked = []; context.writeHold = { size: 1 }; context.unlockReview = path => unlocked.push(path);
  const answer = { status: 200, data: { ErrorCode: 1, Response: { ok: 1 } } };
  const before = Date.now();
  queued.get.push(answer);
  await context.bungie('/Destiny2/3/Profile/100001/?components=102,201,205');
  await context.bungie('/Destiny2/3/Profile/100001/Item/9/?components=307');
  ok(seen.length === 2 && seen[0].path === '/Destiny2/3/Profile/100001/?components=102,201,205' && seen[0].since >= before, 'own profile and item reads reconcile, with the Bungie path and the time the read started', seen);
  await context.bungie('/Destiny2/3/Profile/999/?components=200');
  await context.bungie('/Destiny2/Milestones/');
  ok(seen.length === 2, 'another account\'s profile and public reads never reconcile', seen);
  ok(unlocked.length === 2, 'and never let a held item be reviewed; the player\'s own reads are handed over for that', unlocked);
  context.reconcileTxns = () => { throw new Error('boom'); };
  const res = await context.bungie('/Destiny2/3/Profile/100001/?components=102,201,205');
  ok(res && res.ok === 1, 'a failing reconciliation never fails the read', res);
}
console.log('sync runs: progress, an account switch in the middle, trying again by itself');
{
  const { context } = sandbox(), M = context.D2RC_CLOUD, made = [], timers = [];
  context.localStorage.setItem('acctOwner', '100:100001'); context.idb = () => {}; context.Loadouts = { store: () => ({}) }; context.dispatchEvent = () => {}; context.console = { log(){}, warn(){}, error(){} };
  const st = (status, o) => Object.assign({ enabled: true, status, pending: 0, conflicts: [], localOnly: [], removed: [], wait: null }, o);
  const adapter = () => ({});
  context.CloudAdapters = { ownership: adapter, tags: adapter, notes: adapter, settings: adapter, searches: adapter };
  context.CloudSync = { idbKv: adapter, buildAdapter: adapter, createSync: o => { const e = { o, status: async () => st('synced', { enabled: false }), sync: () => new Promise(r => { e.finish = r; }) }; made.push(e); return e; } };
  await M.ready(); await M.refresh();   // the first sign-in only reloads the page; the page after it starts the engine
  for (let i = 0; i < 20 && !M.sync; i++) await new Promise(r => setTimeout(r, 5));
  ok(made.length === 1 && M.engine === made[0], 'the engine of the signed in account', made.length);
  context.setTimeout = (f, ms) => { timers.push(ms); return timers.length; }; context.clearTimeout = () => {};
  let pages = 0, panel = 0; M.onChange(() => { pages++; }); M.onProgress(() => { panel++; });
  M.sync = st('pending'); let run = M.run(); await new Promise(r => setImmediate(r)); pages = 0;
  for (const n of [75, 50, 25]) made[0].o.onProgress(n);
  ok(pages === 0 && panel === 3 && M.sync.pending === 25, 'progress reaches the panel that shows it and redraws no page', [pages, panel, M.sync.pending]);
  // the account is switched while the run is out, and the new one asks for its own run
  const other = { sync: async () => st('synced') }; M.engine = other; M.sync = st('pending', { mine: true }); await M.run(); timers.length = 0;
  made[0].finish(st('conflict', { pending: 9 })); await run;
  ok(M.sync.mine === true && M.sync.status === 'pending', 'a result of the account before is not shown for this one', M.sync);
  ok(timers.includes(500), 'and the run this account asked for still comes', timers);
  const retries = async s => { M.sync = s; timers.length = 0; M.later(); return timers.length === 1; };
  ok(await retries(st('offline', { pending: 3, wait: { why: 'daily_sync_limit', until: Date.now() + 9e6 } })), 'offline tries again by itself, also with a limit running: receiving is allowed');
  ok(await retries(st('offline', { pending: 3 })) && await retries(st('conflict', { pending: 3 })), 'so do offline without a limit and a conflict with changes left');
  ok(!await retries(st('deferred', { pending: 3, wait: { why: 'daily_sync_limit', until: Date.now() + 9e6 } })) && !await retries(st('conflict')) && !await retries(st('synced')), 'a limit, a bare conflict and synced do not');
}

process.exit(done() ? 1 : 0);
