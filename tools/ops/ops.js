/* Operations engine (PR 4: Autonomous Operations). Pure functions, no network, no file system: tools/ops/run.js collects
   the probes and does the I/O, tests/ops_tests.js feeds it fixtures.

   evaluate(probes, prev, now)  → health per component (Operational / Unknown / Degraded / Stale / Unavailable / Maintenance
                                  required), external vs internal origin, probable cause (labelled when uncertain)
   lifecycle(checks, ops, now)  → incidents opened, updated, resolved; what to notify (dedupe, confirmations, cooldown,
                                  severity filter, recovery notices) and which GitHub issues to open, update or close.
                                  A security alarm closes only when its check passes again AND the owner acknowledged it
   discordHealth / discordClan  → Discord webhook bodies (embeds, no mentions, Discord's size limits)
   report / claudePrompt        → the maintenance report and a sanitized Claude Code troubleshooting prompt
   classifyChanges              → Destiny 2 changes: automatically supported / requires validation / requires admin review
   sanitize / sanitizeClient    → nothing secret, personal or account specific leaves the runner

   Docs: docs/operations.md (architecture, checks, alerting), docs/operations-runbook.md (what to do per alert). */
'use strict';

const VERSION = '1.0.0';
// Production is a Cloudflare Worker that only the owner deploys (tools/deploy/deploy-production.ps1). This monitor reads it from
// outside. It has no way to deploy, roll back or re-enable any hosting, and none may be added: GitHub Pages is retired.
// unknown: the check was made, but there is no result to judge. Not healthy, no alert, and it neither opens nor closes an incident
const STATUS = { operational: 0, unknown: 1, degraded: 2, stale: 3, unavailable: 4, maintenance: 5 };
const LABEL = { operational: 'Operational', unknown: 'Unknown', degraded: 'Degraded', stale: 'Stale', unavailable: 'Unavailable', maintenance: 'Maintenance required' };
const SEV = { info: 0, warning: 1, error: 2, critical: 3 };
const REPO = 'vleejr-lgtm/d2-roll-check';
const SITE = 'https://d2rc-app-production.d2commandcenter.workers.dev/';
const DOC = 'https://github.com/' + REPO + '/blob/main/docs/operations-runbook.md';
const SYNC_EVERY_H = 6;
// thresholds (documented in docs/operations.md, Health check definitions)
const T = {
  bungieSlowMs: 4000,            // one manifest answer slower than this: degraded
  syncLateH: 9,                  // a 6 hourly sync with no success for 9 h: missed a run (degraded, recovery: start it)
  syncStaleH: 24,                // no success for a day: stale
  dataStaleH: 72,                // published data older than 3 days: maintenance required
  manifestLagH: 12,              // Bungie has a newer manifest than the published data for 12 h: stale
  dataLagH: 2,                   // players get an older intel snapshot than the branch for 2 h: stale
  clientDays: 7,                 // browser reports older than this are ignored
  clientThrottlePct: 10,         // over 10% throttled answers (with at least 20 calls): degraded
  clientMinCalls: 20,
  socketSlowMs: 8000,            // socket changes with a p95 over 8 s: degraded
  confirm: { external: 2, internal: 2, config: 1, upstream: 1 },   // bad observations in a row before a notification
  renotifyH: 24,                 // the same open incident is repeated at most once a day (unless it gets worse)
  issueAfterH: 12,               // an incident that needs a code change gets an issue after 12 h (or 3 runs)
  issueRuns: 3,
  recoverCooldownH: 6,           // one automatic recovery action per kind every 6 h
  alarmRemindH: 20,               // an open security alarm: once a day, also when the daily run starts a little early
  testsLateH: 8 * 24,             // the page tests run weekly on main: a good result older than this is no longer evidence
  scanLateH: 36,                 // no complete daily secret scan for this long: degraded, never shown as healthy
  recoverMax: 2                  // and at most 2 unsuccessful per kind in 24 h, then a person is asked (no loops)
};
const KEEP = { resolved: 50, recovery: 50, history: 120, notified: 200 };

/* ===================== sanitizing ===================== */
// Removes anything that could be a secret, a token, an account id or a webhook from text that leaves the runner.
function sanitize(s, max){
  let t = String(s == null ? '' : s);
  t = t.replace(/https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"')]+/gi, '[webhook hidden]')
    .replace(/x-access-token:[^@\s]+@/gi, 'x-access-token:[hidden]@')
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[token hidden]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [hidden]')
    .replace(/([?&](?:access_token|code|refresh_token|token|key|api_key|client_secret)=)[^&\s"]+/gi, '$1[hidden]')
    .replace(/\b[0-9a-f]{32}\b/gi, '[key hidden]')                              // Bungie API keys are 32 hex characters
    .replace(/\b\d{16,20}\b/g, '[id hidden]')                                   // membership and item instance ids
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email hidden]')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  if (max && t.length > max) t = t.slice(0, max - 1) + '…';
  return t;
}
// A browser report (Settings, Operations, "Send to system health"): only whitelisted counters and short enums survive.
const CLASS_RE = /^(read|action):[A-Za-z]{2,40}$/;
function sanitizeClient(raw){
  let j = raw;
  if (typeof raw === 'string'){ if (raw.length > 6000) return null; try { j = JSON.parse(raw); } catch { return null; } }
  if (!j || typeof j !== 'object' || j.v !== 1) return null;
  const num = (x, max) => { const n = Number(x); return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), max || 1e9) : 0; };
  const out = { v: 1, at: typeof j.at === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(j.at) ? j.at : '', days: num(j.days, 30), api: {}, perks: {}, watch: [] };
  for (const [k, b] of Object.entries(j.api || {}).slice(0, 30)){
    if (!CLASS_RE.test(k) || !b || typeof b !== 'object') continue;
    out.api[k] = { n: num(b.n), err: num(b.err), thr: num(b.thr), to: num(b.to), rt: num(b.rt), unk: num(b.unk), net: num(b.net), p50: num(b.p50, 600000), p95: num(b.p95, 600000), ts: num(b.ts, 86400) };
  }
  const p = j.perks || {};
  for (const k of ['runs', 'applied', 'failed', 'partial', 'unverified', 'mismatch', 'throttled', 'confirmed', 'differs']) out.perks[k] = num(p[k]);
  for (const w of (Array.isArray(j.watch) ? j.watch : []).slice(0, 10)){
    if (!w || !/^KI-[0-9A-Z-]{1,12}$/.test(w.id || '')) continue;
    out.watch.push({ id: w.id, runs: num(w.runs), throttled: num(w.throttled), differs: num(w.differs), failed: num(w.failed), last: typeof w.last === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(w.last) ? w.last : '' });
  }
  return out;
}

/* ===================== health checks ===================== */
const OPEN_ALARM = 'Security attention required';
// the checks whose public result never says which of them it is about (status, history, summary: folded; state.json: sealed ids, run.js)
const SECURITY = ['owner-check', 'secret-scan'], SEALED = /^security-[0-9a-f]{8}$/;
const isSecurity = id => SECURITY.includes(id) || SEALED.test(id);
const hours = (a, b) => (Date.parse(b) - Date.parse(a)) / 3600e3;
const ago = (t, now) => !t ? 'never' : (h => h < 1 ? Math.max(1, Math.round(h * 60)) + ' min ago' : h < 48 ? Math.round(h) + ' h ago' : Math.round(h / 24) + ' days ago')(hours(t, now));
function C(id, name, category){ return { id, name, category, status: 'operational', origin: 'internal', summary: '', cause: '', certain: false, action: '', link: DOC, recovery: [], needsIssue: false, labels: [], data: {} }; }
const set = (c, status, o) => Object.assign(c, { status }, o || {});

/* The page tests on main, from their runs on GitHub. The newest completed run that says something decides; what came after it must
   not hide it:
     queued or running       says nothing yet: the run before it still counts
     cancelled, superseded   GitHub cancels a run on main when a newer one starts: the newer one counts, or the one before
     cancelled otherwise     by hand, or by a time limit (GitHub shows a shard over its limit as cancelled too): not finished, not healthy
     repeated, no answer     being repeated, or superseded while it was: its earlier answer is no longer in the list, so an older good run,
                             or one of the same commit, does not stand in for it: unknown, unless an older run failed
     repeated, now failed    counts against a good run of the same commit that ended before it
   Between different commits the run created last decides: repeating an older one neither clears nor replaces it.
   No answer from GitHub, no run, or only an old good one: unknown. */
function pageTests(tests, now){
  const runs = ((tests && tests.runs) || []).slice().sort((a, b) => String(b.created).localeCompare(String(a.created)));
  let waiting = null, broken = null, again = false, last = null;
  for (const r of runs){
    if (r.status !== 'completed'){ waiting = waiting || r; if (r.attempt > 1) again = true; continue; }
    if (r.conclusion === 'success' || r.conclusion === 'failure' || r.conclusion === 'timed_out' || r.conclusion === 'startup_failure'){ last = r; break; }
    // superseded: a newer run was started before this one ended
    if (r.conclusion === 'cancelled' && runs.some(n => Date.parse(n.created) > Date.parse(r.created) && Date.parse(n.created) <= Date.parse(r.updated))){ if (r.attempt > 1) again = true; continue; }
    broken = broken || r;
  }
  if (last && last.conclusion === 'success' && last.sha) last = runs.find(r => /^(failure|timed_out|startup_failure)$/.test(r.conclusion || '') && r.attempt > 1 && r.sha === last.sha && Date.parse(r.updated) > Date.parse(last.updated)) || last;
  if (last && last.conclusion === 'success' && last.sha && runs.some(r => r.attempt > 1 && r.sha === last.sha && r.conclusion !== 'success' && Date.parse(r.updated) > Date.parse(last.updated))) again = true;
  const when = r => ago(r.created, now), more = waiting ? '; another run is not finished' : '';
  const say = (state, r, o) => Object.assign({ data: { conclusion: state, at: (r && r.created) || '' } }, o);
  if (last && last.conclusion !== 'success') return ['maintenance', say(last.conclusion, last, {
    summary: (last.conclusion === 'failure' ? 'The last page test run on main failed' : last.conclusion === 'timed_out' ? 'The last page test run on main ran out of time' : 'The last page test run on main could not start') + ' (' + when(last) + ')' + (broken ? '; a later one did not finish' : '') + more,
    cause: last.conclusion === 'failure' ? 'A regression on main, or a flaky test (CI retries each failure once)' : last.conclusion === 'timed_out' ? 'A test or the runner hung' : 'The workflow file or GitHub Actions', certain: false,
    action: last.conclusion === 'failure' ? 'Open the run, read the failing test, rerun it once; if it fails again, fix it in a PR.' : 'Open the run and read which job stopped, then docs/operations-runbook.md, Regression tests.', needsIssue: true, labels: ['regression'] })];
  if (broken) return ['degraded', say(broken.conclusion || 'none', broken, {
    summary: 'The last page test run on main did not finish (' + sanitize(broken.conclusion || 'no result', 30) + ', ' + when(broken) + '), and no newer run replaced it' + more,
    cause: 'Cancelled by hand, a time limit, or GitHub Actions', certain: false, action: 'Open the run and read which job stopped, then docs/operations-runbook.md, Regression tests.', needsIssue: true, labels: ['regression'] })];
  const unknown = (why, cause) => ['unknown', say('unknown', last, { origin: tests ? 'internal' : 'external', summary: 'Page tests: result unknown (' + why + ')', cause, certain: false, action: 'None unless it lasts: open the Page tests workflow on GitHub.' })];
  if (again) return unknown('a run was repeated and has no new result yet', 'Started again by hand');
  if (!last) return unknown(!tests ? 'GitHub did not answer' : waiting ? 'the only run is not finished' : 'no completed run on main', !tests ? 'GitHub Actions or the network' : 'No page test run with a result yet');
  if (!(hours(last.created, now) <= T.testsLateH)) return unknown('the last completed run passed ' + when(last) + ', the weekly one is missing' + more, 'GitHub dropped or paused the weekly schedule');
  return ['operational', say('success', last, { summary: 'Page tests passed ' + when(last) + more })];
}

/* probes (all optional; a missing probe is "not checked", never a failure; missing page test runs are unknown):
   bungie   { ok, http, ms, errorCode, errorStatus, throttle, version, alerts: [{key, html?}] , error }
   auth     { http, ms, error }                    (bungie.net OAuth page reachable)
   site     { http, ms, build, configOk, intelVersion, error }
   intel    { state, latest, history, review, changes }   (intel-data branch files)
   dataset  { checked, shaOk, schemaOk, weapons, recs, bad: [...], bytes }
   gh       { sync: { state, runs: [{event, status, conclusion, created, updated, attempt, sha}] }, pages: {...}, tests: {...}, ops: {...} }
   head     main HEAD sha (8)
   tests    { engine: bool, intel: bool, ops: bool, details }
   smoke    { pages: { 'index.html': ['error text'] }, ran: bool }
   config   { BUNGIE_API_KEY: bool, BUNGIE_CLIENT_ID: bool, DISCORD_HEALTH: bool, DISCORD_UPDATES: bool, TOKEN_PROXY: bool }
   secrets  { findings: [{file, kind, marks}], unreadable, enumerationFailed, files }   (tools/ops/secretscan.js)
   scanAt   when the last complete secret scan ran, or when this monitor started to look for one
   client   sanitized browser report (sanitizeClient)  */
function evaluate(p, prev, now){
  p = p || {}; now = now || new Date().toISOString();
  const out = [];
  const st = (p.intel && p.intel.state) || null;

  // Bungie API availability, latency and rate limiting (from the runner: one manifest call)
  const b = C('bungie-api', 'Bungie API', 'data-source');
  if (!p.bungie) set(b, 'operational', { summary: 'Not checked this run', skipped: true });
  else if (p.bungie.noKey && p.prValidation) set(b, 'operational', { origin: 'config', summary: 'Not checked: intentionally credential-free PR validation', skipped: true });
  else if (p.bungie.noKey) set(b, 'unavailable', { origin: 'config', summary: 'BUNGIE_AUTOMATION_API_KEY is not set for this run',
    cause: 'The automation key (separate from the production browser key) has not been provisioned in the automation GitHub Environment yet',
    certain: true, action: 'Settings, Environments, automation: add the BUNGIE_AUTOMATION_API_KEY environment secret (a separate Bungie application from the production site key) -- never a repository secret. This is never a fallback to the production key.' });
  else {
    const x = p.bungie; b.origin = 'external'; b.data = { ms: x.ms || 0, http: x.http || 0, errorCode: x.errorCode || 0, throttle: x.throttle || 0 };
    const maint = x.errorCode === 5 || /SystemDisabled|maintenance/i.test(x.errorStatus || '') || (x.alerts || []).some(a => /maint|offline|disabled/i.test(a.key || ''));
    if (maint) set(b, 'unavailable', { summary: 'Bungie reports maintenance or the API is disabled', cause: 'Bungie maintenance (from the API answer or Bungie global alerts)', certain: true, action: 'None. The app keeps the last good data; checks resume on their own.' });
    else if (!x.ok) set(b, 'unavailable', { summary: 'Bungie API did not answer correctly: ' + sanitize(x.error || ('HTTP ' + x.http + (x.errorStatus ? ' ' + x.errorStatus : '')), 160), cause: x.http >= 500 || !x.http ? 'Bungie outage or network trouble between GitHub and Bungie' : 'API key refused or Bungie changed the API', certain: false,
      action: x.http === 401 || x.http === 403 || /ApiKey|Origin/i.test(x.errorStatus || '') ? 'Check the BUNGIE_AUTOMATION_API_KEY environment secret (Settings, Environments, automation -- never a repository secret) and its own Bungie app settings (separate from the production site key).' : 'Usually none: wait for Bungie. If it lasts more than a day, check help.bungie.net and the API status.' });
    else if (x.throttle > 0) set(b, 'degraded', { summary: 'Bungie asked to slow down (ThrottleSeconds ' + x.throttle + ')', cause: 'Bungie rate limiting', certain: true, action: 'None unless it repeats. Requests already back off.' });
    else if (x.ms > T.bungieSlowMs) set(b, 'degraded', { summary: 'Bungie answered slowly (' + x.ms + ' ms)', cause: 'Bungie load or network latency', certain: false, action: 'None unless it repeats.' });
    else b.summary = 'Answered in ' + x.ms + ' ms';
    if (!x.noKey && b.origin === 'external' && x.http && x.http < 500 && !x.ok && !maint && /ApiKey|Origin|401|403/.test(String(x.errorStatus || x.http))){ b.origin = 'config'; b.labels = ['security']; }
  }
  out.push(b);

  // Bungie authentication: the OAuth page is reachable (a real sign-in needs a person: not tested here)
  const a = C('bungie-auth', 'Bungie sign-in', 'data-source');
  if (!p.auth) Object.assign(a, { summary: 'Not checked this run', skipped: true });
  else if (!p.auth.http || p.auth.http >= 500) set(a, 'unavailable', { origin: 'external', summary: 'Bungie sign-in page did not answer (' + (p.auth.http || sanitize(p.auth.error || 'no answer', 80)) + ')', cause: 'Bungie outage', certain: false, action: 'None. Players stay signed in until their token ends; sign-in works again once Bungie is back.' });
  else a.summary = 'Sign-in page reachable (HTTP ' + p.auth.http + '). Token exchange itself is only tested by a real sign-in.';
  out.push(a);

  // community wishlists and optional sources, from the sync's own state (no second download)
  if (st && st.sources){
    for (const [id, s] of Object.entries(st.sources)){
      if (s.type === 'bungie-manifest') continue;
      const c = C('source:' + id, s.name || id, 'data-source'); c.origin = 'external'; c.data = { status: s.status, lastSuccess: s.lastSuccess || '', paused: s.pausedUntil || '' };
      if (s.type === 'clarity' && (!s.enabled || s.status === 'skipped')){ c.summary = 'Not synced: waiting for permission (by design)'; out.push(c); continue; }
      if (s.status === 'skipped'){ c.summary = s.note ? sanitize(s.note, 120) : 'Disabled in the registry'; out.push(c); continue; }
      const stale = (st.stale || []).includes(id);
      if (s.status === 'paused') set(c, 'degraded', { summary: 'Paused after repeated failures until ' + s.pausedUntil + '; the last good copy is used', cause: sanitize((s.errors && s.errors[0] && s.errors[0].note) || 'repeated download failures', 160), certain: false,
        action: 'None: the sync tries again when the pause ends. If it keeps failing, check the source URL in intel/sources.json.', recovery: ['Paused the source and kept its last good copy'] });
      else if (stale) set(c, 'stale', { summary: 'No good download for 3 days (last ' + ago(s.lastSuccess, now) + ')', cause: sanitize(s.note || 'source unavailable or rejected', 160), certain: false,
        action: s.status === 'rejected' ? 'Open the source and check its format (validation: ' + sanitize(s.validation || '', 80) + '). Update intel/sources.json if it moved.' : 'Check that the source URL still works; update intel/sources.json if it moved.', labels: ['data-source'] });   // the sync opens its own intel-sync issue for stale sources
      else if (s.status === 'rejected') set(c, s.usingLastGood ? 'degraded' : 'maintenance', { summary: 'Download rejected: ' + sanitize(s.note || '', 140), cause: 'Format or size change at the source (uncertain)', certain: false,
        action: 'Usually none: the last good copy stays live and the next sync retries. If it repeats, check the source for a format change.', recovery: s.usingLastGood ? ['Kept the last good copy'] : [], labels: ['data-source', 'upstream-change'] });
      else if (s.status === 'failed') set(c, s.usingLastGood ? 'degraded' : 'unavailable', { summary: 'Download failed: ' + sanitize(s.note || '', 140), cause: 'Source temporarily unavailable', certain: false, action: 'None unless it lasts: the next sync retries with backoff.', recovery: ['Retried with backoff', ...(s.usingLastGood ? ['Kept the last good copy'] : [])] });
      else c.summary = (s.lines ? s.lines.toLocaleString('en-US') + ' rolls, ' : '') + 'last good ' + ago(s.lastSuccess, now);
      out.push(c);
    }
  }

  // Bungie manifest freshness: Bungie's current version vs what the published data was built from
  const m = C('manifest', 'Bungie manifest', 'data-source');
  const mv = st && st.manifest && st.manifest.version;
  if (!st) m.summary = 'No sync state yet';
  else if (!p.bungie || !p.bungie.version) Object.assign(m, { summary: 'Not checked this run (no answer from Bungie)', skipped: true });
  else if (mv && p.bungie.version !== mv){
    const lag = hours(st.manifest.checked || st.lastAttempt || now, now);
    if (lag >= T.manifestLagH) set(m, 'stale', { summary: 'Bungie published manifest ' + sanitize(p.bungie.version, 60) + ', the data is still built from ' + sanitize(mv, 60), cause: 'The sync has not run since Bungie updated (missed schedule) or failed on the new manifest', certain: false,
      action: 'Run Roll intelligence sync from the Actions tab; check its log if it fails.', needsIssue: true, labels: ['upstream-change'] });
    else m.summary = 'New manifest ' + sanitize(p.bungie.version, 60) + ' detected; the next sync picks it up (automatically supported)';
  } else if (!m.skipped) m.summary = 'Data built from manifest ' + sanitize(mv || 'unknown', 60);
  m.data = { version: mv || '', bungie: (p.bungie && p.bungie.version) || '' };
  out.push(m);

  // recommendation freshness (published data age) and the six hourly schedule
  const f = C('freshness', 'Community recommendations', 'data-source');
  const last = st && st.lastSuccess;
  if (!st) set(f, 'maintenance', { summary: 'No roll intelligence state found', cause: 'The intel-data branch is missing or unreadable', certain: false, action: 'Run Roll intelligence sync once from the Actions tab.', needsIssue: true, labels: ['data-source'] });
  else if (!last || hours(last, now) > T.dataStaleH) set(f, 'maintenance', { summary: 'No successful sync for ' + ago(last, now).replace(' ago', ''), cause: 'The sync keeps failing or is not running', certain: false, action: 'Open the latest Roll intelligence sync run and read its summary. The site keeps the last good data meanwhile.', labels: ['data-source'] });   // the sync opens its own intel-sync issue
  else if (hours(last, now) > T.syncStaleH) set(f, 'stale', { summary: 'Last successful sync ' + ago(last, now), cause: 'Missed or failed scheduled runs', certain: false, action: 'None if the next run succeeds; the monitor starts one automatically.' });
  else f.summary = 'Last successful sync ' + ago(last, now) + (st.lastPublished ? ', last published ' + ago(st.lastPublished, now) : '');
  f.data = { lastSuccess: last || '', lastPublished: (st && st.lastPublished) || '', version: (st && st.version) || '' };
  out.push(f);

  // GitHub Actions: scheduled sync execution (missed runs), tests on main
  const g = (p.gh || {});
  const sy = C('actions-sync', 'Sync schedule (GitHub Actions)', 'automation');
  if (!g.sync) Object.assign(sy, { summary: 'Not checked this run', skipped: true });
  else {
    const runs = g.sync.runs || [], ok = runs.find(r => r.conclusion === 'success'), running = runs.some(r => r.status === 'queued' || r.status === 'in_progress');
    const sched = runs.filter(r => r.event === 'schedule');
    sy.data = { lastSuccess: ok ? ok.updated : '', lastScheduled: sched[0] ? sched[0].created : '', running, state: g.sync.state || '' };
    const okAge = ok ? hours(ok.updated, now) : 1e9;
    if (/^disabled/.test(g.sync.state || '')) set(sy, 'maintenance', { summary: 'The scheduled sync workflow is turned off (' + g.sync.state + ')', cause: g.sync.state === 'disabled_inactivity' ? 'GitHub pauses schedules after 60 days without repository activity' : 'Turned off by hand', certain: true,
      action: 'Actions tab, Roll intelligence sync, Enable workflow (the monitor tries this itself first).', needsIssue: true, labels: ['automation'] });
    else if (okAge > T.syncStaleH) set(sy, 'stale', { summary: 'No successful sync run for ' + (ok ? ago(ok.updated, now).replace(' ago', '') : 'ever'), cause: 'Scheduled runs are being skipped or failing', certain: false, action: 'Open the latest run; if none ran, start one by hand. The monitor already tried.', needsIssue: true, labels: ['automation'] });
    else if (okAge > T.syncLateH && !running) set(sy, 'degraded', { summary: 'Sync missed its schedule: last success ' + ago(ok.updated, now) + ' (runs every ' + SYNC_EVERY_H + ' h)', cause: 'GitHub delays or drops scheduled runs under load (known GitHub behaviour)', certain: false, action: 'None: the monitor starts a catch-up run.' });
    else sy.summary = 'Last success ' + (ok ? ago(ok.updated, now) : 'never') + (running ? ', a run is in progress' : '') + (sched[0] ? '; last scheduled start ' + ago(sched[0].created, now) : '');
  }
  out.push(sy);
  const te = C('regression', 'Regression tests', 'regression');
  set(te, ...pageTests(g.tests, now));
  out.push(te);
  // the unit suites run once a day. A component of its own: a run that did not perform them says nothing about them, so an
  // open incident stays open until a run that did perform them passes
  const us = C('unit-suites', 'Unit suites', 'regression');
  if (!p.tests) Object.assign(us, { summary: 'Checked daily (integrity run)', skipped: true });
  else {
    const bad = Object.keys(p.tests).filter(k => p.tests[k] === false);
    if (bad.length) set(us, 'maintenance', { summary: 'Unit suites failing on main: ' + bad.join(', '), cause: 'A change on main or new data broke an engine rule', certain: false, action: 'Run node tests/' + bad[0] + '_tests.js locally and fix it. Publishing is held while engine, intel or eval fail.', needsIssue: true, labels: ['regression'] });
    else us.summary = 'Unit suites pass on main';
  }
  out.push(us);

  // the public site, as a signed out player gets it (rows from tools/deploy/verify-production-access.js)
  const s = C('site', 'Website (Cloudflare Worker)', 'infrastructure');
  const NOAUTO = ' Nothing is deployed or rolled back automatically.';
  if (!p.site) Object.assign(s, { summary: 'Not checked this run', skipped: true });
  else {
    const at = id => (p.site.rows || []).find(r => r.id === id) || {}, page = at('page'), api = at('api');
    const build = page.build || '', shown = r => r.what + ': ' + r.detail;
    const broken = (p.site.rows || []).filter(r => !r.ok && r.id !== 'api' && !(r.id === 'config' && r.keyExposed));
    // an answer about the key or its origin (Bungie's 21xx codes) is the site's own configuration; its maintenance is not
    const down = api.ok === false && (api.bungieError === 5 || !(p.bungie && p.bungie.ok)), keyCode = api.bungieError >= 2100 && api.bungieError < 2200;
    if (page.walled) set(s, 'unavailable', { origin: 'config', summary: 'Players are asked for a Cloudflare Access login', cause: 'An Access application covers the public site', certain: true, action: 'Cloudflare dashboard, Access: take the public site out of that application. Keep the one for /admin and /api/admin.' + NOAUTO, needsIssue: true, labels: ['automation'] });
    else if (page.status !== 200) set(s, 'unavailable', { origin: page.status >= 400 && page.status < 500 ? 'internal' : 'external', summary: 'The site did not load (' + sanitize(page.detail || 'no answer', 80) + ')', cause: page.status === 404 ? 'The Worker or its address was removed or turned off' : page.status >= 400 && page.status < 500 ? 'The Worker or a Cloudflare setting refuses the request' : 'Cloudflare outage, or the Worker fails (cloudflarestatus.com)', certain: false,
      action: 'Open the site. If it stays down: docs/operations-runbook.md, Website.' + NOAUTO, needsIssue: page.status >= 400 && page.status < 500, labels: ['automation'] });
    else if (broken.length) set(s, 'degraded', { summary: broken.map(shown).join('; ').slice(0, 300), cause: 'The live build is not the one expected, or part of it does not load', certain: false, action: 'docs/operations-runbook.md, Website.' + NOAUTO, needsIssue: true, labels: ['automation'] });
    else if (api.ok === false && !down) set(s, 'degraded', { origin: keyCode ? 'config' : 'internal', summary: 'Players get no game data through the site (' + sanitize(api.detail || '', 80) + ') while Bungie answers the monitor', cause: keyCode ? 'Bungie refuses the key the Worker uses' : 'The Worker\'s own Bungie key, limit or database', certain: keyCode, action: 'docs/operations-runbook.md, Website.' + NOAUTO, needsIssue: true, labels: ['automation'] });
    else s.summary = 'Loaded in ' + (page.ms || 0) + ' ms, build ' + sanitize(build || 'unknown', 14) + (p.head && build && !build.startsWith(p.head) ? ' (main is at ' + p.head + ': newer changes wait for a release by the owner)' : '') + (down ? '; Bungie is not answering' : '');
    s.data = { build, head: p.head || '' };
  }
  out.push(s);
  // Checks whose details are for the owner only: the admin console and its API stopped by Cloudflare Access, and no Bungie key in the
  // public files. The status files, issues, run summaries and logs of this repository are public, so what is wrong never goes there: `priv`
  // reaches only the private Discord channel (run.js), and the runbook says how to see it for yourself.
  const ow = C('owner-check', 'Owner checks', 'security');
  const rows = (p.site && p.site.admin) || [], openRows = rows.filter(r => r.open);
  // passed needs a real answer from every admin address and a readable configuration: no answer is not "no key"
  const conf = ((p.site && p.site.rows) || []).find(r => r.id === 'config') || { id: 'config', ok: false, detail: 'not checked' };
  const unsure = [...rows, ...(rows.length ? [conf] : [])].filter(r => !r.ok && !r.open && !r.keyExposed);
  const keyed = !!(p.site && (p.site.rows || []).some(r => r.keyExposed)), siteUp = !!(p.site && (p.site.rows || []).some(r => r.id === 'page' && r.status === 200));
  const PUBLIC = { cause: 'Not shown here', action: 'Owner: docs/operations-runbook.md, Owner checks. Details are in the private health channel.' };
  // alarm: closes only after a passed check and the owner's acknowledgment (lifecycle). `items` says what exactly is wrong, so that
  // something new is told apart from something already acknowledged; run.js turns it into keyed marks, it is never stored or shown
  const ALARM = { origin: 'config', certain: true, labels: ['security'], alarm: true, summary: OPEN_ALARM };
  if (openRows.length || keyed) set(ow, 'maintenance', Object.assign({ items: [...openRows.map(r => 'open ' + r.id), ...(keyed ? ['key'] : [])] }, ALARM, PUBLIC, { priv: {
    summary: [openRows.length ? 'Cloudflare Access does not stop signed out requests to ' + openRows.map(r => r.id).join(', ') : '', keyed ? 'config.js on the public site has a Bungie key field' : ''].filter(Boolean).join('. '),
    cause: [openRows.length ? 'The Access application for the admin console was removed or changed' : '', keyed ? 'A build made without build-production-site.ps1 is live' : ''].filter(Boolean).join('. '),
    action: [openRows.length ? 'Now: Cloudflare dashboard, Access, restore the application for /admin and /api/admin. If that takes time, take the Worker\'s address offline' : '', keyed ? 'Go back to the last verified version (docs/production-setup.md 9.7), then replace that key at Bungie' : ''].filter(Boolean).join('. ') + '.' + NOAUTO } }));
  else if (!rows.length || (!siteUp && rows.every(r => !r.ok))) Object.assign(ow, { summary: 'Not checked this run' + (rows.length ? ' (the site did not answer)' : ''), skipped: true });
  else if (unsure.length) set(ow, 'degraded', Object.assign({ summary: 'An owner check could not be completed' }, PUBLIC, { priv: { summary: 'Could not be confirmed: ' + unsure.map(r => r.id + ' (' + r.detail + ')').join(', '), cause: 'Probably Cloudflare or the network: nothing shows that the console is open or a key is public', action: 'Run the live check (docs/operations-runbook.md, Owner checks).' } }));
  else ow.summary = 'All passed';
  out.push(ow);
  // the pages read the published data from the intel-data branch over raw.githubusercontent.com; no deploy is involved
  const pub = C('published', 'Published data for the site', 'data-source');
  const lv = p.intel && p.intel.latest && p.intel.latest.version;
  if (!p.site || !lv) Object.assign(pub, { summary: 'Not checked this run', skipped: true });
  else if (!p.site.intelVersion) set(pub, 'degraded', { origin: 'external', summary: 'The published data could not be read from GitHub the way the pages read it', cause: 'GitHub raw file service', certain: false, action: 'None: browsers keep their last good copy.' });
  else if (p.site.intelVersion !== lv && hours(p.intel.latest.at || now, now) >= T.dataLagH) set(pub, 'stale', { origin: 'external', summary: 'Players get ' + sanitize(p.site.intelVersion, 40) + ', the latest snapshot is ' + sanitize(lv, 40), cause: 'GitHub serves an old copy of the file', certain: false, action: 'None: it is only a delay in GitHub\'s file cache. Browsers keep working.' });
  else pub.summary = p.site.intelVersion === lv ? 'Players get the latest snapshot ' + sanitize(lv, 40) : 'Snapshot ' + sanitize(lv, 40) + ' was just published';
  out.push(pub);

  // dataset and cache integrity (daily): checksum, schema, per weapon shape, malicious content
  const d = C('dataset', 'Weapon and perk dataset', 'data-source');
  if (!p.dataset || !p.dataset.checked) Object.assign(d, { summary: 'Checked daily (integrity run)', skipped: true });
  else if (!p.dataset.shaOk || !p.dataset.schemaOk) set(d, 'maintenance', { summary: !p.dataset.shaOk ? 'The latest snapshot does not match its checksum' : 'The latest snapshot does not have the expected shape', cause: 'Interrupted write or a manual edit of the intel-data branch', certain: false,
    action: 'Roll back: run Roll intelligence sync with rollback set to the previous version (docs/operations-runbook.md, Rollback). Browsers keep their last good copy.', needsIssue: true, labels: ['data-source'] });
  else if ((p.dataset.bad || []).length) set(d, 'degraded', { summary: (p.dataset.bad.length) + ' weapon entries failed validation', cause: sanitize(p.dataset.bad.slice(0, 3).join('; '), 200), certain: true, action: 'Check tools/intel/sync.js validateSnapshot output in the sync log.', labels: ['data-source'] });
  else d.summary = (p.dataset.weapons || 0).toLocaleString('en-US') + ' weapons, ' + (p.dataset.recs || 0).toLocaleString('en-US') + ' validated picks, checksum and shape OK';
  out.push(d);

  // frontend JavaScript errors (daily smoke against the live site, Bungie answered with a maintenance message)
  const fe = C('frontend', 'Website scripts', 'regression');
  if (!p.smoke || !p.smoke.ran) Object.assign(fe, { summary: 'Checked daily (integrity run)', skipped: true });
  else {
    // keys are "page (width)" since 05M M25's desktop/mobile expansion, and a problem is either an
    // uncaught script error or a first-party asset that failed or answered >=400 -- smoke.py's own
    // classify() already excludes a single transient failure that recovered on retry, so anything here
    // is a repeated failure worth investigating, not necessarily a script error specifically
    const bad = Object.entries(p.smoke.pages || {}).filter(([, e]) => e && e.length);
    const checkedCount = Object.keys(p.smoke.pages || {}).length;
    const uncheckedCount = (p.smoke.unchecked || []).length;
    if (bad.length) set(fe, 'degraded', { summary: 'Problems on ' + bad.map(([k]) => k).join(', '), cause: sanitize(bad[0][1][0], 200), certain: true, action: 'Open that page with the console (F12) and Bungie offline; fix the uncaught error or missing asset. Run python tests/run_all.py for that page.', needsIssue: true, labels: ['regression'] });
    // ran: true only means the loop finished without an exception -- smoke.py's own deadline (05M M25) can
    // still leave this run only partly complete, or (edge case) complete with nothing checked at all. A
    // clean pages[] alone would otherwise read as a full, healthy run; it is neither when something was
    // skipped, so this is reported as degraded (no issue needed -- it resolves on its own the next clean
    // run) rather than silently folded into the "N page checks ... with no problems" summary below.
    else if (uncheckedCount > 0) set(fe, 'degraded', { summary: checkedCount + ' page checks completed, ' + uncheckedCount + ' not reached before the deadline', cause: 'The smoke check ran out of time before checking every page (a slow or widespread outage, or the site growing past the step\'s time budget)', certain: true, action: 'Check the Live site script smoke check step\'s own log. Raise tools/ops/smoke.py\'s DEADLINE_SECONDS, or the workflow step\'s timeout-minutes, if this keeps happening on a healthy site.' });
    else if (checkedCount === 0) set(fe, 'degraded', { summary: 'The smoke check finished with nothing checked and nothing recorded as skipped either', cause: 'Unexpected: tools/ops/smoke.py\'s own PAGES list is empty, or it finished its loop without checking or skipping a single combo', certain: false, action: 'Check the Live site script smoke check step\'s own log.' });
    else fe.summary = checkedCount + ' page checks (desktop + mobile) with no script errors or missing assets';
  }
  out.push(fe);

  // required configuration (secrets are only checked for presence; values are never read into output)
  const cf = C('config', 'Required configuration', 'security');
  if (!p.config) Object.assign(cf, { summary: 'Not checked this run', skipped: true });
  else {
    const req = ['BUNGIE_API_KEY', 'BUNGIE_CLIENT_ID'].filter(k => !p.config[k]);
    const opt = [['DISCORD_HEALTH', '#d2-system-health alerts'], ['DISCORD_UPDATES', '#d2-command-center posts']].filter(([k]) => !p.config[k]).map(([, v]) => v);
    if (req.length) set(cf, 'maintenance', { origin: 'config', summary: 'Missing repository secrets: ' + req.join(', '), cause: 'Secret removed or renamed', certain: true, action: 'Settings, Secrets and variables, Actions: add ' + req.join(' and ') + '.', needsIssue: true, labels: ['security'] });
    else if (opt.length) set(cf, 'degraded', { origin: 'config', summary: 'Notifications off for ' + opt.join(' and ') + ' (webhook secret not set)', cause: 'Optional Discord webhook secret missing', certain: true, action: 'Add DISCORD_HEALTH_WEBHOOK_URL / DISCORD_UPDATES_WEBHOOK_URL, then run Discord webhook test.' });
    else cf.summary = 'Required secrets present';
  }
  out.push(cf);

  // committed secrets, scanned once a day. Kind and file go only to the private channel: the secret may still work
  const ss = C('secret-scan', 'Secret scan', 'security'), found = (p.secrets && p.secrets.findings) || [];
  if (found.length) set(ss, 'maintenance', Object.assign({ items: found.flatMap(x => (x.marks && x.marks.length ? x.marks : ['']).map(m => x.kind + '|' + x.file + '|' + m)) }, ALARM, PUBLIC, { priv: {
    summary: 'Possible secret committed: ' + found.slice(0, 5).map(x => sanitize(x.kind + ' in ' + x.file, 120)).join(', ') + (found.length > 5 ? ' and ' + (found.length - 5) + ' more' : ''), cause: 'A key, token or webhook in a tracked file',
    action: 'Replace that secret at its provider first, then remove it from the file. The history stays public: removing the text alone does not help.' } }));
  else if (p.secrets && (p.secrets.enumerationFailed || (p.secrets.unreadable || []).length)) set(ss, 'degraded', { summary: 'The secret scan could not read everything' + (p.secrets.enumerationFailed ? '' : ' (' + p.secrets.unreadable.length + ' files)') + ': not counted as clean', cause: 'The checkout or a file could not be read', certain: true, action: 'Run node tools/ops/secretscan.js in a local checkout; it names the files.' });
  else if (p.secrets) ss.summary = 'Nothing found in ' + (p.secrets.files || 0).toLocaleString('en-US') + ' tracked files';
  else if (p.scanAt && hours(p.scanAt, now) > T.scanLateH) set(ss, 'degraded', { summary: 'No complete scan for ' + Math.round(hours(p.scanAt, now)) + ' h', cause: 'The daily integrity run did not happen, did not finish, or could not read everything', certain: false, action: 'Actions, Operations monitor: read the last integrity run, or start one (Run workflow, mode integrity).' });
  else Object.assign(ss, { summary: 'Checked daily (integrity run)', skipped: true });
  out.push(ss);

  // Roll Intelligence engine and sandbox changes waiting for a person
  const rv = C('sandbox', 'Sandbox changes', 'scoring-engine');
  if (!p.intel || !p.intel.review) Object.assign(rv, { skipped: true });
  const open = (p.intel && p.intel.review && p.intel.review.open) || [];
  const tagged = open.filter(r => r.tagged);
  if (tagged.length) set(rv, 'maintenance', { origin: 'upstream', summary: tagged.length + ' mechanic' + (tagged.length === 1 ? '' : 's') + ' changed by Bungie need a person: ' + tagged.slice(0, 4).map(r => sanitize(r.n, 40)).join(', '), cause: 'Bungie changed perk or frame text that the engine has a mechanics tag for', certain: true,
    action: 'Check the new text, update the tag in rollengine.js and bump MECH_VERSION. Affected weapons are kept out of cleanup suggestions until then.', needsIssue: true, labels: ['upstream-change', 'scoring-engine', 'needs-review'], data: { open: open.length, tagged: tagged.length } });
  else if (rv.skipped) rv.summary = 'Not checked this run (no review file)';
  else rv.summary = open.length ? open.length + ' untagged perk text change' + (open.length === 1 ? '' : 's') + ' noted (scores not affected)' : 'Nothing waiting';
  out.push(rv);

  // what the players' browsers saw (an admin's report: Bungie throttling, latency, perk changes, the Yeartide watch)
  const cl = C('client', 'Bungie answers in browsers', 'data-source');
  const r = p.client;
  if (!r || !r.at || hours(r.at, now) > T.clientDays * 24) Object.assign(cl, { summary: 'No recent report from a browser (Settings, Operations, Send to system health)', skipped: true });
  else {
    // a change with no confirmed answer is not one of Bungie's answers
    let calls = 0, thr = 0, err = 0, open = 0; for (const x of Object.values(r.api)){ const o = (x.unk || 0) + (x.net || 0); calls += x.n - o; open += o; thr += x.thr; err += x.err; }
    const sock = r.api['action:InsertSocketPlugFree'];
    const pk = r.perks || {}, watch = (r.watch || []).filter(x => x.differs || x.failed);
    cl.data = { calls, thr, err, open, socketP95: sock ? sock.p95 : 0, perks: pk, reportAt: r.at };
    if (pk.mismatch || pk.differs || watch.length) set(cl, 'maintenance', { origin: 'internal', summary: 'Perk change shown differently from what Bungie reads back (' + ((pk.mismatch || 0) + (pk.differs || 0)) + ' time' + ((pk.mismatch || 0) + (pk.differs || 0) === 1 ? '' : 's') + ')' + (watch.length ? '; known issue ' + watch.map(x => x.id).join(', ') + ' recurred' : ''),
      cause: 'Card drawn from an answer that a later read contradicted, usually right after a throttled change (known issue KI-03A-1, uncertain)', certain: false,
      action: 'Follow docs/apply-god-perks.md Known issues; the app now redraws from the confirming read. Use the Claude Code prompt in the report.', needsIssue: true, labels: ['regression', 'needs-review'] });
    else if (calls >= T.clientMinCalls && thr * 100 / calls > T.clientThrottlePct) set(cl, 'degraded', { origin: 'external', summary: Math.round(thr * 100 / calls) + '% of ' + calls + ' Bungie answers were throttled', cause: 'Bungie rate limits (sustained)', certain: true, action: 'None unless it lasts: item actions retry with backoff. Avoid bulk actions while it lasts.' });
    else if (sock && sock.n >= 3 && sock.p95 > T.socketSlowMs) set(cl, 'degraded', { origin: 'external', summary: 'Socket changes are slow (p95 ' + sock.p95 + ' ms over ' + sock.n + ')', cause: 'Bungie item action latency', certain: false, action: 'None unless it lasts.' });
    else cl.summary = calls + ' Bungie answers, ' + thr + ' throttled, ' + err + ' errors' + (open ? ', ' + open + ' with no confirmed answer' : '') + '; ' + (pk.runs || 0) + ' perk changes (' + (pk.applied || 0) + ' applied, ' + (pk.failed || 0) + ' failed, ' + (pk.unverified || 0) + ' unconfirmed), reported ' + ago(r.at, now);
  }
  out.push(cl);

  for (const c of out){ c.label = LABEL[c.status]; if (c.status !== 'operational' && !c.cause) c.cause = 'Unknown'; }
  const worst = out.reduce((m, c) => Math.max(m, STATUS[c.status]), 0);
  const overall = Object.keys(STATUS).find(k => STATUS[k] === worst);
  return { at: now, overall, label: LABEL[overall], checks: out };
}

// checks this run did not perform (a daily check on a 6 hourly run, a probe that could not run) show the last known
// result from the previous status file with its time, and never open or resolve an incident (lifecycle skips them)
const UNCHECKED = /^(Not checked|Checked daily)/;
function carry(result, prevDoc){
  const prev = Object.fromEntries(((prevDoc && prevDoc.components) || []).map(c => [c.id, c]));
  for (const c of result.checks){
    const p = prev[c.id];
    if (!c.skipped || !p || UNCHECKED.test(p.summary || '') || !STATUS.hasOwnProperty(p.status)) continue;
    c.status = p.status; c.label = LABEL[p.status]; c.origin = p.origin || c.origin;
    c.checkedAt = p.checkedAt || prevDoc.at; c.summary = p.summary;
  }
  return overall(result);
}
function overall(result){
  const worst = result.checks.reduce((m, c) => Math.max(m, STATUS[c.status] || 0), 0);
  result.overall = Object.keys(STATUS).find(k => STATUS[k] === worst); result.label = LABEL[result.overall];
  return result;
}

/* ===================== severity, incidents, notifications, issues ===================== */
function severityOf(c){
  if (c.status === 'operational' || c.status === 'unknown') return 'info';
  if (c.origin === 'external') return c.status === 'unavailable' ? 'warning' : 'info';     // nothing for the admin to fix
  if (c.status === 'maintenance') return c.labels.includes('security') ? 'critical' : 'error';
  if (c.status === 'unavailable') return 'critical';
  return 'warning';
}
const fpOf = c => c.id;   // one incident per component; status and severity change in place
const MIN_NOTIFY = 'warning';
/* ops: the persistent operations state from the ops-data branch:
   { incidents: {id: incident}, resolved: [...], recovery: [...], notified: [{fp, at, sev, kind}], clan: {...}, client } */
const REMOVED = ['actions-pages'];
/* Security alarms (checks with `alarm`). One occurrence:
     detected      the check failed; a new random id
     acknowledged  the owner has seen this occurrence (the id, passed to "Run workflow"); alone it closes nothing
     cleared       a later run performed the check and it passed; alone it closes nothing either
     resolved      cleared and acknowledged, in any order
   A failure after `cleared`, or one that shows something the last look did not (marks), is a new occurrence with a new id: an earlier
   acknowledgment never covers it. The alarm's log and the resolved list keep the history. The id is public on purpose: it only
   works from the owner's account (run.js). */
const ackHow = a => 'Actions, Operations monitor, Run workflow, ack: ' + a.id;
const note = (a, now, what) => { a.log = [...(a.log || []), { at: now, what, no: a.no }].slice(-20); };
function present(x){
  const a = x.alarm, st = a.clearedAt ? 'degraded' : 'maintenance';
  x.status = st; x.label = LABEL[st]; x.severity = a.clearedAt ? 'warning' : 'critical'; x.cause = 'Not shown here'; x.certain = true;
  x.summary = a.clearedAt && a.ackedAt ? 'Passed and acknowledged: it closes with the next completed check' : a.clearedAt ? 'The check passes again. The alarm waits for the owner to acknowledge it: ack ' + a.id : a.ackedAt ? 'Seen by the owner, not fixed yet' : OPEN_ALARM;
  x.action = a.clearedAt ? (a.ackedAt ? 'None: wait for the next completed check' : 'Owner: ' + ackHow(a)) : 'Owner: docs/operations-runbook.md, Owner checks. Details are in the private health channel.' + (a.ackedAt ? '' : ' When it is dealt with: ' + ackHow(a));
  return x;
}
const alarmState = a => a.ackedAt ? (a.clearedAt ? 'resolved' : 'acknowledged') : a.clearedAt ? 'cleared' : 'detected';
// resolved alarms are kept apart from the many short incidents, so those cannot push them out of the history
const keepResolved = list => { const n = { a: 0, b: 0 }; return list.filter(x => ++n[x.alarm ? 'a' : 'b'] <= KEEP.resolved); };
function lifecycle(result, ops, now, opts){
  ops = ops || {}; now = now || result.at;
  const { ack = '', newId = () => Math.random().toString(16).slice(2, 10).padEnd(8, '0') } = opts || {};
  const inc = {}, resolved = (ops.resolved || []).map(r => r.id === 'config' && /^Possible secret committed/.test(r.summary || '') ? Object.assign({}, r, { id: 'secret-scan', component: 'Secret scan', summary: 'Closed', cause: '', action: '' }) : r);
  for (const [id, x] of Object.entries(ops.incidents || {})) inc[id] = Object.assign({}, x, x.alarm ? { alarm: Object.assign({}, x.alarm) } : {});   // copies, changed in place below: run.js takes back what was not sent
  const notify = [], recover = [], issues = [];
  for (const id of REMOVED) delete inc[id];   // a check that no longer exists could never close its incident
  const start = (x, marks, times) => { x.alarm = { id: newId(), no: times + 1, detectedAt: now, ackedAt: '', clearedAt: '', marks, log: (x.alarm && x.alarm.log) || [] }; note(x.alarm, now, times ? 'detected again' : 'detected'); x.notifiedAt = ''; x.notifiedSev = ''; };
  const before = id => Math.max(0, ...resolved.filter(r => r.id === id && r.alarm).map(r => r.alarm.no || 1));
  // incidents opened before these components and alarms existed
  const move = (from, to, name, re) => { if (inc[from] && !inc[to] && re.test(inc[from].summary || '')){ inc[to] = Object.assign({}, inc[from], { id: to, component: name }); delete inc[from]; } };
  move('config', 'secret-scan', 'Secret scan', /^Possible secret committed/); move('regression', 'unit-suites', 'Unit suites', /^Unit suites failing/);
  for (const id of ['secret-scan', 'owner-check']) if (inc[id] && !inc[id].alarm && inc[id].status === 'maintenance'){ inc[id] = Object.assign({}, inc[id]); start(inc[id], null, before(id)); present(inc[id]); }
  let acked = '';
  if (ack){
    const x = Object.values(inc).find(y => y.alarm && y.alarm.id === ack && !y.alarm.ackedAt);
    if (x){ x.alarm.ackedAt = now; note(x.alarm, now, 'acknowledged'); present(x); acked = x.id; }
  }
  const bad = new Set();
  for (const c of result.checks){
    if (c.status === 'unknown'){   // no result: an open incident stays exactly as it is, and is still shown
      const x = inc[fpOf(c)]; if (x){ bad.add(fpOf(c)); Object.assign(c, { status: x.status, label: x.label, origin: x.origin, summary: x.summary + '. ' + c.summary }); }
      continue;
    }
    if (c.skipped){ const x = inc[fpOf(c)]; if (x){ bad.add(fpOf(c)); if (SECURITY.includes(c.id)) Object.assign(c, { status: x.status, label: x.label }); } continue; }   // not checked this run: an open incident stays as it is
    if (c.status === 'operational') continue;
    const id = fpOf(c); bad.add(id);
    // an open alarm stays as it is while its check cannot say anything: neither worse nor better
    if (!c.alarm && inc[id] && inc[id].alarm && !c.priv){ Object.assign(c, { status: inc[id].status, origin: 'config', labels: ['security'], summary: inc[id].summary }); }
    // an owner check that found a problem stays at that finding until it passes: one it could not complete proves nothing new
    if (c.priv && c.status === 'degraded' && inc[id] && inc[id].status === 'maintenance'){
      Object.assign(c, { status: 'maintenance', origin: inc[id].origin, labels: inc[id].labels || [], certain: false, summary: inc[id].summary, cause: inc[id].cause, action: inc[id].action,
        priv: { summary: 'Still open: the last check that could be completed found a problem. This one could not be completed. ' + c.priv.summary, cause: 'See the first alert', action: 'Take the last finding as true until the live check passes (docs/operations-runbook.md, Owner checks).' + ' Nothing is deployed or rolled back automatically.' } });
      c.label = LABEL.maintenance;
    }
    const sev = severityOf(c);
    const x = inc[id] = Object.assign({ id, component: c.name, category: c.category, firstSeen: now, count: 0, recovery: [], notifiedAt: '', notifiedSev: '', issue: 0 }, inc[id] || {});
    if (c.alarm){
      const a = x.alarm, marks = c.marks || [];
      if (!a || a.clearedAt || (a.marks && marks.some(m => !a.marks.includes(m)))) start(x, marks, a ? a.no : before(id));
      else a.marks = marks;
    }
    x.count++; x.lastSeen = now; x.status = c.status; x.label = LABEL[c.status]; x.severity = sev; x.origin = c.origin;
    x.summary = sanitize(c.summary, 300); x.cause = sanitize(c.cause, 300); x.certain = !!c.certain; x.action = sanitize(c.action, 400); x.labels = c.labels || [];
    for (const r of c.recovery || []) if (!x.recovery.some(y => y.what === r)) x.recovery.push({ at: now, what: sanitize(r, 160) });
    x.recovery = x.recovery.slice(-10);
    if (x.alarm){ present(x); Object.assign(c, { status: x.status, label: x.label, summary: x.summary }); }
    const need = T.confirm[c.origin] || 2;
    const worse = x.notifiedSev && SEV[sev] > SEV[x.notifiedSev];
    const due = !x.notifiedAt || worse || hours(x.notifiedAt, now) >= T.renotifyH;
    if (!x.alarm && SEV[sev] >= SEV[MIN_NOTIFY] && x.count >= need && due){   // alarms: below, also when their check did not run
      notify.push({ kind: x.notifiedAt ? (worse ? 'worse' : 'reminder') : 'new', incident: x, check: c, prevAt: x.notifiedAt, prevSev: x.notifiedSev });
      x.notifiedAt = now; x.notifiedSev = sev;
    }
    if (c.needsIssue && (x.count >= T.issueRuns || hours(x.firstSeen, now) >= T.issueAfterH))
      issues.push({ op: x.issue ? 'update' : 'open', incident: x, check: c });
  }
  const healthy = new Set(result.checks.filter(c => !c.skipped && c.status === 'operational').map(c => fpOf(c)));
  // an alarm sealed with an earlier webhook: nobody can say any more which check it was, so it needs all of them to pass
  if (SECURITY.every(id => healthy.has(id))) for (const id of Object.keys(inc)) if (SEALED.test(id)) healthy.add(id);
  for (const [id, x] of Object.entries(inc)){
    // resolved only when this run performed the check and it passed: a missing or skipped check keeps the incident open
    const a = x.alarm;
    if (a && healthy.has(id) && !a.clearedAt){ a.clearedAt = now; note(a, now, 'cleared'); }
    const c = a && result.checks.find(y => fpOf(y) === id), looked = c && !c.skipped;   // looked: performed, but not passed
    if (a && !(a.clearedAt && a.ackedAt && !(looked && bad.has(id)))){
      present(x);
      if (a.clearedAt && !a.ackedAt && looked && bad.has(id)) x.summary += '. This time the check could not be completed';
      if (c) Object.assign(c, { status: x.status, label: x.label, summary: x.summary });
      // told once, then once a day, and again until a message really went out, whether or not this run performed the check. `detail`: the
      // message that says what exactly is wrong went out. Only a run that performed the check can send it
      const detail = !!(c && c.alarm && c.priv), first = !x.notifiedAt, state = a.clearedAt ? 'cleared' : 'open';
      if (!(a.clearedAt && a.ackedAt) && (first || a.told !== state || (detail && !a.detail && !a.clearedAt) || hours(x.notifiedAt, now) >= T.alarmRemindH)){
        notify.push({ kind: a.clearedAt ? 'cleared' : first ? (a.no > 1 ? 'again' : 'new') : 'reminder', incident: x, check: c && c.priv ? c : {}, blind: !a.detail && !detail, prevAt: x.notifiedAt, prevSev: x.notifiedSev, prevTold: a.told || '', prevDetail: !!a.detail });
        a.told = state; if (detail) a.detail = true; x.notifiedAt = now; x.notifiedSev = x.severity;
      }
      continue;
    }
    if (!a && (bad.has(id) || !healthy.has(id))) continue;
    if (a) note(a, now, 'resolved');
    if (c && c.skipped) Object.assign(c, { status: 'operational', label: LABEL.operational, summary: 'Passed at the last check, acknowledged by the owner' });
    // resolved: a recovery notice only when an alert went out, and the issue closes
    const done = Object.assign({}, x, { resolvedAt: now, status: 'operational', label: LABEL.operational });
    resolved.unshift(done); delete inc[id];
    if (x.notifiedAt) recover.push({ kind: 'resolved', incident: done });
    if (x.issue) issues.push({ op: 'close', incident: done });
  }
  // the security incidents count every run alike, performed or not: otherwise the public numbers would tell which check it is. One that
  // is sealed with an earlier webhook belongs to no check of this run: it still counts in the status
  for (const [id, x] of Object.entries(inc)) if (isSecurity(id)){
    if (x.lastSeen !== now){ x.count = (x.count || 0) + 1; x.lastSeen = now; }
    if (SEALED.test(id)) result.checks.push({ id, name: 'Security checks', category: 'security', origin: 'config', status: x.status, label: x.label, summary: x.summary, skipped: true, recovery: [], labels: ['security'] });
  }
  overall(result);
  return { incidents: inc, resolved: keepResolved(resolved), notify, recover, issues, acked };
}

/* ===================== automatic recovery (decided here, done by run.js) ===================== */
// Only safe actions: start a workflow that already exists (same code), or re-enable a paused schedule. Never code,
// secrets, scoring rules or inventory. Each kind at most once per recoverCooldownH.
// The cap counts attempts that did not work.
function recoveryPlan(result, ops, now){
  // Safeguards: each kind at most once per recoverCooldownH and at most recoverMax unsuccessful times in 24 h (then it stops and
  // the incident asks for a person), never while a run of that workflow is queued or running. Only the data sync is ever started:
  // no plan here deploys, rolls back or re-enables hosting.
  const last = (ops && ops.recoveryAt) || {}, hist = (ops && ops.recovery) || [], plan = [], held = [];
  const by = Object.fromEntries(result.checks.map(c => [c.id, c]));
  const sy = by['actions-sync'], running = !!(sy && sy.data && sy.data.running);
  // A catch-up for a missed schedule that a successful sync followed did its job: it does not count against the cap
  // (GitHub can drop most scheduled runs, so working catch-ups are routine). No success date counts as no success.
  // Only for the missed schedule: a new Bungie manifest is not fixed just because a sync run succeeded.
  const missed = !!(sy && !sy.skipped && sy.status !== 'operational');
  const lastOk = Date.parse((missed && sy.data && sy.data.lastSuccess) || '');
  const worked = r => r.kind === 'dispatch-sync' && lastOk > Date.parse(r.at);
  const tries = k => hist.filter(r => r.kind === k && hours(r.at, now) < 24 && !worked(r)).length;
  const can = k => { if (tries(k) >= T.recoverMax){ held.push({ kind: k, why: 'automatic recovery tried ' + tries(k) + ' times in 24 h without success; stopped' }); return false; } return !last[k] || hours(last[k], now) >= T.recoverCooldownH; };
  if (sy && !sy.skipped && sy.status !== 'operational'){
    if (/^disabled/.test(sy.data.state || '') && can('enable-sync')) plan.push({ kind: 'enable-sync', what: 'Re-enabled the paused Roll intelligence sync schedule' });
    if (!running && can('dispatch-sync')) plan.push({ kind: 'dispatch-sync', what: 'Started a catch-up Roll intelligence sync run on main' });
  } else if (by.manifest && by.manifest.status === 'stale' && !by.manifest.skipped && !running && can('dispatch-sync')) plan.push({ kind: 'dispatch-sync', what: 'Started a sync on main for the new Bungie manifest' });
  for (const h of held){
    const c = by[{ 'enable-sync': 'actions-sync', 'dispatch-sync': sy && sy.status !== 'operational' ? 'actions-sync' : 'manifest' }[h.kind]];
    if (c && c.status !== 'operational'){ c.recovery.push('Not automatic: ' + h.why); if (/stopped/.test(h.why)) c.needsIssue = true; }
  }
  plan.held = held;
  return plan;
}

/* ===================== Discord ===================== */
const COLOR = { critical: 0xE5534B, error: 0xD98A3A, warning: 0xE0A23A, info: 0x5BA8E6, ok: 0x3FB37F };
const clip = (s, n) => { s = sanitize(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
function embedFor(n, runUrl){
  // the private channel gets the owner-only details; the incident itself, which is published, never holds them
  const resolved = n.kind === 'resolved', x = !resolved && n.check && n.check.priv ? Object.assign({}, n.incident, n.check.priv) : n.incident;
  const fields = [
    { name: 'Severity', value: resolved ? 'Resolved' : x.severity[0].toUpperCase() + x.severity.slice(1), inline: true },
    { name: 'Component', value: clip(x.component, 100), inline: true },
    { name: 'Status', value: resolved ? 'Operational' : clip(x.label + (x.origin === 'external' ? ' (outside service)' : x.origin === 'config' ? ' (configuration)' : ''), 100), inline: true },
    { name: 'Error summary', value: clip(x.summary || 'None', 1000) },
    { name: x.certain ? 'Cause' : 'Probable cause (uncertain)', value: clip(x.cause || 'Unknown', 1000) },
    { name: 'Automated recovery', value: clip((x.recovery || []).map(r => '• ' + r.what).join('\n') || 'None attempted', 1000) },
    { name: 'Recommended action', value: clip(resolved ? (x.alarm ? 'None. The check passed and you acknowledged it.' : 'None. Recovered on its own.') : x.action || 'None', 1000) },
    ...(n.blind ? [{ name: 'Look before you acknowledge', value: clip('The message that says what exactly was found has not reached you. ' + (x.id === 'secret-scan' ? 'Run node tools/ops/secretscan.js in a checkout of main from ' + x.alarm.detectedAt.slice(0, 16) + ' UTC' : (SEALED.test(x.id) ? 'Run node tools/ops/secretscan.js in your checkout, and the live check' : 'Run the live check') + ' (runbook, Owner checks)') + (x.alarm.clearedAt ? '. It passes now, so the current state no longer shows it.' : ', or wait for the next run that performs the check.'), 1000) }] : []),
    ...(!resolved && x.alarm && !x.alarm.ackedAt ? [{ name: 'Close this alarm', value: clip('Only when it is dealt with: ' + ackHow(x.alarm) + '. It closes when the check has passed as well.', 1000) }] : []),
    { name: 'Links', value: clip('[Run](' + runUrl + ') · [Runbook](' + DOC + ')' + (x.issue ? ' · [Issue #' + x.issue + '](https://github.com/' + REPO + '/issues/' + x.issue + ')' : ''), 1000) }
  ];
  const title = (resolved ? (x.alarm ? 'Closed: ' : 'Recovered: ') : n.kind === 'again' ? 'Again: ' : n.kind === 'cleared' ? 'Waiting for you: ' : n.kind === 'worse' ? 'Worse: ' : n.kind === 'reminder' ? 'Still open: ' : '') + x.component;
  return { title: clip(title, 250), color: resolved ? COLOR.ok : COLOR[x.severity] || COLOR.warning, fields,
    timestamp: resolved ? x.resolvedAt : x.lastSeen, footer: { text: 'D2 Command Center · #d2-system-health · first seen ' + (x.firstSeen || '').slice(0, 16).replace('T', ' ') + ' UTC' } };
}
// at most 10 embeds per message (Discord's limit) and 6000 characters in all
function discordHealth(items, runUrl){
  const msgs = []; let cur = [], size = 0;
  for (const n of items){
    const e = embedFor(n, runUrl), len = JSON.stringify(e).length;
    if (cur.length === 10 || size + len > 5500){ msgs.push(cur); cur = []; size = 0; }
    cur.push(e); size += len;
  }
  if (cur.length) msgs.push(cur);
  return msgs.map(embeds => ({ content: null, allowed_mentions: { parse: [] }, embeds }));
}
// #d2-command-center (formerly #d2-roll-check): newly discovered weapons and pick changes from the sync's changes.json, batched, once a day at most
function clanUpdate(changes, clan, now){
  clan = Object.assign({ lastAt: '', lastFresh: '', lastChange: '' }, clan || {});
  if (clan.lastAt && hours(clan.lastAt, now) < 20) return { post: null, clan };
  const fresh = ((changes && changes.fresh) || []).filter(f => !clan.lastFresh || f.at > clan.lastFresh);
  const chg = ((changes && changes.changes) || []).filter(c => !clan.lastChange || c.at > clan.lastChange);
  if (!fresh.length && chg.length < 5){ return { post: null, clan }; }
  const lines = fresh.slice(0, 12).map(f => '• **' + clip(f.n, 60) + '** (' + clip(f.t, 30) + ')' + (f.top ? ': ' + clip(f.top, 90) : ''));
  const embed = { title: fresh.length ? fresh.length + ' new weapon' + (fresh.length === 1 ? '' : 's') + ' in the god roll data' : 'God roll picks updated', color: 0xE2B74B,
    description: clip((lines.join('\n') || '') + (fresh.length > 12 ? '\n…and ' + (fresh.length - 12) + ' more' : '') + (chg.length ? '\n\n' + chg.length + ' weapon' + (chg.length === 1 ? '' : 's') + ' got new recommended rolls.' : '') + '\nEngine estimates are labelled and never a community pick.', 3900),
    url: SITE + 'index.html#lookup', timestamp: now, footer: { text: 'D2 Command Center · #d2-command-center' } };
  const next = Object.assign({}, clan, { lastAt: now, lastFresh: fresh.length ? fresh.map(f => f.at).sort().pop() : clan.lastFresh, lastChange: chg.length ? chg.map(c => c.at).sort().pop() : clan.lastChange });
  return { post: { content: null, allowed_mentions: { parse: [] }, embeds: [embed] }, clan: next };
}

/* ===================== weekly summary (after the Tuesday 17:00 UTC reset) ===================== */
function weekly(history, intel, ops, now){
  const since = new Date(Date.parse(now) - 7 * 864e5).toISOString();
  const runs = (history || []).filter(h => h.at >= since);
  const comp = {};
  for (const h of runs) for (const [id, s] of Object.entries(h.s || {})){ const x = comp[id] = comp[id] || { ok: 0, n: 0 }; x.n++; if (s === 'operational') x.ok++; }
  const worst = Object.entries(comp).map(([id, x]) => [id, Math.round(x.ok * 100 / x.n)]).filter(([, p]) => p < 100).sort((a, b) => a[1] - b[1]).slice(0, 6);
  const ih = ((intel && intel.history) || []).filter(h => h.at >= since);
  const fresh = ((intel && intel.changes && intel.changes.fresh) || []).filter(f => f.at >= since);
  const chg = ((intel && intel.changes && intel.changes.changes) || []).filter(c => c.at >= since);
  const resolved = ((ops && ops.resolved) || []).filter(r => r.resolvedAt >= since);
  const open = Object.values((ops && ops.incidents) || {});
  const health = { title: 'Weekly operations summary', color: open.some(x => SEV[x.severity] >= SEV.error) ? COLOR.error : COLOR.ok, timestamp: now,
    fields: [
      { name: 'Checks run', value: String(runs.length), inline: true },
      { name: 'Syncs', value: ih.length + ' (' + ih.filter(h => h.ok).length + ' ok, ' + ih.filter(h => h.published).length + ' published)', inline: true },
      { name: 'Open incidents', value: String(open.length), inline: true },
      { name: 'Availability below 100%', value: clip(worst.map(([id, p]) => id + ' ' + p + '%').join('\n') || 'None', 1000) },
      { name: 'Resolved this week', value: clip(resolved.slice(0, 8).map(r => '• ' + r.component + ': ' + r.summary).join('\n') || 'None', 1000) },
      { name: 'Needs you', value: clip(open.filter(x => SEV[x.severity] >= SEV.warning).map(x => '• ' + x.component + ': ' + x.action).join('\n') || 'Nothing', 1000) }
    ], footer: { text: 'D2 Command Center · #d2-system-health' } };
  const clan = (fresh.length || chg.length) ? { title: 'This week in god rolls', color: 0xE2B74B, timestamp: now, url: SITE + 'index.html#lookup',
    description: clip((fresh.length ? fresh.length + ' new weapon' + (fresh.length === 1 ? '' : 's') + ': ' + fresh.slice(0, 15).map(f => f.n).join(', ') + (fresh.length > 15 ? '…' : '') + '\n' : '') +
      (chg.length ? chg.length + ' weapon' + (chg.length === 1 ? '' : 's') + ' with new recommended rolls.' : 'No pick changes.'), 3900), footer: { text: 'D2 Command Center · #d2-command-center' } } : null;
  return { health: { content: null, allowed_mentions: { parse: [] }, embeds: [health] }, clan: clan ? { content: null, allowed_mentions: { parse: [] }, embeds: [clan] } : null };
}

/* ===================== Destiny 2 change classification (Phase 4) ===================== */
function classifyChanges(intel){
  const out = { supported: [], validation: [], review: [] };
  if (!intel) return out;
  const st = intel.state || {}, ch = intel.changes || {}, rv = intel.review || {};
  for (const f of (ch.fresh || []).slice(0, 50)){
    const item = { what: 'New weapon: ' + f.n, at: f.at };
    if (f.st === 'curated') out.supported.push(Object.assign(item, { why: 'Curator picks validated against its perk pool' }));
    else out.validation.push(Object.assign(item, { why: 'No curator picks yet: engine estimate only, labelled, never a verdict' }));
  }
  for (const c of (ch.changes || []).slice(0, 50)){
    if (/needs review|description changed/i.test(c.why || '')) out.review.push({ what: 'Changed: ' + c.n, at: c.at, why: c.why });
    else if (/Engine or mechanics version/i.test(c.why || '')) out.validation.push({ what: 'Re-scored: ' + c.n, at: c.at, why: c.why });
    else out.supported.push({ what: 'Picks updated: ' + c.n, at: c.at, why: c.why });
  }
  for (const r of rv.open || []) out[r.tagged ? 'review' : 'validation'].push({ what: (r.kind === 'frame' ? 'Frame' : 'Perk') + ' text changed: ' + r.n, at: r.at, why: r.why, weapons: r.weapons });
  for (const n of (rv.notes || []).filter(n => n.status === 'to review').slice(0, 5)) out.review.push({ what: 'Bungie article: ' + n.title, at: n.seen, why: 'Patch notes are read by a person; nothing changes scores on its own', link: n.link });
  for (const [id, s] of Object.entries(st.sources || {})) if (s.status === 'rejected') out.review.push({ what: 'Source format: ' + (s.name || id), at: s.lastAttempt, why: sanitize(s.note || '', 160) });
  for (const k of Object.keys(out)) out[k] = out[k].map(x => Object.assign({}, x, { what: sanitize(x.what, 120), why: sanitize(x.why || '', 240) }));
  return out;
}

/* ===================== maintenance report and Claude Code prompt (Phase 8) ===================== */
const FILES = {
  'bungie-api': ['core.js (bungie, bungieAction)', 'tools/intel/sync.js (fetchRetry, syncManifest)'],
  'bungie-auth': ['core.js (autoRenew, exchangeCode)', 'index.html (handleOAuthRedirect)'],
  manifest: ['tools/intel/sync.js (syncManifest, buildIndex)', '.github/workflows/roll-intelligence-sync.yml'],
  freshness: ['tools/intel/sync.js', '.github/workflows/roll-intelligence-sync.yml'],
  'actions-sync': ['.github/workflows/roll-intelligence-sync.yml', 'worker/keepalive-worker.js (scheduled keepalive)', '.github/workflows/ops-monitor.yml'],
  regression: ['tests/', '.github/workflows/tests.yml'],
  site: ['docs/operations-runbook.md (Website)', 'tools/deploy/verify-production-access.js', 'worker/app/src/app.js'],
  'owner-check': ['docs/operations-runbook.md (Owner checks)'],
  published: ['core.js (loadIntel)', '.github/workflows/roll-intelligence-sync.yml'],
  dataset: ['tools/intel/sync.js (validateSnapshot)', 'core.js (loadIntel)'],
  frontend: ['tools/ops/smoke.py', 'the page named in the summary'],
  config: ['.github/workflows/ops-monitor.yml'],
  'secret-scan': ['docs/operations-runbook.md (Owner checks)'],
  'unit-suites': ['tests/'],
  sandbox: ['rollengine.js (MECH, MECH_VERSION)', 'tools/intel/sync.js (sandbox)'],
  client: ['perkpanel.js (settle, confirmAfterThrottle)', 'applyplan.js (execute)', 'stream.js (rollForget)', 'core.js (opsNote)', 'docs/apply-god-perks.md (Known issues)']
};
const TESTS = { client: 'tests/apply_tests.js, tests/e2e_apply.py, tests/e2e_ops.py', sandbox: 'tests/engine_tests.js, tests/intel_tests.js', dataset: 'tests/intel_tests.js', frontend: 'python tests/run_all.py', regression: 'python tests/run_all.py -j 4' };
function report(x, ctx){
  ctx = ctx || {};
  const id = (x.id || '').split(':')[0];
  const files = FILES[id] || FILES[x.id] || ['docs/operations.md'];
  const lines = [
    '## ' + x.component + ': ' + x.label,
    '',
    '- **What failed:** ' + sanitize(x.summary, 400),
    '- **What changed:** ' + sanitize(ctx.changed || (x.category === 'data-source' ? 'Upstream data or availability (see the summary)' : 'Unknown: compare with the last healthy run'), 300),
    '- **Started:** ' + (x.firstSeen || '') + ' (seen ' + (x.count || 1) + ' time' + (x.count === 1 ? '' : 's') + ', last ' + (x.lastSeen || '') + ')',
    '- **Severity:** ' + x.severity + ', origin ' + x.origin + (x.origin === 'external' ? ' (outside service, not an app bug)' : ''),
    '- **Affected files or components:** ' + files.join(', '),
    '- **' + (x.certain ? 'Cause' : 'Probable cause (uncertain)') + ':** ' + sanitize(x.cause, 400),
    '- **Expected vs actual:** expected Operational, actual ' + x.label,
    '- **Recovery attempts:** ' + ((x.recovery || []).map(r => r.what + ' (' + r.at + ')').join('; ') || 'none'),
    '- **Potential impact:** ' + sanitize(ctx.impact || impactOf(x), 300),
    '- **Recommended remediation:** ' + sanitize(x.action, 400),
    '- **Relevant tests:** ' + (TESTS[id] || 'python tests/run_all.py -j 4'),
    '- **Upstream:** ' + sanitize(ctx.upstream || (x.origin === 'external' ? 'Bungie / GitHub / source host status pages' : 'n/a'), 200)
  ];
  return lines.join('\n');
}
function impactOf(x){
  if (x.category === 'data-source') return 'Recommendations may be older than usual; the last good data stays live and cleanup suggestions stay conservative.';
  if (x.category === 'automation') return 'Data updates and alerts may be late; the site keeps working.';
  if (x.category === 'security') return 'Possible exposure or broken configuration; fix before the next deploy.';
  if (x.category === 'scoring-engine') return 'Affected weapons are kept out of cleanup suggestions until a person checks the change.';
  if (x.id === 'client') return 'A perk change may look applied while the game shows something else; players should check in game.';
  return 'See the summary.';
}
function claudePrompt(x, ctx){
  return sanitize([
    'Investigate and fix a D2 Command Center (repository d2-roll-check) operations incident. Repository: https://github.com/' + REPO + ' (local checkout: godroll-checker).',
    'Read CLAUDE.md, docs/progress.md, docs/operations.md and docs/operations-runbook.md first. Work on a new branch from the latest origin/main in an isolated worktree; do not push to main, merge, deploy, change secrets or perform live inventory writes.',
    '',
    report(x, ctx),
    '',
    'Steps: reproduce with fixtures (tests/), find the root cause in the files above, make the smallest safe fix, add or extend a test, run the relevant tests and python tests/run_all.py -j 4, then update docs/progress.md with the result.',
    'Keep every existing safeguard: account isolation, Apply god perks opt in and review, bounded waits, last good data on failure, no automatic code merges.',
    'No secrets, tokens, membership ids or inventory payloads are included here; do not add any to commits, issues or logs.'
  ].join('\n'), 8000);
}

/* ===================== GitHub issue bodies (Phase 9) ===================== */
const ISSUE_LABELS = { automation: '0E8A16', maintenance: 'FBCA04', 'upstream-change': '5319E7', 'data-source': '1D76DB', 'scoring-engine': 'B60205', regression: 'D93F0B', security: 'B60205', 'needs-review': 'C2E0C6' };
const marker = id => '<!-- ops:fp=' + String(id).replace(/[^A-Za-z0-9:_-]/g, '') + ' -->';
function issueFor(x, runUrl){
  const labels = [...new Set(['automation', 'maintenance', ...(x.labels || [])])].filter(l => ISSUE_LABELS[l]);
  return { title: sanitize('Ops: ' + x.component + ' ' + x.label.toLowerCase(), 120), labels,
    body: sanitize(marker(x.id) + '\nOpened by the operations monitor because this has lasted ' + (x.count || 1) + ' checks. It is closed automatically once the check is healthy again.\n\n' + report(x) +
      '\n\nRun: ' + runUrl + '\n\n<details><summary>Claude Code troubleshooting prompt</summary>\n\n```\n' + claudePrompt(x) + '\n```\n</details>\n\nNothing here is merged or deployed automatically.', 60000) };
}

/* ===================== the public status file the dashboard reads ===================== */
// what the public file says about an alarm: state and times, never the marks
const alarmDoc = a => ({ state: alarmState(a), id: a.id, times: a.no, detectedAt: a.detectedAt, ackedAt: a.ackedAt, clearedAt: a.clearedAt, log: a.log || [] });
// what the public files say: one line for all security checks, and alarms without the name of their check
function publicChecks(checks){
  const S = checks.filter(c => isSecurity(c.id)); if (!S.length) return checks;
  const w = S.reduce((a, b) => STATUS[b.status] > STATUS[a.status] ? b : a), seen = S.map(c => c.skipped ? c.checkedAt : 'now').find(Boolean) || '';
  const one = Object.assign({}, w, { id: 'security', name: 'Security checks', category: 'security', origin: 'config', skipped: seen !== 'now', checkedAt: seen === 'now' ? '' : seen, cause: '', action: '', priv: undefined,
    summary: w.status === 'operational' ? 'Nothing open' : w.status === 'maintenance' ? OPEN_ALARM : /acknowledge/.test(w.summary) ? w.summary : 'A security check is not complete' });
  return checks.flatMap(c => c === S[0] ? [one] : S.includes(c) ? [] : [c]);
}
const publicIncident = x => !isSecurity(x.id) ? x : Object.assign({}, x, { id: 'security' + (x.alarm ? '-' + x.alarm.id : ''), component: 'Security checks', category: 'security', origin: 'config', certain: true, cause: 'Not shown here', recovery: [], labels: ['security'],
  summary: x.alarm ? x.summary : 'A security check is not complete', action: x.alarm ? x.action : 'Owner: docs/operations-runbook.md, Owner checks' });
function statusDoc(result, life, ops, extra){
  extra = extra || {};
  life = Object.assign({}, life, { incidents: Object.fromEntries(Object.entries(life.incidents).map(([k, x]) => [k, publicIncident(x)])), resolved: life.resolved.map(publicIncident) });
  const maint = Object.values(life.incidents).filter(x => x.status === 'maintenance' || SEV[x.severity] >= SEV.error)
    .map(x => ({ id: x.id, problem: x.summary, affected: x.component, severity: x.severity, detected: x.firstSeen, recovery: x.recovery.length, action: x.action, issue: x.issue || 0, report: report(x), prompt: claudePrompt(x) }));
  return {
    schema: 1, ops: VERSION, at: result.at, mode: extra.mode || 'health', overall: result.overall, label: result.label,
    versions: extra.versions || {}, sync: extra.sync || {}, next: extra.next || {},
    components: publicChecks(result.checks).map(c => ({ id: c.id, name: c.name, status: c.status, label: c.label, origin: c.origin, summary: sanitize(c.summary, 300), category: c.category, checkedAt: c.skipped ? (c.checkedAt || '') : result.at })),
    incidents: Object.values(life.incidents).map(x => ({ id: x.id, component: x.component, status: x.status, label: x.label, severity: x.severity, origin: x.origin, summary: x.summary, cause: x.cause, certain: x.certain, action: x.action, firstSeen: x.firstSeen, lastSeen: x.lastSeen, count: x.count, issue: x.issue || 0 })),
    resolved: life.resolved.slice(0, 20).map(x => Object.assign({ id: x.id, component: x.component, summary: x.summary, firstSeen: x.firstSeen, resolvedAt: x.resolvedAt }, x.alarm ? { alarm: alarmDoc(x.alarm) } : {})),
    maintenance: maint,
    recovery: ((ops && ops.recovery) || []).slice(0, 20),
    changes: extra.changes || { supported: [], validation: [], review: [] },
    client: extra.client || null
  };
}

const api = { VERSION, SITE, REPO, STATUS, LABEL, SEV, T, KEEP, sanitize, sanitizeClient, evaluate, carry, overall, severityOf, lifecycle, alarmState, recoveryPlan, discordHealth, embedFor, clanUpdate, weekly, classifyChanges, report, claudePrompt, issueFor, marker, ISSUE_LABELS, statusDoc, publicChecks, publicIncident, isSecurity, SECURITY, hours };
if (typeof module === 'object' && module.exports) module.exports = api;
