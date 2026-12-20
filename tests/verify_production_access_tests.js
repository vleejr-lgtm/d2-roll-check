// Tests for tools/deploy/verify-production-access.js against a fake fetch -- no real network, no Cloudflare
// account, nothing deployed. Run: node tests/verify_production_access_tests.js
'use strict';
const { main } = require('../tools/deploy/verify-production-access.js');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };

function fakeFetch(responses){
  return async (url) => {
    const path = new URL(url).pathname;
    const r = responses[path] || { status: 404, headers: {}, body: '' };
    return {
      status: r.status,
      headers: { get: k => (r.headers || {})[k.toLowerCase()] || null },
      text: async () => r.body || '',
    };
  };
}

(async () => {
  console.log('1. every path correctly protected -- all pass');
  {
    const f = fakeFetch({
      '/': { status: 302, headers: { location: 'https://acme.cloudflareaccess.com/cdn-cgi/access/login/...' } },
      '/api/public/manifest': { status: 302, headers: { location: 'https://acme.cloudflareaccess.com/cdn-cgi/access/login/...' } },
      '/admin': { status: 302, headers: { location: 'https://acme.cloudflareaccess.com/cdn-cgi/access/login/...' } },
    });
    const r = await main({ host: 'd2rc-app-production.d2commandcenter.workers.dev', fetch: f });
    ok(r.every(x => x.ok), 'all three paths report blocked', r);
  }

  console.log('2. a 403 at the edge also counts as blocked');
  {
    const f = fakeFetch({ '/': { status: 403 }, '/api/public/manifest': { status: 403 }, '/admin': { status: 403 } });
    const r = await main({ host: 'x', fetch: f });
    ok(r.every(x => x.ok), 'a bare 403 is accepted as blocked', r);
  }

  console.log('3. an unauthenticated 200 with real app content is a FAILURE, not a pass');
  {
    const f = fakeFetch({
      '/': { status: 200, body: '<!doctype html><html><body>D2 Command Center</body></html>' },
      '/api/public/manifest': { status: 302, headers: { location: 'https://acme.cloudflareaccess.com/x' } },
      '/admin': { status: 302, headers: { location: 'https://acme.cloudflareaccess.com/x' } },
    });
    const r = await main({ host: 'x', fetch: f });
    ok(r[0].ok === false, 'the home page returning real HTML unauthenticated is reported as not blocked', r[0]);
    ok(r[1].ok && r[2].ok, 'the other two still pass independently', [r[1], r[2]]);
  }

  console.log('4. an unauthenticated 200 with the app\'s own API error shape is also a failure');
  {
    const f = fakeFetch({
      '/': { status: 302, headers: { location: 'https://acme.cloudflareaccess.com/x' } },
      '/api/public/manifest': { status: 200, body: '{"ErrorCode":1,"Response":{"version":"x"}}' },
      '/admin': { status: 302, headers: { location: 'https://acme.cloudflareaccess.com/x' } },
    });
    const r = await main({ host: 'x', fetch: f });
    ok(r[1].ok === false, 'the public manifest route answering real JSON unauthenticated is reported as not blocked', r[1]);
  }

  console.log('5. negative control: a redirect to a NON-Access host must not be accepted as blocked');
  {
    // proves classify() checks the redirect TARGET, not merely "it redirected somewhere" -- an attacker-
    // controlled or misconfigured redirect (e.g. to a login phishing page) must not read as "safe"
    const f = fakeFetch({
      '/': { status: 302, headers: { location: 'https://not-cloudflare-access.example.com/login' } },
      '/api/public/manifest': { status: 302, headers: { location: 'https://acme.cloudflareaccess.com/x' } },
      '/admin': { status: 302, headers: { location: 'https://acme.cloudflareaccess.com/x' } },
    });
    const r = await main({ host: 'x', fetch: f });
    ok(r[0].ok === false, 'a redirect to a non-cloudflareaccess.com host is reported as not blocked', r[0]);
  }

  console.log('6. a request that fails outright is reported as a failure, never silently skipped');
  {
    const f = async () => { throw new Error('ECONNREFUSED'); };
    const r = await main({ host: 'x', fetch: f });
    ok(r.every(x => x.ok === false), 'every check fails loudly rather than being treated as passing', r);
  }

  console.log('\n%d ok, %d failed', pass, fail);
  process.exit(fail ? 1 : 0);
})();
