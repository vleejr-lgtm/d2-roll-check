/* D2 Roll Check keepalive worker (optional, Cloudflare Workers free plan). A cron job and nothing else.

   GitHub pauses scheduled workflows in a repo with no activity for 60 days. Twice a day this turns the roll
   intelligence sync and the operations monitor back on if they were paused, and starts a sync when the last successful
   one is over 12 hours old.

   It answers no web requests: every URL is 404. The earlier sign-in token pass-through (/token, /refresh) and the
   browser triggered admin routes (/sync, /ops/report) were removed in 05I. The pass-through handed Bungie's refresh
   token to the browser, and the admin routes had no verified second factor. Privileged actions are started on GitHub.
   Persistent sign-in is the separate app Worker (worker/app), which keeps every Bungie token on the server.

   Secret: GITHUB_TOKEN (fine-grained, this repo only, Actions: read and write). Variable: GITHUB_REPO. */
const WF = 'roll-intelligence-sync.yml', OPS_WF = 'ops-monitor.yml';
const gh = (env, p, init) => fetch('https://api.github.com/repos/' + env.GITHUB_REPO + p, Object.assign({}, init, {
  headers: { 'Authorization': 'Bearer ' + env.GITHUB_TOKEN, 'Accept': 'application/vnd.github+json', 'User-Agent': 'd2rc-worker', 'X-GitHub-Api-Version': '2022-11-28' } }));
async function busy(env, wf){
  for (const s of ['queued', 'in_progress']){ const r = await gh(env, '/actions/workflows/' + wf + '/runs?per_page=1&status=' + s); if (r.ok && (await r.json()).total_count > 0) return true; }
  return false;
}
export default {
  async scheduled(event, env){
    if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return;
    const w = await gh(env, '/actions/workflows/' + WF); if (!w.ok) return;
    if (/^disabled/.test((await w.json()).state || '')) await gh(env, '/actions/workflows/' + WF + '/enable', { method: 'PUT' });
    // the operations monitor too (it watches the sync; this watches it)
    const ow = await gh(env, '/actions/workflows/' + OPS_WF);
    if (ow.ok && /^disabled/.test((await ow.json()).state || '')) await gh(env, '/actions/workflows/' + OPS_WF + '/enable', { method: 'PUT' });
    const r = await gh(env, '/actions/workflows/' + WF + '/runs?per_page=1&status=success'); if (!r.ok) return;
    const last = ((await r.json()).workflow_runs || [])[0];
    if ((!last || Date.now() - Date.parse(last.updated_at) > 12 * 3600e3) && !(await busy(env, WF)))
      await gh(env, '/actions/workflows/' + WF + '/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
  },
  async fetch(){
    return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
};
