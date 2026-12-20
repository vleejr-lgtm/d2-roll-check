// Every outbound call. One fixed host (no URL ever comes from a client), bounded timeouts, no redirects followed.
// Worker to Bungie calls carry no Origin header (Bungie's Origin rule applies to browser requests).
export const BUNGIE = 'https://www.bungie.net';
export const TOKEN_TIMEOUT = 10000, READ_TIMEOUT = 15000, WRITE_TIMEOUT = 20000;

export const platformGet = (deps, env, path, token, ms = READ_TIMEOUT) => deps.fetch(BUNGIE + '/Platform' + path, {
  method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(ms),
  headers: { 'X-API-Key': env.BUNGIE_API_KEY, 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' } });
// Phase B: the public (no session, no account) read path -- same key, same host, same bounded timeout and
// no-redirect discipline as platformGet above, just no Authorization header, since these calls do not need
// one (the manifest, a single definition, Milestones, and another player's own public profile).
export const platformGetPublic = (deps, env, path, ms = READ_TIMEOUT) => deps.fetch(BUNGIE + '/Platform' + path, {
  method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(ms),
  headers: { 'X-API-Key': env.BUNGIE_API_KEY, 'Accept': 'application/json' } });
export const platformPost = (deps, env, path, token, body) => deps.fetch(BUNGIE + '/Platform' + path, {
  method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(WRITE_TIMEOUT),
  headers: { 'X-API-Key': env.BUNGIE_API_KEY, 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Accept': 'application/json' },
  body: JSON.stringify(body) });

// a GET that must answer ErrorCode 1, else null
export async function platformOk(deps, env, path, token){
  try {
    const r = await platformGet(deps, env, path, token);
    if (r.status !== 200) return null;
    const j = await r.json();
    return j && j.ErrorCode === 1 ? j.Response : null;
  } catch { return null; }
}

/* The token endpoint, once. Never retried here.
     ok       a usable token answer
     invalid  Bungie says the code or refresh token is no good (invalid_grant)
     config   our client credentials were refused, so the token was not processed
     unknown  anything else: timeout, network failure, 5xx, unreadable answer. A refresh token that was sent may or may
              not have been consumed. */
export async function tokenCall(deps, env, form){
  let r, j;
  try {
    r = await deps.fetch(BUNGIE + '/Platform/App/OAuth/Token/', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TOKEN_TIMEOUT),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-API-Key': env.BUNGIE_API_KEY, 'Accept': 'application/json',
        'Authorization': 'Basic ' + btoa(env.BUNGIE_CLIENT_ID + ':' + env.BUNGIE_CLIENT_SECRET) },
      body: new URLSearchParams(form).toString() });
    j = await r.json();
  } catch { return { kind: 'unknown' }; }
  const sec = v => Number.isFinite(+v) && +v > 0 && +v < 4e7 ? +v : 0;
  if (r.status === 200 && j && typeof j.access_token === 'string' && j.access_token && sec(j.expires_in))
    return { kind: 'ok', access: j.access_token, expiresIn: sec(j.expires_in),
      refresh: typeof j.refresh_token === 'string' && j.refresh_token ? j.refresh_token : null, refreshExpiresIn: sec(j.refresh_expires_in),
      membershipId: j.membership_id == null ? '' : String(j.membership_id) };
  const err = j && typeof j.error === 'string' ? j.error : '';
  if ((r.status === 400 || r.status === 401) && err === 'invalid_grant') return { kind: 'invalid' };
  if ((r.status === 400 || r.status === 401) && (err === 'invalid_client' || err === 'unauthorized_client')) return { kind: 'config' };
  return { kind: 'unknown' };
}
