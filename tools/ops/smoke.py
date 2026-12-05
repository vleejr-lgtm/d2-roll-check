#!/usr/bin/env python3
"""Daily frontend smoke check of the live site (ops-monitor.yml, integrity mode).

Opens each public page signed out in headless Chromium and records uncaught script errors (pageerror). Bungie is never
called: every bungie.net request is answered with Bungie's own maintenance message, so the check also covers the
pages' API error handling, costs no Bungie quota and never touches an account. Only the site itself and its published data on
GitHub load; a request to any other host is blocked. No sign-in, no storage of anything personal.

Usage: python tools/ops/smoke.py <out.json> [base url]"""
import asyncio, json, sys
from netguard import host_of, is_local, on_host
from playwright.async_api import async_playwright

BASE = sys.argv[2] if len(sys.argv) > 2 else 'https://vleejr-lgtm.github.io/d2-roll-check/'
PAGES = ['index.html', 'index.html#lookup', 'index.html#settings', 'today.html', 'vendors.html', 'armor.html', 'vault.html', 'character.html', 'tower.html', 'shaders.html']
# besides this machine, the only hosts that really load: the site itself and its published data
LOAD = {host_of(BASE), 'raw.githubusercontent.com'}
MAINT = json.dumps({'ErrorCode': 5, 'ErrorStatus': 'SystemDisabled', 'Message': 'This system is temporarily disabled for maintenance (ops smoke check).', 'ThrottleSeconds': 0, 'Response': None})

async def main():
    out = {'ran': True, 'base': BASE, 'pages': {}}
    async with async_playwright() as p:
        print('smoke: starting the browser', flush=True)
        b = await p.chromium.launch()
        for name in PAGES:
            print('smoke: opening', name, flush=True)
            ctx = await b.new_context(viewport={'width': 1366, 'height': 900}, service_workers='block')
            pg = await ctx.new_page()
            errs = []
            async def route(rt):
                if on_host(rt.request.url, 'bungie.net'):
                    return await rt.fulfill(status=503, body=MAINT, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'})
                if is_local(rt.request.url) or host_of(rt.request.url) in LOAD:
                    return await rt.continue_()
                return await rt.abort()
            await pg.route('**/*', route)
            pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
            try:
                await pg.goto(BASE + name, wait_until='load', timeout=45000)
                await pg.wait_for_timeout(4000)
            except Exception as e:
                errs.append('did not load: ' + str(e)[:200])
            out['pages'][name] = errs
            await ctx.close()
        await b.close()
    with open(sys.argv[1], 'w', encoding='utf8') as f:
        json.dump(out, f, indent=1)
    bad = {k: v for k, v in out['pages'].items() if v}
    print('smoke:', len(PAGES), 'pages,', len(bad), 'with script errors', json.dumps(bad)[:1500])

asyncio.run(main())
