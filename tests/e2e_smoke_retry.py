"""05M M25: real-browser integration test for tools/ops/smoke.py's bounded-retry behavior, complementing
tests/e2e_smoke_classify.py (which tests the pure decision function). Runs a tiny scripted local HTTP
server (not tests/localserver.py, which always serves the same file -- this one needs to answer a specific
asset differently on each successive request) so a first-party asset can genuinely fail once and recover,
or fail twice in a row, and checks that smoke.check() behaves exactly as classify() promises end to end."""
import asyncio, http.server, os, sys, threading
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

        await b.close()

asyncio.run(main())
print('errors', errs)
