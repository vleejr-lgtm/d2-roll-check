// Bungie reads for the signed-in account. Named operations only: the path, the membership and the token are the
// server's, the client supplies bounded ids and an allow listed component list. The answer is streamed through
// unparsed (a profile is large; parsing it would cost Worker CPU for nothing).
import { HttpError, headers, isDigits } from './util.js';
import { platformGet } from './bungie.js';
import { tokenFor, grantStatement } from './grants.js';
import { requireOwner } from './account.js';
import { readLimitStatement, judgeLimit } from './limits.js';

const C = {
  profile: [100, 102, 103, 104, 200, 201, 202, 204, 205, 206, 300, 304, 305, 310, 800, 1200],
  item: [300, 304, 305, 307, 310],
  vendors: [300, 304, 305, 310, 400, 401, 402, 600]
};
function components(url, allowed){
  const list = (url.searchParams.get('components') || '').split(',');
  if (!list.length || list.length > allowed.length || !list.every(c => /^\d{3,4}$/.test(c) && allowed.includes(+c))) throw new HttpError(400, 'components_not_allowed');
  return '?components=' + list.join(',');
}
const id = (url, name) => { const v = url.searchParams.get(name) || ''; if (!isDigits(v)) throw new HttpError(400, 'bad_' + name); return v; };
export const READS = {
  memberships: () => '/User/GetMembershipsForCurrentUser/',
  profile: (u, base) => base + '/' + components(u, C.profile),
  item: (u, base) => base + '/Item/' + id(u, 'item') + '/' + components(u, C.item),
  vendors: (u, base) => base + '/Character/' + id(u, 'character') + '/Vendors/' + components(u, C.vendors),
  vendor: (u, base) => base + '/Character/' + id(u, 'character') + '/Vendors/' + id(u, 'vendor') + '/' + components(u, C.vendors)
};

export async function read(deps, env, ctx, s, req, url, name){
  if (!Object.prototype.hasOwnProperty.call(READS, name)) throw new HttpError(404, 'unknown_operation');
  let base = null;
  if (name !== 'memberships'){
    requireOwner(s, req.headers.get('X-D2RC-Owner') || '');
    base = '/Destiny2/' + s.membership_type + '/Profile/' + s.membership_id;
  }
  const path = READS[name](url, base);   // validated before any token or upstream work
  // the counter and the grant in one trip; the counter is judged first, and no token is renewed before it passed
  const L = await readLimitStatement(deps, env, 'read|' + s.sid), [counted, grant] = await env.DB.batch([L.stmt, grantStatement(env.DB, s.bnet_id)]);
  judgeLimit(L, counted);
  const token = await tokenFor(deps, env, ctx, s.bnet_id, grant.results[0] || null);
  let r;
  try { r = await platformGet(deps, env, path, token); }
  catch (e){ throw new HttpError(504, e && e.name === 'TimeoutError' ? 'upstream_timeout' : 'upstream_unreachable'); }
  if (r.status >= 300 && r.status < 400) throw new HttpError(502, 'upstream_redirect');
  const extra = { 'Content-Type': r.headers.get('Content-Type') || 'application/json' };
  const wait = r.headers.get('Retry-After'); if (wait && /^\d{1,5}$/.test(wait)) extra['Retry-After'] = wait;
  return new Response(r.body, { status: r.status, headers: headers(extra) });
}
