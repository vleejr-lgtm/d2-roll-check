"""Repeats one part. Usage: loop.py SCRIPT MINUTES WORKERS. Prints every failure in full and a last line with the numbers."""
import subprocess, sys, time, threading, os, re, collections
f, mins, w = sys.argv[1], float(sys.argv[2]), int(sys.argv[3]); end = time.time() + mins * 60; L = threading.Lock(); n = [0, 0, 0]; kinds = collections.Counter(); secs = []; nums = []
def work():
    while time.time() < end:
        t = time.time()
        try: r = subprocess.run([sys.executable, f], capture_output=True, timeout=400, env=dict(os.environ, PYTHONIOENCODING='utf-8')); o = r.stdout.decode('utf-8', 'replace'); e = r.stderr.decode('utf-8', 'replace')
        except subprocess.TimeoutExpired as x: o, e = (x.stdout or b'').decode('utf-8', 'replace'), 'TIMEOUT'
        last = [l for l in o.splitlines() if l.startswith('errors ')]; ok = last[-1:] == ['errors []'] and 'Traceback' not in e
        with L:
            n[0] += 1; secs.append(time.time() - t); nums.extend(re.findall(r'numbers stored: .*', o)[:1])
            if not ok:
                n[1] += 1; out = o.splitlines(); at = [i for i, l in enumerate(out) if l.strip().startswith('FAIL')]
                for i in at: kinds[out[i].strip()[:110]] += 1
                if not at: n[2] += 1; kinds['no FAIL line: ' + (e.strip().splitlines() or ['?'])[-1][:110]] += 1
                if n[1] <= 40: print('--- failure %d in run %d' % (n[1], n[0])); [print('  ' + l[:900]) for i in at for l in out[i:i + 4]]; print('  ' + e.strip()[-600:] if not at else '', flush=True)
ts = [threading.Thread(target=work) for _ in range(w)]; [t.start() for t in ts]; [t.join() for t in ts]
print('LOOP %s: %d runs, %d failed (%d without a FAIL line), %.0f s each' % (os.path.basename(f), n[0], n[1], n[2], sum(secs) / max(1, len(secs)))); [print('KIND %d x %s' % (c, k)) for k, c in kinds.most_common(12)]
if nums: print('NUMBERS', collections.Counter(re.search(r'in it: (\d+)', x).group(1) for x in nums), nums[:3])
