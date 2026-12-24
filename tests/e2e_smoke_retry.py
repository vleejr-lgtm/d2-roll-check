"""05M M25: real-browser integration test for tools/ops/smoke.py's bounded-retry behavior, complementing
tests/e2e_smoke_classify.py (which tests the pure decision function). Runs a tiny scripted local HTTP
server (not tests/localserver.py, which always serves the same file -- this one needs to answer a specific
asset differently on each successive request) so a first-party asset can genuinely fail once and recover,
or fail twice in a row, and checks that smoke.check() behaves exactly as classify() promises end to end."""
import asyncio, http.server, json, os, sys, tempfile, threading
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
import smoke
from playwright.async_api import async_playwright

errs = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errs.append(m)

PAGE = b'<!doctype html><html><body>hi<script src="/asset.js"></script></body></html>'

class ScriptedServer(http.server.BaseHTTPRequestHandler):
    # class-level so every request (even across threads from one process) shares the same sequence
    asset_responses = []  # list of ints to serve in order for GET /asset.js; last one repeats after exhausted
    hits = {'asset.js': 0}

    def log_message(self, *a): pass

    def do_GET(self):
        if self.path == '/index.html':
            self.send_response(200)
            self.send_header('Content-Type', 'text/html')
            self.end_headers()
            self.wfile.write(PAGE)
            return
        if self.path == '/asset.js':
            i = self.hits['asset.js']
            self.hits['asset.js'] = i + 1
            status = self.asset_responses[min(i, len(self.asset_responses) - 1)] if self.asset_responses else 200
            self.send_response(status)
            self.send_header('Content-Type', 'application/javascript')
            self.end_headers()
            if status == 200: self.wfile.write(b'// ok\n')
            return
        self.send_response(404); self.end_headers()


class WorkerLike(http.server.BaseHTTPRequestHandler):
    """A site like the live Worker: no snapshot files of its own, and a public Bungie gateway that must never be asked."""
    gateway_hits = []
    page = b''

    def log_message(self, *a): pass

    def do_GET(self):
        if self.path.startswith('/api/public/'): WorkerLike.gateway_hits.append(self.path)
        ok = self.path == '/index.html'
        self.send_response(200 if ok else 404); self.send_header('Content-Type', 'text/html'); self.end_headers()
        if ok: self.wfile.write(WorkerLike.page)


def start_server():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), ScriptedServer)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, 'http://127.0.0.1:%d/' % srv.server_port


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()

        print('1. a transient asset failure (503 then 200) is recorded as transient, not a failure')
        srv, base = start_server()
        ScriptedServer.hits = {'asset.js': 0}
        ScriptedServer.asset_responses = [503, 200]
        smoke.BASE = base
        try:
            clean, evidence = await smoke.check(b, 'index.html', 1366, 900)
            check(clean == [], 'pages[] entry is empty -- a single 503 recovery is not a failure')
            check(bool(evidence) and evidence.get('recovered_on_retry') is True, 'transient evidence is recorded with recovered_on_retry True')
            check(any('503' in e for e in evidence.get('first_attempt', [])), 'the first attempt\'s 503 is preserved as evidence')
        finally:
            srv.shutdown()

        print('2. a first-party asset that fails every time is a repeated failure, worded as "failed twice", not "permanently missing"')
        srv, base = start_server()
        ScriptedServer.hits = {'asset.js': 0}
        ScriptedServer.asset_responses = [404, 404]
        smoke.BASE = base
        try:
            clean, evidence = await smoke.check(b, 'index.html', 1366, 900)
            check(len(clean) > 0, 'pages[] entry is non-empty -- a repeated failure counts against the page, same as ops.js already expects')
            check(evidence.get('recovered_on_retry') is False, 'evidence says the retry did not recover')
            check(not any('perman' in str(v).lower() for v in evidence.values()), 'nothing in the evidence claims the asset is permanently missing')
        finally:
            srv.shutdown()

        print('3. a clean page (no first-party problems at all) needs no retry')
        srv, base = start_server()
        ScriptedServer.hits = {'asset.js': 0}
        ScriptedServer.asset_responses = [200, 200]
        smoke.BASE = base
        try:
            clean, evidence = await smoke.check(b, 'index.html', 1366, 900)
            check(clean == [] and evidence is None, 'a clean page is clean, no transient evidence recorded at all')
            check(ScriptedServer.hits['asset.js'] == 1, 'only one request was made -- no retry happened when nothing failed')
        finally:
            srv.shutdown()

        print('4. a genuine connection-level failure (requestfailed, not an HTTP status) is still caught -- the exact bug found live: req.failure is a plain string in Playwright\'s Python API, not a {errorText} object')
        PAGE_REFUSED = b'<!doctype html><html><body>hi<script src="http://127.0.0.1:1/asset.js"></script></body></html>'
        orig_page = globals()['PAGE']
        try:
            globals()['PAGE'] = PAGE_REFUSED
            srv, base = start_server()
            smoke.BASE = base
            clean, evidence = await smoke.check(b, 'index.html', 1366, 900)
            check(len(clean) > 0, 'a connection-refused asset is caught as a repeated failure (it never recovers across either attempt)')
            check(any('failed' in e.lower() or 'refused' in e.lower() or 'err_' in e.lower() for e in clean), 'the failure reason is real text, not a crash inside the event listener')
            srv.shutdown()
        finally:
            globals()['PAGE'] = orig_page

        print('5. an overall deadline (05M M25) stops starting new checks and still writes real evidence for what it did check -- a hang or a widespread outage never loses every result')
        srv, base = start_server()
        ScriptedServer.hits = {'asset.js': 0}
        ScriptedServer.asset_responses = [200, 200]
        smoke.BASE = base
        orig_deadline, orig_pages, orig_argv = smoke.DEADLINE_SECONDS, smoke.PAGES, sys.argv
        out_path = tempfile.NamedTemporaryFile(suffix='.json', delete=False).name
        try:
            smoke.DEADLINE_SECONDS = 0  # the deadline has already passed before the first check even starts
            smoke.PAGES = ['index.html', 'index.html']  # x2 VIEWPORTS = 4 combos, all of which must be skipped
            sys.argv = ['smoke.py', out_path]
            await smoke.main()
            with open(out_path, encoding='utf8') as f:
                out = json.load(f)
            check(len(out['unchecked']) == 4, 'every combo past the already-expired deadline is recorded as unchecked, not silently dropped')
            check(out['pages'] == {}, 'pages[] stays in its documented shape (a dict) even when every combo is unchecked')
            check(os.path.exists(out_path) and os.path.getsize(out_path) > 0, 'the output file is actually written even though no check ran at all')
            check(out['ran'] is True, 'the loop still finished normally (it just skipped combos past the deadline), so ran is True -- ops.js is what reads unchecked[] to avoid calling this plain healthy, not a false ran: false here')
        finally:
            smoke.DEADLINE_SECONDS, smoke.PAGES, sys.argv = orig_deadline, orig_pages, orig_argv
            os.unlink(out_path)
            srv.shutdown()

        print('6. a crash mid-run (not a deadline, a genuine exception) still writes out.json, but with ran: False -- never a false "0 checks, 0 problems" healthy read')
        srv, base = start_server()
        smoke.BASE = base
        orig_pages, orig_argv = smoke.PAGES, sys.argv
        out_path = tempfile.NamedTemporaryFile(suffix='.json', delete=False).name

        async def boom(*a, **kw):
            raise RuntimeError('simulated crash mid-check')
        orig_check = smoke.check
        smoke.check = boom
        try:
            smoke.PAGES = ['index.html']
            sys.argv = ['smoke.py', out_path]
            try:
                await smoke.main()
                check(False, 'main() should re-raise the exception after writing evidence, not swallow it')
            except RuntimeError:
                pass
            with open(out_path, encoding='utf8') as f:
                out = json.load(f)
            check(out['ran'] is False, 'a crash mid-run writes ran: False, which ops.js reads the same as never having run at all -- never a false healthy result')
        finally:
            smoke.check = orig_check
            smoke.PAGES, sys.argv = orig_pages, orig_argv
            os.unlink(out_path)
            srv.shutdown()

        print('the live Worker: gateway and snapshot fallback')
        srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), WorkerLike); threading.Thread(target=srv.serve_forever, daemon=True).start()
        smoke.BASE = 'http://127.0.0.1:%d/' % srv.server_port
        SNAP = '/intel/v/20261223-2307-4bac0b/intel.json'
        def page(js): WorkerLike.page = ('<!doctype html><script>' + js + '</script>').encode()
        page("fetch('/api/public/manifest').then(r => r.json()).then(j => { if (j.ErrorCode !== 5) throw new Error('not the maintenance answer'); })")
        e, a = await smoke.load_once(b, 'index.html', 800, 600)
        check(not e and not a and not WorkerLike.gateway_hits, 'the public Bungie gateway is answered here with maintenance: never sent, not a problem')
        page("fetch('/api/session')"); e, a = await smoke.load_once(b, 'index.html', 800, 600)
        check(a and all('/api/session' in x for x in a) and any('HTTP 404' in x for x in a), 'any other missing address of the site still is one')
        page("fetch('" + SNAP + "')"); e, a = await smoke.load_once(b, 'index.html', 800, 600)
        check(len(a) == 1 and 'not delivered by GitHub either' in a[0], 'a snapshot that neither the site nor GitHub delivers is a problem')
        check(smoke._snapshot('https://raw.githubusercontent.com/vleejr-lgtm/d2-roll-check/intel-data' + SNAP) == SNAP and smoke._snapshot(smoke.BASE + SNAP[1:]) == SNAP
              and smoke._snapshot('https://raw.githubusercontent.com/someone/else/intel-data' + SNAP) == '' and smoke._snapshot(smoke.BASE + 'intel/latest.json') == '', 'the same snapshot is recognized on both, and nothing else is')
        orig = smoke.DATA_HOST, smoke.DATA_PATH; seen = {'n': 0}
        class Both(WorkerLike):
            def do_GET(self):
                if self.path == '/data' + SNAP: self.send_response(200); self.send_header('Access-Control-Allow-Origin', '*'); self.end_headers(); self.wfile.write(b'{}'); seen['n'] += 1; return
                WorkerLike.do_GET(self)
        srv2 = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Both); threading.Thread(target=srv2.serve_forever, daemon=True).start()
        smoke.DATA_HOST, smoke.DATA_PATH = 'localhost', '/data'
        try:
            page("fetch('" + SNAP + "').then(r => { if (r.status === 404) return fetch('http://localhost:%d/data" % srv2.server_port + SNAP + "'); })")
            e, a = await smoke.load_once(b, 'index.html', 800, 600)
            check(not e and not a and seen['n'] == 1, 'a snapshot GitHub delivers after the 404 is the designed fallback, not a problem')
        finally: smoke.DATA_HOST, smoke.DATA_PATH = orig; srv.shutdown(); srv2.shutdown()
        await b.close()

asyncio.run(main())
print('errors', errs)
