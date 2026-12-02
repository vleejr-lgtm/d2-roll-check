// The admin dashboard's page, script and styles. Served by the worker only, after the admin gate (admin.js): they are
// never part of the website's files. The script is a real function, sent as its own source, so it is syntax checked
// with the rest of the worker; it must not use anything outside itself.
//
// `client.toString()` ships exactly the function's bundled body text, so anything a build step injects *inside*
// that body ships too, with no way to patch it from inside the body itself: Wrangler's own esbuild keeps function
// names through bundling by default, which rewrites every named helper in here into a call to a `__name` function
// it defines once, outside `client`, elsewhere in the bundle — a reference `client.toString()` can never carry
// with it (confirmed against the real staging dry-run bundle, 05I staging acceptance: the extracted script threw
// `__name is not defined` in the browser). Tried and found unreliable: providing a local `__name` from inside
// this body. Any source text in here that mentions that name at all (even just reading it, even as a property)
// makes esbuild's own collision avoidance rename something — its own helper, this function's declaration, or
// both — unpredictably from build to build, never landing on a name this body can rely on. The one fix that
// removes the hazard rather than chasing it: `keep_names = false` in `worker/app/wrangler.toml` (confirmed:
// the resulting bundle calls no such helper anywhere). Nothing in this codebase reads a function's `.name` at
// runtime for anything but display, so turning the preservation off costs nothing. Never remove that setting
// without re-checking this function against a real `wrangler deploy --dry-run` bundle first.
import { credStatus } from './credstatus.js';

export const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<meta name="robots" content="noindex, nofollow"><title>Command operations</title><link rel="stylesheet" href="/admin/app.css"></head><body>' +
  '<header><h1>Command operations</h1><p id="who" class="dim">Checking access</p><button type="button" id="reload">Reload</button></header>' +
  '<nav id="secnav" aria-label="Sections" hidden></nav>' +
  '<main id="main" aria-busy="true"><div class="skel" aria-hidden="true"><i></i><i></i><i></i><i></i></div><p class="dim">Loading</p></main>' +
  '<div id="noticeWrap" hidden><div id="notice" role="status" aria-live="polite"></div><button type="button" id="noticeX" aria-label="Dismiss message">&times;</button></div><script src="/admin/app.js"></script></body></html>';

function client(){
  'use strict';
  const RAW = 'https://raw.githubusercontent.com/vleejr-lgtm/d2-roll-check/', REPO = 'https://github.com/vleejr-lgtm/d2-roll-check';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const when = t => { if (!t) return 'never'; const d = new Date(t); if (isNaN(d)) return 'unknown'; const s = (Date.now() - d) / 1000;
    return '<span title="' + esc(d.toLocaleString()) + '">' + (s < 90 ? 'just now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago') + '</span>'; };
  const say = (m, bad) => { const n = $('notice'); n.textContent = m; n.className = bad ? 'bad' : ''; $('noticeWrap').hidden = !m; $('noticeWrap').className = bad ? 'bad' : ''; };
  const NA = '<span class="na">Unavailable</span>';
  const tag = (t, cls) => '<span class="tag ' + (cls || '') + '">' + esc(t) + '</span>';
  const tile = (k, v) => '<div class="tile"><span>' + esc(k) + '</span><b>' + v + '</b></div>';
  const table = (heads, rows) => '<div class="scroll"><table><tr>' + heads.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr>' + rows.map(r => '<tr>' + r.map((c, i) => '<td data-label="' + esc(heads[i] || '') + '">' + c + '</td>').join('') + '</tr>').join('') + '</table></div>';
  const list = items => items.length ? '<ul>' + items.map(i => '<li>' + i + '</li>').join('') + '</ul>' : '<p class="dim">Nothing.</p>';
  const section = (id, title, body, open) => '<details id="' + id + '"' + (open ? ' open' : '') + '><summary><h2>' + esc(title) + '</h2></summary><div class="body">' + body + '</div></details>';
  let csrf = '', data = null, reviews = {}, creds = [];

  /* Passkeys (webauthn.js): the step-up this page needs before any data. The browser makes the passkey; this script
     only converts between JSON and the browser's binary fields, no cryptography. Native JSON helpers when the browser
     has them. Enrollment codes are typed once, sent in a POST body and never kept (no URL, no storage). */
  const enc64 = buf => { let t = ''; for (const c of new Uint8Array(buf)) t += String.fromCharCode(c); return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const dec64 = v => Uint8Array.from(atob(String(v).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const ids = l => (l || []).map(x => Object.assign({}, x, { id: dec64(x.id) }));
  function toCreate(o){ return Object.assign({}, o, { challenge: dec64(o.challenge), user: Object.assign({}, o.user, { id: dec64(o.user.id) }), excludeCredentials: ids(o.excludeCredentials) }); }
  function toGet(o){ return Object.assign({}, o, { challenge: dec64(o.challenge), allowCredentials: ids(o.allowCredentials) }); }
  function toJSONOf(c, create){
    const r = c.response, out = { id: c.id, rawId: enc64(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {}, authenticatorAttachment: c.authenticatorAttachment || undefined };
    out.response = create ? { clientDataJSON: enc64(r.clientDataJSON), attestationObject: enc64(r.attestationObject), transports: r.getTransports ? r.getTransports() : [] }
      : { clientDataJSON: enc64(r.clientDataJSON), authenticatorData: enc64(r.authenticatorData), signature: enc64(r.signature), userHandle: r.userHandle ? enc64(r.userHandle) : undefined };
    return out;
  }
  async function ceremony(purpose, extra, after){
    const P = window.PublicKeyCredential;
    if (!P || !navigator.credentials) throw new Error('This browser does not support passkeys.');
    const o = (await api('/api/admin/wa/options', Object.assign({ purpose }, extra))).options;
    const create = purpose === 'register' || purpose === 'recover';
    const publicKey = create ? (P.parseCreationOptionsFromJSON ? P.parseCreationOptionsFromJSON(o) : toCreate(o)) : (P.parseRequestOptionsFromJSON ? P.parseRequestOptionsFromJSON(o) : toGet(o));
    const c = create ? await navigator.credentials.create({ publicKey }) : await navigator.credentials.get({ publicKey });
    if (!c) throw new Error('No passkey was used.');
    const response = typeof c.toJSON === 'function' ? c.toJSON() : toJSONOf(c, create);
    return api('/api/admin/wa/verify', Object.assign({ purpose, response }, after));
  }
  const HOW = '<p class="dim">Use a phone passkey (your browser shows a QR code to scan with the phone), a security key such as a YubiKey (with its PIN), or this computer\'s own passkey if it has one. Each passkey needs your PIN, fingerprint or face.</p>';
  const codeField = (id, label) => '<label class="field"><span>' + esc(label) + '</span><input id="' + id + '" type="password" autocomplete="off" spellcheck="false" autocapitalize="off"></label>';
  function gateHtml(st){
    if (!st.credentials) return '<section class="gate"><h2>Set up your first passkey</h2><p>The dashboard needs a passkey this app checks itself, in addition to Cloudflare Access. Setting one up needs the one-time enrollment code you set with <code>wrangler secret put ADMIN_WA_ENROLL_CODE</code>.</p>' + HOW +
      (st.enroll ? codeField('waCode', 'Enrollment code') + '<label class="field"><span>Name for this passkey</span><input id="waNick" maxlength="40" value="Phone passkey"></label><button type="button" id="waEnroll" class="primary">Create passkey</button>'
        : '<p class="warnline">No valid enrollment code is set for this account and address. Set one, then reload.</p>') + '</section>';
    return '<section class="gate"><h2>Verify with a passkey</h2><p>Signed in and past Cloudflare Access. One more step: a passkey you set up for this dashboard.</p>' + HOW +
      '<button type="button" id="waGo" class="primary">Verify with a passkey</button>' +
      '<details id="s-recover"><summary><h3>Lost every passkey?</h3></summary><div class="body"><p>Recovery removes <b>every</b> existing passkey for this dashboard and sets up a new one. It needs a recovery code you set with <code>wrangler secret put ADMIN_WA_ENROLL_CODE</code>.</p>' +
      (st.recover ? codeField('waRCode', 'Recovery code') + '<label class="field"><span>Type ' + esc('REVOKE ALL PASSKEYS') + ' to confirm</span><input id="waConfirm" autocomplete="off"></label><button type="button" id="waRecover">Recover</button>' : '<p class="dim">No valid recovery code is set.</p>') + '</div></details></section>';
  }
  const STATE = { synced: 'Synced passkey (backed up)', 'backup-eligible': 'Can sync, not backed up yet', 'device-bound': 'Device bound' };
  function passkeysHtml(st){
    return table(['Name', 'Kind', 'Added', 'Last used', ''], creds.map(c => [esc(c.nickname) + (c.current ? ' ' + tag('this session', 'good') : ''), esc(STATE[c.state] || c.state) + '<div class="dim">' + esc((c.transports || []).join(', ')) + '</div>', when(c.createdAt), when(c.lastUsedAt),
      '<button type="button" data-waremove="' + esc(c.id) + '"' + (creds.length < 2 ? ' disabled title="Keep at least one passkey"' : '') + '>Remove</button>'])) +
      (creds.length < 2 ? '<p class="warnline">Only one passkey. Add a second one (another phone, or a security key) so losing one does not lock you out.</p>' : '') +
      '<h3>Add a passkey</h3>' + (st.enroll ? codeField('waCode', 'Enrollment code') + '<label class="field"><span>Name</span><input id="waNick" maxlength="40" value="Security key"></label><button type="button" id="waEnroll">Add passkey</button>'
        : '<p class="dim">Needs a new one-time enrollment code (<code>wrangler secret put ADMIN_WA_ENROLL_CODE</code>), then reload.</p>') +
      '<h3>End every passkey session</h3><p class="dim">Every browser signed in to this dashboard must verify with a passkey again.</p><button type="button" id="waEnd">End passkey sessions</button>';
  }
  async function stepUpScreen(st){ $('who').textContent = 'Passkey needed'; $('main').innerHTML = gateHtml(st); say(''); }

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

  /* ---- 05J overview: what needs attention first (squint test), then the sections. Every number is read from the same
     data the sections below draw; a value that could not be read says Unavailable, never zero or healthy. ---- */
  const waitingCount = d => { const R = d.review; if (!R) return null;
    const ids = [...(R.open || []).map(openId), ...(R.notes || []).filter(n => n.status !== 'excluded' && n.status !== 'quarantined').map(noteId)];
    return ids.filter(id => reviews[id] !== 'acknowledged').length; };
  const ovTile = (id, k, v, sub, cls) => '<a class="ov ' + (cls || '') + '" href="#' + id + '" data-goto="' + id + '"><span>' + esc(k) + '</span><b>' + v + '</b><small>' + sub + '</small></a>';
  function overviewHtml(d){
    const S = d.ops, st = d.state, o = d.overview, n = waitingCount(d);
    const lateSync = st && st.lastSuccess ? (Date.now() - Date.parse(st.lastSuccess)) / 36e5 : null;
    const sec = o && o.events && o.events.week ? o.events.week.reduce((a, x) => a + (+x.n || 0), 0) : null;
    return '<div class="ovs">' +
      ovTile('s-review', 'Needs a person', n == null ? NA : n === 0 ? tag('Nothing waiting', 'good') : tag(n + ' waiting', 'warn'), n == null ? 'review list not readable' : 'patch notes and sandbox changes', n ? 'attn' : '') +
      ovTile('s-ops', 'Operations', S ? tag(S.label || S.overall, sev(S.overall)) : NA, S ? 'checked ' + when(S.at) + ' · ' + esc((S.incidents || []).length) + ' incidents' : 'no status published', S && sev(S.overall) === 'bad' ? 'attn' : '') +
      ovTile('s-sync', 'Roll data sync', lateSync == null ? NA : lateSync > 72 ? tag('Stale', 'bad') : lateSync > 18 ? tag('Late', 'warn') : tag('On schedule', 'good'), st && st.lastSuccess ? 'last good ' + when(st.lastSuccess) : 'state not readable', lateSync > 18 ? 'attn' : '') +
      ovTile('s-server', 'App server', o ? esc(o.sessions.n) + ' <span class="dim">sign-ins</span>' : NA, o ? 'live changes ' + esc(o.config.writes) : 'not readable', '') +
      ovTile('s-security', 'Security events', sec == null ? NA : esc(sec), sec == null ? 'not readable' : 'in the last 7 days', '') +
      ovTile('s-passkeys', 'Passkeys', creds.length < 2 ? tag(creds.length + ' registered', 'warn') : tag(creds.length + ' registered', 'good'), creds.length < 2 ? 'add a second one' : 'this session verified', creds.length < 2 ? 'attn' : '') +
      ovTile('s-creds', 'Credentials and renewals', tag('Not tracked', ''), 'no private metadata store yet', '') + '</div>';
  }
  const SECTIONS = [['s-review', 'Needs a person'], ['s-ops', 'Operations'], ['s-sync', 'Sync'], ['s-server', 'App server'], ['s-security', 'Security'], ['s-creds', 'Credentials'], ['s-passkeys', 'Passkeys'], ['s-engine', 'Roll engine'], ['s-browser', 'This browser']];
  const navHtml = () => SECTIONS.map(([id, t]) => '<a href="#' + id + '" data-goto="' + id + '">' + esc(t) + '</a>').join('');
  function sourcesHtml(d){
    const S = d.ops, st = d.state, now = '<span title="' + esc(new Date().toLocaleString()) + '">read just now</span>';
    return table(['Section', 'Authoritative source', 'Freshness'], [
      ['Operations, versions, incidents', 'Published snapshot (GitHub branch ops-data)', S ? 'checked ' + when(S.at) : NA],
      ['Application build', 'Reported by the monitor from the live site; not this Worker\'s own version', S ? 'checked ' + when(S.at) : NA],
      ['Roll data sync', 'Published snapshot (GitHub branch intel-data)', st && st.lastSuccess ? 'last good ' + when(st.lastSuccess) : NA],
      ['App server counts, security events, passkeys', 'This Worker\'s database, read now', now],
      ['Worker CPU, requests, D1 rows and storage, quota, error logs', 'Not connected: no monitoring credential is provisioned here, and none is requested', NA + ' <a href="https://dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare dashboard</a>'],
      ['Browser request timings', 'This browser only', now]]);
  }
  // credentials: the categories to track, shown honestly as not tracked until the owner approves a private store (see docs/05j-credential-lifecycle-proposal.md)
  const CRED = [['Bungie API key and OAuth client', 'https://www.bungie.net/en/Application'], ['Cloudflare deploy and API tokens', 'https://dash.cloudflare.com/profile/api-tokens'], ['GitHub tokens', 'https://github.com/settings/tokens'],
    ['Discord webhook integrations', 'https://discord.com/developers/applications'], ['Token encryption key versions', ''], ['Hash key rotation review', ''], ['Domain registration', '']];
  function credsHtml(){
    return '<p class="warnline">Not tracked yet. Expiry dates and renewal history need a private metadata store that has not been approved or built. Until then no date is shown, so nothing here can look healthy by accident.</p>' +
      table(['Credential', 'Status', 'Expires or review due', 'Provider page'], CRED.map(([n, u]) => { const r = credStatus(null, Date.now());
        return [esc(n), tag(r.label, r.cls), NA, u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">Open</a>' : '<span class="dim">Not applicable</span>']; })) +
      '<p class="dim">Only metadata will ever be tracked (label, environment, provider, purpose, last rotation, verified expiry or review date). Secret values, webhook URLs and codes are never stored or shown. Bands once dates exist: more than 30 days normal, 15 to 30 approaching, 7 to 14 action required, 1 to 6 critical, under a day due soon, expired at the expiry instant.</p>';
  }
  function draw(){
    const open = new Set([...document.querySelectorAll('details[open]')].map(x => x.id)), first = !document.querySelector('details');
    const want = (id, def) => first ? def : open.has(id);
    const d = data;
    $('main').innerHTML = overviewHtml(d) + [section('s-review', 'Needs a person', reviewHtml(d), want('s-review', true)), section('s-ops', 'Operations', opsHtml(d), want('s-ops', true)),
      section('s-sync', 'Sync health and sources', syncHtml(d), want('s-sync', false)), section('s-server', 'App server', serverHtml(d), want('s-server', false)),
      section('s-security', 'Security events', securityHtml(d), want('s-security', false)), section('s-creds', 'Credentials and renewals', credsHtml(), want('s-creds', false)),
      section('s-passkeys', 'Passkeys', passkeysHtml(d.wa || {}), want('s-passkeys', false)), section('s-engine', 'Roll engine intelligence', engineHtml(d), want('s-engine', false)),
      section('s-browser', 'This browser', browserHtml(), want('s-browser', false))].join('') + '<h2 class="srch">Sources and freshness</h2>' + sourcesHtml(d);
    $('secnav').innerHTML = navHtml(); $('secnav').hidden = false; $('main').removeAttribute('aria-busy');
  }
  async function load(){
    say('Loading');
    const s = await fetch('/api/session', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json());
    if (!s.signedIn) throw new Error('Sign in on the app first.');
    csrf = s.csrf;
    const st = await api('/api/admin/wa/status');
    if (!st.stepUp) return stepUpScreen(st);
    const [overview, events, rv, cl] = await Promise.all([api('/api/admin/overview'), api('/api/admin/events'), api('/api/admin/review'), api('/api/admin/wa/credentials')]);
    creds = cl.credentials;
    reviews = Object.fromEntries(rv.reviews.map(x => [x.item_id, x.state]));
    const until = overview.secondFactor && overview.secondFactor.until;
    $('who').textContent = 'Signed in as the owner. Checked by Cloudflare Access and a passkey verified by this app' + (until ? ' (until ' + new Date(until).toLocaleTimeString() + ')' : '') + '. Data read ' + new Date().toLocaleTimeString() + '.';
    data = { overview, events, wa: st }; draw();
    const [state, history, changes, review, latest, ops] = await Promise.all([pub('intel-data/intel/state.json'), pub('intel-data/intel/history.json'), pub('intel-data/intel/changes.json'), pub('intel-data/intel/review.json'), pub('intel-data/intel/latest.json'), pub('ops-data/ops/status.json')]);
    const doc = latest && /^v\/[0-9]{8}-[0-9]{4}-[0-9a-f]{6}\/intel\.json$/.test(latest.file || '') ? await pub('intel-data/intel/' + latest.file) : null;
    data = { overview, events, state, history, changes, review, latest, doc, ops, wa: st }; draw(); say('');
  }
  const WHY = { signin_required: 'Sign in on the app, then open this page again.', not_admin: 'This account is not the owner.', fresh_signin_required: 'Sign in again on the app (needed within the last 15 minutes).',
    access_unavailable: 'Cloudflare Access is not configured for this dashboard.', access_required: 'Cloudflare Access did not vouch for this request. Open the page again through Access.',
    webauthn_enroll_required: 'No passkey is set up yet.', code_required: 'Type the code.', code_invalid: 'That code is not valid here: wrong, expired, already used, or for another account or address.',
    challenge_invalid: 'That passkey request expired or was already used. Try again.', verification_failed: 'The passkey could not be verified.', credential_unknown: 'That passkey is not registered for this dashboard.',
    credential_changed: 'That passkey changed while it was being checked. Try again.', stale_authorization: 'Something changed while this was being checked (passkey sessions ended, a recovery, or the sign-in expired). Nothing was changed. Try again.', counter_not_increased: 'That passkey looks copied (its use counter went back). Not accepted.',
    attestation_not_none: 'This browser sent an attestation this app does not accept.', cross_origin: 'A passkey request from inside another page is not accepted.', bad_client_data: 'The passkey answer was not for this site.',
    last_credential: 'Keep at least one passkey.', confirmation_required: 'Type the confirmation exactly.', too_many_credentials: 'Too many passkeys. Remove one first.', rate_limited: 'Too many tries. Wait a minute.',
    NotAllowedError: 'The passkey prompt was closed or timed out.', InvalidStateError: 'That passkey is already set up here.' };
  const failed = e => {
    if (e && e.message === 'webauthn_required'){ api('/api/admin/wa/status').then(stepUpScreen).catch(failed); return; }
    const why = WHY[e && (e.message in WHY ? e.message : e.name)] || (e && e.message) || 'Something went wrong.';
    $('who').textContent = 'No access'; $('main').innerHTML = '<p>' + esc(why) + '</p><p><button type="button" id="reload2">Try again</button></p>'; say(why, true); };
  const soft = e => { const why = WHY[e && (e.message in WHY ? e.message : e.name)] || (e && e.message) || 'Something went wrong.'; say(why, true); };
  const take = id => { const n = $(id); const v = n ? n.value : ''; if (n) n.value = ''; return v; };
  document.addEventListener('click', async e => {
    const g = e.target.closest('[data-goto]'); if (g){ const t = $(g.dataset.goto); if (t){ e.preventDefault(); t.open = true; t.scrollIntoView({ block: 'start' }); const sm = t.querySelector('summary'); if (sm) sm.focus({ preventScroll: true }); } return; }
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'noticeX'){ say(''); return; }
    if (b.id === 'reload' || b.id === 'reload2'){ load().catch(failed); return; }
    if (b.id === 'waGo'){ b.disabled = true; try { await ceremony('authenticate'); await load(); } catch (x){ b.disabled = false; soft(x); } return; }
    if (b.id === 'waEnroll'){ const code = take('waCode'), nickname = ($('waNick') || {}).value || 'Passkey'; b.disabled = true;
      try { const r = await ceremony('register', { code }, { nickname }); say('Passkey added (' + (STATE[r.state] || r.state) + ').'); await load(); } catch (x){ b.disabled = false; soft(x); } return; }
    if (b.id === 'waRecover'){ const code = take('waRCode'), confirm = take('waConfirm'); b.disabled = true;
      try { await ceremony('recover', { code, confirm }, { confirm, nickname: 'Recovered passkey' }); say('Recovered: every earlier passkey was removed.'); await load(); } catch (x){ b.disabled = false; soft(x); } return; }
    if (b.dataset.waremove){ const c = creds.find(x => x.id === b.dataset.waremove); if (!c || !window.confirm('Remove the passkey "' + c.nickname + '"? Confirm with a passkey next.')) return; b.disabled = true;
      try { await ceremony('remove', { cred: c.id }); say('Passkey removed.'); await load(); } catch (x){ b.disabled = false; soft(x); } return; }
    if (b.id === 'waEnd'){ if (!window.confirm('End every passkey session, this one too?')) return;
      try { await api('/api/admin/wa/revoke-stepups', {}); await load(); } catch (x){ soft(x); } return; }
    if (b.dataset.copy){ const [what, i] = b.dataset.copy.split(':'); const m = ((data.ops || {}).maintenance || [])[+i] || {}; try { await navigator.clipboard.writeText(m[what] || ''); say('Copied'); } catch { say('Copy was blocked by the browser.', true); } return; }
    if (b.dataset.ack){
      const id = b.closest('[data-id]').dataset.id, state = b.dataset.ack; b.disabled = true;
      try { await api('/api/admin/review', { id, state }); reviews[id] = state; draw(); say(state === 'acknowledged' ? 'Marked as handled' : 'Reopened'); }
      catch (x){ b.disabled = false; failed(x); }
    }
  });
  load().catch(failed);
}
export const script = 'var credStatus = ' + credStatus.toString() + ';\n(' + client.toString() + ')();';

export const style = `:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0A0B0D;color:#ECEFF3;font:14px/1.55 Inter,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums}
header{display:flex;flex-wrap:wrap;align-items:baseline;gap:12px;padding:16px 20px;border-bottom:1px solid rgba(255,255,255,.07)}
h1{margin:0;font-size:18px} h2{display:inline;margin:0;font-size:15px} h3{margin:16px 0 6px;font-size:13.5px} p{margin:6px 0}
header p{flex:1 1 320px;min-width:0}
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
.gate{max-width:640px;padding:12px 0} .gate h2{display:block;margin:8px 0}
.field{display:block;margin:10px 0} .field span{display:block;color:#9AA4B2;font-size:12px;margin-bottom:4px}
input{height:32px;width:100%;max-width:420px;padding:0 10px;border-radius:6px;border:1px solid rgba(255,255,255,.2);background:#121418;color:inherit;font:inherit}
input:focus-visible{outline:2px solid #E2B74B;outline-offset:2px}
button.primary{background:#E2B74B;color:#0A0B0D;border-color:#E2B74B;font-weight:600}
#noticeWrap{position:fixed;right:12px;bottom:12px;max-width:min(440px,calc(100vw - 24px));display:flex;align-items:flex-start;gap:4px;background:#171A1F;border:1px solid rgba(255,255,255,.2);border-radius:8px;box-shadow:0 12px 32px rgba(0,0,0,.45);z-index:20}
#noticeWrap[hidden]{display:none} #noticeWrap.bad{border-color:rgba(229,83,75,.6)}
#notice{flex:1;min-width:0;padding:8px 4px 8px 12px;overflow-wrap:anywhere;font-size:13px} #notice.bad{color:#FCA5A5}
#noticeX{flex:none;width:32px;height:32px;margin:2px;padding:0;border:0;font-size:18px;line-height:1;color:#9AA4B2}
#secnav{position:sticky;top:0;z-index:10;display:flex;gap:4px;overflow-x:auto;padding:6px 20px;background:#0A0B0D;border-bottom:1px solid rgba(255,255,255,.07);scrollbar-width:thin}
#secnav[hidden]{display:none} #secnav a{flex:none;display:inline-flex;align-items:center;min-height:32px;padding:0 12px;border-radius:6px;color:#9AA4B2;text-decoration:none;font-size:13px;white-space:nowrap}
#secnav a:hover{background:#1E2228;color:#ECEFF3}
.ovs{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin:12px 0 8px}
a.ov{display:flex;flex-direction:column;gap:4px;padding:12px;background:#121418;border:1px solid rgba(255,255,255,.07);border-radius:8px;color:inherit;text-decoration:none;min-width:0;overflow-wrap:anywhere}
a.ov:hover{border-color:rgba(255,255,255,.2)} a.ov.attn{border-color:rgba(224,162,58,.55)}
a.ov>span{color:#9AA4B2;font-size:12.5px} a.ov>b{font-size:15px;font-weight:650} a.ov>small{color:#9AA4B2;font-size:12.5px}
a.ov:focus-visible,#secnav a:focus-visible{outline:2px solid #E2B74B;outline-offset:2px}
.srch{margin:28px 0 8px;font-size:15px}
summary{min-height:32px;display:flex;align-items:center}
.skel i{display:block;height:64px;margin:8px 0;border-radius:8px;background:#121418}
@media (prefers-reduced-motion:no-preference){.skel i{animation:sk 1.4s ease-in-out infinite}@keyframes sk{50%{opacity:.5}}}
@media (max-width:640px){header,main{padding-left:12px;padding-right:12px} #secnav{padding:6px 12px} .item{flex-direction:column}
 .scroll table,.scroll tbody,.scroll tr,.scroll td{display:block;width:100%} .scroll tr:first-child{display:none}
 .scroll tr{padding:8px 0;border-bottom:1px solid rgba(255,255,255,.07)} .scroll td{border:0;padding:2px 0;display:flex;gap:12px;overflow-wrap:anywhere}
 .scroll td::before{content:attr(data-label);flex:0 0 38%;color:#9AA4B2;font-size:12.5px} .scroll td:empty{display:none}
 .ovs{grid-template-columns:repeat(2,minmax(0,1fr))} header p{flex-basis:100%;order:3;font-size:12.5px}}
@media (pointer:coarse){button{height:44px} #secnav a,summary{min-height:44px} #noticeX{width:44px;height:44px}}
`;
