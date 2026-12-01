// Security events. Only a fixed type, a fixed outcome and a keyed hash of the Bungie account: never a raw id, token,
// code, URL, item or payload. Writing an event never breaks the request it records.
import { hmac } from './util.js';

export async function actorOf(env, bnetId){ return bnetId ? (await hmac(env.HASH_KEY, 'actor|' + bnetId)).slice(0, 16) : '-'; }
export async function audit(deps, env, type, bnetId, outcome){
  try {
    await env.DB.prepare('INSERT INTO events (at, type, actor, outcome) VALUES (?1, ?2, ?3, ?4)')
      .bind(deps.now(), type, await actorOf(env, bnetId), outcome).run();
  } catch { /* never breaks the request */ }
}
