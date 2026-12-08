"""Test environment guard (05J; rewritten for 05M M06). Originally guarded the fixed /home/claude/godroll-
checker convenience link: if it pointed at a different checkout than the one being tested, tests would
pass or fail for the wrong code (found Dec 2 2026: a Windows run from the C: path read another worktree;
found again at 05M Phase 0/1: a stale symlink and a stale Windows junction, each pointing at a different
unrelated worktree). The M06 migration (tests/_paths.py) removes that link entirely -- every test now
resolves its own checkout from its own __file__, so there is no longer a separate global path that could
drift from it. This guard now checks the part of that risk which can still, in principle, drift: that
tests/localserver.py actually serves the bytes of the checkout tests/_paths.py resolved, and that the
fixture/output locations resolve inside this checkout. It fails loudly if any of that is ever wrong.
 1. _paths.REPO really is this checkout's root (sanity on _paths.py itself, which computes it from
    __file__ -- this should never fail, but a bug here would quietly undermine the whole migration),
 2. the bytes the local HTTP server serves for the main scripts and pages are this checkout's bytes,
 3. the fixture and output locations resolve inside this checkout."""
import os, sys, urllib.request, hashlib
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.realpath(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import localserver
import _paths
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
check(os.path.realpath(_paths.REPO) == REPO, 'tests/_paths.py resolves REPO to this checkout (%s), not %s' % (REPO, os.path.realpath(_paths.REPO)))
srv, base = localserver.start()
try:
    for f in ('index.html', 'core.js', 'theme.css', 'stream.js', 'loadouts.html', 'statview.js', 'capacity.js'):
        got = urllib.request.urlopen(base + f, timeout=10).read(); mine = open(os.path.join(REPO, f), 'rb').read()
        check(hashlib.sha256(got).hexdigest() == hashlib.sha256(mine).hexdigest(), 'served %s is this checkout\'s file' % f)
finally:
    srv.shutdown()
for name, loc, sub in (('fixtures', _paths.FIXTURES, 'tests/fixtures'), ('output', _paths.OUT, 'tests/out')):
    r = os.path.realpath(loc)
    check(r.startswith(REPO + os.sep) and r.replace(os.sep, '/').endswith(sub), '%s resolves inside this checkout (%s)' % (name, r))
print('errors', errors); sys.exit(1 if errors else 0)
