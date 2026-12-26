# for the isolation check only: no page test reaches the internet, and what it asked for is noted
import os, sys
if os.environ.get('ISO_LOG') and os.path.basename(sys.argv[0] if getattr(sys, 'argv', None) else '').startswith('e2e_') or os.environ.get('ISO_LOG'):
    try:
        import playwright.async_api as pw
        from urllib.parse import urlparse
        def note(x):
            with open(os.environ['ISO_LOG'], 'a', encoding='utf-8') as f: f.write(x + '\n')
        RULE = 'MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE ::1'
        o = pw.BrowserType.launch
        async def launch(self, **k):
            if self.name == 'chromium' and not any('host-resolver-rules' in a for a in (k.get('args') or [])): k['args'] = list(k.get('args') or []) + ['--host-resolver-rules=' + RULE]
            return await o(self, **k)
        pw.BrowserType.launch = launch
        c = pw.Route.continue_
        async def cont(self, **k):
            u = urlparse(self.request.url)
            if u.scheme in ('http', 'https') and u.hostname not in ('localhost', '127.0.0.1', '::1'):
                note('EXTERNAL ' + u.hostname + u.path[:90]); return await self.fulfill(status=503, body='Service Unavailable', headers={'access-control-allow-origin': '*'})
            return await c(self, **k)
        pw.Route.continue_ = cont
        import playwright.sync_api as ps
        so = ps.BrowserType.launch
        def slaunch(self, **k):
            if self.name == 'chromium' and not any('host-resolver-rules' in a for a in (k.get('args') or [])): k['args'] = list(k.get('args') or []) + ['--host-resolver-rules=' + RULE]
            return so(self, **k)
        ps.BrowserType.launch = slaunch
        sc = ps.Route.continue_
        def scont(self, **k):
            u = urlparse(self.request.url)
            if u.scheme in ('http', 'https') and u.hostname not in ('localhost', '127.0.0.1', '::1'):
                note('EXTERNAL ' + u.hostname + u.path[:90]); return self.fulfill(status=503, body='Service Unavailable')
            return sc(self, **k)
        ps.Route.continue_ = scont
    except ImportError: pass
