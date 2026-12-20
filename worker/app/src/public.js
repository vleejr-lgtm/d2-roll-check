// Public Bungie reads (Phase B of the production hosting migration): no session, no account, the server's own
// key never leaves this Worker. Named operations only, same discipline as bff.js's own signed-in reads -- never
// a raw passthrough, never a client-supplied upstream path. Rate limited per IP (never per session, since there
// is no session); fails closed if the limiter's own store is unreachable, since there is no session-scoped bound
// behind it the way the signed-in reads have.
import { HttpError, headers, isDigits } from './util.js';
import { platformGetPublic } from './bungie.js';
import { publicLimit } from './limits.js';

// Exactly the definition types this app's own client code ever requests by single hash (core.js `ent`/`entMany`,
// armor.html, character.html, loadouts.html, studioview.js). Bulk manifest table downloads (the large item/plug
// tables) never go through this path at all -- they are already keyless, fetched straight from the content path
// Bungie's own manifest pointer names (gamedata.js `bungieJson`), so this list only needs to cover single-
// definition fallback lookups, not the big tables.
const DEFINITION_TYPES = new Set([
  'DestinyActivityDefinition', 'DestinyActivityModeDefinition', 'DestinyActivityModifierDefinition',
  'DestinyActivityTypeDefinition', 'DestinyArtifactDefinition', 'DestinyDamageTypeDefinition',
  'DestinyDestinationDefinition', 'DestinyEquipableItemSetDefinition', 'DestinyFactionDefinition',
  'DestinyInventoryBucketDefinition', 'DestinyInventoryItemDefinition', 'DestinyLoadoutColorDefinition',
  'DestinyLoadoutConstantsDefinition', 'DestinyLoadoutIconDefinition', 'DestinyLoadoutNameDefinition',
  'DestinyMilestoneDefinition', 'DestinyObjectiveDefinition', 'DestinyPlaceDefinition', 'DestinyPlugSetDefinition',
  'DestinySandboxPerkDefinition', 'DestinySeasonDefinition', 'DestinySocketTypeDefinition',
  'DestinyStatDefinition', 'DestinyStatGroupDefinition', 'DestinyVendorDefinition'
]);
// Destiny's own membership type range (TigerXbox=1, TigerPsn=2, TigerSteam=3, TigerBlizzard=4, TigerStadia=5,
// TigerEgs=6, TigerDemon=10, TigerBungieNext=254; -1 is the cross-save "all" value SearchDestinyPlayerByBungieName
// itself uses, not a profile route). Validated as a small integer, never trusted beyond that.
const isMembershipType = v => /^\d{1,3}$/.test(v) && +v >= 1 && +v <= 254;
// Profile reads for someone else's account: the same component list this app's own signed-out/other-account
// lookups already request (armor.html lookupScan, index.html findAccount's own profile read) -- never the
// fuller signed-in list bff.js's own `profile` operation allows (that one includes privacy-sensitive
// components like 206 loadouts and 1200 records that only make sense for the signed-in player's own session).
const PUBLIC_PROFILE_COMPONENTS = [102, 200, 201, 204, 205, 300, 304, 305, 310, 1200];

function components(url, allowed){
  const list = (url.searchParams.get('components') || '').split(',');
  if (!list.length || list.length > allowed.length || !list.every(c => /^\d{3,4}$/.test(c) && allowed.includes(+c))) throw new HttpError(400, 'components_not_allowed');
  return '?components=' + list.join(',');
}
const idParam = (url, name) => { const v = url.searchParams.get(name) || ''; if (!isDigits(v)) throw new HttpError(400, 'bad_' + name); return v; };

export const PUBLIC_READS = {
  manifest: () => '/Destiny2/Manifest/',
  definition: (u) => {
    const type = u.searchParams.get('type') || '';
    if (!DEFINITION_TYPES.has(type)) throw new HttpError(400, 'bad_type');
    const hash = u.searchParams.get('hash') || '';
    if (!/^\d{1,10}$/.test(hash)) throw new HttpError(400, 'bad_hash');
    return '/Destiny2/Manifest/' + type + '/' + hash + '/';
  },
  milestones: () => '/Destiny2/Milestones/',
  profile: (u) => {
    const type = u.searchParams.get('membershipType') || '';
    if (!isMembershipType(type)) throw new HttpError(400, 'bad_membershipType');
    const id = idParam(u, 'membershipId');
    return '/Destiny2/' + type + '/Profile/' + id + '/' + components(u, PUBLIC_PROFILE_COMPONENTS);
  },
  membershipsById: (u) => {
    const id = idParam(u, 'membershipId');
    return '/User/GetMembershipsById/' + id + '/254/';
  }
};

// trust only Cloudflare's own edge-set header -- never X-Forwarded-For, which an unauthenticated caller can set
// to anything on a request that reaches a Worker directly.
const trustedIp = req => req.headers.get('CF-Connecting-IP') || 'unknown';

export async function publicRead(deps, env, req, url, name){
  if (!Object.prototype.hasOwnProperty.call(PUBLIC_READS, name)) throw new HttpError(404, 'unknown_operation');
  const path = PUBLIC_READS[name](url);   // validated before any network or rate-limit work
  // fail closed: if the D1-backed limiter itself cannot be reached, `limit()` throws and this request is
  // refused along with it -- there is no session-scoped bound behind this path the way the signed-in reads
  // have, so an unauthenticated path must never fail open on a limiter outage.
  await publicLimit(deps, env, trustedIp(req));
  let r;
  try { r = await platformGetPublic(deps, env, path); }
  catch (e){ throw new HttpError(504, e && e.name === 'TimeoutError' ? 'upstream_timeout' : 'upstream_unreachable'); }
  if (r.status >= 300 && r.status < 400) throw new HttpError(502, 'upstream_redirect');
  const extra = { 'Content-Type': r.headers.get('Content-Type') || 'application/json' };
  const wait = r.headers.get('Retry-After'); if (wait && /^\d{1,5}$/.test(wait)) extra['Retry-After'] = wait;
  return new Response(r.body, { status: r.status, headers: headers(extra) });
}
