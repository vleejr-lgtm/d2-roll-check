// Operations tests (PR 4). Run: node tests/ops_tests.js  (tests/e2e_ops.py runs it in CI)
// tools/ops/ops.js (health, lifecycle, dedupe, Discord, reports), tools/ops/run.js with GitHub, Bungie, the site and
// Discord faked, tools/intel/sync.js self-healing (pause, cache repair, incomplete downloads, validation gate, hold, mr),
// tools/ops/secretscan.js. Nothing here touches the network.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), os = require('os');
const O = require('../tools/ops/ops.js');
const R = require('../tools/ops/run.js');
const S = require('../tools/intel/sync.js');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x).slice(0, 400) : ''); } };
const T0 = '2026-11-29T12:00:00.000Z', H = h => new Date(Date.parse(T0) + h * 3600e3).toISOString();
const by = (res, id) => res.checks.find(c => c.id === id);
// the live Worker, faked: a public site on build abcd1234, the admin console behind Cloudflare Access
const SITE_HOST = new URL(O.SITE).host;
const worker = async (url, init) => { const u = new URL(url), p = u.pathname, A = (status, body, location) => ({ status, ok: status === 200, headers: { get: k => k === 'location' ? location || null : null }, text: async () => body || '', json: async () => JSON.parse(body) });
  if (u.host !== SITE_HOST) return A(200, '{"version":"20261129-1000-abc123"}');
  if (/^\/(api\/)?(admin|%61dmin)/i.test(p)) return A(302, '', 'https://acme.cloudflareaccess.com/cdn-cgi/access/login/' + SITE_HOST);
  return p === '/' ? A(303, '', '/index.html') : p === '/index.html' ? A(200, '<!doctype html><script src="core.js?v=abcd1234"></script>') : p === '/config.js' ? A(200, 'window.D2RC_CONFIG = { clientId: "cloud", cloud: true, gatewayReads: true };')
    : p === '/api/public/manifest' ? A(200, '{"ErrorCode":1,"Response":{"version":"m-1"}}') : p === '/api/session' ? A(200, '{"signedIn":false}') : A(404); };
const LIVE = 'a' + 'b'.repeat(39);

/* ---------- fixtures ---------- */
const intel = (o, off) => { const H2 = h => H(h + (off || 0)); return Object.assign({
  state: { lastSuccess: H2(-2), lastPublished: H2(-2), lastAttempt: H2(-2), version: '20261129-1000-abc123', schedule: '17 */6 * * *', stale: [],
    manifest: { version: 'm-1', checked: H2(-2) },
    sources: { manifest: { type: 'bungie-manifest', status: 'unchanged', lastSuccess: H2(-2) },
      voltron: { name: 'DIM Community', type: 'dim-wishlist', status: 'unchanged', lastSuccess: H2(-2), lines: 290000, enabled: true },
      clarity: { name: 'Clarity', type: 'clarity', status: 'skipped', enabled: false } } },
  latest: { version: '20261129-1000-abc123', at: H2(-2), file: 'v/20261129-1000-abc123/intel.json', sha: '' },
  history: [], review: { open: [], notes: [] }, changes: { changes: [], fresh: [] } }, o || {}); };
// the probe of the live Worker (tools/deploy/verify-production-access.js rows), as intended; `change` patches rows by id
const siteUp = change => { const row = (group, id, more) => Object.assign({ group, id, what: id, ok: true, detail: 'fine', status: 200, ms: 120 }, more, (change || {})[id]);
  const rows = [row('site', 'root'), row('site', 'page', { build: 'abcd1234' }), row('site', 'config', { keyExposed: false }), row('site', 'api', { bungieError: 0 }), row('site', 'session')];
  const admin = ['/admin', '/admin/', '/api/admin', '/api/admin/overview', '/ADMIN', '/%61dmin'].map(id => row('admin', id, { open: false }));
  return { rows, admin, build: rows[1].build, intelVersion: '20261129-1000-abc123' }; };
const healthy = (off) => { const H2 = h => H(h + (off || 0)); return {
  bungie: { ok: true, http: 200, ms: 300, errorCode: 1, throttle: 0, version: 'm-1', alerts: [] },
  auth: { http: 302, ms: 200 },
  site: siteUp(), head: 'abbbbbbb', headFull: LIVE,
  intel: intel(null, off),
  gh: { sync: { state: 'active', runs: [{ event: 'schedule', status: 'completed', conclusion: 'success', created: H2(-2.1), updated: H2(-2) }] }, tests: { runs: [] } },
  config: { BUNGIE_API_KEY: true, BUNGIE_CLIENT_ID: true, DISCORD_HEALTH: true, DISCORD_UPDATES: true }
}; };

console.log('health classification');
{
  const r = O.evaluate(healthy(), null, T0);
  ok(r.overall === 'operational', 'healthy probes: Operational', r.checks.filter(c => c.status !== 'operational').map(c => [c.id, c.status, c.summary]));
  ok(by(r, 'source:clarity').status === 'operational' && /permission/.test(by(r, 'source:clarity').summary), 'Clarity disabled by design is not a problem');
  ok(!r.checks.some(c => c.id === 'worker') && !/sign-in worker/i.test(JSON.stringify(r.checks)), 'no sign-in worker component (removed in 05I: no token pass-through exists)');
  const p = healthy(); p.bungie = { ok: false, http: 503, ms: 0, errorCode: 0 };
  const b = by(O.evaluate(p, null, T0), 'bungie-api');
  ok(b.status === 'unavailable' && b.origin === 'external' && !b.certain, 'Bungie 503: Unavailable, external, cause uncertain');
  p.bungie = { ok: false, http: 200, errorCode: 5, errorStatus: 'SystemDisabled' };
  ok(/maintenance/i.test(by(O.evaluate(p, null, T0), 'bungie-api').summary), 'Bungie SystemDisabled: maintenance named');
  p.bungie = { ok: true, http: 200, ms: 200, errorCode: 1, throttle: 3, version: 'm-1' };
  ok(by(O.evaluate(p, null, T0), 'bungie-api').status === 'degraded', 'ThrottleSeconds > 0: Degraded');
  p.bungie = { ok: false, http: 401, errorCode: 2101, errorStatus: 'ApiKeyMissingFromRequest' };
  const k = by(O.evaluate(p, null, T0), 'bungie-api');
  ok(k.origin === 'config' && /BUNGIE_AUTOMATION_API_KEY/.test(k.action), 'API key refused: configuration, points at the automation secret, not the production one');
  // the automation key not being provisioned yet is its own distinct finding, not folded into the generic
  // "Bungie did not answer" path, and must never name the production secret
  const nk = healthy(); nk.bungie = { ok: false, http: 0, ms: 0, noKey: true, error: 'BUNGIE_AUTOMATION_API_KEY not available to this run' };
  const nf = by(O.evaluate(nk, null, T0), 'bungie-api');
  ok(nf.status === 'unavailable' && nf.origin === 'config' && nf.certain === true && /BUNGIE_AUTOMATION_API_KEY/.test(nf.action) && !/\bBUNGIE_API_KEY\b/.test(nf.action), 'no automation key provisioned yet: a distinct, certain configuration finding naming only the automation secret', nf);
  // the same noKey condition in a PR-validation run must never look like a real missing-configuration alarm --
  // it is the deliberate, intentionally-credential-free design (Item 1/4's own fix), not an incident
  const nkPr = healthy(); nkPr.prValidation = true; nkPr.bungie = { ok: false, http: 0, ms: 0, noKey: true, error: 'BUNGIE_AUTOMATION_API_KEY not available to this run' };
  const nfPr = by(O.evaluate(nkPr, null, T0), 'bungie-api');
  ok(nfPr.status === 'operational' && nfPr.skipped === true && !/unavailable|missing|refused/i.test(nfPr.summary || ''),
    'the identical noKey condition, in PR validation context, reports a plain "not checked" rather than a false configuration alarm', nfPr);
  // manifest freshness
  const q = healthy(); q.bungie.version = 'm-2'; q.intel.state.manifest.checked = H(-13);
  ok(by(O.evaluate(q, null, T0), 'manifest').status === 'stale', 'newer Bungie manifest for 13 h: Stale');
  q.intel.state.manifest.checked = H(-1);
  ok(by(O.evaluate(q, null, T0), 'manifest').status === 'operational' && /automatically supported/.test(by(O.evaluate(q, null, T0), 'manifest').summary), 'new manifest just seen: picked up by the next sync');
  // missed schedule
  const g = healthy(); g.gh.sync.runs = [{ event: 'schedule', status: 'completed', conclusion: 'success', created: H(-10.1), updated: H(-10) }];
  const sy = by(O.evaluate(g, null, T0), 'actions-sync');
  ok(sy.status === 'degraded' && /missed/.test(sy.summary) && /GitHub delays/.test(sy.cause), 'no sync success for 10 h: missed run, GitHub delay named as probable cause');
  g.gh.sync.runs = [{ event: 'schedule', status: 'completed', conclusion: 'success', created: H(-30.1), updated: H(-30) }];
  ok(by(O.evaluate(g, null, T0), 'actions-sync').status === 'stale', 'no sync success for 30 h: Stale');
  g.gh.sync.state = 'disabled_inactivity';
  ok(by(O.evaluate(g, null, T0), 'actions-sync').status === 'maintenance', 'schedule paused by GitHub: Maintenance required');
  // published data as the pages read it, behind the branch
  const d = healthy(); d.site.intelVersion = 'old'; d.intel.latest.at = H(-3);
  ok(by(O.evaluate(d, null, T0), 'published').status === 'stale', 'players get an older snapshot for 3 h: Stale');
  d.intel.latest.at = H(-1); ok(by(O.evaluate(d, null, T0), 'published').status === 'operational', 'an hour after a publish: not yet a problem');
  d.site.intelVersion = ''; ok(by(O.evaluate(d, null, T0), 'published').status === 'degraded' && by(O.evaluate(d, null, T0), 'published').origin === 'external', 'data file unreadable: Degraded, external');
  // config and secrets
  const c = healthy(); c.config.BUNGIE_CLIENT_ID = false;
  ok(by(O.evaluate(c, null, T0), 'config').status === 'maintenance', 'missing required secret: Maintenance required');
  c.config.BUNGIE_CLIENT_ID = true; c.config.DISCORD_HEALTH = false;
  ok(by(O.evaluate(c, null, T0), 'config').status === 'degraded', 'missing webhook secret: Degraded only');
  c.config.DISCORD_HEALTH = true; c.secrets = { findings: [{ file: 'x.js', kind: 'GitHub token' }] };
  const cs = by(O.evaluate(c, null, T0), 'config');
  ok(cs.status === 'maintenance' && cs.labels.includes('security') && O.severityOf(cs) === 'critical', 'committed secret: critical security incident');
  // sources from the sync state
  const s = healthy(); Object.assign(s.intel.state.sources.voltron, { status: 'rejected', note: 'lines fell from 290000 to 10', usingLastGood: true });
  ok(by(O.evaluate(s, null, T0), 'source:voltron').status === 'degraded', 'rejected download with last good copy: Degraded');
  s.intel.state.sources.voltron.status = 'paused'; s.intel.state.sources.voltron.pausedUntil = H(20);
  ok(/Paused/.test(by(O.evaluate(s, null, T0), 'source:voltron').summary), 'paused source shown as paused');
  // sandbox and the client report
  const sb = healthy(); sb.intel.review.open = [{ h: '1', n: 'Explosive Payload', tagged: true, weapons: 40 }];
  const sc = by(O.evaluate(sb, null, T0), 'sandbox');
  ok(sc.status === 'maintenance' && sc.labels.includes('upstream-change') && sc.origin === 'upstream', 'tagged perk text change: requires admin review');
  const cl = healthy(); cl.client = O.sanitizeClient({ v: 1, at: H(-1), api: { 'read:profile': { n: 40, thr: 8 } }, perks: {} });
  ok(by(O.evaluate(cl, null, T0), 'client').status === 'degraded', 'browser report with 20% throttled: Degraded');
  cl.client = O.sanitizeClient({ v: 1, at: H(-1), api: { 'action:InsertSocketPlugFree': { n: 3, p95: 900 } }, perks: { runs: 3, differs: 1 }, watch: [{ id: 'KI-03A-1', runs: 2, throttled: 1, differs: 1 }] });
  const ci = by(O.evaluate(cl, null, T0), 'client');
  ok(ci.status === 'maintenance' && /KI-03A-1/.test(ci.summary), 'perk recheck differs after a throttle: known issue named, Maintenance required');
  // 05M Phase 2A: changes with no confirmed answer are not counted as Bungie answers
  cl.client = O.sanitizeClient({ v: 1, at: H(-1), api: { 'action:TransferItem': { n: 5, unk: 3, net: 2 } }, perks: {} });
  ok(/^0 Bungie answers, 0 throttled, 0 errors, 5 with no confirmed answer/.test(by(O.evaluate(cl, null, T0), 'client').summary), 'browser report: open outcomes are reported apart from Bungie answers', by(O.evaluate(cl, null, T0), 'client').summary);
  cl.client.at = H(-24 * 8);
  ok(by(O.evaluate(cl, null, T0), 'client').status === 'operational', 'browser reports older than 7 days ignored');
}

console.log('the live production Worker: public site, private admin console');
{
  const ev = (change, more) => { const p = healthy(); p.site = siteUp(change); Object.assign(p, more); return O.evaluate(p, null, T0); };
  const at = (id, change, more) => by(ev(change, more), id);
  const up = at('site'); ok(up.status === 'operational' && /build abcd1234/.test(up.summary) && /wait for a release by the owner/.test(up.summary), 'site up on an older build than main: Operational, and said so', up.summary);
  ok(!/wait for a release/.test(at('site', { page: { build: 'abbbbbbb' } }).summary) && !/wait for a release/.test(at('site', { page: { build: 'abbbbbbb-1' } }).summary), 'on main\'s build, also with a revision suffix: nothing waits');
  const wall = at('site', { page: { ok: false, walled: true, status: 302 } }); ok(wall.status === 'unavailable' && O.severityOf(wall) === 'critical' && /Access/.test(wall.action), 'a login wall in front of players: critical', wall);
  const gone = at('site', { page: { ok: false, status: 404, detail: 'HTTP 404' } }); ok(gone.status === 'unavailable' && gone.origin === 'internal' && gone.needsIssue, 'the Worker is gone (404): internal, a person is asked', gone);
  const cf = at('site', { page: { ok: false, status: 0, detail: 'timed out' } }); ok(cf.status === 'unavailable' && cf.origin === 'external', 'no answer: external until shown otherwise', cf);
  ok(at('site', { page: { ok: false, build: '', detail: 'serves build a, b' } }).status === 'degraded' && at('site', { session: { ok: false } }).status === 'degraded', 'mixed builds or an unexpected session answer: Degraded');
  ok(at('site', { api: { ok: false, detail: 'HTTP 504' } }).status === 'degraded', 'no game data through the site while Bungie answers the monitor: Degraded');
  for (const c of [2101, 2107]){ const k = at('site', { api: { ok: false, bungieError: c, detail: 'Bungie answered with error ' + c } }); ok(k.status === 'degraded' && k.origin === 'config' && k.needsIssue && /refuses the key/.test(k.cause), 'Bungie refuses the Worker\'s key (' + c + ') while it answers the monitor: Degraded, configuration', k); }
  ok(at('site', { api: { ok: false, bungieError: 1601 } }).status === 'degraded', 'any other Bungie error only the site gets: Degraded');
  ok(at('site', { api: { ok: false, bungieError: 5 } }).status === 'operational' && at('site', { api: { ok: false } }, { bungie: { ok: false, http: 503 } }).status === 'operational', 'Bungie in maintenance is not blamed on the site');

  // owner checks: what is wrong is told only in the private channel
  const good = at('owner-check'); ok(good.status === 'operational' && good.summary === 'All passed', 'admin console stopped at Access, no key in public files: passed', good);
  const LEAK = /admin console|\/admin|\/api\/admin|Access\b|Bungie key|config\.js|address offline/i;
  const secretWay = [[{ '/api/admin/overview': { ok: false, open: true, status: 403 } }, /\/api\/admin\/overview/], [{ config: { ok: false, keyExposed: true } }, /Bungie key field/]];
  for (const [change, tells] of secretWay){
    const r = ev(change), c = by(r, 'owner-check'); ok(c.status === 'maintenance' && O.severityOf(c) === 'critical' && tells.test(c.priv.summary) && !c.needsIssue, 'critical for the owner, and no public issue', c);
    const life = O.lifecycle(r, {}, T0), n = life.notify.find(x => x.incident.id === 'owner-check'); ok(n && !life.issues.some(i => i.incident.id === 'owner-check'), 'alerts on the first observation');
    ok(tells.test(JSON.stringify(O.discordHealth([n], 'https://run'))), 'the private channel is told exactly what is wrong');
    const pub = JSON.stringify([O.statusDoc(r, life, {}, {}).components.filter(x => x.id === 'owner-check'), life.incidents['owner-check'], O.report(life.incidents['owner-check'], {})]);
    ok(!LEAK.test(pub) && !/priv/.test(Object.keys(life.incidents['owner-check']).join()), 'the published status, state and report do not say what it is', pub);
    ok(!/key field|config/i.test(by(r, 'site').summary), 'nor does the website line', by(r, 'site').summary);
  }
  const no = { ok: false, open: false, status: 0, detail: 'timed out' }, every = Object.fromEntries(['/admin', '/admin/', '/api/admin', '/api/admin/overview', '/ADMIN', '/%61dmin'].map(k => [k, no]));
  for (const [what, c] of [['one address unanswered', { '/admin': no }], ['none answered while the site does', every], ['a rate limit', { '/admin': { ok: false, open: false, status: 429, detail: 'HTTP 429' } }]]){
    const r = ev(c), x = by(r, 'owner-check'), one = O.lifecycle(r, {}, T0), two = O.lifecycle(r, { incidents: one.incidents }, H(6));
    ok(x.status === 'degraded' && O.severityOf(x) === 'warning' && !one.notify.length && two.notify.length === 1 && /nothing shows that the console is open/.test(x.priv.cause), what + ': not called open, told on the second observation', x); }
  { const first = O.lifecycle(ev({ '/admin': { ok: false, open: true, status: 200 } }), {}, T0), later = O.lifecycle(ev({ '/admin': no }), { incidents: first.incidents }, H(25)), x = later.incidents['owner-check'];
    ok(x.severity === 'critical' && x.status === 'maintenance' && later.notify.some(n => /Still open/.test(n.check.priv.summary)) && !LEAK.test(JSON.stringify(x)), 'a check that could not be completed never plays down an open finding', x);
    ok(!O.lifecycle(ev({}), { incidents: later.incidents }, H(31)).incidents['owner-check'], 'only a passed check closes it'); }
  const all = at('owner-check', Object.assign({ page: { ok: false, status: 0 } }, every)); ok(all.skipped === true && /^Not checked/.test(all.summary), 'the whole site unanswered: not checked, so an open incident is never closed by it', all);
  ok(!O.lifecycle(ev({}), { incidents: { 'actions-pages': { id: 'actions-pages', component: 'x', count: 9 } } }, T0).incidents['actions-pages'], 'an incident of a removed check does not stay open for ever');

  // nothing here can deploy, roll back or revive hosting: not by plan, not by the runner, not by advice
  const bad = [{}, { page: { ok: false, walled: true } }, { page: { ok: false, status: 404 } }, { page: { ok: false, status: 0 } }, { config: { ok: false, keyExposed: true } }, { session: { ok: false } }, { '/admin': { ok: false, open: true } }];
  const res = bad.map(c => { const p = healthy(); p.site = siteUp(c); p.site.intelVersion = 'old'; p.intel.latest.at = H(-10); return O.evaluate(p, null, T0); });
  ok(res.every(r => O.recoveryPlan(r, {}, T0).length === 0 && !O.recoveryPlan(r, {}, T0).held.length), 'no site problem leads to any automatic action');
  ok(res.slice(1).every(r => ['site', 'owner-check'].every(id => { const c = by(r, id); return c.status === 'operational' || c.skipped || /Nothing is deployed or rolled back automatically/.test((c.priv || c).action); })), 'and every alert says so');
  const src = ['ops.js', 'run.js', 'smoke.py'].map(f => fs.readFileSync(path.join(__dirname, '../tools/ops', f), 'utf8')).join('\n');
  ok(!/github\.io|dispatch-pages|PAGES_RETIRED|Deploy site|repos\/[^ ]*\/pages\b/.test(src) && !/pages\.yml/.test(src.replace("config: ['.github/workflows/pages.yml'", '')), 'no retired hosting address, deploy action or switch is left in the monitor');
  const wf = fs.readFileSync(path.join(__dirname, '../.github/workflows/ops-monitor.yml'), 'utf8');
  ok(!/wrangler|CLOUDFLARE_|gh workflow run|pages: write|id-token/.test(wf), 'the monitor workflow has no deploy tool, credential or permission');
}

console.log('frontend smoke check (05M M25: ran flag, unchecked[], partial runs never read as plain healthy)');
{
  // not ran at all (smoke.py's own module docstring: ran stays False until its loop finishes normally, so
  // a crash never reads to this as a healthy, fully-checked run with 0 problems)
  const p1 = healthy(); p1.smoke = { ran: false, base: 'x', pages: {}, transient: {}, unchecked: [] };
  const f1 = by(O.evaluate(p1, null, T0), 'frontend');
  ok(f1.skipped === true && f1.status === 'operational', 'ran: false (a crash mid-run) is reported as skipped, same as never having run at all -- never a false all-clear');

  // ran, clean, nothing unchecked: the ordinary healthy case keeps its plain summary
  const p2 = healthy(); p2.smoke = { ran: true, base: 'x', pages: { 'index.html (desktop)': [] }, transient: {}, unchecked: [] };
  const f2 = by(O.evaluate(p2, null, T0), 'frontend');
  ok(f2.status === 'operational' && !f2.skipped && /1 page checks/.test(f2.summary), 'ran: true, clean, nothing unchecked: plain healthy summary', f2.summary);

  // ran, clean so far, but the deadline (05M M25) cut the run short: must not read as plain healthy
  const p3 = healthy(); p3.smoke = { ran: true, base: 'x', pages: { 'index.html (desktop)': [] }, transient: {}, unchecked: ['index.html (mobile)', 'today.html (desktop)'] };
  const f3 = by(O.evaluate(p3, null, T0), 'frontend');
  ok(f3.status === 'degraded' && !f3.skipped && !f3.needsIssue, 'ran: true with a non-empty unchecked[] is degraded (no issue needed), never plain healthy', f3);
  ok(/not reached before the deadline/.test(f3.summary) && /2/.test(f3.summary), 'the summary names how many combos were never reached', f3.summary);

  // ran: true but pages is empty and nothing is unchecked either (the edge case: PAGES itself were empty,
  // or every combo somehow produced neither a pages[] entry nor an unchecked[] entry) -- still not "0
  // checks, 0 problems, healthy": zero checked is never asserted as a clean result
  const p4 = healthy(); p4.smoke = { ran: true, base: 'x', pages: {}, transient: {}, unchecked: [] };
  const f4 = by(O.evaluate(p4, null, T0), 'frontend');
  ok(f4.status === 'degraded' && !f4.skipped, 'ran: true with zero pages checked and nothing unchecked either is still not reported as plain healthy', f4);

  // a real problem still wins over an incomplete run -- the problem that WAS found gets reported, not masked
  const p5 = healthy(); p5.smoke = { ran: true, base: 'x', pages: { 'armor.html (desktop)': ['did not load: timeout'] }, transient: {}, unchecked: ['tower.html (mobile)'] };
  const f5 = by(O.evaluate(p5, null, T0), 'frontend');
  ok(f5.status === 'degraded' && f5.needsIssue && /armor\.html/.test(f5.summary), 'a genuine page problem is still reported (with needsIssue), not overridden by the separate unchecked[] case', f5);
}

console.log('sanitizing');
{
  const dirty = 'see https://discord.com/api/' + 'webhooks/123456789012345678/' + 'abcdefghijklmnopqrstuvwxyzABCDEF and https://x-access-token:ghs_abc123@github.com and ghp_' + 'a'.repeat(36) +
    ' Bearer CiAbcdefghijklmnop key 0123456789abcdef0123456789abcdef member 4611686018467000000 me@example.com ?access_token=zzz';
  const c = O.sanitize(dirty);
  ok(!/api\/webhooks\/\d/.test(c) && !/ghs_abc/.test(c) && !/ghp_a/.test(c) && !/CiAbcdef/.test(c) && !/0123456789abcdef0123/.test(c) && !/4611686018467000000/.test(c) && !/me@example/.test(c) && !/zzz/.test(c), 'webhook, tokens, keys, ids, emails removed', c);
  ok(O.sanitizeClient('{"v":1,"api":{"/Destiny2/3/Profile/4611686018467000000/":{"n":5}}}').api['/Destiny2/3/Profile/4611686018467000000/'] === undefined, 'browser report: anything but an endpoint class is dropped');
  const sc = O.sanitizeClient({ v: 1, api: { 'read:item': { n: '7', p95: 1e12, evil: '<script>' } }, perks: { applied: 2, token: 'x' }, watch: [{ id: 'bad id', runs: 1 }, { id: 'KI-03A-1', runs: 1, last: 'nope' }], extra: 'x' });
  ok(sc.api['read:item'].n === 7 && sc.api['read:item'].p95 === 600000 && !('evil' in sc.api['read:item']) && !('token' in sc.perks) && sc.watch.length === 1 && sc.watch[0].last === '' && !('extra' in sc), 'browser report: numbers clamped, unknown fields and ids dropped');
  ok(O.sanitizeClient('x'.repeat(7000)) === null && O.sanitizeClient('{not json') === null && O.sanitizeClient({ v: 2 }) === null, 'oversized, broken or other versions refused');
}

console.log('incident lifecycle, dedupe, cooldown, recovery notices');
{
  const bad = healthy(); bad.gh.sync.runs = [{ event: 'schedule', status: 'completed', conclusion: 'success', created: H(-10.1), updated: H(-10) }];
  let ops = {};
  let L = O.lifecycle(O.evaluate(bad, null, T0), ops, T0);
  ok(L.incidents['actions-sync'] && L.notify.length === 0, 'first bad observation: incident opened, no alert yet (confirmation)');
  ops = { incidents: L.incidents, resolved: L.resolved };
  L = O.lifecycle(O.evaluate(bad, null, H(6)), ops, H(6));
  ok(L.notify.length === 1 && L.notify[0].kind === 'new', 'second bad observation in a row: one alert');
  ops = { incidents: L.incidents, resolved: L.resolved };
  L = O.lifecycle(O.evaluate(bad, null, H(12)), ops, H(12));
  ok(L.notify.length === 0, 'still bad 6 h later: no repeat (cooldown 24 h)');
  ops = { incidents: L.incidents, resolved: L.resolved };
  const worse = healthy(); worse.gh.sync.runs = [{ event: 'schedule', status: 'completed', conclusion: 'success', created: H(-40), updated: H(-40) }]; worse.gh.sync.state = 'disabled_inactivity';
  L = O.lifecycle(O.evaluate(worse, null, H(14)), ops, H(14));
  ok(L.notify.length === 1 && L.notify[0].kind === 'worse', 'severity went up: alert again at once');
  ops = { incidents: L.incidents, resolved: L.resolved };
  L = O.lifecycle(O.evaluate(worse, null, H(40)), ops, H(40));
  ok(L.notify.length === 1 && L.notify[0].kind === 'reminder', 'still open a day later: one reminder');
  ok(L.issues.some(i => i.op === 'open' && i.incident.id === 'actions-sync'), 'persistent and needs a person: an issue is planned');
  L.incidents['actions-sync'].issue = 42;
  ops = { incidents: L.incidents, resolved: L.resolved };
  L = O.lifecycle(O.evaluate(healthy(41), null, H(41)), ops, H(41));
  ok(!L.incidents['actions-sync'] && L.resolved.some(x => x.id === 'actions-sync') && L.recover.filter(n => n.incident.id === 'actions-sync').length === 1 && L.issues.some(i => i.op === 'close' && i.incident.issue === 42), 'healthy again: resolved, one recovery notice, issue closed', { rec: L.recover.map(n => n.incident.id), iss: L.issues.map(i => i.op + i.incident.id) });
  // never notified: no recovery notice
  const once = O.lifecycle(O.evaluate(bad, null, T0), {}, T0);
  const back = O.lifecycle(O.evaluate(healthy(), null, H(1)), { incidents: once.incidents }, H(1));
  ok(back.recover.length === 0, 'a blip that never alerted resolves quietly');
  // external outage never alerts before it is confirmed, and external degraded never alerts
  const ext = healthy(); ext.bungie = { ok: true, http: 200, ms: 9000, errorCode: 1, version: 'm-1' };
  let E = O.lifecycle(O.evaluate(ext, null, T0), {}, T0); E = O.lifecycle(O.evaluate(ext, null, H(6)), { incidents: E.incidents }, H(6));
  ok(E.notify.length === 0, 'slow Bungie (external, degraded): tracked, never an alert');
  // skipped checks keep an open incident (a daily check on a 6 hourly run)
  const ds = healthy(); ds.dataset = { checked: true, shaOk: false, schemaOk: true, bad: [] };
  const D1 = O.lifecycle(O.evaluate(ds, null, T0), {}, T0);
  const prevDoc = O.statusDoc(O.evaluate(ds, null, T0), D1, {});
  const r2 = O.carry(O.evaluate(healthy(), null, H(6)), prevDoc);
  const D2 = O.lifecycle(r2, { incidents: D1.incidents }, H(6));
  ok(D2.incidents.dataset && by(r2, 'dataset').status === 'maintenance' && by(r2, 'dataset').checkedAt === T0 && r2.overall === 'maintenance', 'dataset problem carried to the next 6 hourly run (not resolved by a run that did not check it)');
}

{
  // an incident is resolved only by a performed, healthy check of that component
  const cl = healthy(); cl.client = O.sanitizeClient({ v: 1, at: H(-1), api: {}, perks: { runs: 1, differs: 1 } });
  const L1 = O.lifecycle(O.evaluate(cl, null, T0), {}, T0);
  const aged = healthy(30 * 24); aged.client = cl.client;                         // the same report, 30 days later
  const L2 = O.lifecycle(O.evaluate(aged, null, H(30 * 24)), { incidents: L1.incidents }, H(30 * 24));
  ok(L1.incidents.client && L2.incidents.client && !L2.recover.length, 'a browser report that aged out does not resolve its incident');
  const fresh = healthy(30 * 24); fresh.client = O.sanitizeClient({ v: 1, at: H(30 * 24 - 1), api: {}, perks: { runs: 2, applied: 2 } });
  ok(!O.lifecycle(O.evaluate(fresh, null, H(30 * 24)), { incidents: L1.incidents }, H(30 * 24)).incidents.client, 'a new healthy report resolves it');
  const m = healthy(); m.bungie.version = 'm-2'; m.intel.state.manifest.checked = H(-13);
  const M1 = O.lifecycle(O.evaluate(m, null, T0), {}, T0);
  const nb = healthy(1); delete nb.bungie;
  ok(O.lifecycle(O.evaluate(nb, null, H(1)), { incidents: M1.incidents }, H(1)).incidents.manifest, 'stale manifest stays open while Bungie did not answer');
  const gone = O.lifecycle({ at: H(1), checks: [] }, { incidents: M1.incidents }, H(1));
  ok(gone.incidents.manifest && !gone.recover.length, 'a check missing from a run never resolves an incident');
  const ni = healthy(); delete ni.intel.review;
  ok(by(O.evaluate(ni, null, T0), 'sandbox').skipped, 'no review file: sandbox not judged');
}

console.log('recovery plan (safe actions only)');
{
  const g = healthy(); g.gh.sync.runs = [{ event: 'schedule', status: 'completed', conclusion: 'success', created: H(-10.1), updated: H(-10) }];
  const plan = O.recoveryPlan(O.evaluate(g, null, T0), {}, T0);
  ok(plan.length === 1 && plan[0].kind === 'dispatch-sync', 'missed sync: start a catch-up run');
  ok(O.recoveryPlan(O.evaluate(g, null, T0), { recoveryAt: { 'dispatch-sync': H(-2) } }, T0).length === 0, 'cooldown: not again within 6 h');
  g.gh.sync.runs[0].status = 'in_progress'; g.gh.sync.runs.unshift({ event: 'workflow_dispatch', status: 'in_progress', created: H(-0.1) });
  ok(!O.recoveryPlan(O.evaluate(g, null, T0), {}, T0).some(a => a.kind === 'dispatch-sync'), 'a run already in progress: nothing started');
  g.gh.sync.state = 'disabled_inactivity'; g.gh.sync.runs = [{ event: 'schedule', conclusion: 'success', status: 'completed', created: H(-50), updated: H(-50) }];
  const p2 = O.recoveryPlan(O.evaluate(g, null, T0), {}, T0).map(a => a.kind);
  ok(p2[0] === 'enable-sync' && p2.includes('dispatch-sync'), 'paused schedule: re-enable, then run');
  // loop protection: at most 2 attempts per kind in 24 h, then a person is asked
  const lp = healthy(); lp.gh.sync.runs = [{ event: 'schedule', status: 'completed', conclusion: 'success', created: H(-20), updated: H(-20) }];
  const hist = { recoveryAt: { 'dispatch-sync': H(-7) }, recovery: [{ at: H(-7), kind: 'dispatch-sync', ok: true }, { at: H(-14), kind: 'dispatch-sync', ok: true }] };
  const rl = O.evaluate(lp, null, T0), pl = O.recoveryPlan(rl, hist, T0);
  ok(!pl.some(a => a.kind === 'dispatch-sync') && by(rl, 'actions-sync').recovery.some(x => /stopped/.test(x)) && by(rl, 'actions-sync').needsIssue, 'two catch-up runs in 24 h did not help: stopped, a person is asked');
  // the same two attempts, each followed by a successful sync: they worked, so they do not count against the cap
  const wk = healthy(); wk.gh.sync.runs = [{ event: 'workflow_dispatch', status: 'completed', conclusion: 'success', created: H(-10.1), updated: H(-10) }];
  const wl = O.evaluate(wk, null, T0), wp = O.recoveryPlan(wl, { recovery: [{ at: H(-10.2), kind: 'dispatch-sync', ok: true }, { at: H(-17), kind: 'dispatch-sync', ok: true }] }, T0);
  ok(by(wl, 'actions-sync').status === 'degraded' && wp.some(a => a.kind === 'dispatch-sync') && !wp.held.length && !by(wl, 'actions-sync').needsIssue, 'two catch-up runs that worked: another is started, nobody is asked', { held: wp.held });
  ok(O.recoveryPlan(O.evaluate(wk, null, T0), { recoveryAt: { 'dispatch-sync': H(-5) } }, T0).length === 0, 'working catch-ups still wait for the cooldown');
  // one worked, two after it did not: stopped
  const af = O.recoveryPlan(O.evaluate(wk, null, T0), { recovery: [{ at: H(-6.5), kind: 'dispatch-sync' }, { at: H(-9), kind: 'dispatch-sync' }, { at: H(-14), kind: 'dispatch-sync' }] }, T0);
  ok(!af.some(a => a.kind === 'dispatch-sync') && af.held.length === 1, 'two attempts after the last success: stopped');
  // a new Bungie manifest is not fixed by a successful run: those attempts all count
  const mf = healthy(); const mw = O.evaluate(mf, null, T0); const mc = by(mw, 'manifest'); mc.status = 'stale'; mc.skipped = false;
  const mp = O.recoveryPlan(mw, { recovery: [{ at: H(-7), kind: 'dispatch-sync' }, { at: H(-14), kind: 'dispatch-sync' }] }, T0);
  ok(by(mw, 'actions-sync').status === 'operational' && !mp.some(a => a.kind === 'dispatch-sync') && mp.held.length === 1, 'manifest still stale after two runs: stopped even though the runs succeeded');
  ok(O.recoveryPlan(O.evaluate(lp, null, T0), { recovery: [{ at: H(-30), kind: 'dispatch-sync' }, { at: H(-40), kind: 'dispatch-sync' }] }, T0).some(a => a.kind === 'dispatch-sync'), 'older attempts do not count against the cap');
  ok(O.recoveryPlan(O.evaluate(healthy(), null, T0), {}, T0).length === 0, 'healthy: no action');
}

console.log('Discord bodies');
{
  const g = healthy(); g.gh.sync.runs = [{ event: 'schedule', status: 'completed', conclusion: 'success', created: H(-10.1), updated: H(-10) }];
  let L = O.lifecycle(O.evaluate(g, null, T0), {}, T0); L = O.lifecycle(O.evaluate(g, null, H(6)), { incidents: L.incidents }, H(6));
  const [msg] = O.discordHealth(L.notify, 'https://github.com/x/y/actions/runs/1');
  const e = msg.embeds[0], names = e.fields.map(f => f.name);
  ok(['Severity', 'Component', 'Status', 'Error summary', 'Automated recovery', 'Recommended action', 'Links'].every(n => names.includes(n)) && names.some(n => /Probable cause \(uncertain\)/.test(n)) && e.timestamp, 'alert has every required field; uncertain cause labelled', names);
  ok(msg.allowed_mentions && msg.allowed_mentions.parse.length === 0, 'no mentions');
  const many = Array.from({ length: 23 }, (_, i) => ({ kind: 'new', incident: Object.assign({}, L.notify[0].incident, { id: 'x' + i, summary: 'y'.repeat(900) }) }));
  const msgs = O.discordHealth(many, 'u');
  ok(msgs.every(m => m.embeds.length <= 10 && JSON.stringify(m).length < 6000 + 2000) && msgs.reduce((n, m) => n + m.embeds.length, 0) === 23, 'batched within Discord limits (10 embeds a message)');
  ok(msgs[0].embeds[0].fields.every(f => f.value.length <= 1024), 'field values within 1024 characters');
  const rec = O.discordHealth([{ kind: 'resolved', incident: Object.assign({}, L.notify[0].incident, { resolvedAt: H(7) }) }], 'u')[0].embeds[0];
  ok(/^Recovered/.test(rec.title) && rec.fields.find(f => f.name === 'Severity').value === 'Resolved', 'recovery notice');
  // clan channel: batched, once a day, only with news
  const ch = { fresh: [{ h: '1', n: 'Brand New Gun', t: 'Scout Rifle', at: H(-1), st: 'curated', top: 'Rapid Hit + Kill Clip' }], changes: [] };
  const c1 = O.clanUpdate(ch, {}, T0);
  ok(c1.post && /1 new weapon/.test(c1.post.embeds[0].title) && /Brand New Gun/.test(c1.post.embeds[0].description), 'new weapon posted to the community channel');
  ok(/^D2 Command Center · #d2-command-center/.test(c1.post.embeds[0].footer.text) && !/Roll Check/.test(c1.post.embeds[0].footer.text), '05J: community embed footer is D2 Command Center, channel #d2-command-center');
  ok(!O.clanUpdate(ch, c1.clan, H(2)).post, 'not again within 20 h');
  ok(!O.clanUpdate(ch, c1.clan, H(30)).post, 'nothing new after that: no post');
  ok(!O.clanUpdate({ fresh: [], changes: [{ at: H(-1) }, { at: H(-1) }] }, {}, T0).post, 'a couple of pick changes alone: no post (noise)');
  const wk = O.weekly([{ at: H(-5), s: { 'bungie-api': 'operational' } }, { at: H(-11), s: { 'bungie-api': 'unavailable' } }], intel({ changes: ch, history: [{ at: H(-3), ok: true, published: true }] }), { incidents: {}, resolved: [] }, T0);
  ok(/Weekly/.test(wk.health.embeds[0].title) && /bungie-api 50%/.test(JSON.stringify(wk.health)) && wk.clan && /Brand New Gun/.test(wk.clan.embeds[0].description), 'weekly summary: availability and new weapons');
}

console.log('reports, Claude prompt, issues, change classes');
{
  const x = { id: 'client', component: 'Bungie answers in browsers', label: 'Maintenance required', severity: 'error', origin: 'internal', category: 'data-source', summary: 'Perk change shown differently, member 4611686018467000000',
    cause: 'Card drawn from an answer', certain: false, action: 'Follow docs', firstSeen: T0, lastSeen: H(6), count: 2, recovery: [{ at: T0, what: 'Redrawn from the confirming read' }], labels: ['regression'] };
  const rp = O.report(x);
  for (const w of ['What failed', 'What changed', 'Started', 'Affected files', 'Probable cause (uncertain)', 'Expected vs actual', 'Recovery attempts', 'Potential impact', 'Recommended remediation', 'Relevant tests', 'Upstream']) if (!rp.includes(w)) ok(false, 'report has ' + w);
  ok(rp.includes('perkpanel.js') && !rp.includes('4611686018467000000'), 'report: affected files, ids removed');
  const pr = O.claudePrompt(x);
  ok(/CLAUDE\.md/.test(pr) && /do not push to main/.test(pr) && /live inventory writes/.test(pr) && !/4611686018467000000/.test(pr), 'Claude Code prompt: context, guardrails, sanitized');
  const is = O.issueFor(x, 'https://github.com/x/y/actions/runs/1');
  ok(is.body.includes(O.marker('client')) && is.labels.includes('automation') && is.labels.includes('regression') && is.body.includes('Claude Code troubleshooting prompt'), 'issue: fingerprint marker, labels, prompt');
  const cc = O.classifyChanges(intel({ changes: { fresh: [{ n: 'A', st: 'curated', at: T0 }, { n: 'B', st: 'provisional', at: T0 }], changes: [{ n: 'C', why: 'Perk or frame description changed in the Bungie manifest (needs review)', at: T0 }, { n: 'D', why: 'Picks changed in Aegis', at: T0 }] },
    review: { open: [{ n: 'Explosive Payload', tagged: true }], notes: [{ title: 'Update 9.7.1', status: 'to review' }] } }));
  ok(cc.supported.length === 2 && cc.validation.length === 1 && cc.review.length === 3, 'changes split into supported / validation / review', cc);
}

console.log('sync self-healing');
(async () => {
  {
    const st = {}; const src = { id: 'gig', required: false };
    for (let i = 0; i < 3; i++) S.pauseOrRestore(st, { status: 'failed' }, src, T0);
    ok(st.failStreak === 3 && st.pausedUntil === H(24), 'three failed syncs in a row: optional source paused for 24 h');
    S.pauseOrRestore(st, { status: 'unchanged' }, src, H(25));
    ok(!st.pausedUntil && st.failStreak === 0 && st.restored === H(25), 'first good sync after the pause: restored');
    const rq = {}; for (let i = 0; i < 5; i++) S.pauseOrRestore(rq, { status: 'failed' }, { required: true }, T0);
    ok(!rq.pausedUntil, 'required sources are never paused');
    const hd = (o) => ({ get: k => o[k] || null });
    ok(/incomplete/.test(S.incomplete({ text: 'abc', headers: hd({ 'content-length': '10' }) })), 'shorter than Content-Length: incomplete');
    ok(S.incomplete({ text: 'abc', headers: hd({ 'content-length': '10', 'content-encoding': 'gzip' }) }) === '', 'compressed in transit: not checked');
    ok(S.cleanText('<img src=x onerror=alert(1)>Name`\u0007') === 'img src=x onerror=alert(1)Name', 'curator text stripped of markup and control characters');
    const doc = { schema: S.SCHEMA, counts: { curated: 1, provisional: 0 }, w: { 1: { n: 'Gun', st: 'curated', cur: { pve: [{ a: 'Outlaw', b: 'Rampage', n: 2, by: ['x'] }] } } } };
    ok(S.validateSnapshot(doc).ok, 'valid snapshot passes');
    doc.w[1].cur.pve[0].by = ['<script>']; ok(!S.validateSnapshot(doc).ok, 'markup in a pick: refused');
    doc.w[1].cur.pve[0].by = ['x']; doc.counts.curated = 5; ok(!S.validateSnapshot(doc).ok, 'counts that do not match: refused');
  }
  // the 304 path validates the cached copy and downloads again when it is corrupted
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-')), cache = path.join(tmp, 'cache');
    fs.mkdirSync(path.join(cache, 'src'), { recursive: true });
    fs.writeFileSync(path.join(cache, 'src', 'l.txt'), '<html>broken</html>');
    const good = 'title:x\n' + Array.from({ length: 30 }, (_, i) => 'dimwishlist:item=1&perks=' + i).join('\n');
    const calls = [];
    const fake = async (url, init) => { calls.push(init.headers || {}); const conditional = !!(init.headers || {})['If-None-Match'];
      return conditional ? { status: 304, ok: false, headers: { get: () => null }, text: async () => '' } : { status: 200, ok: true, headers: { get: () => null }, text: async () => good }; };
    const { syncListForTest } = { syncListForTest: null };
    // run one real sync of a single list through run() is heavy; call the exported fetch path through a minimal run
    const regSrc = { id: 'l', name: 'L', url: 'https://example.invalid/l.txt', type: 'dim-wishlist', enabled: true, license: { ok: true }, expect: { minLines: 10 } };
    const data = path.join(tmp, 'data'); fs.mkdirSync(path.join(data, 'intel'), { recursive: true });
    fs.writeFileSync(path.join(cache, 'manifest-index.json'), JSON.stringify({ version: 'm', index: { weapons: {}, plugs: {} } }));
    fs.writeFileSync(path.join(data, 'intel', 'state.json'), JSON.stringify({ schema: 1, sources: { l: { etag: 'E1', lines: 30, version: 'v' } } }));
    const r = await S.run({ data, cache, dryRun: true, log: () => {}, env: {}, http: { fetch: fake, base: 1 }, registry: { sources: [{ id: 'm', type: 'bungie-manifest', url: 'x' }, regSrc] } }).catch(e => ({ err: e.message }));
    ok(calls.length >= 2 && calls[0]['If-None-Match'] === 'E1' && !calls[1]['If-None-Match'] && fs.readFileSync(path.join(cache, 'src', 'l.txt'), 'utf8') === good, 'corrupted cached copy after a 304: downloaded again and replaced', { calls, r });
  }

  console.log('runner with everything faked');
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'opsrun-')), data = path.join(tmp, 'ops-data'), idir = path.join(tmp, 'intel-data');
    fs.mkdirSync(path.join(idir, 'intel'), { recursive: true });
    const I = intel(); for (const [k, v] of Object.entries({ 'state.json': I.state, 'latest.json': I.latest, 'history.json': [], 'review.json': I.review, 'changes.json': { fresh: [{ h: '9', n: 'Brand New Gun', t: 'Scout Rifle', at: H(-1), st: 'curated' }], changes: [] } })) fs.writeFileSync(path.join(idir, 'intel', k), JSON.stringify(v));
    let syncOk = H(-10); const hits = [], posts = [];
    const J = (o, s) => ({ status: s || 200, ok: (s || 200) < 300, json: async () => o, text: async () => JSON.stringify(o) });
    const fake = async (url, init) => {
      init = init || {}; hits.push([init.method || 'GET', url]);
      if (url.includes('discord.com/api/webhooks')){ posts.push([url.includes('/111/') ? 'health' : 'updates', JSON.parse(init.body)]); return { status: 200, ok: true, json: async () => ({}) }; }
      if (url.includes('/Destiny2/Manifest/')) return J({ ErrorCode: 1, ThrottleSeconds: 0, Response: { version: 'm-1' } });
      if (url.includes('GlobalAlerts')) return J({ ErrorCode: 1, Response: [] });
      if (url.includes('OAuth/Authorize')) return { status: 302, ok: false };
      if (new URL(url).host === SITE_HOST) return worker(url, init);
      if (url.endsWith('intel/latest.json')) return J({ version: '20261129-1000-abc123' });
      if (url.endsWith('/actions/workflows/roll-intelligence-sync.yml')) return J({ state: 'active' });
      if (url.includes('roll-intelligence-sync.yml/runs')) return J({ workflow_runs: [{ event: 'schedule', status: 'completed', conclusion: 'success', created_at: syncOk, updated_at: syncOk }] });
      if (url.includes('/dispatches')) return { status: 204, ok: true };
      if (url.includes('tests.yml/runs')) return J({ workflow_runs: [] });
      if (url.endsWith('/commits/main')) return J({ sha: 'abcd1234ffff' });
      if (url.includes('/issues?labels=automation')) return J([]);
      if (/\/issues$/.test(url) && init.method === 'POST') return J({ number: 7 }, 201);
      if (/\/labels$/.test(url)) return J({}, 201);
      return J({}, 404);
    };
    const env = { GITHUB_TOKEN: 'ghs_faketoken0000', GITHUB_REPOSITORY: 'me/repo', BUNGIE_AUTOMATION_API_KEY: 'k'.repeat(32), PROD_KEY_PRESENT: 'true', BUNGIE_CLIENT_ID: '1',
      DISCORD_HEALTH_WEBHOOK_URL: 'https://discord.com/api/webhooks/111/healthTOKEN', DISCORD_UPDATES_WEBHOOK_URL: 'https://discord.com/api/webhooks/222/updatesTOKEN' };
    const logs = []; const log = m => logs.push(m);
    const go = (now, extra) => R.run(Object.assign({ data, intel: idir, env, fetch: fake, log, now, mode: 'health' }, extra));
    let r = await go(T0);
    ok(r.done.some(a => a.kind === 'dispatch-sync' && a.ok) && hits.some(([m, u]) => m === 'POST' && u.includes('roll-intelligence-sync.yml/dispatches')), 'missed sync: catch-up run started');
    ok(posts.filter(p => p[0] === 'health').length === 0, 'first observation: no alert');
    ok(posts.some(p => p[0] === 'updates' && /Brand New Gun/.test(JSON.stringify(p[1]))), 'new weapon posted to the updates webhook');
    const st1 = JSON.parse(fs.readFileSync(path.join(data, 'ops', 'status.json'), 'utf8'));
    ok(st1.components.length > 10 && st1.versions.app === 'abcd1234' && st1.next.sync && st1.recovery[0].kind === 'dispatch-sync', 'status file: components, versions, next sync, recovery history');
    r = await go(H(5));
    ok(posts.filter(p => p[0] === 'health').length === 1, 'second observation: one alert to #d2-system-health');
    ok(!r.done.some(a => a.kind === 'dispatch-sync'), 'catch-up not started twice within the cooldown');
    r = await go(H(7));
    ok(posts.filter(p => p[0] === 'health').length === 1, 'no repeat an hour later');
    syncOk = H(7.5);
    r = await go(H(8));
    const last = posts[posts.length - 1];
    ok(last[0] === 'health' && /Recovered/.test(JSON.stringify(last[1])), 'recovered: one recovery notice');
    const all = JSON.stringify(posts) + fs.readFileSync(path.join(data, 'ops', 'status.json'), 'utf8') + fs.readFileSync(path.join(data, 'ops', 'state.json'), 'utf8') + logs.join('\n');
    ok(!all.includes('healthTOKEN') && !all.includes('updatesTOKEN') && !all.includes('ghs_faketoken') && !all.includes('abcdefABCDEF123456') && !all.includes('k'.repeat(32)), 'no webhook, token, key or config value in posts, files or logs');
    // notify off (diagnostics): an incident is not marked as alerted, so a later run still alerts
    const d2 = path.join(tmp, 'ops2'); syncOk = H(-10);
    await R.run({ data: d2, intel: idir, env, fetch: fake, log, now: T0, mode: 'health', notify: false });
    await R.run({ data: d2, intel: idir, env, fetch: fake, log, now: H(6), mode: 'health', notify: false });
    const s2 = JSON.parse(fs.readFileSync(path.join(d2, 'ops', 'state.json'), 'utf8'));
    ok(s2.incidents['actions-sync'] && !s2.incidents['actions-sync'].notifiedAt, 'notifications off: nothing recorded as sent');
    // a bad webhook secret is refused without a request
    ok(!(await R.discord(fake, 'https://evil.example/hook', {})).ok, 'webhook URL must be a Discord webhook');
    ok(R.nextSlot('17 */6 * * *', '2026-11-29T20:45:00Z') === '2026-11-30T00:17:00.000Z', 'next sync slot');
    // a browser report through the runner
    const d3 = path.join(tmp, 'ops3'); syncOk = H(-1);
    await R.run({ data: d3, intel: idir, env: Object.assign({}, env, { CLIENT_REPORT: JSON.stringify({ v: 1, at: H(-0.5), api: { 'action:InsertSocketPlugFree': { n: 4, thr: 1, p95: 1200 } }, perks: { runs: 4, applied: 3, failed: 1 } }) }), fetch: fake, log, now: T0, mode: 'report' });
    const s3 = JSON.parse(fs.readFileSync(path.join(d3, 'ops', 'status.json'), 'utf8'));
    ok(s3.client && s3.client.api['action:InsertSocketPlugFree'].n === 4 && s3.components.find(c => c.id === 'client').summary.includes('4 perk changes'), 'browser report stored and summarized');
  }

  console.log('the runner: an owner check reaches Discord, never the public files');
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'opsown-')), logs = [], posts = [], asked = [];
    const fake = async (url, init) => { asked.push([(init || {}).method || 'GET', url]); if (new URL(url).host === 'discord.com'){ posts.push(init.body); return { status: 200, ok: true, json: async () => ({}) }; }
      const u = new URL(url); if (u.host === SITE_HOST && u.pathname === '/api/admin') return { status: 403, ok: false, headers: { get: () => null }, text: async () => '{"error":"access_required"}' };
      if (u.host === SITE_HOST || u.host === 'raw.githubusercontent.com') return worker(url, init);
      return { status: 200, ok: true, json: async () => ({ ErrorCode: 1, Response: { version: 'm-1' }, workflow_runs: [] }), text: async () => '{}' }; };
    await R.run({ data: tmp, intel: path.join(tmp, 'none'), env: { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'me/repo', BUNGIE_AUTOMATION_API_KEY: 'k', DISCORD_HEALTH_WEBHOOK_URL: 'https://discord.com/api/webhooks/111/x' }, fetch: fake, log: m => logs.push(m), now: T0 });
    const files = fs.readdirSync(path.join(tmp, 'ops')).map(f => fs.readFileSync(path.join(tmp, 'ops', f), 'utf8')).join('\n');
    ok(posts.some(b => /\/api\/admin/.test(b)), 'the private Discord channel gets the address');
    ok(files.includes('owner-check') && !/\/api\/admin|Cloudflare Access/.test(files + logs.join('\n')) && !asked.some(([m, u]) => m === 'POST' && /\/issues$/.test(u)), 'status, state, history, log and issues do not', logs);
  }

  console.log('the runner and hosting');
  {
    const logs = [], sent = [];
    const fake = async (url, init) => { sent.push([(init || {}).method || 'GET', url]); return { status: 204, ok: true, json: async () => ({}) }; };
    const done = await R.doRecovery(fake, { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'me/repo' }, [{ kind: 'dispatch-pages', sha: LIVE, what: 'x' }, { kind: 'deploy', what: 'y' }], false, m => logs.push(m));
    ok(sent.length === 0 && done.every(a => !a.ok && /not an action/.test(a.note)), 'an action the monitor may not take is refused by the runner, and nothing is sent', { sent, done });
    const walls = []; const site = await R.probeSite(async (u, i) => { walls.push([u, i]); return worker(u, i); });
    ok(site.build === 'abcd1234' && site.admin.length === 6 && site.admin.every(r => r.ok) && site.rows.every(r => r.ok), 'the site probe reads the Worker: build, configuration, data, session, admin protection', site);
    ok(walls.every(([, i]) => !((i || {}).method) && !JSON.stringify((i || {}).headers || {}).match(/key|auth/i)), 'with plain requests that carry no key', walls.length);
  }
  {
    // a 5xx answer to a dispatch is never retried (a retry could start two runs)
    let posts = 0;
    const fake = async (url, init) => { posts++; return { status: 502, ok: false }; };
    const r = await R.gh(fake, { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'me/repo' }, '/actions/workflows/roll-intelligence-sync.yml/dispatches', { method: 'POST', body: '{}' });
    ok(r.status === 502 && posts === 1, 'a GitHub write answered 502 is sent once, never retried', posts);
  }

  console.log('probeBungie: automation key isolation (Dec 19 2026 corrective pass, items 5/6)');
  {
    // the captured key is compared and reduced to a boolean before it ever reaches a log line -- CodeQL's
    // js/clear-text-logging rule flags any value read from an X-API-Key header that reaches console.log, even
    // a synthetic test string, so the raw value itself is never passed to ok()'s own logging path.
    const seen = [];
    const fake = async (url, init) => {
      const key = init && init.headers && init.headers['X-API-Key'];
      seen.push({ url, keyMatchesExpected: key === 'synthetic-automation-key-aaaa', redirect: init && init.redirect });
      if (url.includes('GlobalAlerts')) return { status: 200, ok: true, json: async () => ({ Response: [] }) };
      return { status: 200, ok: true, json: async () => ({ ErrorCode: 1, Response: { version: 'v1' } }) };
    };
    const out = await R.probeBungie(fake, 'synthetic-automation-key-aaaa');
    ok(out.ok && seen.length === 2 && seen.every(s => s.keyMatchesExpected),
      'probeBungie sends exactly the key it was given, on both calls it makes', seen);
    ok(seen.every(s => s.redirect === 'manual'), 'probeBungie never follows a redirect on either key-bearing call', seen);

    const noKey = await R.probeBungie(fake, undefined);
    ok(noKey.noKey === true && !noKey.ok, 'no key given: a distinct, certain noKey result, never a network call', noKey);

    // item 5: a 401/403-rejecting upstream is classified as not ok; the header capture (reduced to a boolean
    // before logging, same discipline as above) proves the exact key passed in was what was sent on every
    // attempt, not a different value substituted in on retry or rejection.
    const rejectKeysOk = [];
    const reject = async (url, init) => { const k = init && init.headers && init.headers['X-API-Key']; rejectKeysOk.push(k === 'synthetic-automation-key-bbbb'); return (url.includes('GlobalAlerts') ? { status: 403, ok: false, json: async () => ({}) } : { status: 401, ok: false, json: async () => ({ ErrorCode: 2101, ErrorStatus: 'ApiKeyMissingFromRequest' }) }); };
    const rOut = await R.probeBungie(reject, 'synthetic-automation-key-bbbb');
    ok(!rOut.ok && rOut.http === 401, 'a rejected (401) automation key probe is reported as not ok, never silently treated as healthy', rOut);
    ok(rejectKeysOk.length > 0 && rejectKeysOk.every(Boolean), 'every attempt against the rejecting upstream sent exactly the key passed in, never a different value', rejectKeysOk);

    // item 5: throttling (429 / ErrorCode 36) is reported, not retried into a different key; same header-key
    // proof as above, across every retry attempt the throttle backoff makes.
    const throttleKeysOk = [];
    const throttle = async (url, init) => { const k = init && init.headers && init.headers['X-API-Key']; throttleKeysOk.push(k === 'synthetic-automation-key-cccc'); return (url.includes('GlobalAlerts') ? { status: 200, ok: true, json: async () => ({ Response: [] }) } : { status: 429, ok: false, json: async () => ({ ErrorCode: 36, ThrottleSeconds: 1 }) }); };
    const tOut = await R.probeBungie(throttle, 'synthetic-automation-key-cccc');
    ok(!tOut.ok && tOut.errorCode === 36 && throttleKeysOk.length > 0, 'a throttled (429, ErrorCode 36) automation key probe is reported as not ok', tOut);
    ok(throttleKeysOk.every(Boolean), 'every attempt against the throttling upstream (retries included) sent exactly the key passed in, never a different value', throttleKeysOk);
  }

  console.log('secret scan');
  {
    const sc = require('../tools/ops/secretscan.js');
    const hook = 'https://discord.com/api/webhooks/' + '123456789012' + '/' + 'abcdefghijklmnopqrstuvwxyz0123';
    ok(sc.RULES.find(r => r[0] === 'Discord webhook URL')[1].test(hook) && sc.RULES.find(r => r[0] === 'GitHub token')[1].test('ghp_' + 'A'.repeat(36)), 'patterns match the secret shapes');
    ok(!sc.RULES.some(([, re]) => re.test('const ghp = "ghp_x"; webhook: secrets.DISCORD_HEALTH_WEBHOOK_URL')), 'no false positive on names and fakes');
    const r = sc.scan(path.join(__dirname, '..'));
    ok(r.findings.length === 0, 'repository: no committed secrets', r.findings);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
