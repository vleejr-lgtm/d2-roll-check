"""Test environment guard (05J). The page tests reach the repository through the fixed path /home/claude/godroll-checker (file:// pages,
tests/localserver.py, fixtures). If that path points at a different checkout than the one being tested, tests pass or fail for the
wrong code (found Dec 2 2026: a Windows run from the C: path read another worktree). This test fails loudly in that case:
 1. the realpath of /home/claude/godroll-checker is this checkout,
 2. the bytes the local HTTP server serves for the main scripts and pages are this checkout's bytes,
 3. the fixture and output links resolve inside this checkout."""
import os, sys, urllib.request, hashlib
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.realpath(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import localserver
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
LINK = '/home/claude/godroll-checker'
real = os.path.realpath(LINK)
check(real == REPO, 'the test link %s resolves to this checkout (%s), not %s' % (LINK, REPO, real))
srv, base = localserver.start()
try:
    for f in ('index.html', 'core.js', 'theme.css', 'stream.js', 'loadouts.html', 'statview.js', 'capacity.js'):
        got = urllib.request.urlopen(base + f, timeout=10).read(); mine = open(os.path.join(REPO, f), 'rb').read()
        check(hashlib.sha256(got).hexdigest() == hashlib.sha256(mine).hexdigest(), 'served %s is this checkout\'s file' % f)
finally:
    srv.shutdown()
for link, sub in (('/home/claude/probe', 'tests/fixtures'), ('/home/claude/tests', 'tests/out')):
    r = os.path.realpath(link)
    check(r.startswith(REPO + os.sep) and r.replace(os.sep, '/').endswith(sub), '%s resolves inside this checkout (%s)' % (link, r))
print('errors', errors); sys.exit(1 if errors else 0)
