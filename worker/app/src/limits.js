// Fixed window counters in D1 for the low volume, sensitive routes (strict across isolates, unlike per location rate
// limiting).
import { HttpError, hmac } from './util.js';

/* A key is '<purpose>|<who>', and <who> may be a network address or an account id. It is never stored: the row holds the
   purpose and a keyed hash that also covers the purpose and the UTC day, so counters of different purposes or days cannot
   be matched without HASH_KEY. This is pseudonymous, not anonymous: whoever holds HASH_KEY can test an address.
   Every window divides a day, so a new day always starts a new window too and the change of day never cuts one short. */
const DAY = 864e5;
export async function counterKey(env, key, now){
  const purpose = (/^([a-z]+)\|./.exec(key) || [])[1];
  if (!purpose) throw new Error('a counter key needs a purpose');   // never the key itself in the message
  return purpose + '|' + (await hmac(env.HASH_KEY, 'limit|v1|' + Math.floor(now / DAY) + '|' + key)).slice(0, 24);
}
/* The one counter statement, also for a route that puts it into a batch with its own statements:

     const L = await limitStatement(env, key, max, windowSec, deps.now());   // before the batch: it makes the keyed tag
     const [r, ...] = await env.DB.batch([L.stmt, ...]);
     judgeLimit(L, r);                                                       // throws 429, or gives the count

   - It adds `amount` only when the sum stays within `max`. Refused = no row in the answer and nothing written.
   - A window never goes back: a late request counts in the newer window that is already there and cannot reset it. Newer means
     that it ends later, so a purpose may also get another window length: a shorter one that was stored simply ends.
   - A refused limit does NOT stop the later statements of its batch. Whoever batches a write beside it must make that
     write depend on it, or judge first and write afterwards.
   - `retryAfter` is the length of the window, as it always was here (a caller that waits is never told less than it needs).
   - An amount above `max`, or a window that does not divide a day, is a programming error and throws.
   - `only`: count only while this holds, { sql: a fixed condition with its values as ?6, ?7..., values: [...] }. When it does not
     hold there is no row either, so the caller must judge the condition itself first, from the same batch. */
export async function limitStatement(env, key, max, windowSec, now, amount = 1, only = null){
  if (DAY % (windowSec * 1000)) throw new Error('a counter window must divide a day');
  if (!Number.isInteger(amount) || amount < 1 || amount > max) throw new Error('a counter amount must be a whole number from 1 to the maximum');
  const window = Math.floor(now / (windowSec * 1000)), tag = await counterKey(env, key, now);
  const stmt = env.DB.prepare(
    'INSERT INTO limits (key, window, count, expires_at) ' + (only ? 'SELECT ?1, ?2, ?3, ?4 WHERE ' + only.sql + ' ' : 'VALUES (?1, ?2, ?3, ?4) ') +
    'ON CONFLICT (key) DO UPDATE SET count = CASE WHEN limits.expires_at >= excluded.expires_at THEN limits.count + excluded.count ELSE excluded.count END, ' +
    'window = CASE WHEN limits.expires_at >= excluded.expires_at THEN limits.window ELSE excluded.window END, expires_at = MAX(limits.expires_at, excluded.expires_at) ' +
    'WHERE limits.expires_at < excluded.expires_at OR limits.count + excluded.count <= ?5 RETURNING count, window')
    .bind(tag, window, amount, (window + 1) * windowSec * 1000, max, ...(only ? only.values : []));
  return { stmt, key: tag, window, max, expires: (window + 1) * windowSec * 1000, retryAfter: windowSec };
}
// the count after this request, or 429
export function judgeLimit(L, result){
  const row = result.results[0];
  if (!row) throw new HttpError(429, 'rate_limited', { retryAfter: L.retryAfter });
  L.window = row.window;   // where it really was counted: a late request may have gone into a newer window
  return row.count;
}
/* Gives back, or adds, a part of what `limitStatement` counted. Only after judgeLimit() accepted it: a refused request counted
   nothing, and correcting it would take away what others counted. It changes only the window the request was counted in, so after
   midnight it does not touch the new day. Never below 0. It may exceed the maximum: it records what really happened. */
export const correctStatement = (env, L, delta) =>
  env.DB.prepare('UPDATE limits SET count = MAX(0, count + ?1) WHERE key = ?2 AND window = ?3').bind(delta, L.key, L.window);

export async function limit(deps, env, key, max, windowSec){
  const L = await limitStatement(env, key, max, windowSec, deps.now());   // one clock value for the day and the window
  judgeLimit(L, await L.stmt.all());
}
/* Bungie reads, per session. Bounded here on every request, on every isolate, with the D1 counter above: this never
   depended on the platform's rate limiting binding (that binding is approximate and per location, and its Free plan
   availability was never confirmed, docs/05i-checkpoint-5-review.md L2). The limit itself (5 requests a second) is
   well above a real page's own use (docs/worker-cpu.md); it bounds a runaway loop or a hostile client, not normal
   reading. The platform binding, when configured, is checked first as a cheaper additional filter. */
export const READ_MAX = 300, READ_WINDOW = 60;
async function platformLimit(deps, env, key){
  if (!env.READ_LIMITER) return;
  const r = await env.READ_LIMITER.limit({ key: await counterKey(env, key, deps.now()) });
  if (!r.success) throw new HttpError(429, 'rate_limited', { retryAfter: 60 });
}
export async function readLimitStatement(deps, env, key){   // for a batch, see limitStatement
  await platformLimit(deps, env, key);
  return limitStatement(env, key, READ_MAX, READ_WINDOW, deps.now());
}
/* Phase B: the public (unauthenticated) read path, keyed by IP instead of a session. Generous enough that a
   household or small office sharing one NAT address is not penalized for ordinary multi-player use, still
   bounded against a runaway loop or a hostile client. Reuses the same atomic D1 counter as the reads above
   (INSERT ... ON CONFLICT ... RETURNING count), which is what makes this a strict ceiling under concurrent
   requests rather than a bare incrementing counter that could be exceeded during a burst; if the counter's
   own D1 write fails, `limit()` throws and the caller is refused along with it -- this path has no
   session-scoped bound behind it the way the signed-in reads do, so it must fail closed, never open. */
export const PUBLIC_READ_MAX = 120, PUBLIC_READ_WINDOW = 60;
export async function publicLimit(deps, env, ip){
  await platformLimit(deps, env, 'public|' + ip);
  await limit(deps, env, 'public|' + ip, PUBLIC_READ_MAX, PUBLIC_READ_WINDOW);
}
