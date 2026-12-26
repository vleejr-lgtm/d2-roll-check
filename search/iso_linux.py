"""Every page test of one part alone: own copy of the repository, empty output folder, no internet (outside addresses answer 503). Usage: iso_linux.py PART PARTS"""
import subprocess, os, sys, glob, shutil, threading, queue, time
R = os.getcwd(); part, parts = int(sys.argv[1]), int(sys.argv[2]); N = 4; sys.path.insert(0, R + '/tests'); import run_all as ra
names = [os.path.basename(p) for p in glob.glob(R + '/tests/e2e_*.py')]; mine = ra.partition(names, ra.SHARD_WEIGHTS, parts, ra.DEFAULT_WEIGHT)[part]
B = os.environ['RUNNER_TEMP'] + '/iso'; os.makedirs(B)
for i in range(N): subprocess.run(['cp', '-a', R, B + '/w%d' % i], check=True)
q = queue.Queue(); [q.put(n) for n in mine]; L = threading.Lock(); bad = []; ext = {}
def work(i):
    d = B + '/w%d' % i
    while True:
        try: n = q.get_nowait()
        except queue.Empty: return
        out = d + '/tests/out'; shutil.rmtree(out, ignore_errors=True); os.makedirs(out); home = B + '/home-%s' % n; os.makedirs(home)
        net = B + '/%s.net' % n; open(net, 'w').close(); t = time.time()
        # a home of its own: no browser or shader cache of another test either; the browsers themselves are given by path
        env = dict(os.environ, PYTHONIOENCODING='utf-8', PYTHONPATH=R + '/search/site', ISO_LOG=net, HOME=home, PLAYWRIGHT_BROWSERS_PATH=os.path.expanduser('~/.cache/ms-playwright'))
        try: r = subprocess.run([sys.executable, d + '/tests/' + n], cwd=out, env=env, capture_output=True, timeout=420); so, se, rc = r.stdout.decode('utf-8', 'replace'), r.stderr.decode('utf-8', 'replace'), r.returncode
        except subprocess.TimeoutExpired as e: so, se, rc = (e.stdout or b'').decode('utf-8', 'replace'), 'TIMEOUT', None
        said = [l for l in so.splitlines() if l.strip()]; ok = rc == 0 and said[-1:] == ['errors []'] and 'Traceback' not in so + se
        x = sorted(set(open(net).read().split('\n')) - {''}); shutil.rmtree(home, ignore_errors=True)
        dirty = subprocess.run(['git', 'status', '--porcelain'], cwd=d, capture_output=True, text=True).stdout.strip()
        with L:
            if x: ext[n] = x
            if not ok: bad.append(n)
            print('PASS' if ok else 'FAIL', n, '%ds' % (time.time() - t), 'CHANGED ' + dirty[:200] if dirty else '', flush=True)
            if not ok: print(ra.failure_report(so, se)[:6000], flush=True)
ts = [threading.Thread(target=work, args=(i,)) for i in range(N)]; [t.start() for t in ts]; [t.join() for t in ts]
print('ALONE part %d/%d: %d tests, %d failed %s; ask outside: %s' % (part, parts, len(mine), len(bad), sorted(bad), sorted(ext)))
