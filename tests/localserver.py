"""A tiny local HTTP server for page tests that need a real origin (cross-tab storage events, sessionStorage per tab).
file:// pages in headless Chromium don't reliably deliver storage events between tabs; http://127.0.0.1 does.
Usage: srv, base = localserver.start()  ...  srv.shutdown()   (serves this checkout's own repo, via
tests/_paths.py -- 05M M06; was the fixed /home/claude/godroll-checker link)"""
import functools, http.server, threading
import _paths

class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

class _Server(http.server.ThreadingHTTPServer):
    # A page that stops a download (a terminated Web Worker, a closed tab) drops its connection. That is the client's
    # choice, not a server or page error, so it is not printed as a traceback (run_all.py fails a test on one).
    def handle_error(self, request, client_address):
        import sys
        if isinstance(sys.exc_info()[1], (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)): return
        super().handle_error(request, client_address)

def start(root=None):
    if root is None:
        root = _paths.REPO
    srv = _Server(('127.0.0.1', 0), functools.partial(_Quiet, directory=root))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, 'http://127.0.0.1:%d/' % srv.server_port
