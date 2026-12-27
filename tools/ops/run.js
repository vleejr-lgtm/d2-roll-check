#!/usr/bin/env node
/* Operations monitor run (.github/workflows/ops-monitor.yml). No dependencies: Node 20+ (global fetch).
   Collects cheap probes, evaluates them with tools/ops/ops.js, does only safe automatic recovery (start an existing
   workflow, re-enable a paused schedule), keeps machine generated GitHub issues in step (dedupe by fingerprint, closed on
   recovery), posts to Discord (deduped, cooldown, recovery notices) and writes the ops-data branch files the Operations
   dashboard reads.

   CLI: node tools/ops/run.js --data <ops-data checkout> --intel <intel-data checkout> [--mode health|integrity|weekly|diagnostics]
        [--smoke <smoke.json>] [--no-notify] [--dry-run] [--first-run]
        node tools/ops/run.js --stopped     only tells the private channel that a run stopped
   The state of earlier runs must be readable: without it open incidents would be forgotten, so the run stops instead of starting
   empty (--first-run, or a dry run, may start without one).
   Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID, BUNGIE_AUTOMATION_API_KEY (the
        monitor's own outbound probe key, separate from every key the site or the retired Pages build uses),
        PROD_KEY_PRESENT (boolean only, "is the production BUNGIE_API_KEY secret present" -- its value is never
        read by this job), BUNGIE_CLIENT_ID (presence only), DISCORD_HEALTH_WEBHOOK_URL, DISCORD_UPDATES_WEBHOOK_URL (never printed),
        ACK_ID (optional, the id of a security alarm the owner acknowledges; only counts from the owner's account on main),
        CLIENT_REPORT (optional, a sanitized browser report), GITHUB_OUTPUT, GITHUB_STEP_SUMMARY.
   Budget per run: 2 Bungie calls (+1 sign-in page, +1 through the site's own gateway), 9 plain requests to the site, 1 to GitHub's
   raw files, about 6 GitHub API calls; integrity adds the snapshot
   read from the checkout and the unit suites; nothing downloads a wishlist (the sync's own state is reused). */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), cp = require('child_process');
const O = require('./ops.js');
const V = require('../deploy/verify-production-access.js');
const ROOT = path.join(__dirname, '..', '..');
const HOST = new URL(O.SITE).host;
const DATA = 'https://raw.githubusercontent.com/' + O.REPO + '/intel-data/intel/latest.json';   // where the pages read it (core.js loadIntel)
const short = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(o, null, 1)); fs.renameSync(f + '.tmp', f); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// bounded: a timeout per request and at most `tries` attempts on network errors / 5xx / 429 (1 s, 2 s backoff)
async function req(F, url, init, o){
  o = Object.assign({ timeout: 20000, tries: 2 }, o || {});
  let last;
  for (let i = 0; i < o.tries; i++){
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), o.timeout), t0 = Date.now();
    try {
      const r = await F(url, Object.assign({}, init, { signal: ctl.signal }));
      const ms = Date.now() - t0;
      if ((r.status >= 500 || r.status === 429) && i < o.tries - 1){ last = new Error('HTTP ' + r.status); await sleep(1000 * 2 ** i); continue; }
      return { r, ms };
    } catch (e){ last = e; if (i < o.tries - 1) await sleep(1000 * 2 ** i); }
    finally { clearTimeout(tm); }
  }
  throw new Error(O.sanitize((last && (last.name === 'AbortError' ? 'timed out' : last.message)) || 'request failed', 120));
}

// the operations state of the last run. A file that is there but cannot be read, or a missing state, is never "no incidents"
function readState(dir, mayStart, log){
  // the history and the public status hold no open incident: a broken one starts again instead of stopping the monitor
  const extra = (n, ok) => { try { const v = file(n); if (v === undefined || ok(v)) return v; } catch { /* below */ } (log || console.log)('the last ' + n + ' cannot be read: it starts again'); return undefined; };
  const file = n => { const f = path.join(dir, n); if (!fs.existsSync(f)) return undefined; try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { throw new Error('unreadable'); } };
  const plain = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const history = extra('history.json', Array.isArray), status = extra('status.json', plain);
  let ops, why = '';
  try { ops = file('state.json'); if (ops === undefined) why = 'the last state.json is missing'; else if (!plain(ops) || ops.schema !== 1 || !plain(ops.incidents) || !Array.isArray(ops.resolved || [])) why = 'the last state.json does not have the expected shape'; }
  catch { why = 'the last state.json cannot be read'; }
  if (why){
    if (!mayStart) throw new Error(why + ': stopped, nothing was changed');
    (log || console.log)(why + ': starting without open incidents');
    return { ops: { schema: 1, incidents: {}, resolved: [], recovery: [], recoveryAt: {}, notified: [], clan: {} }, history: history || [], status: status || null };
  }
  return { ops, history: history || [], status: status || null };
}
// an acknowledgment counts only from the repository owner, started by hand on main (a re-run keeps its first actor, so both are checked)
const byOwner = env => env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/main'
  && !!env.GITHUB_REPOSITORY_OWNER && env.GITHUB_ACTOR === env.GITHUB_REPOSITORY_OWNER && env.GITHUB_TRIGGERING_ACTOR === env.GITHUB_REPOSITORY_OWNER;
// without the webhook the owner was never told what is wrong, and two findings cannot be told apart: nothing to acknowledge yet
const ackFrom = env => /^[0-9a-f]{8}$/.test(String(env.ACK_ID || '').trim()) && byOwner(env) && !!env.DISCORD_HEALTH_WEBHOOK_URL ? String(env.ACK_ID).trim() : '';
/* state.json is public too. The security checks' incidents are kept under a keyed id, the same key as the marks below, and without
   the name of their check. Without the webhook there is no key: then the ids are only numbered, and
   this source tells which is which. */
const sealId = (env, id) => 'security-' + (env.DISCORD_HEALTH_WEBHOOK_URL ? crypto.createHmac('sha256', env.DISCORD_HEALTH_WEBHOOK_URL).update('ops-id|' + id).digest('hex').slice(0, 8) : '0000000' + (O.SECURITY.indexOf(id) + 1));
function sealState(env, ops){
  const hide = x => O.SECURITY.includes(x.id) ? Object.assign({}, O.publicIncident(x), { id: sealId(env, x.id) }) : x;
  return Object.assign({}, ops, { incidents: Object.fromEntries(Object.values(ops.incidents || {}).map(hide).map(x => [x.id, x])), resolved: (ops.resolved || []).map(hide),
    notified: (ops.notified || []).map(n => O.isSecurity(n.id) ? Object.assign({}, n, { id: 'security' }) : n) });
}
function openState(env, ops){
  const back = Object.fromEntries(O.SECURITY.map(id => [sealId(env, id), id])), NAME = { 'owner-check': 'Owner checks', 'secret-scan': 'Secret scan' };
  const show = x => back[x.id] ? Object.assign({}, x, { id: back[x.id], component: NAME[back[x.id]] }) : x;
  return Object.assign(ops, { incidents: Object.fromEntries(Object.values(ops.incidents).map(show).map(x => [x.id, x])), resolved: (ops.resolved || []).map(show) });
}
/* What an alarm is about, as marks that may be stored in the public state: keyed with a value only this job has, so that nobody can
   try out what they stand for. Without the webhook there is no such value: then only how many. A new webhook makes every open alarm a
   new occurrence, which is the safe side. */
const marksOf = (env, id, items) => env.DISCORD_HEALTH_WEBHOOK_URL ? items.map(i => crypto.createHmac('sha256', env.DISCORD_HEALTH_WEBHOOK_URL).update('ops-alarm|' + id + '|' + i).digest('hex').slice(0, 16)) : ['n' + items.length];

/* ===================== probes ===================== */
async function probeBungie(F, key){
  if (!key) return { ok: false, http: 0, ms: 0, noKey: true, error: 'BUNGIE_AUTOMATION_API_KEY not available to this run' };
  // redirect: 'manual' on both key-bearing calls below: never follow a redirect with the key attached, same
  // discipline as tools/intel/sync.js's fetchBungieKeyed and this file's own existing probeAuth call.
  const H = { headers: { 'X-API-Key': key }, redirect: 'manual' };
  const out = { ok: false, http: 0, ms: 0, errorCode: 0, errorStatus: '', throttle: 0, version: '', alerts: [] };
  try {
    const { r, ms } = await req(F, 'https://www.bungie.net/Platform/Destiny2/Manifest/', H);
    out.http = r.status; out.ms = ms;
    let j = null; try { j = await r.json(); } catch {}
    if (j){ out.errorCode = j.ErrorCode || 0; out.errorStatus = String(j.ErrorStatus || '').slice(0, 60); out.throttle = j.ThrottleSeconds || 0; out.version = ((j.Response || {}).version || '').slice(0, 80); }
    out.ok = r.status === 200 && out.errorCode === 1 && !!out.version;
  } catch (e){ out.error = e.message; }
  try {
    const { r } = await req(F, 'https://www.bungie.net/Platform/GlobalAlerts/', H, { tries: 1, timeout: 10000 });
    const j = await r.json(); out.alerts = ((j && j.Response) || []).slice(0, 5).map(a => ({ key: String(a.AlertKey || '').slice(0, 60), level: a.AlertLevel || 0 }));
  } catch { /* alerts are a hint only */ }
  return out;
}
async function probeAuth(F){
  try { const { r, ms } = await req(F, 'https://www.bungie.net/en/OAuth/Authorize', { redirect: 'manual' }, { tries: 1, timeout: 15000 }); return { http: r.status, ms }; }
  catch (e){ return { http: 0, error: e.message }; }
}
// the live production Worker, signed out: what players get, and that the admin console is stopped at Cloudflare Access.
// Shapes and versions only; a key found in config.js is reported as present, never kept.
async function probeSite(F){
  const [admin, rows, intelVersion] = await Promise.all([V.checkAdmin(HOST, F), V.checkSite(HOST, F, ''),
    (async () => { try { const { r } = await req(F, DATA, { cache: 'no-store' }); return r.status === 200 ? String(((await r.json()) || {}).version || '').slice(0, 60) : ''; } catch { return ''; } })()]);
  return { admin, rows, intelVersion, build: (rows.find(r => r.id === 'page') || {}).build || '' };
}
async function gh(F, env, p, init){
  if (!env.GITHUB_TOKEN) throw new Error('no GITHUB_TOKEN');
  const write = !!(init && init.method && init.method !== 'GET');
  const { r } = await req(F, 'https://api.github.com/repos/' + env.GITHUB_REPOSITORY + p, Object.assign({}, init, { headers: Object.assign({ Authorization: 'Bearer ' + env.GITHUB_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'd2rc-ops', 'X-GitHub-Api-Version': '2022-11-28' }, (init || {}).headers || {}) }), { tries: write ? 1 : 3, timeout: 20000 });
  return r;
}
const ghJson = async (F, env, p) => { const r = await gh(F, env, p); if (!r.ok) throw new Error('GitHub ' + p.split('?')[0] + ' answered ' + r.status); return r.json(); };
const runsOf = j => (j.workflow_runs || []).map(r => ({ event: r.event, status: r.status, conclusion: r.conclusion, created: r.created_at, updated: r.updated_at, branch: r.head_branch, sha: /^[0-9a-f]{40}$/.test(r.head_sha || '') ? r.head_sha : '' }));
async function probeGitHub(F, env){
  const out = {};
  try {
    const w = await ghJson(F, env, '/actions/workflows/roll-intelligence-sync.yml');
    const runs = runsOf(await ghJson(F, env, '/actions/workflows/roll-intelligence-sync.yml/runs?per_page=20&branch=main'));
    out.sync = { state: w.state || '', runs: runs.filter(r => r.event !== 'pull_request') };
  } catch (e){ out.syncError = e.message; }
  try { out.tests = { runs: runsOf(await ghJson(F, env, '/actions/workflows/tests.yml/runs?per_page=5&branch=main')).filter(r => r.event === 'schedule' || r.event === 'workflow_dispatch') }; } catch (e){ out.testsError = e.message; }
  try { const sha = String(((await ghJson(F, env, '/commits/main')) || {}).sha || ''); out.headFull = /^[0-9a-f]{40}$/.test(sha) ? sha : ''; out.head = out.headFull.slice(0, 8); } catch { out.head = ''; out.headFull = ''; }
  return out;
}
function readIntel(dir){
  const D = path.join(dir || '', 'intel');
  if (!dir || !fs.existsSync(D)) return null;
  const j = f => readJson(path.join(D, f), null);
  return { state: j('state.json'), latest: j('latest.json'), history: j('history.json') || [], review: j('review.json'), changes: j('changes.json') };
}
function checkDataset(dir, intel){
  const out = { checked: true, shaOk: false, schemaOk: false, weapons: 0, recs: 0, bad: [], bytes: 0 };
  const lt = intel && intel.latest;
  if (!lt || !/^v\/\d{8}-\d{4}-[0-9a-f]{6}\/intel\.json$/.test(lt.file || '')) { out.bad.push('latest.json missing or malformed'); return out; }
  let text = ''; try { text = fs.readFileSync(path.join(dir, 'intel', lt.file), 'utf8'); } catch { out.bad.push('snapshot file missing'); return out; }
  out.bytes = text.length; out.shaOk = !lt.sha || short(text) === lt.sha;
  let doc = null; try { doc = JSON.parse(text); } catch { out.bad.push('snapshot is not JSON'); return out; }
  const S = require('../intel/sync.js');
  const v = S.validateSnapshot(doc);
  out.schemaOk = doc.schema === S.SCHEMA && doc.version === lt.version && !!doc.w;
  out.weapons = v.weapons || 0; out.recs = (doc.counts || {}).recs || 0; out.bad = v.ok ? [] : v.bad;
  return out;
}
// the unit suites the published data depends on (fast: under 2 s together)
function runSuites(){
  const out = {};
  for (const k of ['engine', 'intel', 'eval', 'apply', 'view', 'tower']){
    const r = cp.spawnSync(process.execPath, [path.join(ROOT, 'tests', k + '_tests.js')], { encoding: 'utf8', timeout: 120000 });
    out[k] = r.status === 0;
  }
  return out;
}
function nextSlot(cron, now){
  // "M */H * * *" style: the next minute M on an hour divisible by H, in UTC
  const m = /^(\d+) \*\/(\d+) /.exec(cron || ''); if (!m) return '';
  const d = new Date(now); d.setUTCSeconds(0, 0);
  for (let i = 0; i < 24 * 60; i++){ d.setUTCMinutes(d.getUTCMinutes() + 1); if (d.getUTCMinutes() === +m[1] && d.getUTCHours() % +m[2] === 0) return d.toISOString(); }
  return '';
}

/* ===================== actions ===================== */
async function doRecovery(F, env, plan, dry, log){
  const done = [];
  for (const a of plan){
    let ok = false, note = '';
    if (dry){ done.push(Object.assign({}, a, { ok: true, dry: true })); continue; }
    try {
      if (a.kind === 'enable-sync'){ const r = await gh(F, env, '/actions/workflows/roll-intelligence-sync.yml/enable', { method: 'PUT' }); ok = r.status === 204; note = 'HTTP ' + r.status; }
      else if (a.kind === 'dispatch-sync'){
        // checked again right before: never a second run while one is queued or running
        if (await wfBusy(F, env, 'roll-intelligence-sync.yml')) note = 'a sync is already queued or running';
        else { const r = await gh(F, env, '/actions/workflows/roll-intelligence-sync.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) }); ok = r.status === 204; note = 'HTTP ' + r.status; }
      }
      else note = 'not an action this monitor may take';
    } catch (e){ note = e.message; }
    log('recovery ' + a.kind + ': ' + (ok ? 'done' : 'failed (' + note + ')'));
    done.push(Object.assign({}, a, { ok, note: O.sanitize(note, 80) }));
  }
  return done;
}
async function wfBusy(F, env, wf){
  for (const st of ['queued', 'in_progress']){ const j = await ghJson(F, env, '/actions/workflows/' + wf + '/runs?per_page=1&status=' + st); if ((j.total_count || 0) > 0) return true; }
  return false;
}
async function ensureLabels(F, env, labels){
  for (const l of labels){ try { await gh(F, env, '/labels', { method: 'POST', body: JSON.stringify({ name: l, color: O.ISSUE_LABELS[l] || 'BFD4F2', description: 'Operations monitor' }) }); } catch { /* exists or not allowed */ } }
}
// open / update / close machine generated issues; dedupe by the fingerprint marker in the body
async function doIssues(F, env, actions, runUrl, dry, log, now){
  if (!actions.length) return;
  let open = [];
  try { open = await ghJson(F, env, '/issues?labels=automation&state=open&per_page=100'); } catch (e){ log('issues: could not list (' + e.message + ')'); return; }
  const byFp = id => open.find(i => (i.body || '').includes(O.marker(id)));
  for (const a of actions){
    const x = a.incident, found = x.issue ? { number: x.issue } : byFp(x.id);
    try {
      if (a.op === 'close'){
        const n = found && found.number; if (!n) continue;
        if (!dry){ await gh(F, env, '/issues/' + n + '/comments', { method: 'POST', body: JSON.stringify({ body: 'Recovered: the operations monitor sees ' + x.component + ' healthy again (' + now + '). Closing. Run: ' + runUrl }) });
          await gh(F, env, '/issues/' + n, { method: 'PATCH', body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) }); }
        log('issue #' + n + ' closed'); continue;
      }
      if (found){
        x.issue = found.number;
        if (x.issueAt && O.hours(x.issueAt, now) < 24) continue;      // at most one comment a day
        if (!dry) await gh(F, env, '/issues/' + found.number + '/comments', { method: 'POST', body: JSON.stringify({ body: O.sanitize('Still ' + x.label.toLowerCase() + ' (' + x.count + ' checks): ' + x.summary + '\n\nRun: ' + runUrl, 4000) }) });
        x.issueAt = now; log('issue #' + found.number + ' updated');
      } else {
        const body = O.issueFor(x, runUrl);
        if (!dry){
          await ensureLabels(F, env, body.labels);
          const r = await gh(F, env, '/issues', { method: 'POST', body: JSON.stringify(body) });
          if (r.ok){ const j = await r.json(); x.issue = j.number; open.push(j); }
        }
        x.issueAt = now; log('issue opened for ' + x.id + (x.issue ? ' (#' + x.issue + ')' : ''));
      }
    } catch (e){ log('issue ' + a.op + ' for ' + x.id + ' failed: ' + e.message); }
  }
}
const HOOK_RE = /^https:\/\/(discord\.com|discordapp\.com|canary\.discord\.com)\/api\/webhooks\/[0-9]+\/[A-Za-z0-9_-]+$/;
async function discord(F, url, body, dry){
  if (!url || !HOOK_RE.test(url)) return { ok: false, why: url ? 'webhook secret has an unexpected format' : 'webhook secret not set' };
  if (dry) return { ok: true, dry: true };
  try {
    const { r } = await req(F, url + '?wait=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, { tries: 3, timeout: 15000 });
    return { ok: r.status === 200 || r.status === 204, why: 'HTTP ' + r.status };
  } catch (e){ return { ok: false, why: O.sanitize(e.message, 80) }; }
}

/* ===================== the run ===================== */
async function run(opts){
  const o = Object.assign({ env: process.env, fetch: globalThis.fetch, mode: 'health', notify: true, dryRun: false, log: console.log, now: new Date().toISOString() }, opts);
  const { env, log, now } = o, F = o.fetch, mode = o.mode;
  const D = path.join(o.data, 'ops');
  const { ops, history, status: lastStatus } = readState(D, o.firstRun || o.dryRun, log); openState(env, ops);
  const runUrl = (env.GITHUB_SERVER_URL || 'https://github.com') + '/' + (env.GITHUB_REPOSITORY || 'vleejr-lgtm/d2-roll-check') + '/actions/runs/' + (env.GITHUB_RUN_ID || '0');

  // a browser report passed in by hand (sanitized here again; anything unexpected is dropped)
  if (env.CLIENT_REPORT){ const c = O.sanitizeClient(env.CLIENT_REPORT); if (c){ c.at = c.at || now; ops.client = c; log('browser report received (' + Object.keys(c.api).length + ' endpoint classes)'); } else log('browser report ignored: not in the expected format'); }

  const p = { client: ops.client || null, prValidation: env.PR_VALIDATION === 'true' };
  const intel = readIntel(o.intel); p.intel = intel;
  const all = true;   // every mode runs the cheap probes, so a report run never resolves an incident it did not check
  if (all){
    [p.bungie, p.auth, p.site] = await Promise.all([probeBungie(F, env.BUNGIE_AUTOMATION_API_KEY), probeAuth(F), probeSite(F)]);
    if (env.GITHUB_TOKEN){ const g = await probeGitHub(F, env); p.gh = g; p.head = g.head; p.headFull = g.headFull; }
  }
  // presence only; the pull request dry run gets "is it set" flags instead of the secrets themselves
  const set = k => !!env[k] || env[k.replace(/_WEBHOOK_URL$|$/, '_SET')] === 'true';
  // BUNGIE_API_KEY here means "is the production secret present" -- field name kept for continuity, but the raw
  // value is never read by this job again: PROD_KEY_PRESENT is a boolean the workflow computes itself.
  p.config = { BUNGIE_API_KEY: env.PROD_KEY_PRESENT === 'true', BUNGIE_CLIENT_ID: set('BUNGIE_CLIENT_ID'), DISCORD_HEALTH: set('DISCORD_HEALTH_WEBHOOK_URL'), DISCORD_UPDATES: set('DISCORD_UPDATES_WEBHOOK_URL') };
  if (mode === 'integrity' || mode === 'weekly' || mode === 'diagnostics'){
    if (intel) p.dataset = checkDataset(o.intel, intel);
    p.tests = o.suites ? o.suites() : runSuites();
    if (o.smoke) p.smoke = readJson(o.smoke, null);
    p.secrets = require('./secretscan.js').scan(ROOT);
  }

  ops.scanAt = ops.scanAt || now; p.scanAt = ops.scanAt;
  if (p.secrets && !p.secrets.enumerationFailed && !(p.secrets.unreadable || []).length) ops.scanAt = now;
  let result = O.carry(O.evaluate(p, null, now), lastStatus);
  for (const c of result.checks) if (c.alarm) c.marks = marksOf(env, c.id, c.items || []);
  // safe automatic recovery, then the attempts are part of the incident
  const plan = all ? O.recoveryPlan(result, ops, now) : [];
  const done = await doRecovery(F, env, plan, o.dryRun || !env.GITHUB_TOKEN, log);
  ops.recoveryAt = ops.recoveryAt || {};
  for (const a of done){
    ops.recoveryAt[a.kind] = now;
    ops.recovery = [{ at: now, kind: a.kind, what: a.what, ok: !!a.ok, note: a.note || '' }, ...(ops.recovery || [])].slice(0, O.KEEP.recovery);
    const target = { 'enable-sync': 'actions-sync', 'dispatch-sync': result.checks.find(c => c.id === 'actions-sync' && c.status !== 'operational') ? 'actions-sync' : 'manifest' }[a.kind];
    const c = result.checks.find(x => x.id === target); if (c) c.recovery.push(a.what + (a.ok ? '' : ' (failed: ' + (a.note || 'unknown') + ')'));
  }
  const ack = ackFrom(env);
  const life = O.lifecycle(result, ops, now, { ack, newId: () => crypto.randomBytes(4).toString('hex') });
  if (env.ACK_ID) log(life.acked ? 'acknowledgment recorded' : 'acknowledgment ignored: no open alarm with this id, or not from the owner on main');
  ops.incidents = life.incidents; ops.resolved = life.resolved;

  // GitHub issues for persistent problems that need a person or a code change
  if (env.GITHUB_TOKEN && all) await doIssues(F, env, life.issues, runUrl, o.dryRun, log, now);

  // Discord: #d2-system-health (deduped, cooldown, recovery notices), #d2-command-center (new weapons, weekly)
  const sent = { health: 0, clan: 0, skipped: '' };
  const items = [...life.notify, ...life.recover];
  if (o.notify && items.length){
    for (const msg of O.discordHealth(items, runUrl)){ const r = await discord(F, env.DISCORD_HEALTH_WEBHOOK_URL, msg, o.dryRun); if (r.ok) sent.health += msg.embeds.length; else sent.skipped = 'health: ' + r.why; }
  }
  // an alert that did not go out is not marked as sent: the next run tries again
  if (!o.notify || sent.skipped.startsWith('health')) for (const n of life.notify){ n.incident.notifiedAt = n.prevAt || ''; n.incident.notifiedSev = n.prevSev || ''; if (n.incident.alarm){ n.incident.alarm.told = n.prevTold; n.incident.alarm.detail = n.prevDetail; } }
  if (o.notify && intel && intel.changes && mode !== 'report'){
    const cu = O.clanUpdate(intel.changes, ops.clan, now);
    if (cu.post){ const r = await discord(F, env.DISCORD_UPDATES_WEBHOOK_URL, cu.post, o.dryRun); if (r.ok){ ops.clan = cu.clan; sent.clan++; } else sent.skipped += ' updates: ' + r.why; }
    else ops.clan = cu.clan;
  }
  if (o.notify && mode === 'weekly'){
    const wk = O.weekly(history, intel, ops, now);
    const r = await discord(F, env.DISCORD_HEALTH_WEBHOOK_URL, wk.health, o.dryRun); if (r.ok) sent.health++;
    if (wk.clan){ const r2 = await discord(F, env.DISCORD_UPDATES_WEBHOOK_URL, wk.clan, o.dryRun); if (r2.ok) sent.clan++; }
  }
  ops.notified = [...items.map(n => ({ at: now, id: n.incident.id, kind: n.kind, sev: n.incident.severity })), ...(ops.notified || [])].slice(0, O.KEEP.notified);

  // the public status file and the history the dashboard and the weekly summary read
  const st = (intel && intel.state) || {};
  const eng = (() => { try { const t = fs.readFileSync(path.join(ROOT, 'rollengine.js'), 'utf8'); const g = k => (t.match(new RegExp(k + "\\s*=\\s*'([^']+)'")) || [])[1] || ''; return { engine: g('VERSION'), mech: g('MECH_VERSION'), rules: g('RULES_VERSION') }; } catch { return {}; } })();
  const lastSched = p.gh && p.gh.sync ? (p.gh.sync.runs.find(r => r.event === 'schedule') || {}).created || '' : '';
  const doc = O.statusDoc(result, life, ops, {
    mode,
    versions: { app: (p.site && p.site.build) || '', main: p.head || '', engine: eng.engine || '', mechanics: eng.mech || '', rules: eng.rules || '', manifest: (st.manifest || {}).version || '', bungieManifest: (p.bungie && p.bungie.version) || '', data: st.version || '', ops: O.VERSION },
    sync: { lastSuccess: st.lastSuccess || '', lastPublished: st.lastPublished || '', lastAttempt: st.lastAttempt || '', lastScheduled: lastSched, schedule: st.schedule || '17 */6 * * *' },
    next: { sync: nextSlot(st.schedule || '17 */6 * * *', now), health: nextSlot('41 */6 * * *', now) },
    changes: O.classifyChanges(intel),
    client: ops.client || null
  });
  doc.regression = { suites: p.tests || null, pageTests: p.gh && p.gh.tests && p.gh.tests.runs[0] ? { conclusion: p.gh.tests.runs[0].conclusion, at: p.gh.tests.runs[0].created } : null };
  doc.actions = p.gh ? { sync: p.gh.sync ? { state: p.gh.sync.state, last: p.gh.sync.runs.slice(0, 5) } : null } : null;
  doc.notifications = { sent, recent: sealState(env, ops).notified.slice(0, 10) };
  const rec = { at: now, mode, overall: result.overall, s: Object.fromEntries(O.publicChecks(result.checks).map(c => [c.id, c.status])), notified: sent.health + sent.clan, recovery: done.map(a => a.kind) };
  if (!o.dryRun){
    writeJson(path.join(D, 'status.json'), doc);
    writeJson(path.join(D, 'state.json'), Object.assign(sealState(env, ops), { schema: 1, at: now }));
    writeJson(path.join(D, 'history.json'), [rec, ...history].slice(0, O.KEEP.history));
  }
  log('overall ' + result.label + '; incidents ' + Object.keys(life.incidents).length + ', notified ' + (sent.health + sent.clan) + (sent.skipped ? ' (' + sent.skipped.trim() + ')' : '') + ', recovery ' + (done.map(a => a.kind).join(', ') || 'none'));
  return { result, life, doc, sent, done };
}

// a run that stopped cannot tell anybody through its own state: one fixed sentence to the private channel, no details
async function tellStopped(env, F){
  const runUrl = (env.GITHUB_SERVER_URL || 'https://github.com') + '/' + (env.GITHUB_REPOSITORY || O.REPO) + '/actions/runs/' + (env.GITHUB_RUN_ID || '0');
  return discord(F, env.DISCORD_HEALTH_WEBHOOK_URL, { content: 'The operations monitor stopped before it finished. What it found is not saved: the next run starts from the state before it, so a message can come twice, an alarm then with another id. [Run](' + runUrl + ')', allowed_mentions: { parse: [] } });
}

if (require.main === module && process.argv.includes('--stopped')){
  tellStopped(process.env, globalThis.fetch).then(r => { console.log(r.ok ? 'told the private channel' : 'could not tell the private channel: ' + r.why); process.exit(r.ok ? 0 : 1); });
} else if (require.main === module){
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : ''; };
  const mode = arg('--mode') || 'health';
  if (!/^(health|integrity|weekly|diagnostics|report)$/.test(mode)){ console.error('unknown mode ' + mode); process.exit(2); }
  run({ data: arg('--data') || path.join(ROOT, 'ops-data'), intel: arg('--intel') || path.join(ROOT, 'intel-data'), mode, smoke: arg('--smoke') || '', notify: !a.includes('--no-notify'), dryRun: a.includes('--dry-run'), firstRun: a.includes('--first-run') && byOwner(process.env) })
    .then(r => {
      const sum = '### Operations: ' + r.result.label + ' (' + mode + ')\n\n| Component | Status | Summary |\n|---|---|---|\n' +
        O.publicChecks(r.result.checks).map(c => '| ' + c.name + ' | ' + c.label + ' | ' + O.sanitize(c.summary, 200).replace(/\|/g, '/') + ' |').join('\n') + '\n';
      if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, sum);
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'overall=' + r.result.overall + '\n');
      process.exit(0);
    })
    .catch(e => { console.error('ops run failed: ' + O.sanitize(e && e.stack || e, 2000)); process.exit(1); });
}
module.exports = { run, sealState, openState, readState, ackFrom, tellStopped, probeBungie, probeSite, checkDataset, nextSlot, discord, gh, doRecovery, HOOK_RE };
