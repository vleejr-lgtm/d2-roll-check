#!/usr/bin/env python3
"""Daily frontend smoke check of the live site (ops-monitor.yml, integrity mode).

Opens each public page signed out in headless Chromium, at desktop and mobile widths, and records uncaught
script errors (pageerror) and first-party asset problems: a failed request or an HTTP >=400 response for
this site's own files. Bungie is never called for real: every bungie.net request, and every request to the
site's own public Bungie gateway (/api/public/), is answered here with Bungie's own maintenance message, so
the check also covers the pages' API error handling, costs no Bungie quota, uses up none of the gateway's
limit and never touches an account. (run.js asks the real gateway once per run.) Only the site itself and its published data on GitHub load; a request to any
other host is blocked. No sign-in, no storage of anything personal.

A page+width combination that hits any first-party problem on its first load is retried once, bounded
(05M M25): if the retry is clean, the first attempt is recorded only as transient evidence -- never treated
as proof the site is broken, and never counted against the pages[] summary ops.js reads. If the retry ALSO
has a problem, it is reported as a repeated failure -- real evidence worth investigating, but phrased as
"failed twice", never asserted as a permanently missing asset (a longer but still temporary outage looks
the same from here).

pages[] keeps the exact shape existing consumers (tools/ops/ops.js) already read: name -> list of error
strings, empty means clean. transient{} is new and purely diagnostic; nothing reads it today.

Usage: python tools/ops/smoke.py <out.json> [base url]"""
import asyncio, json, sys, time
from urllib.parse import urlsplit
from netguard import host_of, is_local, on_host
from playwright.async_api import async_playwright

BASE = sys.argv[2] if len(sys.argv) > 2 else 'https://d2rc-app-production.d2commandcenter.workers.dev/'
PAGES = ['index.html', 'index.html#lookup', 'index.html#settings', 'today.html', 'vendors.html', 'armor.html',
         'vault.html', 'character.html', 'tower.html', 'shaders.html',
         'loadouts.html', 'loadouts.html#optimizer', 'migrate.html']
VIEWPORTS = [('desktop', 1366, 900), ('mobile', 390, 844)]
# ops-monitor.yml's own step gives this script 9 minutes (540s) total, browser install already a separate
# step. The deadline below is only checked BETWEEN combos, never inside check()'s own bounded retry, so the
# one combo already running when the deadline hits still finishes its worst case: up to 2 attempts x ~49s
# (45s goto timeout + 4s settle) = ~98s, plus browser launch/close and the final write (~10s). 300 + 98 + 10
# = ~408s, a comfortable margin under the 540s hard limit even in a widespread outage where every combo
# fails. This deadline stops starting new checks well before that hard timeout would kill the whole run and
# lose every result, so a real, ongoing outage still writes out.json with whatever it found plus which
# combos it never got to -- the exact evidence this check exists to keep.
DEADLINE_SECONDS = 300
# besides this machine, the only hosts that really load: the site itself and its published data
LOAD = {host_of(BASE), 'raw.githubusercontent.com'}
MAINT = json.dumps({'ErrorCode': 5, 'ErrorStatus': 'SystemDisabled', 'Message': 'This system is temporarily disabled for maintenance (ops smoke check).', 'ThrottleSeconds': 0, 'Response': None})


def _first_party(url):
    """The exact same test the route handler below uses to decide what's "ours": this machine's own
    servers (is_local, e.g. a local build under test) or the published site/data hosts (LOAD). Shared so
    the asset-problem listeners can never drift out of sync with what the route handler actually lets
    through -- found live: an earlier version only checked LOAD, so running this against a local build
    (as the project's own review process does before merging a smoke.py change) silently detected no
    asset problems at all."""
    return is_local(url) or host_of(url) in LOAD


def _gateway(url):
    """The site's own public Bungie gateway: answered here like bungie.net itself, never sent."""
    return _first_party(url) and urlsplit(url).path.startswith('/api/public/')


def _asset(url):
    return _first_party(url) and not _gateway(url)


DATA_HOST, DATA_PATH = 'raw.githubusercontent.com', '/vleejr-lgtm/d2-roll-check/intel-data'


def _snapshot(url):
    """The path of a published roll data snapshot file (/intel/v/...) on the site or on GitHub, else ''."""
    path = urlsplit(url).path
    if host_of(url) == DATA_HOST: path = path[len(DATA_PATH):] if path.startswith(DATA_PATH + '/') else ''
    return path if path.startswith('/intel/v/') else ''


async def load_once(b, name, width, height):
    """One attempt. Returns (page_errors, asset_problems): page_errors is uncaught script errors
    (pageerror, as before); asset_problems is this site's OWN requests that failed outright or answered
    >=400 -- never bungie.net, which is intentionally mocked as a 503 maintenance response and is not a
    first-party asset problem at all."""
    ctx = await b.new_context(viewport={'width': width, 'height': height}, service_workers='block')
    pg = await ctx.new_page()
    page_errors, asset_problems = [], []
    # A Worker build does not carry the snapshots: the pages ask the site, get a 404, and load the same file from GitHub
    # (core.js loadIntel). That 404 is a problem only when GitHub did not deliver the file either.
    missing, delivered = [], set()

    async def route(rt):
        if on_host(rt.request.url, 'bungie.net') or _gateway(rt.request.url):
            return await rt.fulfill(status=503, body=MAINT, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'})
        if _first_party(rt.request.url):
            return await rt.continue_()
        return await rt.abort()
    await pg.route('**/*', route)
    pg.on('pageerror', lambda e: page_errors.append(str(e)[:300]))
    # Playwright's Python API gives req.failure as a plain string (unlike the JS API's {errorText} object)
    def failed(req):
        if _snapshot(req.url) and host_of(req.url) != DATA_HOST: missing.append((_snapshot(req.url), req.url))
        elif _asset(req.url): asset_problems.append(req.url + ': ' + (req.failure or 'failed'))
    pg.on('requestfailed', failed)

    def answered(resp):
        snap = _snapshot(resp.url)
        if snap and resp.status == 200: delivered.add(snap)
        elif snap and resp.status == 404 and host_of(resp.url) != DATA_HOST: missing.append((snap, resp.url))
        elif resp.status >= 400 and _asset(resp.url): asset_problems.append(resp.url + ': HTTP ' + str(resp.status))
    pg.on('response', answered)
    try:
        await pg.goto(BASE + name, wait_until='load', timeout=45000)
        await pg.wait_for_timeout(4000)
    except Exception as e:
        page_errors.append('did not load: ' + str(e)[:200])
    await ctx.close()
    asset_problems += sorted({url + ': not on the site, and not delivered by GitHub either' for snap, url in missing if snap not in delivered})
    return page_errors, asset_problems


def classify(errs1, assets1, errs2=None, assets2=None):
    """Pure decision, no browser involved (05M M25): bounded retry (one retry, never more). A clean first
    attempt needs no second. A clean second attempt makes the first transient evidence, not a failure --
    never asserted as proof the site is broken. Two problems in a row is a repeated failure, reported as
    "failed twice", never as a permanently missing asset. Returns (clean_errors, transient_evidence) where
    clean_errors is the exact list tools/ops/ops.js already expects (empty on success or on a transient
    recovery; the combined second-attempt evidence when still failing)."""
    if not errs1 and not assets1:
        return [], None
    if errs2 is None and assets2 is None:
        raise ValueError('a second attempt is required once the first one has a problem')
    if not errs2 and not assets2:
        return [], {'recovered_on_retry': True, 'first_attempt': errs1 + assets1}
    return errs2 + assets2, {'recovered_on_retry': False, 'attempt_1': errs1 + assets1, 'attempt_2': errs2 + assets2}


async def check(b, name, width, height):
    """Loads once; only retries (bounded, once) when the first attempt had a problem. See classify()."""
    errs1, assets1 = await load_once(b, name, width, height)
    if not errs1 and not assets1:
        return classify(errs1, assets1)
    errs2, assets2 = await load_once(b, name, width, height)
    return classify(errs1, assets1, errs2, assets2)


def _write(out):
    with open(sys.argv[1], 'w', encoding='utf8') as f:
        json.dump(out, f, indent=1)


async def main():
    # pages[] keeps its exact prior shape (ops.js compatibility, see module docstring); unchecked[] is new
    # and purely diagnostic -- the combos this run never got to, so a real, ongoing outage that runs past
    # the deadline still produces real evidence for what it DID check, rather than nothing at all.
    # ran starts False and is set True only once the loop below has finished (normally, deadline included --
    # not on an exception): writing a file that claims ran: true after a crash would read to ops.js as a
    # genuinely healthy, fully-checked run (0 checks, 0 failures), exactly during the kind of outage this
    # check exists to catch. A crash now reports the same as "never ran at all" did before this deadline
    # existed (ops.js's own "Checked daily (integrity run)" / skipped path), not a false all-clear.
    out = {'ran': False, 'base': BASE, 'pages': {}, 'transient': {}, 'unchecked': []}
    start = time.monotonic()
    try:
        async with async_playwright() as p:
            print('smoke: starting the browser', flush=True)
            b = await p.chromium.launch()
            try:
                for name in PAGES:
                    for label, w, h in VIEWPORTS:
                        key = name + ' (' + label + ')'
                        if time.monotonic() - start > DEADLINE_SECONDS:
                            print('smoke: deadline reached, not starting', key, flush=True)
                            out['unchecked'].append(key)
                            continue
                        print('smoke: opening', key, flush=True)
                        errs, evidence = await check(b, name, w, h)
                        out['pages'][key] = errs
                        if evidence is not None:
                            out['transient'][key] = evidence
                out['ran'] = True
            finally:
                await b.close()
    finally:
        # always written, even on a timeout, a page crash, or any other exception mid-run -- the whole
        # point of this deadline is to keep diagnostic evidence out of an outage, not lose it to one
        _write(out)
    # out['pages'][key] is already [] for a transient (recovered-on-retry) result -- see check() -- so this
    # is exactly the set still failing after the bounded retry, never a claim about permanence
    repeated = {k: v for k, v in out['pages'].items() if v}
    recovered = [k for k, v in out['transient'].items() if v.get('recovered_on_retry')]
    print('smoke:', len(out['pages']), 'checks,', len(recovered), 'transient (recovered on retry),', len(repeated), 'repeated failures,', len(out['unchecked']), 'unchecked', json.dumps(repeated)[:1500])

if __name__ == '__main__':
    # guarded so classify() can be imported directly for its own unit test (tests/e2e_smoke_classify.py)
    # without launching a real browser or needing sys.argv[1] to be an output path
    asyncio.run(main())
