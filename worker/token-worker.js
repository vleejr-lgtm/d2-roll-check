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
     POST /ops/report  (same admin check) { report } -> starts ops-monitor.yml in report mode with the browser's
       aggregated Bungie telemetry (counts and latencies only: no ids, tokens or inventory). The Discord webhooks stay in
       GitHub secrets; the browser never sees them. Refused while an ops run is queued or running.
     The cron also re-enables ops-monitor.yml when GitHub paused it, so the two watch each other.
   Secrets: GITHUB_TOKEN (fine-grained, this repo only, Actions: read and write), ADMIN_BUNGIE_IDS (comma separated).
   Variable: GITHUB_REPO, e.g. vleejr-lgtm/d2-roll-check */
const WF = 'roll-intelligence-sync.yml', OPS_WF = 'ops-monitor.yml';
const gh = (env, p, init) => fetch('https://api.github.com/repos/' + env.GITHUB_REPO + p, Object.assign({}, init, {
  headers: { 'Authorization': 'Bearer ' + env.GITHUB_TOKEN, 'Accept': 'application/vnd.github+json', 'User-Agent': 'd2rc-worker', 'X-GitHub-Api-Version': '2022-11-28' } }));
async function busy(env, wf){
  for (const s of ['queued', 'in_progress']){ const r = await gh(env, '/actions/workflows/' + (wf || WF) + '/runs?per_page=1&status=' + s); if (r.ok && (await r.json()).total_count > 0) return true; }
  return false;
}
const dispatch = (env, wf, inputs) => gh(env, '/actions/workflows/' + (wf || WF) + '/dispatches', { method: 'POST', body: JSON.stringify(inputs ? { ref: 'main', inputs } : { ref: 'main' }) });
// the browser report: re-encoded from whitelisted numeric fields only (tools/ops/ops.js sanitizeClient checks it again)
const CLS = /^(read|action):[A-Za-z]{2,40}$/, ISO = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
function cleanReport(j){
  if (!j || typeof j !== 'object' || j.v !== 1) return null;
  const n = x => { const v = Number(x); return Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), 1e9) : 0; };
  const api = {};
  for (const [k, b] of Object.entries(j.api || {}).slice(0, 30)) if (CLS.test(k) && b && typeof b === 'object') api[k] = { n: n(b.n), err: n(b.err), thr: n(b.thr), to: n(b.to), rt: n(b.rt), p50: n(b.p50), p95: n(b.p95), ts: n(b.ts) };
  const perks = {}; for (const k of ['runs', 'applied', 'failed', 'partial', 'unverified', 'mismatch', 'throttled', 'confirmed', 'differs']) perks[k] = n((j.perks || {})[k]);
  const watch = (Array.isArray(j.watch) ? j.watch : []).slice(0, 10).filter(w => w && /^KI-[0-9A-Z-]{1,12}$/.test(w.id || ''))
    .map(w => ({ id: w.id, runs: n(w.runs), throttled: n(w.throttled), differs: n(w.differs), failed: n(w.failed), last: ISO.test(w.last || '') ? w.last : '' }));
  const out = JSON.stringify({ v: 1, at: ISO.test(j.at || '') ? j.at : new Date().toISOString(), days: n(j.days), api, perks, watch });
  return out.length <= 6000 ? out : null;
}
async function adminOf(req, env){
  // server side: Bungie itself says who the token belongs to. Missing, malformed, expired or revoked tokens are 401
  // (Bungie answers 401, or 200 with an ErrorCode such as 99 WebAuthRequired); a valid token not on the list is 403.
  const tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!tok || tok.length > 4096 || !/^[A-Za-z0-9._~+/=-]+$/.test(tok)) return { error: 'sign_in_required', status: 401 };
  let j = null;
  try { const me = await fetch('https://www.bungie.net/Platform/User/GetMembershipsForCurrentUser/', { headers: { 'X-API-Key': env.BUNGIE_API_KEY, 'Authorization': 'Bearer ' + tok } }); j = me.ok ? await me.json() : null; } catch { j = null; }
  const id = j && j.ErrorCode === 1 ? String(((j.Response || {}).bungieNetUser || {}).membershipId || '') : '';
  if (!/^\d+$/.test(id)) return { error: 'sign_in_invalid_or_expired', status: 401 };
  const admins = (env.ADMIN_BUNGIE_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
  return admins.includes(id) ? { ok: true } : { error: 'not_admin', status: 403 };
}
export default {
  async scheduled(event, env, ctx){
    if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return;
    const w = await gh(env, '/actions/workflows/' + WF); if (!w.ok) return;
    if (/^disabled/.test((await w.json()).state || '')) await gh(env, '/actions/workflows/' + WF + '/enable', { method: 'PUT' });
    // the operations monitor too (it watches the sync; this watches it)
    const ow = await gh(env, '/actions/workflows/' + OPS_WF);
    if (ow.ok && /^disabled/.test((await ow.json()).state || '')) await gh(env, '/actions/workflows/' + OPS_WF + '/enable', { method: 'PUT' });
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
    if (path === '/ops/report'){
      if (!env.GITHUB_TOKEN || !env.GITHUB_REPO || !env.ADMIN_BUNGIE_IDS) return json({ error: 'ops_not_set_up' }, 501, cors);
      if (+(req.headers.get('Content-Length') || 0) > 8000) return json({ error: 'too_large' }, 413, cors);
      const raw = await req.text();
      if (raw.length > 8000) return json({ error: 'too_large' }, 413, cors);
      const ad = await adminOf(req, env); if (!ad.ok) return json({ error: ad.error }, ad.status, cors);
      let body = null; try { body = JSON.parse(raw); } catch {}
      const rep = cleanReport(body && body.report);
      if (!rep) return json({ error: 'bad_report' }, 400, cors);
      if (await busy(env, OPS_WF)) return json({ error: 'already_running' }, 409, cors);
      // at most one report every 10 minutes (each run can post to Discord; the monitor dedupes alerts as well)
      const lr = await gh(env, '/actions/workflows/' + OPS_WF + '/runs?per_page=1&event=workflow_dispatch');
      const lastAt = lr.ok ? (((await lr.json()).workflow_runs || [])[0] || {}).created_at : '';
      if (lastAt && Date.now() - Date.parse(lastAt) < 10 * 60e3) return json({ error: 'too_soon' }, 429, cors);
      const d = await dispatch(env, OPS_WF, { mode: 'report', notify: 'true', client_report: rep });
      return d.status === 204 ? json({ ok: true }, 202, cors) : json({ error: 'github_refused', status: d.status }, 502, cors);
    }
    if (path === '/sync'){
      if (!env.GITHUB_TOKEN || !env.GITHUB_REPO || !env.ADMIN_BUNGIE_IDS) return json({ error: 'sync_not_set_up' }, 501, cors);
      const ad = await adminOf(req, env); if (!ad.ok) return json({ error: ad.error }, ad.status, cors);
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
