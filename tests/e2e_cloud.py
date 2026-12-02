# App worker (05I) in a real browser: the bundled worker inside workerd over HTTPS (tests/cloud/server.mjs), a local
# D1 and a fake Bungie. Real cookies: the sign-in redirect through a second site and back, HttpOnly __Host- cookies,
# browser restart, cross site requests, no token anywhere the page can read, and two devices syncing real IndexedDB
# build stores. Every host other than localhost and the stand in for bungie.net is unresolvable: nothing leaves.
# Needs: npm ci in worker/app. A local run of this is not evidence about the deployed service (none exists).
import json, asyncio, subprocess, os, shutil, tempfile, time
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:400]))
    if not c: errs.append(m)

PAGE = '''<!doctype html><meta charset="utf-8"><title>cloud test</title>
<form id="f" method="post" action="/auth/login"><input type="checkbox" name="trusted" value="1" id="trusted"><button id="go">Sign in</button></form>
<script src="/t/loadouts.js"></script><script src="/t/cloudapi.js"></script><script src="/t/cloudsync.js"></script>
<script>
window.kv = null; const makeKv = () => { const db = new Promise((res, rej) => { const q = indexedDB.open('t', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const run = async (mode, fn) => { const d = await db; return new Promise((res, rej) => { const t = d.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = () => res(q.result); t.onerror = () => rej(t.error); }); };
  return Object.assign(CloudSync.idbKv(() => db), { all: () => run('readonly', o => o.getAll()) }); }; window.kv = makeKv();
window.setup = async () => {
  window.api = CloudApi.createApi(); const s = await api.session(); if (!s.signedIn) return s;
  localStorage.setItem('acctOwner', s.owner);
  window.store = Loadouts.makeStore(kv, localStorage, (n, fn) => navigator.locks.request(n, fn));
  window.sync = CloudSync.createSync({ owner: s.owner, api, kv, adapters: { build: CloudSync.buildAdapter({ loadouts: Loadouts, store, owner: s.owner, storage: localStorage }) } });
  return s;
};
window.addBuild = async (name, id) => store.save(localStorage.getItem('acctOwner'), Object.assign(Loadouts.blank({ cls: 1, name, account: { membershipType: 3, membershipId: '100001' } }), { items: [{ slot: 'helmet', hash: 30, id, res: 'exact' }] }));
</script>'''

async def open_context(p, user_dir, args, seen):
    ctx = await p.chromium.launch_persistent_context(user_dir, args=args, ignore_https_errors=True)
    async def serve(rt):
        u = rt.request.url
        if u.endswith('/test.html'): return await rt.fulfill(body=PAGE, content_type='text/html')
        name = u.rsplit('/', 1)[1]
        path = os.path.join(REPO, 'loadouts.js') if name == 'loadouts.js' else os.path.join(REPO, 'cloud', name)
        await rt.fulfill(path=path, content_type='text/javascript')
    await ctx.route('**/test.html', serve); await ctx.route('**/t/*.js', serve)
    async def keep(resp):
        try: seen.append(json.dumps(await resp.all_headers()) + (await resp.text() if resp.status < 300 or resp.status >= 400 else ''))
        except Exception: pass
    ctx.on('response', lambda r: asyncio.ensure_future(keep(r)))
    pg = ctx.pages[0] if ctx.pages else await ctx.new_page()
    pg.on('pageerror', lambda e: errs.append('page error: ' + str(e)))
    return ctx, pg

async def sign_in(pg, app, trusted):
    await pg.goto(app + '/test.html')
    if trusted: await pg.check('#trusted')
    async with pg.expect_navigation(wait_until='load'):
        await pg.click('#go')
    for _ in range(100):
        if pg.url == app + '/index.html': break
        await asyncio.sleep(0.1)
    landed = pg.url
    await pg.goto(app + '/test.html')
    return landed

async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
    tmp = tempfile.mkdtemp(prefix='d2rc-cloud-')
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        args = ['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']]
        async with async_playwright() as p:
            seen = []
            d1 = os.path.join(tmp, 'desktop'); ctx, pg = await open_context(p, d1, args, seen)
            landed = await sign_in(pg, app, True)
            check(landed == app + '/index.html', 'sign-in goes to the Bungie stand in and back to the app (the bare address opens the home page)', landed)
            ck = {c['name']: c for c in await ctx.cookies()}
            s = ck.get('__Host-d2rc_s')
            check(bool(s) and s['httpOnly'] and s['secure'] and s['sameSite'] == 'Lax' and s['path'] == '/' and s['domain'] == 'localhost', 'the browser stored a __Host- session cookie: HttpOnly, Secure, SameSite=Lax', s)
            check(bool(s) and 89.9 * 86400 < s['expires'] - time.time() < 90.1 * 86400, 'trusted device: a persistent cookie of at most 90 days', s and s['expires'])
            check('__Host-d2rc_pre' not in ck, 'the pre sign-in cookie is gone')
            info1 = await pg.evaluate('setup()')
            check(info1.get('signedIn') and info1.get('owner') == '100:100001', 'the page learns who is signed in from the cookie', info1)
            check(await pg.evaluate('document.cookie') == '', 'page scripts cannot read the session cookie')
            r = await pg.evaluate("(async () => (await api.get('/api/bungie/profile?components=200')))()")
            check(r['status'] == 200 and r['data']['ErrorCode'] == 1, 'a Bungie read through the worker with the cookie', r)
            r = await pg.evaluate("(async () => (await api.post('/api/actions/equipItem', {owner: '100:100001', opId: 'browser-op-000000001', characterId: '100501', itemId: '1009001'})))()")
            check(r['status'] == 403 and r['data']['error'] == 'writes_disabled', 'live changes are off', r)
            r = await pg.evaluate("(async () => (await (await fetch('/api/bungie/profile?components=200')).json()))()")
            check(r.get('error') == 'csrf', 'the cookie alone (no CSRF header) reads nothing', r)

            # another site
            other = await ctx.new_page(); await other.goto('https://www.bungie.net/other')
            r = await other.evaluate("(async app => { const out = {}; for (const [k, init] of [['read', {}], ['write', {method: 'POST', mode: 'no-cors'}]]) { try { const r = await fetch(app + (k === 'read' ? '/api/session' : '/api/auth/logout-all'), Object.assign({credentials: 'include'}, init)); out[k] = r.type === 'opaque' ? 'opaque' : await r.text(); } catch (e) { out[k] = 'blocked'; } } return out; })('%s')" % app)
            check(r['read'] == 'blocked', 'another site cannot read the session (no CORS grant)', r)
            await other.set_content('<form id="x" method="post" action="%s/api/auth/logout-all"><button>go</button></form>' % app)
            async with other.expect_navigation():
                await other.click('button')
            body = await other.content()
            check('signin_required' in body or 'origin_not_allowed' in body or 'cross_site' in body, 'a cross site form post is refused', body[:200])
            await other.close()
            check((await pg.evaluate('setup()'))['signedIn'], 'still signed in after the cross site attempts')

            # sync from this device
            await pg.evaluate("addBuild('Desktop build', '6917529000000000001')")
            r = await pg.evaluate("(async () => { const p = await sync.preview(); return sync.enable({ upload: p.upload.map(x => x.key) }); })()")
            check(r['status'] == 'synced', 'first sync from the browser', r)

            # a second device (another browser profile)
            ctx2, pg2 = await open_context(p, os.path.join(tmp, 'phone'), args, seen)
            await sign_in(pg2, app, False)
            s2 = {c['name']: c for c in await ctx2.cookies()}['__Host-d2rc_s']
            check(s2['expires'] == -1, 'a device you did not trust gets a session cookie', s2['expires'])
            await pg2.evaluate('setup()')
            r = await pg2.evaluate("(async () => { await sync.enable({ upload: [] }); return { names: (await store.list('100:100001')).map(b => b.name), prot: Loadouts.protectedSet().ids.has('6917529000000000001') }; })()")
            check(r['names'] == ['Desktop build'] and r['prot'], 'the second device receives the build and protects its item', r)

            # two tabs of one browser, with the Web Lock and with the IndexedDB lease fallback (05I checkpoint 3)
            tab = await ctx.new_page(); await tab.goto(app + '/test.html'); await tab.evaluate('setup()')
            for label, opts in [('Web Locks', '{}'), ('no Web Locks', '{ lock: null }')]:
                for i in range(4): await pg.evaluate("addBuild('%s %d', '69175290000000%d%d')" % (label, i, 1 if opts == '{}' else 2, i))
                make = "(async () => { const o = localStorage.getItem('acctOwner'); return CloudSync.createSync(Object.assign({ owner: o, api, kv, adapters: { build: CloudSync.buildAdapter({ loadouts: Loadouts, store, owner: o, storage: localStorage }) } }, %s)).sync(); })()" % opts
                rs = await asyncio.gather(pg.evaluate(make), tab.evaluate(make))
                names = await pg.evaluate("(async () => (await sync.status(), (await store.list('100:100001')).map(b => b.name)))()")
                left = await pg.evaluate("kv.get('cloudSync:100:100001:lease')")
                check(all(r['status'] == 'synced' and not r['conflicts'] for r in rs) and len(names) == len(set(names)) and left is None, label + ': two tabs syncing at once both finish, nothing duplicated, no lease left', [rs, names, left])
            await tab.close()

            # nothing readable holds a token
            srv.stdin.write('tokens\n'); srv.stdin.flush(); t = json.loads(srv.stdout.readline())
            dump = await pg.evaluate("(async () => JSON.stringify([ {...localStorage}, {...sessionStorage}, await kv.all(), document.cookie, location.href, (await caches.keys()) ]))()")
            dump += json.dumps(await ctx.cookies()) + await pg.content()
            await asyncio.sleep(0.5)
            check(len(t['issued']) >= 2 and not any(x in dump for x in t['issued']) and not any(x in blob for x in t['issued'] for blob in seen) and 'not-a-real-key' not in dump + ''.join(seen),
                  'no Bungie token or client secret in storage, cookies, URLs or any response the browser received (%d responses)' % len(seen))
            check(t['writes'] == 0, 'no write reached the fake Bungie')

            # browser restart
            await ctx.close(); await ctx2.close()
            ctx, pg = await open_context(p, d1, args, seen); await pg.goto(app + '/test.html')
            r = await pg.evaluate('setup()')
            check(r.get('signedIn') is True, 'after a browser restart the trusted device is still signed in', r)
            ctx2, pg2 = await open_context(p, os.path.join(tmp, 'phone'), args, seen); await pg2.goto(app + '/test.html')
            r = await pg2.evaluate('setup()')
            check(r.get('signedIn') is False, 'after a browser restart the other device must sign in again', r)

            # sign out
            await pg.evaluate('api.logout()')
            check('__Host-d2rc_s' not in {c['name'] for c in await ctx.cookies()}, 'sign out removes the cookie')
            await ctx.close(); await ctx2.close()
    finally:
        try: srv.stdin.close(); srv.wait(timeout=20)
        except Exception: srv.kill()
        shutil.rmtree(tmp, ignore_errors=True)

asyncio.run(main())
print('errors', errs)
