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
export async function limit(deps, env, key, max, windowSec){
  if (DAY % (windowSec * 1000)) throw new Error('a counter window must divide a day');
  const now = deps.now(), win = Math.floor(now / (windowSec * 1000));   // one clock value for the day and the window
  const row = await env.DB.prepare(
    'INSERT INTO limits (key, window, count, expires_at) VALUES (?1, ?2, 1, ?3) ' +
    'ON CONFLICT (key) DO UPDATE SET count = CASE WHEN limits.window = excluded.window THEN limits.count + 1 ELSE 1 END, window = excluded.window, expires_at = excluded.expires_at ' +
    'RETURNING count').bind(await counterKey(env, key, now), win, (win + 1) * windowSec * 1000).first();
  if (row.count > max) throw new HttpError(429, 'rate_limited', { retryAfter: windowSec });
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
export async function readLimit(deps, env, key){
  await platformLimit(deps, env, key);
  await limit(deps, env, key, READ_MAX, READ_WINDOW);
}
/* Phase B: the public (unauthenticated) read path, keyed by IP instead of a session. Generous enough that a
   household or small office sharing one NAT address is not penalized for ordinary multi-player use, still
   bounded against a runaway loop or a hostile client. Reuses the same atomic D1 counter as readLimit above
   (INSERT ... ON CONFLICT ... RETURNING count), which is what makes this a strict ceiling under concurrent
   requests rather than a bare incrementing counter that could be exceeded during a burst; if the counter's
   own D1 write fails, `limit()` throws and the caller is refused along with it -- this path has no
   session-scoped bound behind it the way the signed-in reads do, so it must fail closed, never open. */
export const PUBLIC_READ_MAX = 120, PUBLIC_READ_WINDOW = 60;
export async function publicLimit(deps, env, ip){
  await platformLimit(deps, env, 'public|' + ip);
  await limit(deps, env, 'public|' + ip, PUBLIC_READ_MAX, PUBLIC_READ_WINDOW);
}
