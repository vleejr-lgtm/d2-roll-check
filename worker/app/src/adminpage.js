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
  '<meta name="robots" content="noindex, nofollow"><title>Command operations</title><link rel="stylesheet" href="/admin/app.css"></head><body class="gate">' +
  '<a class="skip" href="#main">Skip to content</a>' +
  '<svg class="sprite" aria-hidden="true" focusable="false"><defs><linearGradient id="eg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE9A8"/><stop offset="1" stop-color="#C98F1E"/></linearGradient>' +
  '<symbol id="emblem" viewBox="0 0 64 64"><path fill="url(#eg)" fill-rule="evenodd" d="M2 8h16l14 26L46 8h16L40 54l-8 8-8-8ZM23 8h5l4 8 4-8h5L32 28Z"/></symbol></defs></svg>' +
  '<aside id="side" aria-label="Command Operations navigation"><div class="brand"><svg class="emb" aria-hidden="true" focusable="false"><use href="#emblem"/></svg><div><b>D2 Command Center</b><span>Admin operations</span></div></div><nav id="navlist" aria-label="Sections"></nav>' +
  '<a class="back" href="/"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>Return to app</a></aside>' +
  '<div id="scrim" hidden></div>' +
  '<div id="col"><header id="top"><button type="button" id="burger" aria-expanded="false" aria-controls="side" aria-label="Open navigation">Menu</button>' +
  '<span id="envBadge" class="env-badge" role="status" hidden>STAGING</span><div class="grow"></div>' +
  '<details id="acct" class="acct"><summary><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6Z"/><path d="m9 12 2 2 4-4"/></svg><span>Admin</span>' +
  '<svg class="chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></summary>' +
  '<div class="acct-menu"><p id="who" class="dim">Checking access</p><p><span id="env"></span></p><p><span id="pk" class="dim"></span></p>' +
  '<div class="acct-act"><button type="button" id="endSession" hidden title="Every browser signed in to this console must verify with a passkey again">End session</button><button type="button" id="reload">Reload</button><a class="signout" href="/index.html#settings">Sign out on the player site</a></div></div></details></header>' +
  '<main id="main" tabindex="-1" aria-busy="true"><div class="skel" aria-hidden="true"><i></i><i></i><i></i><i></i></div><p class="dim">Loading</p></main></div>' +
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
  let csrf = '', data = null, reviews = Object.create(null), creds = [];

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
  async function stepUpScreen(st){ if (document.body) document.body.classList.add('gate'); $('who').textContent = 'Passkey needed'; $('main').innerHTML = gateHtml(st); $('main').removeAttribute('aria-busy'); say('');
    // Issue #164: load() returns here before draw() ever runs (no passkey step-up yet -- this IS the
    // enrollment, verification and recovery screen), so draw()'s own badge logic never reaches these pages.
    // st.environment is the same trusted env.ENVIRONMENT value, read through the one step-up exempt route
    // that can reach this screen at all.
    applyEnvBadge(st.environment === 'staging', 'Command operations'); }

  /* L1 (05J): when Cloudflare Access wants a new sign in it answers a request with a redirect to another origin, which this page can
     never follow. redirect 'manual' turns that into an opaque answer instead of "Failed to fetch"; this server never redirects an
     /api/admin request, so it can only be Access. That, a failed connection and the sign in refusals all lead to one screen. */
  const LOST = ['access_lost', 'access_required', 'signin_required', 'fresh_signin_required'];
  let ended = 0;
  async function api(path, body){
    let r;
    try { r = await fetch(path, { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'manual', headers: Object.assign({ 'X-D2RC-CSRF': csrf }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined }); }
    catch (x){ throw new Error('access_lost'); }
    if (r.type === 'opaqueredirect') throw new Error('access_lost');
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
    else if (late > SYNC_STALE_H) warn.push('No good sync for more than a day (every 6 hours is expected). The data stays usable meanwhile.');
    else if (late > SYNC_LATE_H) warn.push('The last good sync is more than ' + SYNC_LATE_H + ' hours old; every 6 hours is expected. GitHub sometimes starts scheduled runs late, and the data stays usable meanwhile.');
    if (S.pin) warn.push('Pinned to snapshot ' + S.pin + ' after a rollback. Run the workflow with unpin to publish new data again.');
    if ((S.stale || []).length) warn.push('Stale sources (no good sync for 3 days): ' + S.stale.join(', ') + '.');
    return warn.map(w => '<p class="warnline">' + esc(w) + '</p>').join('') +
      '<div class="tiles">' + tile('Last good sync', when(S.lastSuccess)) + tile('Freshness', tag(fresh(S.lastSuccess ? late : null)[0], fresh(S.lastSuccess ? late : null)[1])) + tile('Schedule', 'every ' + esc(S.everyHours || 6) + ' hours') + tile('Data version', d.latest ? '<code>' + esc(d.latest.version) + '</code>' : NA) + tile('Manifest', d.doc && d.doc.manifest ? '<code>' + esc(String(d.doc.manifest).split('-')[0]) + '</code>' : NA) + tile('Pinned', S.pin ? esc(S.pin) : 'no') + '</div>' +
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
  /* Browser Diagnostics: the request timings, perk change results and in-game loadout slot results this browser recorded
     (core.js opsTelemetry: numbers and endpoint classes only, never a path, id, token or payload). Moved here from the player's
     Settings (05J): the console runs on the same origin, so it reads the same localStorage. Reading only; nothing is sent. */
  function browserHtml(){
    let t = null; try { t = JSON.parse(localStorage.getItem('opsTelemetry') || 'null'); } catch { t = null; }
    const notHere = '<p class="warnline">This is what this browser saw and timed, including the durations the app server reports for its own work. It is not a server log, and other devices are not included.</p>';
    if (!t || t.v !== 1) return notHere + '<p class="dim">Nothing recorded in this browser.</p>';
    const api = {}, days = Object.keys(t.days || {}).length;
    for (const day of Object.values(t.days || {})) for (const [k, x] of Object.entries(day)){ const y = api[k] = api[k] || { n: 0, err: 0, thr: 0, to: 0, rt: 0, ts: 0, unk: 0, net: 0, ms: [] }; for (const f of ['n', 'err', 'thr', 'to', 'rt', 'ts', 'unk', 'net']) y[f] += x[f] || 0; y.ms.push(...(x.ms || [])); }
    const q = (a, p) => { if (!a.length) return NA; const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(p * v.length))] + ' ms'; };
    const rows = Object.entries(api).sort((a, b) => b[1].n - a[1].n);
    const P = t.perks || {}, recent = (P.recent || []).slice(0, 8), watch = {};
    for (const r of P.recent || []) if (r.watch){ const w = watch[r.watch] = watch[r.watch] || { id: r.watch, runs: 0, throttled: 0, differs: 0, last: '' }; w.runs++; if (r.thr) w.throttled++; if (r.confirm === 'differs') w.differs++; if (r.at > w.last) w.last = r.at; }
    const tiles = list2 => '<div class="tiles">' + list2.map(([k, v]) => tile(k, esc(v || 0))).join('') + '</div>';
    const ki = watch['KI-03A-1'];
    return notHere + '<p class="dim">Measured by this browser only, over the last ' + Math.max(1, days) + ' day' + (days === 1 ? '' : 's') + '. Counts and timings only: no account ids, tokens or inventory.</p>' +
      gameDataHtml(t.data, tiles) +
      latencyHtml(t.lat) +
      '<h2 class="gh">Bungie answers</h2>' + (rows.length ? table(['Request', 'Calls', 'p50', 'p95', 'Throttled', 'Retries', 'Errors', 'Timeouts', 'Outcome unknown', 'No app answer'], rows.map(([k, x]) => ['<code>' + esc(k) + '</code>', x.n, q(x.ms, 0.5), q(x.ms, 0.95), x.thr ? tag(x.thr + ' throttled', 'warn') + (x.ts ? ' <span class="dim">' + x.ts + ' s asked</span>' : '') : '0', x.rt, x.err ? tag(x.err, 'bad') : '0', x.to ? tag(x.to, 'bad') : '0', x.unk ? tag(x.unk, 'warn') : '0', x.net ? tag(x.net, 'warn') : '0'])) : '<p class="dim">No Bungie requests recorded in this browser yet.</p>') +
      '<h2 class="gh">Perk change history (this browser)</h2><p class="dim">A record kept by this browser, not a server record. It does not show that anything changed in game. This server does not send perk or loadout changes.</p>' + tiles([['Runs', P.runs], ['Applied', P.applied], ['Failed', P.failed], ['Partial', P.partial], ['Unconfirmed', P.unverified], ['Read back mismatch', P.mismatch], ['Hit a rate limit', P.throttled], ['Rechecked, same', P.confirmed], ['Rechecked, differs', P.differs]]) +
      '<h2 class="gh">In-game loadout slot changes</h2>' + tiles([['Changes sent', P.loRuns], ['Verified', P.loVerified], ['Failed', P.loFailed], ['Partly done', P.loPartial], ['Unconfirmed', P.loUnconfirmed]]) +
      '<p class="dim">Known issue watch KI-03A-1 (Yeartide Apex, perk icons after a throttled change): ' + (ki ? esc(ki.runs) + ' run' + (ki.runs === 1 ? '' : 's') + ', ' + esc(ki.throttled) + ' throttled, ' + esc(ki.differs) + ' differed on recheck, last ' + when(ki.last) : 'no Yeartide Apex perk changes recorded') + '.</p>' +
      (recent.length ? '<h2 class="gh">Recent perk changes</h2>' + list(recent.map(r => '<b>' + esc(r.n || 'Perk change') + '</b> <span class="dim">' + when(r.at) + ' · ' + esc(r.via) + '</span> ' + tag(r.code, r.bad ? 'bad' : r.confirm === 'differs' ? 'warn' : 'good') + (r.thr ? ' ' + tag('rate limited x' + r.thr, 'warn') : '') + (r.confirm ? ' <span class="dim">recheck: ' + esc(r.confirm) + '</span>' : '') + (r.ver ? ' <span class="dim">confirmed by ' + esc(r.ver) + '</span>' : '') + (r.watch ? ' ' + tag(r.watch, '') : ''))) : '');
  }

  /* Phase 0: how long the steps of inventory operations took in this browser (core.js latWrap): numbers only. */
  function latencyHtml(lat){
    const s = {}, c = {};
    for (const day of Object.values(lat || {})){
      for (const [k, v] of Object.entries(day.s || {})) (s[k] = s[k] || []).push(...v);
      for (const [k, v] of Object.entries(day.c || {})) c[k] = (c[k] || 0) + v;
    }
    const head = '<h2 class="gh">Inventory operation timing (this browser)</h2>';
    const keys = Object.keys(s).sort(), counts = Object.keys(c).sort();
    if (!keys.length && !counts.length) return head + '<p class="dim">No item actions timed in this browser yet.</p>';
    const q = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
    const unit = k => /^verifyreads[.]|^server[.].*(d1n|d1sqln|readn|writen|tokenn)$/.test(k) ? '' : /cacheage|cachemax/.test(k) ? ' s' : ' ms';
    return head + '<p class="dim">Milliseconds unless it is a count. p95 is shown from 20 samples. Outcomes include refused and unknown ones.</p>' +
      table(['Measure', 'Samples', 'p50', 'p95'], keys.map(k => { const a = [...s[k]].sort((x, y) => x - y); return ['<code>' + esc(k) + '</code>', a.length, q(a, 0.5) + unit(k), a.length >= 20 ? q(a, 0.95) + unit(k) : NA]; })) +
      table(['Outcome or event', 'Count'], counts.filter(k => !/^(refused|unknown)[.]/.test(k)).map(k => ['<code>' + esc(k) + '</code>', c[k]])) +
      refusalsHtml(c, counts);
  }

  /* 05M Phase 2A: changes the app itself refused before anything was sent. Not errors from Bungie. */
  function refusalsHtml(c, counts){
    const part = (title, note, re, head) => { const rows = counts.filter(k => re.test(k));
      return '<h2 class="gh">' + title + ' (this browser)</h2><p class="dim">' + note + '</p>' + (rows.length ? table([head, 'Count'], rows.map(k => ['<code>' + esc(k) + '</code>', c[k]])) : '<p class="dim">None recorded in this browser.</p>'); };
    return part('Refused by the app, nothing sent', 'Not errors from Bungie. <code>read</code> is what Bungie answered to the item check, <code>cache</code> the cache word of that answer.', /^refused[.]/, 'Refusal') +
      part('Outcome not known', 'Not errors from Bungie: there is no confirmed answer. <code>bungie_unclear</code> Bungie’s answer was missing, unreadable or did not say what happened, <code>no_answer</code> no readable answer from the app server, <code>bad_answer</code> a success or refusal without a usable Bungie code; the rest did not say whether anything was sent. The item stays held until a read or your review settles it.', /^unknown[.]/, 'Answer');
  }

  /* 05K: what the shared game data did in this browser (core.js opsData): counts and times only. */
  function gameDataHtml(g, tiles){
    if (!g) return '<h2 class="gh">Game data (this browser)</h2><p class="dim">No definition downloads recorded in this browser.</p>';
    return '<h2 class="gh">Game data (this browser)</h2>' + tiles([['Plug data builds', g.builds], ['Tables downloaded', g.tables], ['Data chunks downloaded', g.chunks], ['Failures', g.failures]]) +
      '<p class="dim">' + (g.builtAt ? 'Last plug data build ' + when(g.builtAt) + ': ' + esc(g.plugs) + ' plugs in ' + esc(g.buildMs) + ' ms.' : 'No plug data built in this browser.') +
      (g.lastFailure ? ' Last failure ' + when(g.failedAt) + ': ' + esc(g.lastFailure) + '.' : '') + '</p>';
  }

  /* ---- 05J overview: what needs attention first (squint test), then the sections. Every number is read from the same
     data the sections below draw; a value that could not be read says Unavailable, never zero or healthy. ---- */
  const waitingCount = d => { const R = d.review; if (!R) return null;
    const ids = [...(R.open || []).map(openId), ...(R.notes || []).filter(n => n.status !== 'excluded' && n.status !== 'quarantined').map(noteId)];
    return ids.filter(id => reviews[id] !== 'acknowledged').length; };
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

  /* ================= 05J console: dedicated views and navigation =================
     Every view maps to data this page already reads (the Worker's own admin API, the published ops and intel snapshots, this
     browser). Nothing is invented: a metric with no data source says Unavailable / Not connected. No view adds an API route,
     a permission or a write; the only writes are the ones that already existed (mark handled, passkeys, end sessions). */
  const ALL_VIEWS = [
    ['Overview', [['home', 'Command Operations Home', 'Health, what needs you, upcoming expirations, recent events'], ['health', 'System Health', 'Components, versions and where each number comes from'], ['attention', 'Needs Attention', 'Everything waiting for the owner']]],
    ['Security', [['access', 'Authentication and Access', 'How this session was verified and how long it lasts'], ['passkeys', 'Passkey Management', 'Registered passkeys, adding, removing and ending sessions'], ['events', 'Security Events', 'Seven day summary of recorded security events'], ['credentials', 'Credential Lifecycle', 'Expirations and renewals of keys and tokens']]],
    ['Infrastructure', [['workers', 'Cloudflare Workers', 'This app server: write control, sign-ins and grants'], ['d1', 'D1 Database', 'Retention and what the database holds'], ['sync', 'Cloud Sync', 'Synced records and in-game change attempts'], ['quotas', 'Performance and Quotas', 'CPU, requests, storage and quota: what is and is not connected']]],
    ['Game Data', [['manifest', 'Manifest Health', 'Bungie manifest version and related checks'], ['hashes', 'Definition Lookup and Hash Diagnostics', 'Raw hashes and definitions for troubleshooting'], ['roll', 'Roll Intelligence', 'Engine versions, new weapons, updated picks, Destiny 2 changes'], ['sources', 'Source Health', 'Every roll data source and recent syncs']]],
    ['Operations', [['discord', 'Discord Integrations', 'Notification channels and recent alerts'], ['workflows', 'Scheduled Workflows', 'Schedules and recent GitHub Actions runs'], ['incidents', 'Incidents', 'Open and resolved incidents and automated recovery'], ['audit', 'Audit Logs', 'Recent recorded events, newest first'], ['browser', 'Browser Diagnostics', 'Request timings measured by this browser']]]
  ];
  /* one icon set: 24 px, 1.7 stroke, currentColor, authored here (no external assets, no inline style, nothing from Destiny) */
  const ICO = {
    home: '<path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-5h4v5"/>',
    health: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
    attention: '<path d="M12 4 3 20h18Z"/><path d="M12 10v4M12 17.5v.1"/>',
    access: '<path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6Z"/><path d="m9 12 2 2 4-4"/>',
    passkeys: '<circle cx="8" cy="12" r="3.5"/><path d="M11.5 12H21M17 12v3M20 12v2"/>',
    events: '<path d="M5 4h14v16H5Z"/><path d="M8 9h8M8 13h8M8 17h5"/>',
    credentials: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M3.5 10h17M7 15h4"/>',
    workers: '<path d="M7 17a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.6 1.3A3.4 3.4 0 0 1 17 17Z"/>',
    d1: '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"/>',
    sync: '<path d="M20 8A8 8 0 0 0 5.6 6.5L4 8"/><path d="M4 4v4h4"/><path d="M4 16a8 8 0 0 0 14.4 1.5L20 16"/><path d="M20 20v-4h-4"/>',
    quotas: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    manifest: '<path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4Z"/><path d="M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6Z"/>',
    hashes: '<path d="M9 4 7 20M17 4l-2 16M4 9h16M3 15h16"/>',
    roll: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    sources: '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v6c0 1.5 3.1 2.8 7 2.8M5 12v6c0 1.5 3.1 2.8 7 2.8"/><path d="m16 16 2 2 4-4"/>',
    discord: '<path d="M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4 3v-3H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><path d="M8 11h8M8 14h5"/>',
    workflows: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
    incidents: '<path d="M12 3 4 7v5c0 4.5 3.4 7.5 8 9 4.6-1.5 8-4.5 8-9V7Z"/><path d="M12 9v4M12 16.5v.1"/>',
    audit: '<path d="M7 3h8l4 4v14H7Z"/><path d="M15 3v4h4M10 12h6M10 16h6"/>',
    browser: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M7 7h.1M10 7h.1"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3M14 9l2 2"/>',
    server: '<rect x="4" y="3.5" width="16" height="7" rx="1.8"/><rect x="4" y="13.5" width="16" height="7" rx="1.8"/><path d="M8 7h.1M8 17h.1M12 7h5M12 17h5"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    refresh: '<path d="M20 8A8 8 0 0 0 5.6 6.5L4 8"/><path d="M4 4v4h4"/><path d="M4 16a8 8 0 0 0 14.4 1.5L20 16"/><path d="M20 20v-4h-4"/>',
    chev: '<path d="m9 5 7 7-7 7"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16 9.5"/>',
    users: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.2a3 3 0 0 1 0 5.6M18 14a5 5 0 0 1 2.5 5"/>',
    bars: '<path d="M5 20V11M11 20V5M17 20v-6M3 20h18"/>',
    cloud: '<path d="M7 17a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.6 1.3A3.4 3.4 0 0 1 17 17Z"/>'
  };
  const ico = id => '<svg class="ic" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (ICO[id] || ICO.events) + '</svg>';
  const FLAT = ALL_VIEWS.reduce((a, g) => a.concat(g[1]), []);
  // the address is only compared with the fixed view list; what is returned is the list's own constant, never text from the address
  const viewId = () => { const m = /^#\/([a-z0-9-]+)$/.exec(location.hash); const hit = m ? FLAT.find(v => v[0] === m[1]) : null; return hit ? hit[0] : 'home'; };
  // the declared environment (the Worker's ENVIRONMENT variable, via the overview) is authoritative; without it the label comes from the address and says so
  const envOf = d => { const decl = d && d.overview && d.overview.config && d.overview.config.environment;
    if (decl) return [decl === 'staging' ? 'Staging' : decl === 'production' ? 'Production' : 'Local development', decl === 'staging' ? 'warn' : decl === 'production' ? 'good' : ''];
    const h = location.hostname;
    return /staging/i.test(h) ? ['Staging (by address)', 'warn'] : /^(localhost|127\.|\[::1\])|\.localhost$/.test(h) ? ['Local development (by address)', ''] : /(^|[.-])prod(uction)?([.-]|$)/i.test(h) ? ['Production (by address)', 'good'] : ['Environment not declared', 'na']; };
  // Issue #164: the one place #envBadge and the title prefix are ever set, from whichever trusted signal the
  // caller has on hand (draw()'s own envOf(d), or stepUpScreen()'s st.environment, read before step-up through
  // the step-up exempt wa/status route) -- never a URL parameter, never a runtime toggle, and #envBadge is
  // never hidden behind the account menu's <details> the way the older #env tag is.
  const applyEnvBadge = (isStaging, titleSuffix) => {
    document.title = (isStaging ? 'STAGING — ' : '') + titleSuffix;
    const eb = $('envBadge'); if (eb) eb.hidden = !isStaging;
  };
  const lateHours = t => t ? (Date.now() - Date.parse(t)) / 36e5 : null;
  /* 05J: the monitor's snapshot can be hours or days old. The newer of the two sync records wins, with its source named; a next run
     in the past is overdue, never upcoming; anything read from an old snapshot says so. */
  const lastSync = (S, st) => { const a = S && S.sync && S.sync.lastSuccess, b = st && st.lastSuccess;
    if (a && (!b || Date.parse(a) >= Date.parse(b))) return { at: a, from: 'monitor snapshot' };
    return b ? { at: b, from: 'sync record' } : null; };
  const nextSync = S => { const t = S && S.next && S.next.sync, ms = t ? Date.parse(t) : NaN; return isNaN(ms) ? null : { ms, due: ms <= Date.now() }; };
  const oldSnapshot = S => !!(S && S.at && lateHours(S.at) > 9);
  const nextWords = S => { const n = nextSync(S); return !n ? null : n.due ? 'Sync overdue' : 'Next sync ' + new Date(n.ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  const snapNote = S => S && S.at ? '<p class="' + (oldSnapshot(S) ? 'warnline' : 'dim') + '">From the monitor snapshot taken ' + when(S.at) + (oldSnapshot(S) ? '. It is out of date: what follows may have changed since.' : '.') + '</p>' : '';
  // one freshness rule for the roll data (every 6 hours): up to 9 h on schedule, to 24 h behind schedule, beyond that out of date.
  // The same numbers as core.js syncFreshness and tools/ops/ops.js (tests/e2e_freshness.py keeps them equal). Source health is a separate question.
  const SYNC_LATE_H = 9, SYNC_STALE_H = 24;
  const fresh = h => h == null ? ['Not checked yet', 'warn'] : h <= SYNC_LATE_H ? ['Up to date', 'good'] : h <= SYNC_STALE_H ? ['Behind schedule', 'warn'] : ['Out of date', 'bad'];

  /* the owner's attention list: only items the data actually shows */
  function attention(d){
    const out = [], S = d.ops, st = d.state, n = waitingCount(d), w = d.writes;
    if (w && w.unresolved) out.push(['bad', esc(w.unresolved) + ' change' + (w.unresolved === 1 ? '' : 's') + ' in the game never finished: those accounts are paused', 'workers']);
    if (n) out.push(['warn', n + ' patch note or sandbox change' + (n === 1 ? '' : 's') + ' waiting for review', 'attention']);
    for (const m of (S && S.maintenance) || []) out.push(['bad', esc(m.affected) + ': ' + esc(m.problem), 'incidents']);
    for (const x of ((S && S.incidents) || []).filter(x => !((S.maintenance) || []).some(m => m.id === x.id))) out.push([sev(x.status), esc(x.component) + ': ' + esc(x.summary), 'incidents']);
    const ls = st && st.lastSuccess ? lateHours(st.lastSuccess) : null;
    if (ls != null && ls > SYNC_STALE_H) out.push(['bad', 'No good roll data sync for ' + (ls >= 48 ? Math.round(ls / 24) + ' days' : Math.round(ls) + ' hours') + ' (every 6 hours is expected)', 'sources']);
    else if (ls != null && ls > SYNC_LATE_H) out.push(['warn', 'The last good roll data sync is ' + Math.round(ls) + ' hours old (every 6 hours is expected)', 'sources']);
    if (S && S.at && lateHours(S.at) > 9) out.push(['warn', 'The last health check is ' + Math.round(lateHours(S.at)) + ' hours old', 'health']);
    if (creds.length < 2) out.push(['warn', 'Only ' + creds.length + ' passkey' + (creds.length === 1 ? '' : 's') + ' registered: add a second one', 'passkeys']);
    if (!S) out.push(['warn', 'The monitor has published no status', 'health']);
    return out;
  }
  const attnHtml = (items, max) => items.length ? '<ul class="attn">' + items.slice(0, max || 99).map(([s, t, v]) => '<li>' + tag(s === 'bad' ? 'Action' : s === 'warn' ? 'Check' : 'Info', s) + ' <a href="#/' + v + '">' + t + '</a></li>').join('') + '</ul>' : '<p class="okline">' + tag('Clear', 'good') + ' Nothing needs you right now.</p>';

  /* recent events: only what the sources report, newest first */
  function events(d){
    const S = d.ops || {}, ev = [];
    for (const x of S.recovery || []) ev.push([Date.parse(x.at), esc(x.what) + ' ' + tag(x.ok ? 'done' : 'failed', x.ok ? 'good' : 'bad')]);
    for (const x of S.resolved || []) ev.push([Date.parse(x.resolvedAt), 'Resolved: ' + esc(x.component)]);
    for (const x of Array.isArray(d.history) ? d.history : []) ev.push([Date.parse(x.at), 'Roll data sync ' + tag(x.ok ? 'ok' : 'failed', x.ok ? 'good' : 'bad')]);
    for (const x of ((d.events || {}).events) || []) ev.push([+x.at || Date.parse(x.at), 'Security: ' + esc(x.type) + ' ' + esc(x.outcome)]);
    for (const x of (S.notifications || {}).recent || []) ev.push([Date.parse(x.at), 'Alert sent']);
    return ev.filter(e => !isNaN(e[0])).sort((a, b) => b[0] - a[0]);
  }
  function recent(d, max){
    const rows = events(d).slice(0, max || 8);
    return rows.length ? '<ul class="recent">' + rows.map(([t, h]) => '<li>' + h + ' <span class="dim">' + when(t) + '</span></li>').join('') + '</ul>' : '<p class="dim">No events recorded in the data this console can read.</p>';
  }
  const cardStatus = (id, d) => { const S = d.ops, st = d.state, o = d.overview, n = waitingCount(d);
    const ls = st && st.lastSuccess ? lateHours(st.lastSuccess) : null;
    switch (id){
      case 'health': return S ? tag(S.label || S.overall, sev(S.overall)) : NA;
      case 'attention': { const a = attention(d).length; return a ? tag(a + ' item' + (a === 1 ? '' : 's'), 'warn') : tag('Clear', 'good'); }
      case 'access': return d.overview && d.overview.secondFactor ? tag('Verified', 'good') : NA;
      case 'passkeys': return tag(creds.length + ' registered', creds.length < 2 ? 'warn' : 'good');
      case 'events': return o && o.events ? esc(o.events.week.reduce((a, x) => a + (+x.n || 0), 0)) + ' <span class="dim">this week</span>' : NA;
      case 'credentials': return tag('Not tracked', '');
      case 'workers': return o ? esc(o.sessions.n) + ' <span class="dim">sign-ins</span>' : NA;
      case 'sync': return o ? esc(o.records.filter(r => !r.deleted).reduce((a, r) => a + r.n, 0)) + ' <span class="dim">live records</span>' : NA;
      case 'quotas': return tag('Not connected', '');
      case 'manifest': return S && S.versions && S.versions.manifest ? (S.versions.bungieManifest && S.versions.bungieManifest !== S.versions.manifest ? tag('Newer exists', 'warn') : oldSnapshot(S) ? tag('Old snapshot', 'warn') : tag('Current', 'good')) : NA;
      case 'hashes': return tag('Not connected', '');
      case 'roll': return d.doc && d.doc.counts ? esc(d.doc.counts.weapons) + ' <span class="dim">weapons</span>' : NA;
      case 'sources': { const f = fresh(ls); return ls == null ? NA : tag(f[0], f[1]); }
      case 'discord': { const t = S && (S.notifications || {}).recent; return t && t.length ? 'Last alert ' + when(t[0].at) : '<span class="dim">No alerts sent</span>'; }
      case 'workflows': return nextWords(S) ? esc(nextWords(S)) : NA;
      case 'incidents': return S ? ((S.incidents || []).length ? tag((S.incidents || []).length + ' open', 'warn') : tag('None open', 'good')) : NA;
      case 'audit': return o && o.events ? esc(o.events.kept) + ' <span class="dim">kept</span>' : NA;
      default: return ''; } };
  const cardsHtml = d => ALL_VIEWS.map(([g, items]) => '<h2 class="gh">' + esc(g) + '</h2><div class="sc-grid">' + items.filter(i => i[0] !== 'home').map(([id, t, b]) =>
    '<a class="sc" href="#/' + id + '" data-find="' + esc((t + ' ' + b + ' ' + g).toLowerCase()) + '"><span class="sc-ic">' + ico(id) + '</span><b>' + esc(t) + '</b><span class="sc-d">' + esc(b) + '</span><em>' + cardStatus(id, d) + '</em></a>').join('') + '</div>').join('');
  /* the eight primary cards on Home: the owner's eight categories in the approved mockup's card layout (4 x 2, coloured icon, two line
     description, chevron). Every card opens an existing view. A card shows no status of its own (the mockup has none): the status is
     in its accessible name, in the status rail and in the overview panel, each from real data or "Not tracked" / "Not available". */
  const PRIMARY = [['access', 'Access & Security', 'Authentication, passkeys and sessions', 'access', 'c-blue', 'passkeys'], ['discord', 'Alerts & Integrations', 'Notification channels and recent alerts', 'discord', 'c-cyan'],
    ['manifest', 'Game & Manifest Data', 'Manifest version, definitions and roll data', 'd1', 'c-violet'], ['sync', 'Cloud Sync', 'Synced records and in-game change attempts', 'sync', 'c-green'],
    ['credentials', 'Token & Credential Watch', 'Keys, expirations and renewal reminders', 'key', 'c-gold'], ['health', 'System Health', 'Components, versions and freshness', 'server', 'c-sky'],
    ['workers', 'Workers & Database', 'This app server, database and retention', 'cloud', 'c-orange'], ['audit', 'Reports & Audit Logs', 'Recorded events and security history', 'bars', 'c-gold']];
  /* Plain text for a card's accessible description, built straight from the data (no markup is produced and then stripped). */
  const cardStatusText = (id, d) => { const S = d.ops, st = d.state, o = d.overview, n = waitingCount(d), none = 'Unavailable';
    const ls = st && st.lastSuccess ? lateHours(st.lastSuccess) : null;
    const total = a => a.reduce((x, y) => x + (+y.n || 0), 0);
    switch (id){
      case 'health': return S ? String(S.label || S.overall) : none;
      case 'attention': { const a = attention(d).length; return a ? a + ' item' + (a === 1 ? '' : 's') : 'Clear'; }
      case 'access': return d.overview && d.overview.secondFactor ? 'Verified' : none;
      case 'passkeys': return creds.length + ' registered';
      case 'events': return o && o.events ? total(o.events.week) + ' this week' : none;
      case 'credentials': return 'Not tracked';
      case 'workers': return o ? o.sessions.n + ' sign-ins' : none;
      case 'sync': return o ? o.records.filter(r => !r.deleted).reduce((a, r) => a + r.n, 0) + ' live records' : none;
      case 'quotas': return 'Not connected';
      case 'manifest': return S && S.versions && S.versions.manifest ? (S.versions.bungieManifest && S.versions.bungieManifest !== S.versions.manifest ? 'Newer exists' : oldSnapshot(S) ? 'Old snapshot' : 'Current') : none;
      case 'hashes': return 'Not connected';
      case 'roll': return d.doc && d.doc.counts ? d.doc.counts.weapons + ' weapons' : none;
      case 'sources': return ls == null ? none : fresh(ls)[0];
      case 'discord': { const t = S && (S.notifications || {}).recent; return t && t.length ? 'Last alert ' + when(t[0].at) : 'No alerts sent'; }
      case 'workflows': return nextWords(S) || none;
      case 'incidents': return S ? ((S.incidents || []).length ? (S.incidents || []).length + ' open' : 'None open') : none;
      case 'audit': return o && o.events ? o.events.kept + ' kept' : none;
      default: return ''; } };
  const primaryHtml = d => '<div class="pc-grid">' + PRIMARY.map(([id, t, desc, ic, col, st]) => '<a class="pc ' + col + '" href="#/' + id + '" aria-label="' + esc(t + '. ' + desc + '. ' + cardStatusText(st || id, d)) + '">' +
    '<span class="pc-ic">' + ico(ic) + '</span><span class="pc-t"><b>' + esc(t) + '</b><small>' + esc(desc) + '</small></span><span class="pc-go">' + ico('chev') + '</span></a>').join('') + '</div>';
  const LINKS = [['Bungie Developer Portal', 'https://www.bungie.net/en/Application'], ['Cloudflare Dashboard', 'https://dash.cloudflare.com/'], ['GitHub Repository', REPO], ['Discord Developer Portal', 'https://discord.com/developers/applications']];
  const linksHtml = () => '<ul class="links">' + LINKS.map(([t, u]) => '<li><a href="' + esc(u) + '" target="_blank" rel="noopener"><span>' + esc(t) + '</span>' + ico('ext') + '</a></li>').join('') + '</ul>';
  const clock = t => { const d = new Date(t); if (isNaN(d)) return ''; const same = new Date().toDateString() === d.toDateString();
    return same ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
  const metric = (ic, k, v, cls) => '<div class="ov-m">' + ico(ic) + '<div><span>' + esc(k) + '</span><b class="' + (cls || '') + '">' + v + '</b></div></div>';

  function homeHtml(d){
    const S = d.ops, o = d.overview, st = d.state, A = attention(d);
    const comps = S ? (S.components || []) : [], bad = comps.filter(c => c.status !== 'operational');
    const oldSnap = S && S.at && lateHours(S.at) > 9;
    const manV = S && S.versions && S.versions.manifest ? (S.versions.bungieManifest && S.versions.bungieManifest !== S.versions.manifest ? ['Newer exists', 'warn'] : oldSnap ? ['Old snapshot', 'warn'] : ['Current', 'good']) : null;
    const chips = comps.slice(0, 4).map(c => '<span class="chip"><i class="dot ' + sev(c.status) + '"></i>' + esc(c.name) + '</span>').join('') + (comps.length > 4 ? '<span class="chip more">+' + (comps.length - 4) + '</span>' : '');
    return '<section class="hero" aria-labelledby="hh"><div class="hero-in"><svg class="hemb" aria-hidden="true" focusable="false"><use href="#emblem"/></svg><h1 id="hh"><span class="wm-d2">D2</span> <span class="wm-cc">Command Center</span></h1>' +
      '<p class="eyebrow"><i></i>Admin operations<i></i></p></div><p class="hero-sub">Manage access <b>·</b> System health <b>·</b> Data &amp; content <b>·</b> Integrations</p></section>' +
      '<div class="homegrid">' +
      '<section class="hg-cards" aria-label="Sections"><div class="find"><label class="sr" for="jump">Jump to a section</label><div class="find-in">' + ico('search') + '<input id="jump" type="search" placeholder="Search admin (e.g. sync, logs, manifest)..." autocomplete="off" spellcheck="false"><span class="kbd" aria-hidden="true"><kbd>Ctrl</kbd><b>+</b><kbd>K</kbd></span></div>' +
        '<button type="button" id="reload2" class="refresh">' + ico('refresh') + 'Refresh</button><span class="dim" id="jumpn" aria-live="polite"></span></div>' + primaryHtml(d) +
        '<section class="panel ov" aria-labelledby="ovh"><h2 id="ovh">' + ico('bars') + 'Operations Overview</h2><div class="ov-row">' +
          metric('users', 'Active Sign-ins', o ? esc(o.sessions.n) : NA) + metric('refresh', 'Last Good Sync', st && st.lastSuccess ? when(st.lastSuccess) : NA) +
          metric('d1', 'Manifest Status', manV ? esc(manV[0]) : NA, manV ? manV[1] : '') + metric('key', 'Credentials', 'Not tracked') + metric('health', 'Last Health Check', S && S.at ? when(S.at) : NA) + '</div></section>' +
        '<details id="allv" class="allv"><summary>All 20 views</summary>' + cardsHtml(d) + '</details></section>' +
      '<aside class="hg-rail" aria-label="Status">' +
        '<section class="panel rp" aria-labelledby="hs"><a class="rp-h" href="#/health">' + ico('health') + '<h2 id="hs">System Health</h2>' + ico('chev') + '</a>' +
          (S ? '<p class="rp-s ' + sev(S.overall) + '">' + ico('check') + '<b>' + esc(S.label || S.overall) + '</b></p><div class="chips">' + chips + '</div><p class="dim rp-n">Checked ' + when(S.at) + (oldSnap ? ' ' + tag('Old snapshot', 'warn') : '') + '</p>'
            : '<p class="rp-s">' + NA + '</p><p class="dim rp-n">The monitor has published no status.</p>') +
          (A.length ? '<p class="rp-a"><a href="#/attention">' + A.length + ' item' + (A.length === 1 ? '' : 's') + ' need' + (A.length === 1 ? 's' : '') + ' you</a></p>' : '') + '</section>' +
        '<section class="panel rp" aria-labelledby="ql"><h2 id="ql" class="rp-h2">' + ico('ext') + 'Quick Links</h2>' + linksHtml() + '</section>' +
        '<section class="panel rp" aria-labelledby="re"><h2 id="re" class="rp-h2">' + ico('workflows') + 'Recent Admin Activity</h2>' + recentRail(d, 4) + '</section>' +
      '</aside></div>';
  }
  function recentRail(d, max){
    const ev = events(d).slice(0, max);
    return ev.length ? '<ul class="recent rr">' + ev.map(([t, h]) => '<li>' + ico('check') + '<span class="rr-t">' + h + '</span><time class="rr-w" datetime="' + esc(new Date(t).toISOString()) + '" title="' + esc(new Date(t).toLocaleString()) + '">' + esc(clock(t)) + '</time></li>').join('') + '</ul>'
      : '<p class="dim">No events recorded in the data this console can read.</p>';
  }

  /* ---- views built from the same data ---- */
  const noOps = '<p>' + NA + ': the monitor has published no status.</p>';
  function healthViewHtml(d){
    const S = d.ops; if (!S) return noOps + sourcesHtml(d);
    const V = S.versions || {}, late = S.at && lateHours(S.at) > 9;
    return (late ? '<p class="warnline">The last health check is more than 9 hours old. GitHub may have skipped scheduled runs.</p>' : '') +
      '<div class="tiles">' + tile('Overall', tag(S.label || S.overall, sev(S.overall))) + tile('Checked', when(S.at)) + tile('Application build', '<code>' + esc(V.app || '?') + '</code> <span class="dim">reported by the monitor</span>') + tile('Main', '<code>' + esc(V.main || '?') + '</code> <span class="dim">GitHub snapshot</span>') + tile('Roll engine', esc(V.engine || '?') + ' <span class="dim">rules ' + esc(V.rules || '?') + '</span>') + tile('Mechanics', '<code>' + esc(V.mechanics || '?') + '</code>') + tile('Bungie manifest', '<code>' + esc(String(V.manifest || '?').split('-')[0]) + '</code>' + (V.bungieManifest && V.bungieManifest !== V.manifest ? ' <span class="dim">Bungie has a newer one</span>' : '')) + tile('Incidents', esc((S.incidents || []).length)) + '</div>' +
      table(['Component', 'Status', 'Origin', 'Details'], (S.components || []).map(c => [esc(c.name), tag(c.label, sev(c.status)), c.status === 'operational' ? '' : esc(ORIGIN[c.origin] || 'This app'), esc(c.summary) + (c.checkedAt && c.checkedAt !== S.at ? ' <span class="dim">(checked ' + when(c.checkedAt) + ')</span>' : '')])) +
      '<h2 class="gh">Sources and freshness</h2>' + sourcesHtml(d);
  }
  function incidentsViewHtml(d){
    const S = d.ops; if (!S) return noOps;
    const M = S.maintenance || [], rest = (S.incidents || []).filter(x => !M.some(m => m.id === x.id));
    return '<h2 class="gh">Maintenance queue</h2>' + list(M.map((m, i) => '<b>' + esc(m.affected) + '</b> ' + tag(m.severity, sev(m.severity)) + ' <span class="dim">detected ' + when(m.detected) + ' · recovery attempts: ' + esc(m.recovery) + issue(m.issue) + '</span><div>' + esc(m.problem) + '</div><div class="dim">Recommended: ' + esc(m.action) + '</div><button type="button" data-copy="prompt:' + i + '">Copy Claude Code prompt</button> <button type="button" data-copy="report:' + i + '">Copy report</button>')) +
      '<h2 class="gh">Active incidents</h2>' + list(rest.map(x => '<b>' + esc(x.component) + '</b> ' + tag(x.label, sev(x.status)) + ' <span class="dim">' + esc(x.severity) + ' · since ' + when(x.firstSeen) + ' · checks: ' + esc(x.count) + issue(x.issue) + '</span><div>' + esc(x.summary) + '</div><div class="dim">' + (x.certain ? 'Cause: ' : 'Probable cause (uncertain): ') + esc(x.cause) + '</div>')) +
      '<div class="cols"><div><h2 class="gh">Resolved incidents</h2>' + list((S.resolved || []).slice(0, 8).map(x => '<b>' + esc(x.component) + '</b> <span class="dim">resolved ' + when(x.resolvedAt) + '</span><div class="dim">' + esc(x.summary) + '</div>')) + '</div>' +
      '<div><h2 class="gh">Automated recovery</h2><p class="dim">An action here was started or could not start. Recovery is verified only when its incident moves to Resolved.</p>' + list((S.recovery || []).slice(0, 8).map(x => esc(x.what) + ' ' + tag(x.ok ? 'started' : 'could not start', x.ok ? '' : 'bad') + ' <span class="dim">' + when(x.at) + '</span>')) + '</div></div>';
  }
  function workflowsViewHtml(d){
    const S = d.ops; if (!S) return noOps;
    const G = S.regression || {}, A = S.actions || {}, st = d.state || {};
    const regression = G.suites ? (Object.values(G.suites).every(Boolean) ? tag('Passing', 'good') : tag('Failing', 'bad')) : G.pageTests ? esc(G.pageTests.conclusion || '?') : 'Daily';
    const runs = [...(((A.sync || {}).last) || []).map(r => ['Roll intelligence sync', r]), ...(A.pages || []).map(r => ['Deploy site', r])];
    const L = lastSync(S, st), X = nextSync(S);
    return snapNote(S) + '<div class="tiles">' + tile('Last good sync', L ? when(L.at) + ' <span class="dim">' + esc(L.from) + '</span>' : NA) + tile(X && X.due ? 'Scheduled sync' : 'Next sync', X ? (X.due ? tag('Overdue', 'warn') + ' <span class="dim">was due ' + esc(new Date(X.ms).toLocaleString()) + '</span>' : esc(new Date(X.ms).toLocaleString())) : NA) + tile('Schedule', st.everyHours ? 'every ' + esc(st.everyHours) + ' hours' : NA) + tile('Regression tests', regression) + '</div>' +
      (runs.length ? '<h2 class="gh">GitHub Actions</h2>' + table(['Workflow', 'Started', 'Trigger', 'Result'], runs.map(([w, r]) => [esc(w), when(r.created), esc(r.event), tag(r.conclusion || r.status, r.conclusion === 'success' ? 'good' : r.conclusion ? 'bad' : 'warn')])) : '<p class="dim">No run recorded in the published status.</p>') +
      '<p><a href="' + REPO + '/actions/workflows/roll-intelligence-sync.yml" target="_blank" rel="noopener">Roll intelligence sync workflow</a> · <a href="' + REPO + '/actions/workflows/ops-monitor.yml" target="_blank" rel="noopener">Operations monitor workflow</a> <span class="dim">(starting a run needs write access to the repository; there is no start button here)</span></p>';
  }
  function discordViewHtml(d){
    const S = d.ops || {}, NT = (S.notifications || {}).recent || [], cfg = (S.components || []).filter(c => /configuration|notification/i.test(c.name));
    return '<p class="dim">Two channels: <b>#d2-system-health</b> (private operations and security alerts) and <b>#d2-command-center</b> (community roll intelligence). Webhook addresses and tokens are never shown here or stored by this console.</p>' +
      (cfg.length ? table(['Check', 'Status', 'Details'], cfg.map(c => [esc(c.name), tag(c.label, sev(c.status)), esc(c.summary)])) : '<p class="dim">' + NA + ': the monitor has published no configuration check.</p>') +
      '<h2 class="gh">Recent alerts</h2>' + (NT.length ? table(['When', 'Alert'], NT.slice(0, 15).map(x => [when(x.at), esc(x.what || x.title || x.kind || 'Alert sent')])) : '<p class="dim">No alerts sent yet.</p>') +
      '<p><a href="https://discord.com/developers/applications" target="_blank" rel="noopener">Discord developer portal</a></p>';
  }
  function accessViewHtml(d){
    const o = d.overview; if (!o) return '<p>' + NA + '</p>';
    const f = o.secondFactor || {};
    return '<div class="tiles">' + tile('Edge protection', esc(f.access || '?')) + tile('Passkey', esc(f.passkey || '?')) + tile('Passkey session until', f.until ? esc(new Date(f.until).toLocaleString()) : NA) + tile('Active sign-ins', esc(o.sessions.n)) + tile('Accounts signed in', esc(o.sessions.accounts)) + tile('Live in-game changes', esc(o.config.writes)) + '</div>' +
      '<p class="dim">This page needs three things every time: Cloudflare Access vouching for the request, a Bungie sign-in recent enough for this account, and a passkey this app verified itself. Ending passkey sessions (header or Passkey Management) makes every browser verify again.</p>' +
      '<h2 class="gh">Bungie grants</h2>' + (o.grants.length ? table(['Status', 'Count'], o.grants.map(g => [esc(g.status), esc(g.n)])) : '<p class="dim">None.</p>');
  }
  /* the global switch for changes in the game (writemode.js). Off is one press; opening it asks first. Counts only */
  const MODE_SAYS = { off: ['Off', 'good', 'Nothing can be changed in the game through this app.'], owner: ['Owner only', 'warn', 'Only the owner accounts can change gear. Everyone else reads.'],
    everyone: ['Everyone', 'warn', 'Every account that turned changes on for itself can change its gear.'] };
  function writesHtml(w){
    // the state could not be read: off is still one press
    if (!w) return '<h2 class="gh">Write control</h2><p>' + NA + '</p><div class="writes"><button type="button" data-writes="off" class="primary">Turn all changes off</button></div>';
    const m = MODE_SAYS[w.mode] || MODE_SAYS.off, btn = (mode, label, cls) => '<button type="button" data-writes="' + mode + '"' + (cls ? ' class="' + cls + '"' : '') + (w.mode === mode && mode !== 'off' ? ' disabled' : '') + '>' + label + '</button>';
    return '<h2 class="gh" id="writesH">Write control</h2><p>Changes in the game: ' + tag(m[0], m[1]) + ' <span class="dim">' + (w.changedAt ? 'set ' + when(w.changedAt) : 'never set') + '</span></p><p class="dim">' + m[2] + '</p>' +
      (w.deployment === 'on' ? '' : '<p class="warnline">This deployment does not send changes, whatever is set here.</p>') +
      (w.owners ? '' : '<p class="warnline">No owner account is configured, so Owner only lets nobody through.</p>') +
      (w.unresolved ? '<p class="warnline">' + esc(w.unresolved) + ' change' + (w.unresolved === 1 ? ' was' : 's were') + ' never finished by this server, last ' + when(w.lastUnresolvedAt) + '. Those accounts are paused until you say they are checked. Turning changes off or on does not do that.</p><div class="writes"><button type="button" data-checked="' + esc(w.lastUnresolvedAt) + '">I checked these: release all paused accounts</button></div>' : '') +
      '<div class="writes">' + btn('off', 'Turn all changes off', 'primary') + btn('owner', 'Owner only') + btn('everyone', 'Everyone') + '</div>' +
      '<div class="tiles">' + tile('Unfinished changes', esc(w.unresolved)) + tile('No clear answer, 24 h', esc(w.ambiguousDay)) + tile('Private alert', esc(w.alerts === 'on' ? 'Set up' : 'Not set up')) + '</div>' +
      '<p class="dim">Off stops every change whose last check comes after it. A change already on its way to Bungie is not cancelled. CPU limit failures are counted by Cloudflare only: Workers, this app, Metrics, Errors.</p>';
  }
  function workersViewHtml(d){
    const o = d.overview, S = d.ops, V = (S && S.versions) || {}; if (!o) return '<p>' + NA + '</p>';
    return writesHtml(d.writes) + '<div class="tiles">' + tile('Active sign-ins', esc(o.sessions.n)) + tile('Accounts signed in', esc(o.sessions.accounts)) + tile('Live in-game changes', esc(o.config.writes)) + tile('This server\'s build', o.config.build ? '<code>' + esc(o.config.build) + '</code>' : '<span class="dim">not recorded</span>') + tile('Live site build (monitor)', S ? '<code>' + esc(V.app || '?') + '</code>' : NA) + '</div>' +
      '<h2 class="gh">Not connected</h2>' + list(o.unavailable.map(x => esc(x) + ': ' + NA)) + '<p class="dim">The live site build is the production site as the monitor reports it. This server\'s build is set when it is deployed.</p><p><a href="https://dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare dashboard</a></p>';
  }
  function d1ViewHtml(d){
    const o = d.overview; if (!o) return '<p>' + NA + '</p>';
    return '<div class="tiles">' + tile('Retired ids', esc(o.retiredIds)) + tile('Deletion records kept', o.config.tombstoneDays ? o.config.tombstoneDays + ' days' : 'forever') + tile('Security events kept', o.config.auditDays ? o.config.auditDays + ' days' : 'forever') + tile('Security events stored', esc(o.events.kept)) + tile('Oldest event', o.events.oldest ? when(o.events.oldest) : 'none') + '</div>' +
      '<h2 class="gh">Not connected</h2><p>D1 row usage and storage: ' + NA + '. No monitoring credential is provisioned here and none is requested.</p><p><a href="https://dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare dashboard</a></p>';
  }
  // requests, never people: one open tab makes many. Two lines for one day (a late count) are added in words
  function syncRequestsHtml(rows){
    const days = new Map();
    for (const x of rows || []){ const day = new Date(x.at).toISOString().slice(0, 10), m = /^(old|current) (.+)$/.exec(x.outcome || ''); if (!m) continue; const e = days.get(day) || { old: [], current: [] }; e[m[1]].push(m[2]); days.set(day, e); }
    const cell = l => l.length ? esc(l.join(' + ')) : 'none recorded';
    return '<h2 class="gh">Sync requests by page version, last 7 days</h2>' + (days.size ? table(['Day (UTC)', 'Pages with old sync rules', 'Current pages'], [...days].map(([d, e]) => [esc(d), cell(e.old), cell(e.current)])) : '<p class="dim">Nothing recorded yet. A day appears after the next daily cleanup.</p>') +
      '<p class="dim">Requests, not people, devices or tabs. Counting stops at 200 and 20 a day. None recorded does not prove that no old page is open.</p>';
  }
  function syncViewHtml(d){
    const o = d.overview; if (!o) return '<p>' + NA + '</p>';
    const by = (rows, f) => rows.map(f).join(', ') || 'none';
    return table(['Synced records', 'Live or deleted', 'Count'], o.records.map(r => [esc(r.kind), r.deleted ? 'deleted' : 'live', esc(r.n)])) + (o.records.length ? '' : '<p class="dim">No synced records yet.</p>') + syncRequestsHtml(o.syncRequests) +
      '<h2 class="gh">In-game change attempts</h2><p>' + esc(by(o.changes, c => c.n + ' ' + c.outcome)) + '</p><p class="dim">Counts only. No player data, item ids or tokens are shown.</p>';
  }
  function quotasViewHtml(d){
    const o = d.overview;
    return '<p class="warnline">No monitoring credential is provisioned for this console, so none of these are measured. They are shown as unavailable rather than zero.</p>' +
      list(((o && o.unavailable && o.unavailable.length) ? o.unavailable : ['Worker request and CPU metrics', 'D1 row usage and storage', 'Cost and quota', 'Error logs']).map(x => esc(x) + ': ' + NA)) +
      '<p><a href="https://dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare dashboard</a> <span class="dim">(the provider console is the authoritative source)</span></p>';
  }
  function manifestViewHtml(d){
    const S = d.ops, V = (S && S.versions) || {}, doc = d.doc;
    const ours = V.manifest || (doc && doc.manifest), theirs = V.bungieManifest;
    return snapNote(S) + '<div class="tiles long">' + tile('Manifest in use', ours ? '<code>' + esc(String(ours)) + '</code>' : NA) + tile('Bungie\'s latest', theirs ? '<code>' + esc(String(theirs)) + '</code>' : NA) +
      tile('Match', ours && theirs ? (ours === theirs ? tag('Current', 'good') : tag('Newer exists', 'warn')) : NA) + '</div>' +
      table(['Component', 'Status', 'Details'], ((S && S.components) || []).filter(c => /manifest|bungie/i.test(c.name)).map(c => [esc(c.name), tag(c.label, sev(c.status)), esc(c.summary)])) + (S ? '' : '<p>' + NA + ': the monitor has published no status.</p>');
  }
  const hashesViewHtml = () => '<p class="warnline">Not connected. This console has no manifest reader, so it cannot look a hash up, and it does not invent one.</p>' +
    '<p>Player pages no longer show raw stat or item hashes. The data is kept: saved builds and exports still carry the exact hashes, and a name that cannot be resolved shows a neutral word on the player\'s screen. A definition lookup tool needs a manifest read and would be a separate, approved capability.</p>';
  function eventsViewHtml(d){
    const o = d.overview; if (!o || !o.events) return '<p>' + NA + '</p>';
    return '<h2 class="gh">Last 7 days</h2>' + table(['Event', 'Outcome', 'Count'], o.events.week.map(x => [esc(x.type), esc(x.outcome), esc(x.n)])) + '<p class="dim">No account ids, item ids, tokens or request contents are recorded.</p>';
  }
  function auditViewHtml(d){
    const e = d.events; if (!e) return '<p>' + NA + '</p>';
    return table(['When', 'Event', 'Outcome', 'Account (keyed hash)'], e.events.map(x => [when(x.at), esc(x.type), esc(x.outcome), '<code>' + esc(x.actor) + '</code>'])) + '<p class="dim">The latest ' + esc(e.events.length) + ' recorded events. No account ids, item ids, tokens or request contents are recorded.</p>';
  }
  function changesHtml(d){
    const C = (d.ops && d.ops.changes) || {};
    if (!d.ops) return '';
    return '<h2 class="gh">Destiny 2 changes</h2>' + list([['review', 'Needs your review', 'bad'], ['validation', 'Needs validation', 'warn'], ['supported', 'Handled automatically', 'good']].map(([k, l, c]) => tag(l, c) + ' ' + (C[k] || []).length + '<div class="dim">' + (C[k] || []).slice(0, 4).map(x => esc(x.what)).join(' · ') + '</div>'));
  }
  function attentionViewHtml(d){ return attnHtml(attention(d)) + '<h2 class="gh">Patch notes and sandbox changes</h2>' + reviewHtml(d); }
  // fixed dispatch: one explicit case per view, no property lookup by name
  function renderView(id, d){
    switch (id){
      case 'health': return healthViewHtml(d);
      case 'attention': return attentionViewHtml(d);
      case 'access': return accessViewHtml(d);
      case 'passkeys': return passkeysHtml(d.wa || {});
      case 'events': return eventsViewHtml(d);
      case 'credentials': return credsHtml();
      case 'workers': return workersViewHtml(d);
      case 'd1': return d1ViewHtml(d);
      case 'sync': return syncViewHtml(d);
      case 'quotas': return quotasViewHtml(d);
      case 'manifest': return manifestViewHtml(d);
      case 'hashes': return hashesViewHtml(d);
      case 'roll': return engineHtml(d) + changesHtml(d);
      case 'sources': return syncHtml(d);
      case 'discord': return discordViewHtml(d);
      case 'workflows': return workflowsViewHtml(d);
      case 'incidents': return incidentsViewHtml(d);
      case 'audit': return auditViewHtml(d);
      case 'browser': return browserHtml();
      default: return homeHtml(d);
    }
  }
  function sourceKind(id){
    switch (id){
      case 'health': case 'incidents': case 'workflows': case 'manifest': case 'discord': case 'attention': return 'ops';
      case 'roll': case 'sources': return 'intel';
      case 'access': case 'passkeys': case 'events': case 'audit': case 'workers': case 'd1': case 'sync': return 'live';
      case 'browser': return 'browser';
      case 'quotas': case 'hashes': case 'credentials': return 'none';
      default: return '';
    }
  }
  function sourceNote(id, d){
    const k = sourceKind(id); if (!k || id === 'home') return '';
    const t = k === 'ops' ? 'Published operations snapshot (GitHub branch ops-data)' + (d.ops ? ', checked ' + when(d.ops.at) : ', not available') :
      k === 'intel' ? 'Published roll data snapshot (GitHub branch intel-data)' + (d.state && d.state.lastSuccess ? ', last good sync ' + when(d.state.lastSuccess) : ', not available') :
      k === 'live' ? 'This Worker\'s database, read when this page loaded' : k === 'browser' ? 'Measured by this browser only' : 'No data source is connected';
    return '<p class="srcnote">Source: ' + t + '.</p>';
  }
  /* sidebar structure of the approved mockup: four groups, the main sections large, the remaining views folded under "More views" in the
     same group (all twenty stay reachable). Labels of main items follow the mockup; the page title of each view keeps its full name. */
  const NAV = [
    ['Overview', [['home', 'Admin Home'], ['health', 'System Status']], [['attention', 'Needs Attention']]],
    ['Management', [['access', 'Access & Security'], ['credentials', 'Credential Lifecycle'], ['sync', 'Cloud Sync']], [['passkeys', 'Passkey Management'], ['events', 'Security Events'], ['workers', 'Cloudflare Workers'], ['d1', 'D1 Database'], ['quotas', 'Performance and Quotas']]],
    ['Data & Content', [['manifest', 'Manifest Data'], ['hashes', 'Game Data Index'], ['roll', 'Roll Intelligence']], [['sources', 'Source Health']]],
    ['Operations', [['audit', 'Logs & Audit'], ['discord', 'Integrations'], ['incidents', 'Incidents']], [['workflows', 'Scheduled Workflows'], ['browser', 'Browser Diagnostics']]]];
  const navLink = (cur, id, t) => '<a href="' + (id === 'home' ? '/admin' : '#/' + id) + '"' + (id === cur ? ' aria-current="page"' : '') + ' title="' + esc((FLAT.find(v => v[0] === id) || [0, t])[1]) + '">' + ico(id) + '<span>' + esc(t) + '</span></a>';
  const navHtml = cur => NAV.map(([g, main, more]) => '<div class="ng"><p class="ngh">' + esc(g) + '</p>' + main.map(([id, t]) => navLink(cur, id, t)).join('') +
    (more.length ? '<details class="nmore"' + (more.some(m => m[0] === cur) ? ' open' : '') + '><summary>More views <i>' + more.length + '</i></summary>' + more.map(([id, t]) => navLink(cur, id, t)).join('') + '</details>' : '') + '</div>').join('');
  function draw(){
    const id = viewId(), v = FLAT.find(x => x[0] === id), d = data;
    $('navlist').innerHTML = navHtml(id);
    $('main').innerHTML = (id === 'home' ? '' : '<div class="vh"><h1 id="vt">' + esc(v[1]) + '</h1><p class="dim">' + esc(v[2]) + '</p></div>') + '<div id="v-' + esc(id) + '" class="view">' + renderView(id, d) + '</div>' + sourceNote(id, d);
    $('main').removeAttribute('aria-busy');
    const [en, ec] = envOf(d), f = d.overview && d.overview.secondFactor, until = f && f.until;
    applyEnvBadge(ec === 'warn', v[1] + ' · Command Operations');
    document.body.classList.remove('gate'); document.body.classList.toggle('home', id === 'home');
    $('env').innerHTML = tag(en, ec) + ' <span class="dim">' + esc(location.hostname) + '</span>';
    $('pk').innerHTML = until ? 'Passkey session until ' + esc(new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) : '';
    $('endSession').hidden = !until;
  }
  /* mobile navigation drawer: page behind inert, focus trapped, Escape and the scrim close it, focus returns to the burger */
  const drawer = open => { const b = $('burger'); document.body.classList.toggle('nav-open', open); b.setAttribute('aria-expanded', String(open)); $('scrim').hidden = !open;
    ['top', 'main'].forEach(x => { const e = $(x); if (!e) return; if (open) e.setAttribute('inert', ''); else e.removeAttribute('inert'); });
    if (open){ const a = $('navlist').querySelector('[aria-current]') || $('navlist').querySelector('a'); if (a) a.focus(); } else b.focus(); };
  const TRACK = /^(utm_[a-z0-9_]+|fbclid|gclid|gbraid|wbraid|dclid|msclkid|mc_cid|mc_eid|igshid|yclid|_ga|_gl|ref_src|v|b)$/i;
  // the address bar shows /admin (the canonical address), the view as a fragment only when it is not Home, and none of the tracking or
  // build parameters; any other parameter stays. Runs after the first load has finished (nothing here is read by authentication).
  function cleanUrl(){
    try {
      const u = new URL(location.href); let ch = false;
      if (u.pathname === '/admin/'){ u.pathname = '/admin'; ch = true; }
      for (const k of [...u.searchParams.keys()]) if (TRACK.test(k)){ u.searchParams.delete(k); ch = true; }
      if (u.hash === '#/home'){ u.hash = ''; ch = true; }
      if (ch) history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch {}
  }
  const onRoute = () => { if (data && !document.body.classList.contains('gate')){ if (document.body.classList.contains('nav-open')) drawer(false); draw(); window.scrollTo(0, 0); const h = $('vt') || $('hh'); if (h){ h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } } };
  if (window.addEventListener){ window.addEventListener('hashchange', onRoute); window.addEventListener('popstate', onRoute); }
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.body.classList.contains('nav-open')){ e.preventDefault(); drawer(false); return; }
    if (e.key === 'Tab' && document.body.classList.contains('nav-open')){ const f = [$('burger'), ...$('navlist').querySelectorAll('a'), document.querySelector('#side .back')].filter(x => x && x.offsetParent !== null); const i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1) + (i < 0 ? 1 : 0)) % f.length].focus(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){ const j = $('jump'); if (j){ e.preventDefault(); j.focus(); } }
  });
  document.addEventListener('input', e => { if (e.target.id !== 'jump') return; const q = e.target.value.trim().toLowerCase(); let n = 0;
    const pg = document.querySelector('.pc-grid'), av = $('allv'); if (pg) pg.hidden = !!q; if (av){ av.open = !!q; }
    document.querySelectorAll('.sc').forEach(a => { const hit = !q || a.dataset.find.includes(q); a.hidden = !hit; if (hit) n++; });
    document.querySelectorAll('.gh').forEach(h => { const g = h.nextElementSibling; if (g && g.classList.contains('sc-grid')) h.hidden = g.hidden = !g.querySelector('.sc:not([hidden])'); });
    $('jumpn').textContent = q ? n + ' match' + (n === 1 ? '' : 'es') : ''; });
  document.addEventListener('keydown', e => { if (e.target.id !== 'jump') return; if (e.key === 'Enter'){ const a = document.querySelector('.sc:not([hidden])'); if (a){ const hit = FLAT.find(v => '#/' + v[0] === a.getAttribute('href')); if (hit) location.hash = '#/' + hit[0]; } } else if (e.key === 'Escape'){ e.target.value = ''; e.target.dispatchEvent(new Event('input', { bubbles: true })); } });

  async function load(){
    say('Loading');
    const turn = ended;
    const s = await api('/api/admin/session');
    if (!s.csrf) throw new Error(s.error || 'signin_required');
    csrf = s.csrf;
    const st = await api('/api/admin/wa/status');
    if (!st.stepUp) return stepUpScreen(st);
    const [overview, events, rv, cl, writes] = await Promise.all([api('/api/admin/overview'), api('/api/admin/events'), api('/api/admin/review'), api('/api/admin/wa/credentials'),
      // on its own: a failure here must not hide the rest of the console. A lost sign-in is still a lost sign-in
      api('/api/admin/writes').catch(x => { if (LOST.includes(x.message) || x.message === 'webauthn_required') throw x; return null; })]);
    if (turn !== ended) return;
    creds = cl.credentials;
    reviews = Object.create(null); for (const x of rv.reviews) reviews[String(x.item_id)] = String(x.state);
    const until = overview.secondFactor && overview.secondFactor.until;
    $('who').textContent = 'Signed in as the owner. Checked by Cloudflare Access and a passkey verified by this app' + (until ? ' (until ' + new Date(until).toLocaleTimeString() + ')' : '') + '. Data read ' + new Date().toLocaleTimeString() + '.';
    data = { overview, events, writes, wa: st }; draw();
    const [state, history, changes, review, latest, ops] = await Promise.all([pub('intel-data/intel/state.json'), pub('intel-data/intel/history.json'), pub('intel-data/intel/changes.json'), pub('intel-data/intel/review.json'), pub('intel-data/intel/latest.json'), pub('ops-data/ops/status.json')]);
    const doc = latest && /^v\/[0-9]{8}-[0-9]{4}-[0-9a-f]{6}\/intel\.json$/.test(latest.file || '') ? await pub('intel-data/intel/' + latest.file) : null;
    if (turn !== ended) return;
    data = { overview, events, writes, state, history, changes, review, latest, doc, ops, wa: st }; draw(); say('');
  }
  const WHY = { signin_required: 'Your sign in ended. Reload this page to sign in again.', not_admin: 'This account is not the owner.', fresh_signin_required: 'Your sign in is older than 15 minutes. Reload this page to sign in again.',
    access_unavailable: 'Cloudflare Access is not configured for this dashboard.', access_required: 'Cloudflare Access did not vouch for this request. Open the page again through Access.',
    webauthn_enroll_required: 'No passkey is set up yet.', code_required: 'Type the code.', code_invalid: 'That code is not valid here: wrong, expired, already used, or for another account or address.',
    challenge_invalid: 'That passkey request expired or was already used. Try again.', verification_failed: 'The passkey could not be verified.', credential_unknown: 'That passkey is not registered for this dashboard.',
    credential_changed: 'That passkey changed while it was being checked. Try again.', stale_authorization: 'Something changed while this was being checked (passkey sessions ended, a recovery, or the sign-in expired). Nothing was changed. Try again.', counter_not_increased: 'That passkey looks copied (its use counter went back). Not accepted.',
    attestation_not_none: 'This browser sent an attestation this app does not accept.', cross_origin: 'A passkey request from inside another page is not accepted.', bad_client_data: 'The passkey answer was not for this site.',
    last_credential: 'Keep at least one passkey.', confirmation_required: 'Type the confirmation exactly.', too_many_credentials: 'Too many passkeys. Remove one first.', rate_limited: 'Too many tries. Wait a minute.',
    changed_meanwhile: 'The write switch was changed meanwhile. Reload this page.',
    access_lost: 'The console could not reach its server. Cloudflare Access may need you to sign in again.',
    NotAllowedError: 'The passkey prompt was closed or timed out.', InvalidStateError: 'That passkey is already set up here.' };
  // no data stays on screen, nothing is retried and nothing navigates by itself: one fixed link back to /admin
  const gone = code => {
    ended++; data = null; creds = []; csrf = ''; reviews = Object.create(null);
    const why = WHY[code] || 'Something went wrong.', label = code === 'signin_required' || code === 'fresh_signin_required' ? 'Sign in again' : 'Open the console again';
    if (document.body) document.body.classList.add('gate'); $('main').removeAttribute('aria-busy'); $('who').textContent = 'No access'; $('endSession').hidden = true;
    $('main').innerHTML = '<p>' + esc(why) + '</p><p><a class="btnlink" href="/admin">' + esc(label) + '</a></p>'; say(why, true); };
  const failed = e => {
    if (e && e.message === 'webauthn_required'){ api('/api/admin/wa/status').then(stepUpScreen).catch(failed); return; }
    if (e && LOST.includes(e.message)){ gone(e.message); return; }
    const why = WHY[e && (e.message in WHY ? e.message : e.name)] || (e && e.message) || 'Something went wrong.';
    if (document.body) document.body.classList.add('gate'); $('main').removeAttribute('aria-busy'); $('who').textContent = 'No access'; $('main').innerHTML = '<p>' + esc(why) + '</p><p><button type="button" id="reload2">Try again</button></p>'; say(why, true); };
  const soft = e => { if (e && LOST.includes(e.message)){ gone(e.message); return; } const why = WHY[e && (e.message in WHY ? e.message : e.name)] || (e && e.message) || 'Something went wrong.'; say(why, true); };
  const take = id => { const n = $(id); const v = n ? n.value : ''; if (n) n.value = ''; return v; };
  document.addEventListener('click', async e => {
    const home = e.target.closest && e.target.closest('a[href="/admin"]');
    if (home && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0 && data && !document.body.classList.contains('gate')){ e.preventDefault(); if (viewId() !== 'home' || location.hash){ history.pushState(null, '', '/admin'); } onRoute(); return; }
    if (e.target.id === 'scrim'){ drawer(false); return; }
    if (e.target.closest('#navlist a') && document.body.classList.contains('nav-open')) drawer(false);
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'noticeX'){ say(''); return; }
    if (b.id === 'burger'){ drawer(!document.body.classList.contains('nav-open')); return; }
    if (b.id === 'reload' || b.id === 'reload2'){ load().catch(failed); return; }
    if (b.id === 'waGo'){ b.disabled = true; try { await ceremony('authenticate'); await load(); } catch (x){ b.disabled = false; soft(x); } return; }
    if (b.id === 'waEnroll'){ const code = take('waCode'), nickname = ($('waNick') || {}).value || 'Passkey'; b.disabled = true;
      try { const r = await ceremony('register', { code }, { nickname }); say('Passkey added (' + (STATE[r.state] || r.state) + ').'); await load(); } catch (x){ b.disabled = false; soft(x); } return; }
    if (b.id === 'waRecover'){ const code = take('waRCode'), confirm = take('waConfirm'); b.disabled = true;
      try { await ceremony('recover', { code, confirm }, { confirm, nickname: 'Recovered passkey' }); say('Recovered: every earlier passkey was removed.'); await load(); } catch (x){ b.disabled = false; soft(x); } return; }
    if (b.dataset.waremove){ const c = creds.find(x => x.id === b.dataset.waremove); if (!c || !window.confirm('Remove the passkey "' + c.nickname + '"? Confirm with a passkey next.')) return; b.disabled = true;
      try { await ceremony('remove', { cred: c.id }); say('Passkey removed.'); await load(); } catch (x){ b.disabled = false; soft(x); } return; }
    if (b.id === 'waEnd' || b.id === 'endSession'){ if (!window.confirm('End every passkey session, this one too?')) return;
      try { await api('/api/admin/wa/revoke-stepups', {}); await load(); } catch (x){ soft(x); } return; }
    if (b.dataset.copy){ const [what, i] = b.dataset.copy.split(':'); const key = what === 'prompt' ? 'prompt' : what === 'report' ? 'report' : ''; if (!key) return; const m = ((data.ops || {}).maintenance || [])[+i] || {}; try { await navigator.clipboard.writeText(key === 'prompt' ? (m.prompt || '') : (m.report || '')); say('Copied'); } catch { say('Copy was blocked by the browser.', true); } return; }
    if (b.dataset.checked){
      if (!window.confirm('This releases every paused account at once: they can change gear again where the switch allows it. The app cannot say which players they are. Continue?')) return;
      b.disabled = true;
      try { data.writes = await api('/api/admin/writes/checked', { seen: +b.dataset.checked }); draw(); say('Marked as checked'); }
      catch (x){ b.disabled = false; soft(x); }
      return;
    }
    if (b.dataset.writes){
      const mode = b.dataset.writes === 'owner' ? 'owner' : b.dataset.writes === 'everyone' ? 'everyone' : 'off', seen = data.writes || {};
      if (mode !== 'off' && !window.confirm(mode === 'owner' ? 'Let the owner accounts change gear in the game?' : 'Let every account that turned changes on change its gear in the game?')) return;
      b.disabled = true;
      try { data.writes = await api('/api/admin/writes', mode === 'off' ? { mode } : { mode, from: seen.mode, changedAt: seen.changedAt }); draw(); say(mode === 'off' ? 'All changes are off' : 'Write control: ' + MODE_SAYS[mode][0]); }
      catch (x){ b.disabled = false; if (x.message === 'changed_meanwhile'){ say('Someone else changed it. Reload, then look again.', true); } else soft(x); }
      return;
    }
    if (b.dataset.ack){
      const id = b.closest('[data-id]').dataset.id, state = b.dataset.ack === 'acknowledged' ? 'acknowledged' : b.dataset.ack === 'open' ? 'open' : ''; if (!state || !/^[A-Za-z0-9:_.\/\-]{1,160}$/.test(id) || /^(__proto__|constructor|prototype)$/.test(id)) return; b.disabled = true;
      try { await api('/api/admin/review', { id, state }); reviews[id] = state; draw(); say(state === 'acknowledged' ? 'Marked as handled' : 'Reopened'); }
      catch (x){ b.disabled = false; failed(x); }
    }
  });
  load().catch(failed).then(cleanUrl, cleanUrl);
}
export const script = 'var credStatus = ' + credStatus.toString() + ';\n(' + client.toString() + ')();';

export const style = `:root{color-scheme:dark;--bg:#0A0B0D;--panel:#121418;--panel2:#171A1F;--raise:#1E2228;--line:rgba(255,255,255,.07);--line2:rgba(255,255,255,.12);--line3:rgba(255,255,255,.2);--text:#ECEFF3;--dim:#9AA4B2;--accent:#E2B74B;--side:286px}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.55 Inter,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums}
.skip{position:absolute;left:8px;top:-60px;background:var(--accent);color:#1A1405;padding:8px 12px;border-radius:6px;z-index:50} .skip:focus{top:8px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
h1{margin:0;font-size:24px;line-height:1.2;font-weight:700;letter-spacing:-.01em} h2{margin:0 0 8px;font-size:15px;font-weight:650} h3{margin:16px 0 6px;font-size:13.5px} p{margin:6px 0}
.gh{margin:24px 0 8px;font-size:15px;font-weight:650} .gh:first-child{margin-top:0}
a{color:#9CC6EE} a:focus-visible,button:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.dim{color:var(--dim)} .na{color:var(--dim);border:1px dashed var(--line3);border-radius:4px;padding:0 6px;font-size:12px}
.eyebrow{margin:2px 0 0;color:var(--accent);font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase}
/* shell: sidebar on wide screens, drawer under 1024px (approved mockup: 286px, branded header, illuminated gold active item) */
.sprite{position:absolute;width:0;height:0;overflow:hidden}
#side{position:fixed;inset:0 auto 0 0;width:var(--side);background:linear-gradient(180deg,#0C0D10,#090A0C);border-right:1px solid var(--line);overflow:hidden;z-index:30;display:flex;flex-direction:column}
.brand{flex:none;display:flex;align-items:center;gap:12px;padding:18px 16px 8px 20px} .brand .emb{flex:none;width:50px;height:46px} .brand b{display:block;font-size:15.5px;font-weight:800;letter-spacing:0;text-transform:uppercase;line-height:1.15;white-space:nowrap} .brand span{display:block;margin-top:3px;color:var(--dim);font-size:11px;letter-spacing:.22em;text-transform:uppercase}
#navlist{padding:4px 14px 8px;flex:1 1 auto;min-height:0;overflow-y:auto;scrollbar-width:thin} .ngh{margin:16px 12px 6px;color:#8A93A2;font-size:13px;font-weight:600;letter-spacing:.2em;text-transform:uppercase} .ng:first-child .ngh{margin-top:14px}
#navlist a{display:flex;align-items:center;gap:14px;min-height:42px;padding:0 14px;margin:1px 0;border-radius:8px;color:#E4E8EE;text-decoration:none;font-size:16px;border:1px solid transparent} #navlist a .ic{flex:none;width:24px;height:24px;color:#9AA4B2} #navlist a:hover .ic{color:var(--text)}
#navlist a:hover{background:rgba(255,255,255,.05)}
#navlist a[aria-current]{background:linear-gradient(180deg,rgba(226,183,75,.42),rgba(150,106,20,.34));border-color:rgba(236,190,70,.85);box-shadow:0 0 18px rgba(226,183,75,.28),inset 0 1px 0 rgba(255,255,255,.18);color:#FFF8E6;font-weight:600} #navlist a[aria-current] .ic{color:#FFE29A}
.nmore{margin:0;padding:0;border:0} .nmore>summary{min-height:24px;margin:0 0 0 14px;padding:0 8px;color:#6F7A8B;font-size:12.5px;list-style:none;display:flex;align-items:center;gap:8px;cursor:pointer;border-radius:6px} .nmore>summary::-webkit-details-marker{display:none} .nmore>summary:hover{color:var(--text)}
.nmore>summary i{font-style:normal;color:#586272;border:1px solid var(--line2);border-radius:9px;padding:0 6px;font-size:11px} .nmore>summary::before{content:"›";display:inline-block;transition:transform .12s;width:10px} .nmore[open]>summary::before{transform:rotate(90deg)}
.nmore a{min-height:36px;margin-left:14px;font-size:14px} .nmore a .ic{width:20px;height:20px}
.back{flex:none;display:flex;align-items:center;justify-content:flex-start;gap:12px;margin:8px 20px 16px;padding:0 16px;min-height:44px;border:1px solid var(--line2);border-radius:8px;background:rgba(255,255,255,.04);color:var(--text);text-decoration:none;font-size:15.5px}
.back:hover{background:rgba(255,255,255,.08)}
#col{margin-left:var(--side);min-width:0;position:relative}
#top{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:8px 12px;min-height:56px;padding:6px 20px;background:rgba(10,11,13,.96);border-bottom:1px solid var(--line)}
#top .grow{flex:1 1 auto;min-width:0} #who{margin:0;font-size:12.5px;color:var(--dim);overflow-wrap:anywhere} #env,#pk{font-size:12.5px}
/* Issue #164: persistent, never hidden behind the account menu like #env is; shown only when draw() finds
   the Worker's own declared ENVIRONMENT (or its documented by-address fallback) is staging. */
.env-badge{flex:none;background:#E5534B;color:#fff;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:4px 10px;border-radius:4px;white-space:nowrap}
.acct{position:relative;border:0;padding:0} .acct>summary{display:flex;align-items:center;gap:10px;min-height:44px;padding:0 14px;list-style:none;border:1px solid var(--line3);border-radius:10px;background:rgba(14,16,20,.72);backdrop-filter:blur(6px);cursor:pointer;font-size:16px;color:var(--text)}
.acct>summary::-webkit-details-marker{display:none} .acct>summary svg:first-child{color:#E7C25F} .acct[open]>summary .chev{transform:rotate(180deg)}
.acct-menu{position:absolute;right:0;top:calc(100% + 8px);width:min(340px,calc(100vw - 24px));padding:12px 14px;background:var(--panel2);border:1px solid var(--line3);border-radius:10px;box-shadow:0 16px 40px rgba(0,0,0,.55);z-index:60} .acct-menu p{margin:4px 0} .acct-act{display:flex;gap:8px;margin-top:8px}
#burger{display:none}
#scrim{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:25} #scrim[hidden]{display:none}
body.gate #side,body.gate #burger,body.gate #endSession,body.gate #env,body.gate #pk,body.gate #acct{display:none} body.gate #col{margin-left:0}
main{padding:16px 20px 56px;max-width:1500px} main:focus{outline:none}
.vh{margin-bottom:16px} .vh p{margin:4px 0 0}
.srcnote{margin-top:24px;color:var(--dim);font-size:12.5px;border-top:1px solid var(--line);padding-top:8px}
button{height:32px;padding:0 12px;border-radius:6px;border:1px solid var(--line3);background:transparent;color:inherit;font:inherit;cursor:pointer}
button:hover{background:var(--raise)} button:disabled{opacity:.5} button.primary{background:var(--accent);color:#1A1405;border-color:var(--accent);font-weight:600}
input{height:32px;width:100%;max-width:420px;padding:0 10px;border-radius:6px;border:1px solid var(--line3);background:var(--panel);color:inherit;font:inherit}
/* home (approved mockup, 1648 x 928 reference): hero artwork across the content column, wordmark, search row, 4 x 2 cards, overview panel, status rail */
body.home main{padding:0 20px 56px 29px;max-width:none} body.home #top{position:absolute;left:0;right:0;top:0;background:transparent;border:0;pointer-events:none} body.home #top>*{pointer-events:auto}
body.home{--hh:clamp(236px,calc((100vw - var(--side)) * .243),420px)}
.hero{position:relative;z-index:0;margin:0 -20px 0 -29px;height:var(--hh);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:36px 20px 0;
  background:radial-gradient(ellipse 50% 34% at 50% 66%,rgba(7,8,10,.82),rgba(7,8,10,0) 100%),linear-gradient(180deg,rgba(10,11,13,.2) 0,rgba(10,11,13,0) 30%,rgba(10,11,13,.6) 80%,#0A0B0D 100%),linear-gradient(90deg,rgba(10,11,13,.55),rgba(10,11,13,0) 16%),url(/admin/art/d2cc-guardians.webp) 50% calc((100vw - var(--side)) * -.1235)/100% auto no-repeat,#0A0B0D}
.hero-in{display:grid;grid-template-columns:auto auto;column-gap:clamp(8px,1.1vw,20px);align-items:center;justify-content:center;font-size:clamp(26px,calc((100vw - var(--side)) * .0415),60px);margin-top:calc(var(--hh) * .30)}
.hero .hemb{grid-row:1/3;width:1.38em;height:1.3em;filter:drop-shadow(0 2px 10px rgba(0,0,0,.7))}
.hero h1{margin:0;font-size:1em;line-height:1.02;font-style:italic;font-weight:900;letter-spacing:.015em;text-transform:uppercase;filter:drop-shadow(0 2px 10px rgba(0,0,0,.8));white-space:nowrap;text-align:left}
.hero .wm-d2{color:#F2F4F7;background:linear-gradient(180deg,#FFFFFF,#AEB6C2);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.hero .wm-cc{background:linear-gradient(180deg,#FFE9A8,#E8B93E 60%,#C98F1E);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.hero .eyebrow{display:flex;align-items:center;gap:.5em;margin:.12em 0 0;font-size:.4em;letter-spacing:.5em;color:#F0C95C;font-weight:600;text-shadow:0 1px 8px rgba(0,0,0,.8);white-space:nowrap}
.hero .eyebrow i{flex:1 1 auto;height:1px;min-width:1.5em;background:linear-gradient(90deg,rgba(232,185,62,0),#E8B93E)} .hero .eyebrow i:last-child{background:linear-gradient(270deg,rgba(232,185,62,0),#E8B93E)}
.hero-sub{margin:calc(var(--hh) * .045) 0 0;color:#EEF1F5;font-size:clamp(13px,calc((100vw - var(--side)) * .0152),22px);text-shadow:0 1px 8px rgba(0,0,0,.9)} .hero-sub b{color:#9AA4B2;padding:0 .25em}
.find{display:flex;align-items:center;gap:clamp(10px,1.3vw,20px);flex-wrap:wrap;margin:0 0 clamp(14px,1.5vw,28px)}
.find-in{display:flex;align-items:center;gap:12px;flex:1 1 280px;max-width:max(280px,calc((100vw - var(--side)) * .462));height:46px;padding:0 14px;border:1px solid var(--line3);border-radius:9px;background:rgba(14,16,20,.82);color:#9AA4B2} .find-in:focus-within{border-color:rgba(226,183,75,.7)}
.find-in .ic{flex:none;width:22px;height:22px} .find-in input{flex:1;min-width:0;height:44px;max-width:none;border:0;background:transparent;outline:0;font-size:15.5px;color:var(--text);padding:0} .find-in input::placeholder{color:#8792A2}
.kbd{display:inline-flex;align-items:center;gap:5px;flex:none;color:#8792A2} .kbd kbd{font:inherit;font-size:13px;padding:2px 8px;border-radius:5px;background:rgba(255,255,255,.1);color:#C9D0DA} .kbd b{font-weight:400;font-size:13px}
.find .refresh{display:inline-flex;align-items:center;gap:10px;height:46px;padding:0 20px;border-radius:9px;border:1px solid rgba(226,183,75,.85);background:rgba(10,11,13,.6);color:#F4F6F9;font-size:16px;font-weight:500} .find .refresh:hover{background:rgba(226,183,75,.12)} .find .refresh .ic{width:20px;height:20px;color:#F4F6F9}
.homegrid{display:grid;gap:18px 25px;align-items:start;grid-template-columns:minmax(0,1fr);position:relative;z-index:1;margin-top:calc(var(--hh) * -.03)}
.hg-cards{min-width:0;padding-top:calc(var(--hh) * .07)} .hg-rail{display:grid;gap:clamp(12px,1.4vw,20px);min-width:0}
.pc-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(10px,1.1vw,19px)}
.pc{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 24px;grid-template-rows:auto 1fr;column-gap:6px;min-height:clamp(112px,calc((100vw - var(--side)) * .1205),170px);padding:clamp(12px,1.35vw,20px) clamp(14px,1.5vw,22px);background:linear-gradient(180deg,rgba(24,27,33,.92),rgba(14,16,20,.94));border:1px solid rgba(255,255,255,.11);border-radius:10px;color:inherit;text-decoration:none;min-width:0;box-shadow:inset 0 1px 0 rgba(255,255,255,.05)}
.pc:hover{border-color:rgba(226,183,75,.6);box-shadow:0 0 22px rgba(226,183,75,.12),inset 0 1px 0 rgba(255,255,255,.07)}
.pc-ic{grid-column:1;grid-row:1;display:flex;align-items:center;height:clamp(32px,2.8vw,42px)} .pc-ic .ic{width:clamp(30px,2.9vw,44px);height:clamp(30px,2.9vw,44px);stroke-width:1.5;filter:drop-shadow(0 0 7px currentColor)}
.pc-t{grid-column:1/-1;grid-row:2;display:flex;flex-direction:column;gap:5px;align-self:end;min-width:0;padding-top:6px} .pc b{font-size:clamp(14.5px,calc((100vw - var(--side)) * .0122),19px);font-weight:650;line-height:1.2;color:#F3F5F8} .pc small{font-size:clamp(12.5px,calc((100vw - var(--side)) * .0105),15px);line-height:1.4;color:#9AA4B2}
.pc-go{grid-column:2;grid-row:1;align-self:center;justify-self:end;color:#C9D0DA} .pc-go .ic{width:22px;height:22px;stroke-width:1.7}
.c-blue .pc-ic{color:#4C93FF} .c-cyan .pc-ic{color:#46A9FF} .c-violet .pc-ic{color:#8B7CF6} .c-green .pc-ic{color:#38D18A} .c-gold .pc-ic{color:#F2B53B} .c-sky .pc-ic{color:#4A8DFF} .c-orange .pc-ic{color:#FF8A3D}
.panel.ov{margin-top:clamp(12px,1.2vw,22px);padding:clamp(12px,1.3vw,20px) clamp(14px,1.6vw,26px)} .ov h2{display:flex;align-items:center;gap:12px;margin:0 0 12px;font-size:clamp(15px,calc((100vw - var(--side)) * .0115),18px);font-weight:600} .ov h2 .ic{width:24px;height:24px;color:#AEB6C2}
.ov-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 0} .ov-m{display:flex;align-items:center;gap:12px;padding:0 14px;min-width:0} .ov-m+.ov-m{border-left:1px solid var(--line)}
.ov-m .ic{flex:none;width:30px;height:30px;color:#AEB6C2;stroke-width:1.4} .ov-m:nth-child(4) .ic{color:#E7B73F} .ov-m div{display:flex;flex-direction:column;min-width:0} .ov-m span{font-size:clamp(11.5px,calc((100vw - var(--side)) * .0088),14px);color:#AEB6C2} .ov-m b{font-size:clamp(15px,calc((100vw - var(--side)) * .012),22px);font-weight:650;line-height:1.2;overflow-wrap:normal;word-break:normal;hyphens:manual} .ov-m b.good{color:#3FD08A} .ov-m b.warn{color:#E8B13A}
.hg-rail .panel{padding:clamp(12px,1.2vw,18px) clamp(14px,1.3vw,20px)} .rp-h,.rp-h2{display:flex;align-items:center;gap:12px;margin:0;color:var(--text);text-decoration:none} .rp-h .ic:first-child,.rp-h2 .ic{width:22px;height:22px;color:#AEB6C2} .rp-h h2,.rp-h2{font-size:clamp(15px,calc((100vw - var(--side)) * .0118),18px);font-weight:600;margin:0} .rp-h h2{flex:1} .rp-h .ic:last-child{width:20px;height:20px;color:#9AA4B2}
.rp-s{display:flex;align-items:center;gap:10px;margin:12px 0 8px;font-size:clamp(15px,calc((100vw - var(--side)) * .0118),18px)} .rp-s .ic{width:26px;height:26px} .rp-s.operational,.rp-s.good{color:#3FD08A} .rp-s.degraded,.rp-s.warn{color:#E8B13A} .rp-s.bad{color:#E5534B} .rp-s b{font-weight:650;color:#F2F5F8}
.chips{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12.5px} .chip{display:inline-flex;align-items:center;gap:6px;color:#D5DBE5;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .dot{width:8px;height:8px;border-radius:50%;background:#3FD08A;flex:none} .dot.warn,.dot.degraded{background:#E8B13A} .dot.bad{background:#E5534B} .dot.na{background:#687384}
.rp-n{margin:8px 0 0;font-size:12px} .rp-a{margin:6px 0 0;font-size:12.5px}
.links{margin-top:8px} .links li{padding:0;border:0} .links a{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:clamp(32px,2.6vw,40px);padding:0 4px 0 clamp(8px,1.5vw,28px);color:#E4E8EE;text-decoration:none;font-size:clamp(13.5px,calc((100vw - var(--side)) * .0105),16px)} .links a:hover{color:#FFE29A} .links a .ic{width:18px;height:18px;color:#AEB6C2}
.rr{margin-top:8px} .rr li{display:flex;align-items:center;gap:10px;padding:clamp(6px,.7vw,9px) 0;border:0;font-size:clamp(13px,calc((100vw - var(--side)) * .0098),15px)} .rr .ic{flex:none;width:18px;height:18px;color:#3FD08A} .rr-t{flex:1;min-width:0;color:#E4E8EE;white-space:nowrap;overflow:hidden;text-overflow:ellipsis} .rr-t .tag{margin-left:6px} .rr-w{flex:none;color:#8792A2;font-size:12px}
.allv{margin-top:18px;border-top:1px solid var(--line)} .allv>summary{color:var(--dim)} .allv .gh{font-size:13px;color:var(--dim)}
.homegrid .sc-grid{grid-template-columns:repeat(auto-fill,minmax(220px,1fr))}
.acct-act{flex-wrap:wrap}.acct-act .signout{width:100%;color:var(--accent);padding:4px 0}
.btnlink{display:inline-flex;align-items:center;height:32px;padding:0 12px;border-radius:6px;background:var(--accent);color:#1A1405;text-decoration:none;font-weight:600}
@media (min-width:1100px){.hero{padding-right:calc(20px + (100vw - var(--side)) * .138)} .find{gap:clamp(12px,3vw,50px)} body.home main{padding-right:14px} .hero{margin-right:-14px}.homegrid{grid-template-columns:minmax(0,1fr) clamp(260px,calc((100vw - var(--side)) * .2207),330px)}.pc-grid{grid-template-columns:repeat(4,minmax(0,1fr))}.hg-rail{margin-top:calc(var(--hh) * -.02)} .ov-row{grid-template-columns:repeat(5,minmax(0,1fr))}}
@media (min-width:640px) and (max-width:1099px){.pc-grid{grid-template-columns:repeat(4,minmax(0,1fr))}.hg-rail{grid-template-columns:repeat(2,minmax(0,1fr))}.ov-row{grid-template-columns:repeat(3,minmax(0,1fr))}}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:14px 16px;min-width:0}
.sc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.sc{display:grid;grid-template-columns:36px minmax(0,1fr);column-gap:10px;row-gap:2px;align-items:start;padding:12px;background:var(--panel);border:1px solid var(--line);border-radius:8px;color:inherit;text-decoration:none;min-width:0;overflow-wrap:anywhere}
.sc-ic{grid-row:1/3;display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:8px;background:rgba(226,183,75,.1);border:1px solid rgba(226,183,75,.3);color:var(--accent)} .sc .sc-d{grid-column:2;margin:0} .sc em{grid-column:1/3}
.sc:hover{border-color:var(--line3)} .sc[hidden]{display:none} .sc b{font-size:14px;font-weight:650} .sc .sc-d{color:var(--dim);font-size:12.5px} .sc em{font-style:normal;font-size:12.5px;margin-top:auto;padding-top:6px;min-height:28px}
.attn,.recent,.links,.comps{list-style:none;margin:0;padding:0} .attn li,.recent li,.links li,.comps li{padding:6px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere} .attn li:last-child,.recent li:last-child,.links li:last-child,.comps li:last-child{border-bottom:0}
.links a{display:inline-flex;align-items:center;min-height:32px}
.okline{margin:0}
/* shared parts */
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin-bottom:12px}
.tile{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:10px 12px;overflow-wrap:anywhere} .tile>span{display:block;color:var(--dim);font-size:12px} .tile b{font-size:15px}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:20px}
.scroll{overflow-x:auto;max-width:100%}
table{border-collapse:collapse;width:100%;font-size:13px} th,td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top} th{color:var(--dim);font-weight:600}
ul{margin:0;padding:0;list-style:none} li{padding:6px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
.tag{display:inline-block;border:1px solid var(--line3);border-radius:4px;padding:0 6px;font-size:11px;font-weight:700} .tag.good{color:#3FB37F;border-color:currentColor} .tag.warn{color:#E0A23A;border-color:currentColor} .tag.bad{color:#E5534B;border-color:currentColor}
.item{display:flex;gap:12px;justify-content:space-between;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere} .item.done{opacity:.65}
.item>div{min-width:0;flex:1 1 auto} .item>button{flex:none;white-space:nowrap;overflow-wrap:normal;word-break:normal}
.tiles.long{grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))} .tiles.long code{font-size:12px}
.warnline{border-left:3px solid #E0A23A;padding:4px 10px;background:var(--panel)}
.writes{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 12px}
.gate{max-width:640px;padding:12px 0} .gate h2{display:block;margin:8px 0} details{border-bottom:1px solid var(--line);padding:10px 0} summary{cursor:pointer;min-height:32px;display:flex;align-items:center} .body{padding-top:8px;min-width:0}
.field{display:block;margin:10px 0} .field span{display:block;color:var(--dim);font-size:12px;margin-bottom:4px}
#noticeWrap{position:fixed;right:12px;bottom:12px;max-width:min(440px,calc(100vw - 24px));display:flex;align-items:flex-start;gap:4px;background:var(--panel2);border:1px solid var(--line3);border-radius:8px;box-shadow:0 12px 32px rgba(0,0,0,.45);z-index:40}
#noticeWrap[hidden]{display:none} #noticeWrap.bad{border-color:rgba(229,83,75,.6)}
#notice{flex:1;min-width:0;padding:8px 4px 8px 12px;overflow-wrap:anywhere;font-size:13px} #notice.bad{color:#FCA5A5}
#noticeX{flex:none;width:32px;height:32px;margin:2px;padding:0;border:0;font-size:18px;line-height:1;color:var(--dim)}
.skel i{display:block;height:64px;margin:8px 0;border-radius:8px;background:var(--panel)}
@media (prefers-reduced-motion:no-preference){.skel i{animation:sk 1.4s ease-in-out infinite}@keyframes sk{50%{opacity:.5}} #side{transition:transform .18s ease-out}}
@media (max-width:1023px){
  #side{transform:translateX(-102%);width:min(300px,86vw);box-shadow:12px 0 32px rgba(0,0,0,.5)} body.nav-open #side{transform:none}
  #col{margin-left:0} #burger{display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:44px;font-size:13px}
  #navlist a{min-height:44px}
}
@media (max-width:640px){#top,main{padding-left:12px;padding-right:12px} body.home main{padding:0 12px 48px} body.home{--hh:clamp(210px,62vw,260px)}
 .hero{margin:0 -12px;padding:48px 12px 0;background:linear-gradient(180deg,rgba(10,11,13,.35) 0,rgba(10,11,13,0) 30%,rgba(10,11,13,.6) 78%,#0A0B0D 100%),url(/admin/art/d2cc-guardians.webp) 50% -14%/auto 150% no-repeat,#0A0B0D} .hero-in{font-size:clamp(16px,5.9vw,32px);margin-top:calc(var(--hh) * .1);max-width:100%;min-width:0;column-gap:.4em} .hero h1{letter-spacing:0} .hero .eyebrow{letter-spacing:.32em} .hero-sub{font-size:12.5px}
 .pc{min-height:112px} .ov-m+.ov-m{border-left:0} .ov-m{padding:0 4px}
 .item{flex-direction:column}
 .scroll table,.scroll tbody,.scroll tr,.scroll td{display:block;width:100%} .scroll tr:first-child{display:none}
 .scroll tr{padding:8px 0;border-bottom:1px solid var(--line)} .scroll td{border:0;padding:2px 0;display:flex;gap:12px;overflow-wrap:anywhere}
 .scroll td::before{content:attr(data-label);flex:0 0 38%;color:var(--dim);font-size:12.5px} .scroll td:empty{display:none}}
@media (pointer:coarse){button{height:44px} #noticeX{width:44px;height:44px} .links a,summary{min-height:44px}}
`;
