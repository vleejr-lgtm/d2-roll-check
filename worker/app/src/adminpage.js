// The admin dashboard's page, script and styles. Served by the worker only, after the admin gate (admin.js): they are
// never part of the website's files. The script is a real function, sent as its own source, so it is syntax checked
// with the rest of the worker; it must not use anything outside itself.
export const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<meta name="robots" content="noindex, nofollow"><title>Command operations</title><link rel="stylesheet" href="/admin/app.css"></head><body>' +
  '<header><h1>Command operations</h1><p id="who" class="dim">Checking access</p><button type="button" id="reload">Reload</button></header>' +
  '<main id="main"><p class="dim">Loading</p></main><div id="notice" role="status" aria-live="polite"></div><script src="/admin/app.js"></script></body></html>';

function client(){
  'use strict';
  const RAW = 'https://raw.githubusercontent.com/vleejr-lgtm/d2-roll-check/', REPO = 'https://github.com/vleejr-lgtm/d2-roll-check';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const when = t => { if (!t) return 'never'; const d = new Date(t); if (isNaN(d)) return 'unknown'; const s = (Date.now() - d) / 1000;
    return '<span title="' + esc(d.toLocaleString()) + '">' + (s < 90 ? 'just now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago') + '</span>'; };
  const say = (m, bad) => { const n = $('notice'); n.textContent = m; n.className = bad ? 'bad' : ''; };
  const NA = '<span class="na">Unavailable</span>';
  const tag = (t, cls) => '<span class="tag ' + (cls || '') + '">' + esc(t) + '</span>';
  const tile = (k, v) => '<div class="tile"><span>' + esc(k) + '</span><b>' + v + '</b></div>';
  const table = (heads, rows) => '<div class="scroll"><table><tr>' + heads.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr>' + rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</table></div>';
  const list = items => items.length ? '<ul>' + items.map(i => '<li>' + i + '</li>').join('') + '</ul>' : '<p class="dim">Nothing.</p>';
  const section = (id, title, body, open) => '<details id="' + id + '"' + (open ? ' open' : '') + '><summary><h2>' + esc(title) + '</h2></summary><div class="body">' + body + '</div></details>';
  let csrf = '', data = null, reviews = {};

  async function api(path, body){
    const r = await fetch(path, { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: Object.assign({ 'X-D2RC-CSRF': csrf }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok){ const e = new Error(j.error || 'HTTP ' + r.status); e.status = r.status; throw e; }
    return j;
  }
  const pub = async path => { try { const r = await fetch(RAW + path, { cache: 'no-cache', credentials: 'omit' }); return r.ok ? await r.json() : null; } catch { return null; } };

  // one word per source: Healthy, Updating, Stale, Failed, Permission required, Disabled
  function health(S, id, x){ const L = x.license || {};
    if (x.authorization === 'permission-required' || L.ok === false) return ['Permission required', 'warn'];
    if (!x.enabled || x.status === 'skipped') return ['Disabled', ''];
    if ((S.stale || []).includes(id) || x.usingLastGood) return ['Stale', 'warn'];
    if (x.status === 'failed' || x.status === 'rejected') return ['Failed', 'bad'];
    if (x.lastAttempt && x.lastSuccess && Date.parse(x.lastAttempt) > Date.parse(x.lastSuccess) && Date.now() - Date.parse(x.lastAttempt) < 9e5) return ['Updating', 'warn'];
    return ['Healthy', 'good']; }
  function syncHtml(d){
    const S = d.state, H = Array.isArray(d.history) ? d.history : [];
    if (!S) return '<p>' + NA + ': the published sync state could not be read.</p>';
    const src = Object.entries(S.sources || {}), late = S.lastSuccess ? (Date.now() - Date.parse(S.lastSuccess)) / 36e5 : 999;
    const warn = [];
    if (late > 72) warn.push('No good sync for ' + Math.round(late / 24) + ' days. GitHub pauses scheduled workflows after 60 days without repository activity: open the workflow and enable it.');
    else if (late > 18) warn.push('The last good sync is more than 18 hours old. GitHub sometimes starts scheduled runs late; the data stays usable meanwhile.');
    if (S.pin) warn.push('Pinned to snapshot ' + S.pin + ' after a rollback. Run the workflow with unpin to publish new data again.');
    if ((S.stale || []).length) warn.push('Stale sources (no good sync for 3 days): ' + S.stale.join(', ') + '.');
    return warn.map(w => '<p class="warnline">' + esc(w) + '</p>').join('') +
      '<div class="tiles">' + tile('Last good sync', when(S.lastSuccess)) + tile('Data version', d.latest ? '<code>' + esc(d.latest.version) + '</code>' : NA) + tile('Manifest', d.doc && d.doc.manifest ? '<code>' + esc(String(d.doc.manifest).split('-')[0]) + '</code>' : NA) + tile('Pinned', S.pin ? esc(S.pin) : 'no') + tile('Schedule', 'every ' + esc(S.everyHours || 6) + ' hours') + '</div>' +
      table(['Source', 'Status', 'Last good', 'Last try', 'Version', 'Lines', 'Trust', 'Activities', 'Licence', 'Note'], src.map(([id, x]) => { const [h, cls] = health(S, id, x), L = x.license || {}; return [
        esc(x.name || id) + '<div class="dim">' + esc(x.type || '') + (x.curator ? ' · ' + esc(x.curator) : '') + '</div>', tag(h, cls) + ' <span class="dim">' + esc(x.status || '') + (x.usingLastGood ? ' (last good copy)' : '') + '</span>', when(x.lastSuccess), when(x.lastAttempt),
        '<code>' + esc(String(x.version || '').slice(0, 12)) + '</code>', esc(x.lines || ''), esc(x.trust == null ? '' : x.trust), esc((x.activities || []).join(', ')), (L.ok ? 'ok' : '<b>needs permission</b>') + '<div class="dim">' + esc(L.name || '') + '</div>',
        esc(x.note || '') + ((x.errors || []).length ? '<div class="dim">' + x.errors.slice(0, 3).map(e => esc(typeof e === 'string' ? e : [e.at, e.error || e.note].filter(Boolean).join(' '))).join('<br>') + '</div>' : '')]; })) +
      '<h3>Recent syncs</h3>' + (H.length ? table(['When', 'Result', 'Published', 'Picks', 'New', 'Changed', 'Note'], H.slice(0, 20).map(x => [when(x.at), tag(x.ok ? 'ok' : 'failed', x.ok ? 'good' : 'bad'), x.published ? 'yes' : 'no', esc(x.recs), esc(x.newWeapons), esc(x.changed), esc(x.note || '')])) : '<p class="dim">No run recorded.</p>') +
      '<p><a href="' + REPO + '/actions/workflows/roll-intelligence-sync.yml" target="_blank" rel="noopener">Start a sync on GitHub</a> <span class="dim">(write access to the repository; there is no start button here)</span></p>';
  }
  function engineHtml(d){
    const C = d.changes || {}, doc = d.doc;
    const prov = doc ? Object.values(doc.w || {}).filter(e => e.st === 'provisional') : [];
    return '<div class="tiles">' + tile('Engine', doc && doc.engine ? esc(doc.engine.v) : NA) + tile('Mechanics', doc && doc.engine ? esc(doc.engine.mech) : NA) + tile('Rules', doc && doc.engine ? esc(doc.engine.rules) : NA) +
      tile('Weapons', doc && doc.counts ? esc(doc.counts.weapons) : NA) + tile('Validated picks', doc && doc.counts ? esc(doc.counts.recs) : NA) + tile('Engine estimates', doc && doc.counts ? esc(doc.counts.provisional) : NA) + '</div>' +
      '<div class="cols"><div><h3>New weapons</h3>' + (d.changes ? list((C.fresh || []).slice(0, 25).map(f => '<b>' + esc(f.n) + '</b> <span class="dim">' + esc(f.t) + ' · ' + when(f.at) + '</span><div>' + esc(f.st === 'curated' ? 'Curator pick' : f.st === 'provisional' ? 'Engine estimate' : 'No picks yet') + (f.top ? ': ' + esc(f.top) : '') + '</div>')) : NA) + '</div>' +
      '<div><h3>Updated picks</h3>' + (d.changes ? list((C.changes || []).slice(0, 25).map(x => '<b>' + esc(x.n) + '</b> <span class="dim">' + when(x.at) + '</span><div>' + esc(x.after || 'no pick') + '</div><div class="dim">' + esc(x.why) + (x.before ? '. Before: ' + esc(x.before) : '') + '</div>')) : NA) + '</div>' +
      '<div><h3>Engine estimates ' + tag('not community picks', 'warn') + '</h3>' + (doc ? list(prov.slice(0, 25).map(e => { const p = (e.prov && (e.prov.p.pve || e.prov.p.pvp)) || []; return '<b>' + esc(e.n) + '</b> <span class="dim">' + esc(e.t) + '</span><div>' + (p[0] ? esc(p[0].an) + ' + ' + esc(p[0].bn) : '') + '</div>'; })) + (prov.length > 25 ? '<p class="dim">' + (prov.length - 25) + ' more.</p>' : '') : NA) + '</div></div>';
  }
  const noteId = n => 'news:' + String(n.id).replace(/[^A-Za-z0-9._:/-]/g, '_').slice(0, 190);
  const openId = x => 'sandbox:' + String(x.h).replace(/[^A-Za-z0-9._:/-]/g, '_') + ':' + String(x.mech || '').replace(/[^A-Za-z0-9._-]/g, '_');
  function reviewHtml(d){
    const R = d.review;
    if (!R) return '<p>' + NA + ': the published review list could not be read.</p>';
    const notes = (R.notes || []).filter(n => n.status !== 'excluded' && n.status !== 'quarantined'), aside = (R.notes || []).filter(n => n.status === 'excluded' || n.status === 'quarantined');
    const row = (id, html) => { const done = reviews[id] === 'acknowledged'; return '<div class="item' + (done ? ' done' : '') + '" data-id="' + esc(id) + '"><div>' + html + '</div><button type="button" data-ack="' + (done ? 'open' : 'acknowledged') + '">' + (done ? 'Reopen' : 'Mark handled') + '</button></div>'; };
    const waiting = [...(R.open || []).map(x => [openId(x), '<b>' + esc(x.n) + '</b> <span class="dim">' + esc(x.kind) + ' · ' + esc(x.weapons) + ' weapons · ' + when(x.at) + '</span><div class="dim">' + esc(x.why) + '</div>']),
      ...notes.map(n => [noteId(n), 'Patch notes: ' + (/^https:\/\/(www\.)?bungie\.net\//.test(n.link || '') ? '<a href="' + esc(n.link) + '" target="_blank" rel="noopener">' + esc(n.title) + '</a>' : esc(n.title)) + ' <span class="dim">' + when(n.at || n.seen) + '</span>'])];
    const todo = waiting.filter(([id]) => reviews[id] !== 'acknowledged'), done = waiting.filter(([id]) => reviews[id] === 'acknowledged');
    return '<p class="dim">Marking an item handled records it here. It never changes scores: update the mechanics tags in the code for that.</p><h3>Waiting (' + todo.length + ')</h3>' + (todo.map(([id, h]) => row(id, h)).join('') || '<p class="dim">Nothing waiting.</p>') +
      (done.length ? '<h3>Handled (' + done.length + ')</h3>' + done.map(([id, h]) => row(id, h)).join('') : '') +
      (aside.length ? '<h3>Set aside by the watcher (' + aside.length + ')</h3>' + table(['Article', 'Status', 'Reason'], aside.slice(0, 60).map(n => [esc(n.title), tag(n.status), esc(n.reason || '')])) : '');
  }
  const sev = x => ['critical', 'error', 'maintenance', 'unavailable'].includes(x) ? 'bad' : x === 'operational' ? 'good' : 'warn';
  const issue = n => +n ? ' · <a href="' + REPO + '/issues/' + (+n) + '" target="_blank" rel="noopener">issue #' + (+n) + '</a>' : '';
  const ORIGIN = { external: 'Outside service', config: 'Configuration', upstream: 'Bungie change' };
  function opsHtml(d){
    const S = d.ops;
    if (!S) return '<p>' + NA + ': the monitor has published no status.</p>';
    const V = S.versions || {}, Y = S.sync || {}, N = S.next || {}, G = S.regression || {}, M = S.maintenance || [];
    const late = S.at && Date.now() - Date.parse(S.at) > 9 * 36e5;
    const rest = (S.incidents || []).filter(x => !M.some(m => m.id === x.id)), C = S.changes || {}, A = S.actions || {}, NT = (S.notifications || {}).recent || [];
    const regression = G.suites ? (Object.values(G.suites).every(Boolean) ? tag('Passing', 'good') : tag('Failing', 'bad')) : G.pageTests ? esc(G.pageTests.conclusion || '?') : 'Daily';
    const runs = [...(((A.sync || {}).last) || []).map(r => ['Roll intelligence sync', r]), ...(A.pages || []).map(r => ['Deploy site', r])];
    return (late ? '<p class="warnline">The last health check is more than 9 hours old. GitHub may have skipped scheduled runs.</p>' : '') +
      '<div class="tiles">' + tile('Overall', tag(S.label || S.overall, sev(S.overall))) + tile('Checked', when(S.at)) + tile('Application build', '<code>' + esc(V.app || '?') + '</code>') + tile('Main', '<code>' + esc(V.main || '?') + '</code>') +
      tile('Roll engine', esc(V.engine || '?') + ' <span class="dim">rules ' + esc(V.rules || '?') + '</span>') + tile('Mechanics', '<code>' + esc(V.mechanics || '?') + '</code>') + tile('Bungie manifest', '<code>' + esc(String(V.manifest || '?').split('-')[0]) + '</code>' + (V.bungieManifest && V.bungieManifest !== V.manifest ? ' <span class="dim">Bungie has a newer one</span>' : '')) +
      tile('Last good sync', when(Y.lastSuccess)) + tile('Next sync', N.sync && !isNaN(Date.parse(N.sync)) ? esc(new Date(N.sync).toLocaleString()) : '?') + tile('Regression tests', regression) + tile('Incidents', esc((S.incidents || []).length)) + '</div>' +
      table(['Component', 'Status', 'Origin', 'Details'], (S.components || []).map(c => [esc(c.name), tag(c.label, sev(c.status)), c.status === 'operational' ? '' : esc(ORIGIN[c.origin] || 'This app'), esc(c.summary) + (c.checkedAt && c.checkedAt !== S.at ? ' <span class="dim">(checked ' + when(c.checkedAt) + ')</span>' : '')])) +
      '<h3>Maintenance queue</h3>' + list(M.map((m, i) => '<b>' + esc(m.affected) + '</b> ' + tag(m.severity, sev(m.severity)) + ' <span class="dim">detected ' + when(m.detected) + ' · recovery attempts: ' + esc(m.recovery) + issue(m.issue) + '</span><div>' + esc(m.problem) + '</div><div class="dim">Recommended: ' + esc(m.action) + '</div><button type="button" data-copy="prompt:' + i + '">Copy Claude Code prompt</button> <button type="button" data-copy="report:' + i + '">Copy report</button>')) +
      (rest.length ? '<h3>Active incidents</h3>' + list(rest.map(x => '<b>' + esc(x.component) + '</b> ' + tag(x.label, sev(x.status)) + ' <span class="dim">' + esc(x.severity) + ' · since ' + when(x.firstSeen) + ' · checks: ' + esc(x.count) + issue(x.issue) + '</span><div>' + esc(x.summary) + '</div><div class="dim">' + (x.certain ? 'Cause: ' : 'Probable cause (uncertain): ') + esc(x.cause) + '</div>')) : '') +
      '<div class="cols"><div><h3>Resolved incidents</h3>' + list((S.resolved || []).slice(0, 8).map(x => '<b>' + esc(x.component) + '</b> <span class="dim">resolved ' + when(x.resolvedAt) + '</span><div class="dim">' + esc(x.summary) + '</div>')) + '</div>' +
      '<div><h3>Automated recovery</h3>' + list((S.recovery || []).slice(0, 8).map(x => esc(x.what) + ' ' + tag(x.ok ? 'done' : 'failed', x.ok ? 'good' : 'bad') + ' <span class="dim">' + when(x.at) + '</span>')) + '</div>' +
      '<div><h3>Destiny 2 changes</h3>' + list([['review', 'Needs your review', 'bad'], ['validation', 'Needs validation', 'warn'], ['supported', 'Handled automatically', 'good']].map(([k, l, c]) => tag(l, c) + ' ' + (C[k] || []).length + '<div class="dim">' + (C[k] || []).slice(0, 4).map(x => esc(x.what)).join(' · ') + '</div>')) + '</div></div>' +
      (runs.length ? '<h3>GitHub Actions</h3>' + table(['Workflow', 'Started', 'Trigger', 'Result'], runs.map(([w, r]) => [esc(w), when(r.created), esc(r.event), tag(r.conclusion || r.status, r.conclusion === 'success' ? 'good' : r.conclusion ? 'bad' : 'warn')])) : '') +
      '<p class="dim">' + (NT.length ? 'Last alert ' + when(NT[0].at) + '.' : 'No alerts sent yet.') + ' <a href="' + REPO + '/actions/workflows/ops-monitor.yml" target="_blank" rel="noopener">Run diagnostics on GitHub</a></p>';
  }
  function serverHtml(d){
    const o = d.overview;
    if (!o) return '<p>' + NA + '</p>';
    const by = (rows, f) => rows.map(f).join(', ') || 'none';
    return '<div class="tiles">' + tile('Active sign-ins', esc(o.sessions.n)) + tile('Accounts signed in', esc(o.sessions.accounts)) + tile('Bungie grants', esc(by(o.grants, g => g.n + ' ' + g.status))) + tile('Live changes', esc(o.config.writes)) +
      tile('Retired ids', esc(o.retiredIds)) + tile('Deletion records kept', o.config.tombstoneDays ? o.config.tombstoneDays + ' days' : 'forever') + tile('Security events kept', o.config.auditDays ? o.config.auditDays + ' days' : 'forever') + '</div>' +
      table(['Synced records', 'Live or deleted', 'Count'], o.records.map(r => [esc(r.kind), r.deleted ? 'deleted' : 'live', esc(r.n)])) +
      '<h3>In-game change attempts</h3><p>' + esc(by(o.changes, c => c.n + ' ' + c.outcome)) + '</p>' +
      '<h3>Not connected</h3>' + list(o.unavailable.map(x => esc(x) + ': ' + NA));
  }
  function securityHtml(d){
    const o = d.overview, e = d.events;
    if (!o || !e) return '<p>' + NA + '</p>';
    return '<h3>Last 7 days</h3>' + table(['Event', 'Outcome', 'Count'], o.events.week.map(x => [esc(x.type), esc(x.outcome), esc(x.n)])) +
      '<h3>Recent</h3>' + table(['When', 'Event', 'Outcome', 'Account (keyed hash)'], e.events.map(x => [when(x.at), esc(x.type), esc(x.outcome), '<code>' + esc(x.actor) + '</code>'])) +
      '<p class="dim">No account ids, item ids, tokens or request contents are recorded.</p>';
  }
  function browserHtml(){
    let t = null; try { t = JSON.parse(localStorage.getItem('opsTelemetry') || 'null'); } catch { t = null; }
    if (!t || !t.days) return '<p class="dim">No Bungie requests recorded in this browser.</p>';
    const api = {}; for (const day of Object.values(t.days)) for (const [k, x] of Object.entries(day)){ const y = api[k] = api[k] || { n: 0, err: 0, thr: 0, ms: [] }; y.n += x.n || 0; y.err += x.err || 0; y.thr += x.thr || 0; y.ms.push(...(x.ms || [])); }
    const q = (a, p) => { if (!a.length) return NA; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] + ' ms'; };
    return '<p class="dim">Measured by this browser only (the last 7 days).</p>' + table(['Request', 'Calls', 'p50', 'p95', 'Throttled', 'Errors'], Object.entries(api).map(([k, x]) => ['<code>' + esc(k) + '</code>', x.n, q(x.ms, 0.5), q(x.ms, 0.95), x.thr, x.err]));
  }
  function draw(){
    const open = new Set([...document.querySelectorAll('details[open]')].map(x => x.id)), first = !document.querySelector('details');
    const want = (id, def) => first ? def : open.has(id);
    const d = data;
    $('main').innerHTML = [section('s-sync', 'Sync health and sources', syncHtml(d), want('s-sync', true)), section('s-review', 'Needs a person', reviewHtml(d), want('s-review', true)),
      section('s-engine', 'Roll engine intelligence', engineHtml(d), want('s-engine', false)), section('s-ops', 'Operations', opsHtml(d), want('s-ops', false)),
      section('s-server', 'App server', serverHtml(d), want('s-server', false)), section('s-security', 'Security events', securityHtml(d), want('s-security', false)),
      section('s-browser', 'This browser', browserHtml(), want('s-browser', false))].join('');
  }
  async function load(){
    say('Loading');
    const s = await fetch('/api/session', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json());
    if (!s.signedIn) throw new Error('Sign in on the app first.');
    csrf = s.csrf;
    const [overview, events, rv] = await Promise.all([api('/api/admin/overview'), api('/api/admin/events'), api('/api/admin/review')]);
    reviews = Object.fromEntries(rv.reviews.map(x => [x.item_id, x.state]));
    // checkpoint 5, section 22.5: say plainly which kind of MFA evidence this session actually has. "amr" is a
    // signed claim this app checked itself; "attested-audience" is Cloudflare's policy, confirmed read only, not
    // independent cryptographic proof for this specific login. Never word the second as the first.
    const ev = overview.mfaEvidence === 'attested-audience' ? 'Cloudflare policy (audience attested, not independently verified for this login)' : 'signed MFA claim (amr)';
    $('who').textContent = 'Signed in as the owner. MFA evidence: ' + ev + '. Data read ' + new Date().toLocaleTimeString() + '.';
    data = { overview, events }; draw();
    const [state, history, changes, review, latest, ops] = await Promise.all([pub('intel-data/intel/state.json'), pub('intel-data/intel/history.json'), pub('intel-data/intel/changes.json'), pub('intel-data/intel/review.json'), pub('intel-data/intel/latest.json'), pub('ops-data/ops/status.json')]);
    const doc = latest && /^v\/[0-9]{8}-[0-9]{4}-[0-9a-f]{6}\/intel\.json$/.test(latest.file || '') ? await pub('intel-data/intel/' + latest.file) : null;
    data = { overview, events, state, history, changes, review, latest, doc, ops }; draw(); say('');
  }
  const failed = e => { const why = { signin_required: 'Sign in on the app, then open this page again.', not_admin: 'This account is not the owner.', fresh_signin_required: 'Sign in again on the app (needed within the last 15 minutes).', mfa_unavailable: 'The second factor is not set up, so this dashboard stays closed.', mfa_required: 'The second factor could not be confirmed.' }[e.message] || e.message;
    $('who').textContent = 'No access'; $('main').innerHTML = '<p>' + esc(why) + '</p>'; say(why, true); };
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'reload'){ load().catch(failed); return; }
    if (b.dataset.copy){ const [what, i] = b.dataset.copy.split(':'); const m = ((data.ops || {}).maintenance || [])[+i] || {}; try { await navigator.clipboard.writeText(m[what] || ''); say('Copied'); } catch { say('Copy was blocked by the browser.', true); } return; }
    if (b.dataset.ack){
      const id = b.closest('[data-id]').dataset.id, state = b.dataset.ack; b.disabled = true;
      try { await api('/api/admin/review', { id, state }); reviews[id] = state; draw(); say(state === 'acknowledged' ? 'Marked as handled' : 'Reopened'); }
      catch (x){ b.disabled = false; failed(x); }
    }
  });
  load().catch(failed);
}
export const script = '(' + client.toString() + ')();';

export const style = `:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0A0B0D;color:#ECEFF3;font:14px/1.55 Inter,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums}
header{display:flex;flex-wrap:wrap;align-items:baseline;gap:12px;padding:16px 20px;border-bottom:1px solid rgba(255,255,255,.07)}
h1{margin:0;font-size:18px} h2{display:inline;margin:0;font-size:15px} h3{margin:16px 0 6px;font-size:13.5px} p{margin:6px 0}
header p{flex:1}
main{padding:12px 20px 40px;max-width:1800px}
details{border-bottom:1px solid rgba(255,255,255,.07);padding:10px 0}
summary{cursor:pointer;padding:4px 0}
.body{padding-top:8px;min-width:0}
.dim{color:#9AA4B2} .na{color:#9AA4B2;border:1px dashed rgba(255,255,255,.2);border-radius:4px;padding:0 6px;font-size:12px}
a{color:#9CC6EE}
button{height:32px;padding:0 12px;border-radius:6px;border:1px solid rgba(255,255,255,.2);background:transparent;color:inherit;font:inherit;cursor:pointer}
button:hover{background:#1E2228} button:focus-visible,summary:focus-visible,a:focus-visible{outline:2px solid #E2B74B;outline-offset:2px} button:disabled{opacity:.5}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin-bottom:12px}
.tile{background:#121418;border:1px solid rgba(255,255,255,.07);border-radius:8px;padding:10px 12px;overflow-wrap:anywhere}
.tile>span{display:block;color:#9AA4B2;font-size:12px} .tile b{font-size:15px}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:20px}
.scroll{overflow-x:auto;max-width:100%}
table{border-collapse:collapse;width:100%;font-size:13px} th,td{text-align:left;padding:6px 10px;border-bottom:1px solid rgba(255,255,255,.07);vertical-align:top} th{color:#9AA4B2;font-weight:600}
ul{margin:0;padding:0;list-style:none} li{padding:6px 0;border-bottom:1px solid rgba(255,255,255,.07);overflow-wrap:anywhere}
.tag{display:inline-block;border:1px solid rgba(255,255,255,.2);border-radius:4px;padding:0 6px;font-size:11px;font-weight:700} .tag.good{color:#3FB37F;border-color:currentColor} .tag.warn{color:#E0A23A;border-color:currentColor} .tag.bad{color:#E5534B;border-color:currentColor}
.item{display:flex;gap:12px;justify-content:space-between;align-items:flex-start;padding:8px 0;border-bottom:1px solid rgba(255,255,255,.07);overflow-wrap:anywhere} .item.done{opacity:.65}
.warnline{border-left:3px solid #E0A23A;padding:4px 10px;background:#121418}
#notice{position:fixed;right:16px;bottom:16px;max-width:calc(100vw - 32px)} #notice:not(:empty){background:#171A1F;border:1px solid rgba(255,255,255,.2);border-radius:6px;padding:8px 12px} #notice.bad{border-color:#E5534B}
@media (max-width:640px){header,main{padding-left:12px;padding-right:12px} .item{flex-direction:column}}
@media (pointer:coarse){button{height:40px}}
`;
