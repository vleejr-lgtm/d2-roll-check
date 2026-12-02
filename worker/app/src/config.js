// Configuration comes from the Worker environment. Anything required and missing = the app answers 503 (fail closed).
import { HttpError, unb64 } from './util.js';

const key32 = v => { try { return unb64(v).length === 32; } catch { return false; } };
export function configProblems(env){
  const p = [];
  if (!env.DB) p.push('DB');
  let o = null; try { o = new URL(env.APP_ORIGIN); } catch { /* below */ }
  if (!o || o.protocol !== 'https:' || o.origin !== env.APP_ORIGIN) p.push('APP_ORIGIN');
  for (const k of ['BUNGIE_CLIENT_ID', 'BUNGIE_CLIENT_SECRET', 'BUNGIE_API_KEY']) if (!env[k]) p.push(k);
  const v = env.TOKEN_KEY_CURRENT;
  if (!/^[1-9]\d{0,3}$/.test(v || '') || !key32(env['TOKEN_KEY_V' + v])) p.push('TOKEN_KEY');
  if (!key32(env.HASH_KEY)) p.push('HASH_KEY');
  return p;
}
export function requireConfig(env){ if (configProblems(env).length) throw new HttpError(503, 'not_configured'); }
// retention: a whole number of days, or unset / invalid = keep (nothing is purged until the owner decides)
export function retentionDays(v){ return /^[1-9]\d{0,4}$/.test(String(v || '')) ? +v : null; }
