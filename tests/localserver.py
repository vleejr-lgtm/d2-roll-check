"""A tiny local HTTP server for page tests that need a real origin (cross-tab storage events, sessionStorage per tab).
file:// pages in headless Chromium don't reliably deliver storage events between tabs; http://127.0.0.1 does.
Usage: srv, base = localserver.start()  ...  srv.shutdown()   (serves the repo through the /home/claude link)"""
import functools, http.server, threading

class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

def start(root='/home/claude/godroll-checker'):
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(_Quiet, directory=root))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, 'http://127.0.0.1:%d/' % srv.server_port
