// Security events. Only a fixed type, a fixed outcome and a keyed hash of the Bungie account: never a raw id, token,
// code, URL, item or payload. Writing an event never breaks the request it records.
import { hmac } from './util.js';

export async function actorOf(env, bnetId){ return bnetId ? (await hmac(env.HASH_KEY, 'actor|' + bnetId)).slice(0, 16) : '-'; }
// one event as it is stored, and the statement that stores it: alone, or in a batch with what it is about
export async function auditRow(deps, env, type, bnetId, outcome){ return [deps.now(), type, await actorOf(env, bnetId), outcome]; }
// owner, opId: only while that change has no outcome yet (a second try after an answer that may have been lost)
export function eventStatement(db, row, owner, opId){
  return opId === undefined ? db.prepare('INSERT INTO events (at, type, actor, outcome) VALUES (?1, ?2, ?3, ?4)').bind(...row)
    : db.prepare("INSERT INTO events (at, type, actor, outcome) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM action_ops WHERE owner = ?5 AND op_id = ?6 AND outcome = 'pending')").bind(...row, owner, opId);
}
export async function audit(deps, env, type, bnetId, outcome){
  try { await eventStatement(env.DB, await auditRow(deps, env, type, bnetId, outcome)).run(); } catch { /* never breaks the request */ }
}
