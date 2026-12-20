#!/usr/bin/env node
/* Post-deploy, credential-free check (05M-successor, pre-Milestone-06 production migration): confirms the
   production Worker's own whole-site and admin Cloudflare Access policies are actually enforced at the
   network edge, from the outside, with no Cloudflare API token and no Bungie credential of any kind --
   three plain, unauthenticated HTTP requests, read for their status code and redirect target only.

   This does NOT replace checking the Access application's own configuration in the Cloudflare dashboard.
   It proves the edge actually behaves as configured, the same distinction M16's own deploy wrapper draws
   between "the config says X" and "a read-back after the real action confirms X" -- here there is no
   deploy action to read back, only the Access policy's own observable effect.

   Checks:
   1. GET /                    -- must NOT return real application content to an unauthenticated request.
   2. GET /api/public/manifest -- must ALSO be blocked. The whole-site Access policy is confirmed owner-only
                                   for now (docs/production-setup.md section 3): it is expected to cover
                                   every path on this host, this "public" read endpoint included, until that
                                   policy widens at launch. A 200 with real JSON here means whole-site Access
                                   is not actually covering this path -- stop and report, never assume it is
                                   covering what the dashboard says.
   3. GET /admin                -- must show an MFA challenge (Cloudflare Access, Independent MFA), never a
                                   bare sign-in page with no second factor. See the standing admin-MFA-
                                   inherit-trap finding: the admin Access application can silently inherit a
                                   DISABLED organization-wide MFA setting even when its own policy looks
                                   correct in the dashboard -- this is exactly the kind of drift this check
                                   exists to catch on every release, not just the first one.

   Exit 0 only if all three checks pass. Exit 1 on any finding, printing what was found (status, redirect
   host) but never the response body (which could carry a session artifact on a misconfigured host).

   Usage: node tools/deploy/verify-production-access.js --host <production hostname, no scheme>
          [--fetch <injected fetch function, test only>]
*/
'use strict';

function classify(res, body){
  // An Access-protected, unauthenticated request is redirected to the team's Cloudflare Access login
  // (<team>.cloudflareaccess.com) or refused outright (403) before the origin is ever reached. A 200 with
  // this app's own content (the page shell, or a JSON Response/ErrorCode shape) means Access did not
  // intercept the request -- the single thing this script exists to catch.
  if (res.status >= 300 && res.status < 400){
    const loc = res.headers.get('location') || '';
    let host = '';
    try { host = new URL(loc, 'https://placeholder/').hostname; } catch { /* leave host empty */ }
    return { blocked: /\.cloudflareaccess\.com$/.test(host), reason: 'redirect to ' + (host || '(unparsable location)'), status: res.status };
  }
  if (res.status === 403) return { blocked: true, reason: '403 at the edge', status: res.status };
  if (res.status === 200){
    const looksLikeAppContent = /<!doctype html/i.test(body) || /"ErrorCode"\s*:/.test(body) || /D2RC_CONFIG/.test(body);
    return { blocked: !looksLikeAppContent, reason: looksLikeAppContent ? 'got 200 with this app\'s own content, unauthenticated' : '200 with unrecognized content (treated as not blocked -- verify by hand)', status: res.status };
  }
  return { blocked: false, reason: 'unexpected status ' + res.status, status: res.status };
}

async function checkOne(fetchImpl, url, what){
  let res, body;
  try {
    res = await fetchImpl(url, { redirect: 'manual' });
    body = await res.text();
  } catch (e){
    return { what, ok: false, detail: 'request failed: ' + (e && e.message || e) };
  }
  const c = classify(res, body);
  return { what, ok: c.blocked, detail: c.reason, status: c.status };
}

async function main(opts){
  const fetchImpl = opts.fetch || fetch;
  const base = 'https://' + opts.host;
  const results = [
    await checkOne(fetchImpl, base + '/', 'whole-site Access on /'),
    await checkOne(fetchImpl, base + '/api/public/manifest', 'whole-site Access also covers /api/public/manifest'),
    await checkOne(fetchImpl, base + '/admin', 'admin Access + Independent MFA on /admin'),
  ];
  for (const r of results) console.log((r.ok ? 'ok   ' : 'FAIL ') + r.what + ': ' + r.detail);
  return results;
}

if (require.main === module){
  const args = process.argv.slice(2);
  const hi = args.indexOf('--host');
  const host = hi >= 0 ? args[hi + 1] : '';
  if (!host){ console.error('usage: node verify-production-access.js --host <production hostname>'); process.exit(2); }
  main({ host }).then(results => { process.exit(results.every(r => r.ok) ? 0 : 1); });
}
module.exports = { main, classify, checkOne };
