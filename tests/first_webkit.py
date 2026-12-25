# Throwaway measurement (never merged): is the first WebKit page on a fresh machine slower than the next ones, and what runs meanwhile?
# Usage: first_webkit.py cold|warm   (warm = one page with text and an image in another WebKit launch first). Four busy processes stand in for the other tests.
import asyncio, glob, json, os, subprocess, sys, threading, time
from playwright.async_api import async_playwright
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); mode = sys.argv[1]
PX = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
def cache(): return {p: os.path.getsize(p) for p in glob.glob(os.path.expanduser('~/.cache/**'), recursive=True) if os.path.isfile(p) and 'ms-playwright' not in p}
def procs():
    out = {}
    for d in glob.glob('/proc/[0-9]*'):
        try:
            s = open(d + '/stat').read(); c = open(d + '/cmdline').read().split('\0')[0]; f = s[s.rindex(')') + 2:].split(); out[int(d[6:])] = (os.path.basename(c) or s[s.index('(') + 1:s.rindex(')')], f[0], (int(f[11]) + int(f[12])) / os.sysconf('SC_CLK_TCK'))
        except Exception: pass
    return out
async def page(b, app, label):
    seen = {}; stop = []; T = time.monotonic(); before = cache()
    def sample():
        last = procs()
        while not stop:
            time.sleep(0.1); now = procs()
            for k, (n, st, cpu) in now.items():
                e = seen.setdefault((n, k), [round(time.monotonic() - T, 1), 0, 0.0, 0]); e[1] = round(time.monotonic() - T, 1); e[2] += cpu - last.get(k, (0, 0, 0 if k not in last else cpu))[2]; e[3] += st == 'D'
            last = now
    th = threading.Thread(target=sample); th.start()
    c = await b.new_context(ignore_https_errors=True, service_workers='block', viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=3)
    pg = await c.new_page(); t0 = time.monotonic(); q = {}
    pg.on('request', lambda r: q.setdefault(r, [time.monotonic() - t0, None]))
    def end(r):
        if r in q: q[r][1] = time.monotonic() - t0
    pg.on('requestfinished', end); pg.on('requestfailed', end)
    await c.route('https://www.bungie.net/**', lambda rt: rt.fulfill(body='{}'))
    # the longest time the page's own timer did not fire = how long its main thread stood still
    await c.add_init_script("(() => { let l = performance.now(); window.__gap = [0, 0]; setInterval(() => { const n = performance.now(); if (n - l > window.__gap[0]) window.__gap = [Math.round(n - l), Math.round(l)]; l = n; }, 20); })()")
    await pg.goto(app + '/loadouts.html', wait_until='commit'); await pg.wait_for_load_state('load'); await asyncio.sleep(3)
    gap = await pg.evaluate('window.__gap'); stop.append(1); th.join()
    rows = sorted(((v[1] or 99) - v[0], v[0], v[1], r.url.replace(app, '').split('?')[0]) for r, v in q.items())[::-1][:5]
    s = next((v for r, v in q.items() if r.url.endswith('/api/session')), None)
    print('RESULT %s %s: main thread still for %d ms from %d ms; session %s; load %.1f; slowest %s' % (mode, label, gap[0], gap[1], [round(x, 2) if x else x for x in s] if s else None, os.getloadavg()[0], ['%s %.1f-%.1f' % (u, a, e or 0) for _, a, e, u in rows]))
    print('  processes:', sorted(((n, a, z, round(cpu, 1), d) for (n, k), (a, z, cpu, d) in seen.items() if (cpu > 0.15 or d) and n not in ('python', 'python3')), key=lambda x: -x[3])[:12])
    after = cache(); print('  new cache files:', [(p.replace(os.path.expanduser('~'), '~'), n) for p, n in after.items() if before.get(p) != n][:12])
    await c.close()
async def main():
    busy = [subprocess.Popen([sys.executable, '-c', 'while True: pass']) for _ in range(4)]
    srv = subprocess.Popen(['node', R + '/tests/cloud/server.mjs', '--site'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, cwd=R)
    try:
        app = json.loads(srv.stdout.readline())['origin']
        async with async_playwright() as p:
            if mode == 'warm':
                b = await p.webkit.launch(); pg = await b.new_page(); t = time.monotonic(); await pg.goto('data:text/html,<p>text</p><img src="%s">' % PX); await pg.screenshot(); print('  warm up took %.1fs' % (time.monotonic() - t)); await b.close()
            for i in (1, 2):
                if mode == 'wiped' and i == 2: __import__('shutil').rmtree(os.path.expanduser('~/.cache/mesa_shader_cache')); print('  cache removed')
                b = await p.webkit.launch(); await page(b, app, 'launch %d page 1' % i); await page(b, app, 'launch %d page 2' % i); await b.close()
    finally:
        srv.terminate(); [x.kill() for x in busy]
asyncio.run(main())
