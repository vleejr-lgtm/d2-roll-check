#!/usr/bin/env node
/* Is production exposed exactly as intended? The player site is PUBLIC (owner decision, Dec 21 2026); the admin console and its
   API are PRIVATE behind Cloudflare Access. Plain signed out GET requests, no Cloudflare token, no Bungie key, nothing changed.
   Used by deploy-production.ps1 after a deployment and by the operations monitor (tools/ops/run.js).

   Admin (each path must be answered by Cloudflare Access itself, with its login page for this very host):
     /admin  /admin/  /api/admin  /api/admin/overview, and two other spellings the app would treat as the console
     Everything else fails. A refusal by the app itself is not accepted: it would mean the request got past Access and only the app's
     own check stopped it. `open` marks what proves that (a page, the app's own answer, a redirect elsewhere); an outage page, a rate
     limit or a refusal from in front of the app proves nothing either way and is only "not confirmed".
   Site (a signed out player must get the real, key free production build):
     /                      the page, or this host's own /index.html
     /index.html            the page; with --build every version stamp in it is that build
     /config.js             the Worker build without a Bungie key, not a staging build
     /api/public/manifest   Bungie's answer through the public gateway
     /api/session           signed out

   What it cannot see: whether the admin application asks for a second factor. Access shows the same login address with and without
   it, and an application can inherit a disabled organization setting. That stays a check by the owner at each release: open the
   admin console in a private window and confirm the second factor is asked. The app verifies its own passkey step as well.

   Usage: node tools/deploy/verify-production-access.js --host <hostname> [--build <build id>] [--admin-only] [--wait <seconds>]
   --wait repeats only the site checks until they pass or the time is up (new files can take a moment to be served everywhere).
   Exit: 0 all as intended | 2 usage | 3 admin protection not confirmed (also when the site checks fail) | 4 only site checks failed
         | 5 the only failure is Bungie's own maintenance.
   Prints statuses, host names and build ids, never a response body. */
'use strict';

const ADMIN_PATHS = ['/admin', '/admin/', '/api/admin', '/api/admin/overview', '/ADMIN', '/%61dmin'];
const MAINTENANCE = 5;   // Bungie's SystemDisabled
const HOST = /^[a-z0-9]([a-z0-9.-]{0,250}[a-z0-9])?$/;
const BUILD = /^[0-9a-f]{6,40}(-\d+)?$/;
const REQUEST_MS = 15000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// one signed out GET; redirects are read, never followed. A network failure is asked once more, an answer never is.
async function get(fetchImpl, url){
  for (let i = 0; ; i++){
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), REQUEST_MS), t0 = Date.now();
    try {
      const r = await fetchImpl(url, { redirect: 'manual', cache: 'no-store', signal: ctl.signal });
      const body = await r.text(); return { status: r.status, location: r.headers.get('location') || '', body, ms: Date.now() - t0 };
    } catch (e){ if (i) return { error: e && e.name === 'AbortError' ? 'timed out' : 'request failed' }; }
    finally { clearTimeout(tm); }
  }
}
const target = (loc, host) => { try { return new URL(loc, 'https://' + host); } catch { return null; } };
const isRedirect = a => a.status >= 300 && a.status < 400;
const isAccessHost = u => !!u && /^[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/.test(u.hostname);

// ok only for Cloudflare Access's own login redirect for this host. open: something else answered, so Access did not stop it.
function classifyAdmin(a, host){
  if (a.error) return { ok: false, open: false, detail: a.error + ', so protection is not confirmed' };
  if (isRedirect(a)){
    const u = target(a.location, host);
    if (isAccessHost(u) && u.protocol === 'https:' && u.pathname === '/cdn-cgi/access/login/' + host) return { ok: true, open: false, detail: 'Cloudflare Access login' };
    return { ok: false, open: true, detail: 'redirect to ' + (u ? u.hostname + (isAccessHost(u) ? ', but not the login for this host' : '') : 'an unreadable address') + ', not the Cloudflare Access login' };
  }
  const j = json(a), app = (j && typeof j.error === 'string') || /<title>Command operations/i.test(a.body), open = app || (a.status >= 200 && a.status < 300);
  return { ok: false, open, detail: 'HTTP ' + a.status + (open ? ' from behind Cloudflare Access: the request was not stopped at the edge' : ', not the Cloudflare Access login: protection is not confirmed') };
}
const walled = (a, host) => isRedirect(a) && isAccessHost(target(a.location, host));
const json = a => { try { return JSON.parse(a.body); } catch { return null; } };
const isPage = a => a.status === 200 && /^\s*<!doctype html/i.test(a.body);
const stamps = body => [...new Set([...body.matchAll(/\?v=([A-Za-z0-9_-]+)/g)].map(m => m[1]))];
const WALL = 'Cloudflare Access asks players to log in: the site is not public';
const plain = a => a.error || 'HTTP ' + a.status;

async function checkAdmin(host, fetchImpl){
  return Promise.all(ADMIN_PATHS.map(async p => Object.assign({ group: 'admin', id: p, what: 'admin protection on ' + p }, classifyAdmin(await get(fetchImpl, 'https://' + host + p), host))));
}
async function checkSite(host, fetchImpl, build){
  const at = p => get(fetchImpl, 'https://' + host + p);
  const [root, page, cfg, api, ses] = await Promise.all([at('/'), at('/index.html'), at('/config.js'), at('/api/public/manifest'), at('/api/session')]);
  const row = (id, what, a, ok, detail, more) => Object.assign({ group: 'site', id, what, ok: !!ok && !walled(a, host), detail: walled(a, host) ? WALL : detail, walled: walled(a, host), status: a.status || 0, ms: a.ms || 0 }, more);
  const u = isRedirect(root) ? target(root.location, host) : null;
  const rootOk = isPage(root) || (!!u && u.protocol === 'https:' && u.host === host && u.pathname === '/index.html');
  const v = page.body ? stamps(page.body) : [];
  const pageOk = isPage(page) && v.length === 1 && (build ? v[0] === build : BUILD.test(v[0]));
  const c = cfg.body || '', keyExposed = /apiKey/i.test(c);
  const cfgOk = cfg.status === 200 && /D2RC_CONFIG/.test(c) && /\bcloud:\s*true\b/.test(c) && /\bgatewayReads:\s*true\b/.test(c) && !keyExposed && !/\bstaging:/.test(c);
  const m = api.body ? json(api) : null, apiOk = api.status === 200 && !!m && m.ErrorCode === 1 && !!(m.Response && m.Response.version);
  const s = ses.body ? json(ses) : null;
  return [
    row('root', 'the site opens on /', root, rootOk, rootOk ? 'opens' : u ? 'redirect to ' + u.hostname : plain(root)),
    row('page', 'the page is ' + (build ? 'build ' + build : 'a stamped build'), page, pageOk, page.status === 200 ? (v.length ? 'serves build ' + v.slice(0, 3).join(', ').slice(0, 80) : 'no version stamp found') : plain(page), { build: v.length === 1 && BUILD.test(v[0]) ? v[0] : '' }),
    row('config', 'configuration without a Bungie key', cfg, cfgOk, cfgOk ? 'no key, production' : keyExposed ? 'a Bungie key field is in config.js' : cfg.status === 200 ? 'not the production Worker configuration' : plain(cfg), { keyExposed }),
    row('api', 'game data through the public gateway', api, apiOk, apiOk ? 'Bungie answered' : m && Number.isInteger(m.ErrorCode) ? 'Bungie answered with error ' + m.ErrorCode : plain(api), { bungieError: m && Number.isInteger(m.ErrorCode) && m.ErrorCode !== 1 ? m.ErrorCode : 0 }),
    row('session', 'signed out without a session', ses, ses.status === 200 && !!s && s.signedIn === false, ses.status === 200 ? (s && s.signedIn === false ? 'signed out' : 'unexpected answer') : plain(ses))
  ];
}
async function main(o){
  const f = o.fetch || fetch, admin = await checkAdmin(o.host, f);
  if (o.adminOnly) return admin;
  const end = Date.now() + (o.waitMs || 0);
  let site = await checkSite(o.host, f, o.build);
  while (!site.every(r => r.ok || r.bungieError === MAINTENANCE) && Date.now() < end){ await (o.sleep || sleep)(5000); site = await checkSite(o.host, f, o.build); }
  return [...admin, ...site];
}
function exitCode(rs){
  const admin = rs.filter(r => r.group === 'admin'), bad = rs.filter(r => !r.ok);
  if (!admin.length || bad.some(r => r.group === 'admin')) return 3;
  return !bad.length ? 0 : bad.every(r => r.id === 'api' && r.bungieError === MAINTENANCE) ? 5 : 4;
}

if (require.main === module){
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] || '' : ''; };
  const host = arg('--host'), build = arg('--build'), wait = arg('--wait') || '0';
  if (!HOST.test(host) || (a.includes('--build') && !BUILD.test(build)) || !/^\d{1,3}$/.test(wait)){
    console.error('usage: node verify-production-access.js --host <hostname> [--build <build id>] [--admin-only] [--wait <seconds>]'); process.exit(2); }
  main({ host, build, adminOnly: a.includes('--admin-only'), waitMs: +wait * 1000 }).then(rs => {
    for (const r of rs) console.log((r.ok ? 'ok   ' : 'FAIL ') + r.what + ': ' + r.detail);
    process.exitCode = exitCode(rs);
  }, () => { console.error('FAIL the check itself stopped'); process.exitCode = 3; });
}
module.exports = { main, checkAdmin, checkSite, classifyAdmin, exitCode, ADMIN_PATHS, MAINTENANCE };
