/* D2 Roll Check sign-in worker (Cloudflare Workers, free plan).
   Bungie only gives refresh tokens to "Confidential" OAuth apps, and those need a client secret that must never be
   in the website. This worker holds the secret and does the two token calls for the site:
     POST /token    { code }           -> exchanges the sign-in code      (Bungie: grant_type=authorization_code)
     POST /refresh  { refresh_token }  -> gets a fresh 1 hour token       (Bungie: grant_type=refresh_token)
   It answers only the site's own origin (ALLOWED_ORIGIN) and passes Bungie's JSON straight back
   (access_token, expires_in, refresh_token, refresh_expires_in, membership_id). It stores nothing.
   Secrets (wrangler secret put ...): BUNGIE_CLIENT_ID, BUNGIE_CLIENT_SECRET, BUNGIE_API_KEY.
   Variable (wrangler.toml): ALLOWED_ORIGIN, e.g. https://vleejr-lgtm.github.io

   Optional roll intelligence admin (only when GITHUB_TOKEN is set; see worker/README.md):
     POST /sync  (Authorization: Bearer <the admin's Bungie access token>) -> starts roll-intelligence-sync.yml.
       The worker asks Bungie who the token belongs to and only proceeds for a membership id in ADMIN_BUNGIE_IDS.
       The GitHub token stays in Cloudflare; the browser never sees it. Refused while a sync is already queued or running.
     Cron (twice a day): GitHub pauses scheduled workflows in a repo with no activity for 60 days. The worker turns the
       workflow back on if it was paused and starts a run when the last successful one is over 12 hours old.
   Secrets: GITHUB_TOKEN (fine-grained, this repo only, Actions: read and write), ADMIN_BUNGIE_IDS (comma separated).
   Variable: GITHUB_REPO, e.g. vleejr-lgtm/d2-roll-check */
const WF = 'roll-intelligence-sync.yml';
const gh = (env, p, init) => fetch('https://api.github.com/repos/' + env.GITHUB_REPO + p, Object.assign({}, init, {
  headers: { 'Authorization': 'Bearer ' + env.GITHUB_TOKEN, 'Accept': 'application/vnd.github+json', 'User-Agent': 'd2rc-worker', 'X-GitHub-Api-Version': '2022-11-28' } }));
async function busy(env){
  for (const s of ['queued', 'in_progress']){ const r = await gh(env, '/actions/workflows/' + WF + '/runs?per_page=1&status=' + s); if (r.ok && (await r.json()).total_count > 0) return true; }
  return false;
}
const dispatch = env => gh(env, '/actions/workflows/' + WF + '/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
export default {
  async scheduled(event, env, ctx){
    if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return;
    const w = await gh(env, '/actions/workflows/' + WF); if (!w.ok) return;
    if (/^disabled/.test((await w.json()).state || '')) await gh(env, '/actions/workflows/' + WF + '/enable', { method: 'PUT' });
    const r = await gh(env, '/actions/workflows/' + WF + '/runs?per_page=1&status=success'); if (!r.ok) return;
    const last = ((await r.json()).workflow_runs || [])[0];
    if ((!last || Date.now() - Date.parse(last.updated_at) > 12 * 3600e3) && !(await busy(env))) await dispatch(env);
  },
  async fetch(req, env){
    const origin = req.headers.get('Origin') || '';
    const allowed = origin === env.ALLOWED_ORIGIN;
    const cors = { 'Access-Control-Allow-Origin': allowed ? origin : 'null', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' };
    if (req.method === 'OPTIONS') return new Response(null, { status: allowed ? 204 : 403, headers: cors });
    if (!allowed) return json({ error: 'origin_not_allowed' }, 403, cors);
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const path = new URL(req.url).pathname;
    if (path === '/sync'){
      if (!env.GITHUB_TOKEN || !env.GITHUB_REPO || !env.ADMIN_BUNGIE_IDS) return json({ error: 'sync_not_set_up' }, 501, cors);
      const tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      if (!tok || tok.length > 4096) return json({ error: 'sign_in_required' }, 401, cors);
      const me = await fetch('https://www.bungie.net/Platform/User/GetMembershipsForCurrentUser/', { headers: { 'X-API-Key': env.BUNGIE_API_KEY, 'Authorization': 'Bearer ' + tok } });
      const id = me.ok ? String((((await me.json()).Response || {}).bungieNetUser || {}).membershipId || '') : '';
      const admins = env.ADMIN_BUNGIE_IDS.split(',').map(x => x.trim()).filter(Boolean);
      if (!id || !admins.includes(id)) return json({ error: 'not_admin' }, 403, cors);
      if (await busy(env)) return json({ error: 'already_running' }, 409, cors);
      const d = await dispatch(env);
      return d.status === 204 ? json({ ok: true }, 202, cors) : json({ error: 'github_refused', status: d.status }, 502, cors);
    }
    let body = {}; try { body = await req.json(); } catch {}
    let form;
    if (path === '/token' && typeof body.code === 'string' && body.code.length < 512) form = 'grant_type=authorization_code&code=' + encodeURIComponent(body.code);
    else if (path === '/refresh' && typeof body.refresh_token === 'string' && body.refresh_token.length < 4096) form = 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(body.refresh_token);
    else return json({ error: 'bad_request' }, 400, cors);
    const r = await fetch('https://www.bungie.net/Platform/App/OAuth/Token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-API-Key': env.BUNGIE_API_KEY,
        'Authorization': 'Basic ' + btoa(env.BUNGIE_CLIENT_ID + ':' + env.BUNGIE_CLIENT_SECRET) },
      body: form
    });
    const text = await r.text();
    return new Response(text, { status: r.status, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, cors) });
  }
};
const json = (o, status, headers) => new Response(JSON.stringify(o), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, headers) });
