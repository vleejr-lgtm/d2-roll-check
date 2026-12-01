// Fixed window counters in D1 for the low volume, sensitive routes (strict across isolates, unlike per location rate
// limiting). Reads use Cloudflare's rate limit binding when one is configured (approximate, per location).
import { HttpError } from './util.js';

export async function limit(deps, env, key, max, windowSec){
  const win = Math.floor(deps.now() / (windowSec * 1000));
  const row = await env.DB.prepare(
    'INSERT INTO limits (key, window, count, expires_at) VALUES (?1, ?2, 1, ?3) ' +
    'ON CONFLICT (key) DO UPDATE SET count = CASE WHEN limits.window = excluded.window THEN limits.count + 1 ELSE 1 END, window = excluded.window, expires_at = excluded.expires_at ' +
    'RETURNING count').bind(key, win, (win + 1) * windowSec * 1000).first();
  if (row.count > max) throw new HttpError(429, 'rate_limited', { retryAfter: windowSec });
}
export async function readLimit(env, key){
  if (!env.READ_LIMITER) return;
  const r = await env.READ_LIMITER.limit({ key });
  if (!r.success) throw new HttpError(429, 'rate_limited', { retryAfter: 60 });
}
