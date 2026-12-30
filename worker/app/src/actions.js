/* The live change boundary. Every in-game change from the cloud origin passes through here, and the browser's own
   guards are not trusted: each check below is made by the server.

     1. WRITES_ENABLED must be "true" (off by default; not enabled anywhere), and the global switch in the database must be
        open for this account (writemode.js: off, owner only, everyone; off by default). An account with a change the server
        never finished gets no further one until the switch is set again.
     2. A live session, same origin, CSRF token (app.js; the session itself is read here, in one batch with 4 and 5).
     3. The request names the account it was started for, and it is the session's account. The server fills the
        membership; unknown fields are refused.
     4. The account's server side Allow In-Game Changes is on (no record = off).
     5. The operation id was never used: a repeated request is not dispatched twice.
     6. The character, and the exact item copy with its definition, are on that account in a fresh read (preflight).
     7. Immediately before sending: the session, the setting and the Bungie grant are checked again.
     8. Sent once. Never retried here, not even after a 401 or a refused token. A timeout, a failed connection or an
        unreadable answer is "ambiguous": the caller reads back and decides. */
import { HttpError, json, readJson, onlyKeys, isDigits, isUint32, isOpId } from './util.js';
import { platformGet, platformPost, platformOk, platformGetPublic } from './bungie.js';
import { tokenFor, MARGIN } from './grants.js';
import { readSession, acceptSession, sessionStatement, sessionLive } from './sessions.js';
import { requireOwner } from './account.js';
import { limitStatement, judgeLimit } from './limits.js';
import { audit, auditRow, eventStatement } from './audit.js';
import { modeAllows, openSql, unresolvedSql, ownerList, alertUnresolved, STALE_MS } from './writemode.js';

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const F = {
  characterId: v => isDigits(v), itemId: v => isDigits(v), stackId: v => isDigits(v),
  itemReferenceHash: isUint32, stackSize: v => int(v, 1, 99999), transferToVault: v => typeof v === 'boolean', state: v => typeof v === 'boolean',
  plug: v => !!v && typeof v === 'object' && Object.keys(v).every(k => k === 'socketIndex' || k === 'plugItemHash') && int(v.socketIndex, 0, 63) && isUint32(v.plugItemHash),
  loadoutIndex: v => int(v, 0, 19), colorHash: isUint32, iconHash: isUint32, nameHash: isUint32
};
const IDS = ['colorHash', 'iconHash', 'nameHash'];
// where: how the exact copy must sit in the fresh read. 'character' = on that character, 'vault' = on no character.
export const OPS = {
  transferItem: { path: 'Items/TransferItem', fields: ['characterId', 'itemId', 'itemReferenceHash', 'stackSize', 'transferToVault'], stack: true, where: b => b.transferToVault ? 'character' : 'vault' },
  equipItem: { path: 'Items/EquipItem', fields: ['characterId', 'itemId'], where: () => 'character' },
  setLockState: { path: 'Items/SetLockState', fields: ['characterId', 'itemId', 'state'], where: () => 'any' },
  pullFromPostmaster: { path: 'Items/PullFromPostmaster', fields: ['characterId', 'itemId', 'itemReferenceHash', 'stackSize'], stack: true, where: () => 'character' },
  insertSocketPlugFree: { path: 'Items/InsertSocketPlugFree', fields: ['characterId', 'itemId', 'plug'], where: () => 'character' },
  equipLoadout: { path: 'Loadouts/EquipLoadout', fields: ['characterId', 'loadoutIndex'] },
  clearLoadout: { path: 'Loadouts/ClearLoadout', fields: ['characterId', 'loadoutIndex'] },
  snapshotLoadout: { path: 'Loadouts/SnapshotLoadout', fields: ['characterId', 'loadoutIndex', ...IDS] },
  updateLoadoutIdentifiers: { path: 'Loadouts/UpdateLoadoutIdentifiers', fields: ['characterId', 'loadoutIndex', ...IDS] }
};

function validate(op, b){
  onlyKeys(b, ['owner', 'opId', ...op.fields]);
  if (!isOpId(b.opId)) throw new HttpError(400, 'bad_opId');
  for (const f of op.fields){
    if (!F[f](b[f])) throw new HttpError(400, 'bad_' + f);
  }
  if (op.fields.includes('itemId') && b.itemId === '0' && !op.stack) throw new HttpError(400, 'bad_itemId');
}
const RECORD_WAIT = 3000;   // ms the player's answer waits for the record at most
// The definition flags that decide whether Bungie allows a change at all (allowActions: only an explicit false), read
// from Bungie with the server's own key (never from the client) and kept for an hour. Unreadable = not checked = nothing is sent.
const DEF_TTL = 3600e3, defRules = new Map();
async function itemRules(deps, env, hash){
  const had = defRules.get(hash);
  if (had && deps.now() - had.at < DEF_TTL) return had;
  let j = null;
  try { const r = await platformGetPublic(deps, env, '/Destiny2/Manifest/DestinyInventoryItemDefinition/' + hash + '/'); j = await r.json(); }
  catch { /* handled below */ }
  if (!j || j.ErrorCode !== 1 || !j.Response) throw new HttpError(502, 'preflight_failed');
  const rules = { at: deps.now(), inGame: j.Response.doesPostmasterPullHaveSideEffects === true, noMove: j.Response.nonTransferrable === true, noActions: j.Response.allowActions === false };
  if (defRules.size > 2000) defRules.clear();
  defRules.set(hash, rules);
  return rules;
}
// 05M Phase 2A: a fixed word for what Bungie answered to the single item read, sent with a refusal for diagnostics.
// It never changes the decision: the status, the code and "nothing was sent" are what they were without it.
const THROTTLED = new Set([31, 35, 36, 37, 51, 54, 56, 57, 1672]);   // the codes core.js retries (ACTION_RETRY)
function itemReadWord(status, j){
  if (!j || typeof j.ErrorCode !== 'number') return 'unavailable';
  if (j.ErrorCode === 1) return 'answered';
  if (j.ErrorCode === 1623 || j.ErrorStatus === 'DestinyItemNotFound') return 'not_found';
  if (THROTTLED.has(j.ErrorCode)) return 'throttled';
  if (status === 401 || j.ErrorCode === 99) return 'auth';
  return j.ErrorCode === 5 ? 'unavailable' : 'other_error';
}
/* Whose character is it, and where is the item: the owner rule of every change.
   Bungie's answer to the single item read is asked for under this session's own membership and sign-in, and names the character
   "that is holding the item". An answer that names exactly this copy and the character of the request is taken as proof that
   the character is this account's, from the same moment as the item itself. (That the item belongs to the membership in the
   address is how Bungie behaves, not something its documentation promises; the change itself is sent with this player's
   sign-in, so Bungie still refuses another account's character.) In every other case (no copy named, in the vault or somewhere
   else, not found, throttled, no item at all) the character list decides, as it always did, and a list that cannot
   be read stops the change. An item read without a readable answer stops it at once. Each is asked once: a failed read is judged as it is, never repeated. */
async function preflight(deps, env, s, op, b, token){
  const base = '/Destiny2/' + s.membership_type + '/Profile/' + s.membership_id;
  const one = op.fields.includes('itemId') && b.itemId !== '0';
  let r = null, j = null;
  if (one){
    try { r = await platformGet(deps, env, base + '/Item/' + b.itemId + '/?components=307', token); j = await r.json(); }
    catch { throw new HttpError(502, 'preflight_failed', { itemRead: 'unavailable' }); }   // no answer: nothing is sent, and the player does not wait for a second read
  }
  const item = j && j.ErrorCode === 1 && j.Response && j.Response.item && j.Response.item.data;
  const on = item && j.Response.characterId ? String(j.Response.characterId) : '';
  const proven = r !== null && r.status === 200 && !!item && isUint32(item.itemHash) && item.itemInstanceId != null && String(item.itemInstanceId) === b.itemId && on !== '0' && on === b.characterId;
  if (!proven){
    const p = await platformOk(deps, env, base + '/?components=200', token);
    const chars = p && p.characters && p.characters.data;
    if (!chars) throw new HttpError(502, 'preflight_failed');
    if (!Object.prototype.hasOwnProperty.call(chars, b.characterId)) throw new HttpError(403, 'not_your_character');
  }
  // pull and transfer name the definition; Bungie acts on that hash for a stack, and an instanced copy must match it below
  if (op === OPS.pullFromPostmaster || op === OPS.transferItem){
    const rules = await itemRules(deps, env, b.itemReferenceHash);
    if (rules.noActions) throw new HttpError(403, 'actions_not_allowed');
    if (op === OPS.pullFromPostmaster && rules.inGame) throw new HttpError(403, 'pull_needs_game');
    if (op === OPS.transferItem && rules.noMove) throw new HttpError(403, 'not_transferrable');
  }
  if (!one) return;
  const itemRead = itemReadWord(r.status, j);
  if (!j || typeof j.ErrorCode !== 'number') throw new HttpError(502, 'preflight_failed', { itemRead });
  if (!item) throw new HttpError(409, 'item_not_found', { itemRead });
  if (item.itemInstanceId != null && String(item.itemInstanceId) !== b.itemId) throw new HttpError(409, 'item_mismatch', { itemRead });   // an answer about another copy
  if (b.itemReferenceHash != null && item.itemHash !== b.itemReferenceHash) throw new HttpError(409, 'item_mismatch', { itemRead });
  // equip and lock name no definition: the hash is the one Bungie just showed for this copy
  if ((op === OPS.equipItem || op === OPS.setLockState) && (await itemRules(deps, env, item.itemHash)).noActions) throw new HttpError(403, 'actions_not_allowed');
  const want = op.where(b);
  if (want === 'character' && on !== b.characterId) throw new HttpError(409, 'item_moved', { itemRead });
  if (want === 'vault' && on) throw new HttpError(409, 'item_moved', { itemRead });
}
// everything that could have changed while the preflight read ran: one statement, so all three are from the same moment.
// A missing row is NULL and counts as no. The order of the answers is part of the contract.
async function stillAllowed(deps, env, s){
  const r = await env.DB.prepare('SELECT (SELECT 1 FROM sessions WHERE id_hash = ?1 AND expires_at > ?2 AND membership_id = ?3) AS live, ' +
    '(SELECT allow FROM game_changes WHERE owner = ?4) AS allow, (SELECT status FROM grants WHERE bnet_id = ?5) AS grant_status, ' +
    "(SELECT allow FROM game_changes WHERE owner = '*') AS mode")
    .bind(s.id_hash, deps.now(), s.membership_id, s.owner, s.bnet_id).first();
  if (!r.live) return 'signin_required';
  if (!modeAllows(env, r.mode, s.bnet_id)) return 'writes_disabled';
  if (!r.allow) return 'changes_off';
  if (r.grant_status !== 'active') return 'reauth_required';
  return null;
}

// Phase 1 (gear transfer, equip, lock/unlock, postmaster pull): already in OPS with a complete preflight rule
// for where the item must sit, no further judgment call needed server side. Perk/mod application
// (insertSocketPlugFree) and the loadout operations stay defined in OPS (so validate()/preflight() exist and
// are exercised by tests) but are refused here, explicitly and unconditionally, independent of WRITES_ENABLED:
// the server does not yet enforce which plugs are free, selectable and reversible for a socket (that rule
// lives only in the browser's own ApplyPlan today) -- closing that gap is its own, separate, later piece of
// work, not something a global write toggle should ever bypass.
export const PHASE1_OPS = new Set(['transferItem', 'equipItem', 'setLockState', 'pullFromPostmaster']);

// a change of this kind can be sent by this deployment
export const canSend = (env, name) => env.WRITES_ENABLED === 'true' && PHASE1_OPS.has(name);

// Every refusal before the dispatch below says so (sent: false), so the page never has to treat it as unknown.
// duplicate_operation is the exception: the first request with that id may have been sent.
// s: the session, for a change this deployment cannot send (it is refused here). For one it can, null and `key` (sessionKey): the
// session is read here, with the rest, and nothing the request says counts before it is
export async function act(deps, env, ctx, s, req, name, key){
  const running = actOnce(deps, env, ctx, s, req, name, key);
  // a player who closes the page or loses the network must not stop the change half way and leave it unfinished
  try { ctx.waitUntil(running.then(() => {}, () => {})); } catch { /* it is awaited below */ }
  try { return await running; }
  catch (e){
    if (e instanceof HttpError && e.code !== 'duplicate_operation') e.extra = Object.assign({ sent: false }, e.extra);
    throw e;
  }
}
async function actOnce(deps, env, ctx, s, req, name, key){
  if (!Object.prototype.hasOwnProperty.call(OPS, name)) throw new HttpError(404, 'unknown_operation');
  if (!PHASE1_OPS.has(name)) throw new HttpError(403, 'operation_not_enabled');
  const op = OPS[name];
  if (env.WRITES_ENABLED !== 'true') throw new HttpError(403, 'writes_disabled');
  // a request that is not in order is judged as ever: the session first, then the account, then the fields
  const signedIn = async () => { s = await readSession(deps, env, req); if (!s) throw new HttpError(401, 'signin_required'); };
  let b;
  try { b = await readJson(req, 2000); } catch (e){ await signedIn(); throw e; }
  try { if (typeof b.owner !== 'string' || !/^\d{1,20}:\d{1,20}$/.test(b.owner)) throw new HttpError(409, 'account_mismatch'); validate(op, b); }
  catch (e){ await signedIn(); requireOwner(s, b.owner); throw e; }
  // the setting, the counter and the grant in one trip, judged in this order; no token is renewed before the first two passed.
  // While the setting is off, the global switch is closed for the account or an earlier change is unfinished, nothing is counted or claimed.
  // With them the session and the claim of the operation id. Whoever's account the request names, the
  // setting and the grant are those of the session, and nothing is counted or claimed unless the session is live and is that
  // account's. The claim is stored only when all the others hold too: setting on, within the limit (the same rule as the counter's
  // own, asked before it counts), a grant whose token needs no renewal. In every other case it is made further down, as ever.
  await deps.hook('open', { op: name });
  const now = deps.now(), hash = key.id_hash, on = 'EXISTS (SELECT 1 FROM game_changes WHERE owner = ';
  const list = ownerList(env), stale = now - STALE_MS;
  const L = await limitStatement(env, 'act|' + b.owner, 120, 60, now, 1, { sql: on + '?6 AND allow <> 0) AND ' + sessionLive(7, 6, 8) +
    ' AND ' + openSql(7, 9) + ' AND NOT ' + unresolvedSql('?6', 10), values: [b.owner, hash, now, list, stale] });
  const early = env.DB.prepare("INSERT INTO action_ops (owner, op_id, op, outcome, at) SELECT ?1, ?2, ?3, 'pending', ?4 WHERE " + sessionLive(5, 1, 4) + ' AND ' + on + '?1 AND allow <> 0) ' +
    'AND NOT EXISTS (SELECT 1 FROM limits WHERE key = ?6 AND expires_at >= ?7 AND count + 1 > ?8) ' +
    "AND EXISTS (SELECT 1 FROM grants WHERE bnet_id = (SELECT bnet_id FROM sessions WHERE id_hash = ?5) AND status = 'active' AND access_enc IS NOT NULL AND access_exp > ?9) " +
    'AND ' + openSql(5, 10) + ' AND NOT ' + unresolvedSql('?1', 11) + ' ON CONFLICT DO NOTHING')
    .bind(b.owner, b.opId, name, now, hash, L.key, L.expires, L.max, now + MARGIN, list, stale);
  let row, claimed, setting, counted, grant;
  // nothing was claimed or sent yet: a database that fails here is a plain refusal, never an unknown outcome
  try {
    [row, claimed, setting, counted, grant] = await env.DB.batch([sessionStatement(env.DB, hash), early,
      env.DB.prepare("SELECT (SELECT allow FROM game_changes WHERE owner = z.owner) AS allow, (SELECT allow FROM game_changes WHERE owner = '*') AS mode, " +
        unresolvedSql('z.owner', 2) + " AS unresolved FROM (SELECT bnet_id || ':' || membership_id AS owner FROM sessions WHERE id_hash = ?1) z").bind(hash, stale), L.stmt,
      env.DB.prepare('SELECT * FROM grants WHERE bnet_id = (SELECT bnet_id FROM sessions WHERE id_hash = ?1)').bind(hash)]);
  }
  catch (e){ console.error('request failed:', e && e.name); throw new HttpError(503, 'storage_unavailable'); }
  s = await acceptSession(env, key, row.results[0] || null, now);
  if (!s) throw new HttpError(401, 'signin_required');
  requireOwner(s, b.owner);
  const gc = setting.results[0];
  const refuse = async word => { await audit(deps, env, 'action', s.bnet_id, word); throw new HttpError(403, word); };
  if (!gc || !modeAllows(env, gc.mode, s.bnet_id)) await refuse('writes_disabled');
  if (!gc.allow) await refuse('changes_off');
  if (gc.unresolved){
    try { ctx.waitUntil(alertUnresolved(deps, env)); } catch { /* the refusal stands */ }
    await refuse('change_unresolved');
  }
  judgeLimit(L, counted);
  const access = () => tokenFor(deps, env, ctx, s.bnet_id, grant.results[0] || null);
  let token = claimed.meta.changes ? null : await access();
  // claim the operation id before anything else happens, so a concurrent duplicate can't pass the same checks
  // and only while this session still exists: an action already under way when the account was deleted leaves no row behind
  if (token) await deps.hook('claim', { op: name });
  const claim = !token ? claimed : await env.DB.prepare("INSERT INTO action_ops (owner, op_id, op, outcome, at) SELECT ?1, ?2, ?3, 'pending', ?4 WHERE EXISTS (SELECT 1 FROM sessions WHERE id_hash = ?5) ON CONFLICT DO NOTHING")
    .bind(s.owner, b.opId, name, deps.now(), s.id_hash).run();
  if (!claim.meta.changes){
    // a known id stays a duplicate whatever happened to the session: the first request may have been sent
    if (await env.DB.prepare('SELECT 1 AS n FROM action_ops WHERE owner = ?1 AND op_id = ?2').bind(s.owner, b.opId).first()) throw new HttpError(409, 'duplicate_operation');
    if (!await env.DB.prepare('SELECT 1 AS n FROM sessions WHERE id_hash = ?1').bind(s.id_hash).first()) throw new HttpError(401, 'signin_required');
    throw new HttpError(409, 'duplicate_operation');   // it was there a moment ago: never treat it as new
  }
  // The outcome and its security event, together in one transaction, the event only while the change has no outcome yet: the
  // answer of a batch can be lost, or come after the next try, and there is still one event. If the database takes neither,
  // each is tried by itself; without its outcome the claim stays as it is, and is never resent.
  const store = async outcome => {
    const done = () => env.DB.prepare('UPDATE action_ops SET outcome = ?1 WHERE owner = ?2 AND op_id = ?3').bind(outcome, s.owner, b.opId);
    let row = null; try { row = await auditRow(deps, env, 'action', s.bnet_id, outcome); } catch { /* the outcome alone */ }
    const event = () => eventStatement(env.DB, row, s.owner, b.opId);
    if (row) for (let n = 0; n < 2; n++) try { await env.DB.batch([event(), done()]); return; } catch { /* once more, then apart */ }
    for (const st of [row && event, done]) try { if (st) await st().run(); } catch { /* the claim stays: never resent */ }
  };
  // Nothing in here may throw or hold the answer back for long: after the send it is Bungie's answer the player needs. A slow
  // database goes on storing after it (waitUntil).
  const record = async outcome => {
    const stored = store(outcome).catch(() => {}); let t = 0;
    try { ctx.waitUntil(stored); } catch { /* it is awaited below */ }
    await Promise.race([stored, new Promise(r => { t = setTimeout(r, RECORD_WAIT); })]); clearTimeout(t);
  };
  try {
    token = token || await access();   // claimed already: a token that cannot be opened after all is recorded as not sent
    await preflight(deps, env, s, op, b, token);
    const no = await stillAllowed(deps, env, s);
    if (no) throw new HttpError(no === 'signin_required' || no === 'reauth_required' ? 401 : 403, no);
  } catch (e){ await record('not_sent'); throw e; }
  const body = { membershipType: s.membership_type };
  for (const f of op.fields) body[f] = f === 'plug' ? { socketIndex: b.plug.socketIndex, socketArrayType: 0, plugItemHash: b.plug.plugItemHash } : b[f];
  await deps.hook('dispatch', { op: name });
  let status = 0, answer = null;
  try {
    const r = await platformPost(deps, env, '/Destiny2/Actions/' + op.path + '/', token, body);
    status = r.status; answer = await r.json();
  } catch { /* ambiguous below */ }
  await deps.hook('answered', { op: name });   // test seam: Bungie has the change, nothing is recorded yet
  if (status === 401 || !answer || typeof answer.ErrorCode !== 'number'){
    await record('ambiguous');
    return json({ outcome: 'ambiguous', sent: true, upstreamStatus: status || null, error: 'ambiguous' }, 502);
  }
  const outcome = answer.ErrorCode === 1 ? 'ok' : 'refused';
  await record(outcome);
  return json({ outcome, sent: true, bungie: { ErrorCode: answer.ErrorCode, ErrorStatus: answer.ErrorStatus, Message: answer.Message, ThrottleSeconds: answer.ThrottleSeconds || 0, Response: answer.Response } });
}
