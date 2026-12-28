"""tools/ci/ubuntu-packages.sh with real processes, real time limits and a pretended Ubuntu: python tests/ubuntu_packages_tests.py
(e2e_ci_guard.py runs it). The script runs unchanged except for shorter limits and its /etc/apt, which is a temporary folder. sudo, apt-get and
Playwright are small stand-ins that keep their state in files, so nothing on this computer is installed or changed. What this can not show: how
fast Ubuntu's servers are, and apt's own check of signatures (here apt-get only reports a file that failed it, as apt does)."""
import os, re, shutil, subprocess, sys, tempfile, threading, time
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__)); SCRIPT = os.path.join(HERE, '..', 'tools', 'ci', 'ubuntu-packages.sh')
passed, failed = 0, []
def ok(good, what, more=''):
    global passed
    if good: passed += 1; print('  ok   ' + what)
    else: failed.append(what); print('  FAIL ' + what + ' ' + str(more)[-1500:])
bash = shutil.which('bash')
if os.name == 'nt':   # the bash of Git, not the one of Windows
    d = os.path.dirname(shutil.which('git') or '')
    while d and not os.path.exists(os.path.join(d, 'bin', 'bash.exe')) and d != os.path.dirname(d): d = os.path.dirname(d)
    bash = os.path.join(d, 'bin', 'bash.exe')

FIRST = 'http://azure.archive.ubuntu.com/ubuntu/'; SECOND = 'https://archive.ubuntu.com/ubuntu/'
LIST = FIRST + '\tpriority:1\n' + SECOND + '\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n'
SUDO = '#!/bin/bash\nexec "$@"\n'
PYTHON = r'''#!/bin/bash
[[ "$*" == "-m playwright install-deps --dry-run chromium webkit firefox" ]] || { echo "unexpected: python $*"; exit 9; }
mode=$(cat "$W/playwright"); [[ $mode == early ]] && { grep -q azure "$ETC/apt-mirrors.txt" && mode=crash; }
[[ $mode == later && -e $W/installed/libone ]] && mode=crash
case $mode in broken) echo "Cannot install dependencies for x"; exit 0;; crash) echo "Error: spawn apt-get"; exit 1;; short) echo "Missing system dependencies (3):"; echo "  libone"; exit 1;; esac
miss=(); for p in libone libtwo libthree+x; do [[ -e $W/installed/$p ]] || miss+=("$p"); done
[[ ${#miss[@]} == 0 ]] && { echo "All system dependencies are installed."; exit 0; }
echo "BEWARE: a warning before the answer"; echo "Missing system dependencies (${#miss[@]}):"; printf '  %s\n' "${miss[@]}"; exit 1
'''
# how each mirror behaves is in $W/first and $W/second: "<package lists> <packages>"
APT = r'''#!/bin/bash
grep -q azure "$ETC/apt-mirrors.txt" && m=first || m=second
read -r lists packages < "$W/$m"; echo "$m $*" >> "$W/calls"
if [[ $1 == update ]]; then
  case $lists in ok) exit 0;; old) echo "W: Some index files failed to download. They have been ignored, or old ones used instead."; exit 0;; slow) sleep 90; echo late >> "$W/calls"; exit 0;; down) echo "Err: could not connect"; exit 100;; esac
fi
[[ $1 == install ]] || exit 9; shift; mode=; names=(); for a in "$@"; do case $a in --download-only|--no-download) mode=$a;; -y|--no-install-recommends) ;; -*) echo "unexpected $a"; exit 9;; *) names+=("$a");; esac; done
if [[ $mode == --download-only ]]; then
  n=0; for p in "${names[@]}"; do
    [[ -e $W/archives/$p ]] && { echo "kept $p" >> "$W/calls"; continue; }
    n=$((n + 1)); echo part > "$W/partial/$p"
    [[ $packages == slow && $n == 2 ]] && { sleep 90; echo late >> "$W/calls"; }
    [[ $packages == stubborn && $n == 2 ]] && { trap '' TERM; for i in $(seq 180); do sleep 0.5; done; echo late >> "$W/calls"; }
    [[ $packages == down ]] && { echo "Err: could not connect"; exit 100; }
    [[ $packages == cut && $n == 2 ]] && { echo "Err: connection reset"; exit 100; }
    [[ $packages == bad && $n == 2 ]] && { rm "$W/partial/$p"; echo "E: Failed to fetch $p  Hash Sum mismatch"; exit 100; }
    [[ $packages == lost && $n == 2 ]] && { rm "$W/partial/$p"; continue; }
    mv "$W/partial/$p" "$W/archives/$p"; echo "$m got $p" >> "$W/calls"
  done; exit 0
fi
[[ $mode == --no-download ]] || { echo "an installation that may download"; exit 9; }
for p in "${names[@]}"; do [[ -e $W/archives/$p ]] || { echo "E: Unable to fetch some archives"; exit 100; }; done
echo begin >> "$W/calls"; case $(cat "$W/dpkg") in long) sleep 8;; error) echo "dpkg: error"; exit 100;; esac
for p in "${names[@]}"; do [[ $(cat "$W/dpkg") == forgets && $p == libtwo ]] || : > "$W/installed/$p"; done; echo end >> "$W/calls"
'''
text = open(SCRIPT, encoding='utf-8').read()
LIMITS = 'readonly LISTS_LIMIT=60 FIRST_LIMIT=60 SECOND_LIMIT=180 GRACE=5\n'
ok(text.count(LIMITS) == 1 and text.count('readonly APT=/etc/apt\n') == 1 and '\r' not in text, 'the limits are 60, 60 and 180 seconds, the folder is /etc/apt')

LOCK = threading.Lock()   # no process is started while a stand-in is being written: Linux would call the file busy
def run(first='ok ok', second='ok ok', playwright='ok', dpkg='ok', mirrors=LIST, sources=True, before=(), args=('chromium', 'webkit', 'firefox')):
    top = tempfile.mkdtemp(prefix='ubupkg-'); w = os.path.join(top, 'w'); etc = os.path.join(top, 'apt'); bin_ = os.path.join(top, 'bin')
    for d in (w, etc, bin_, os.path.join(etc, 'sources.list.d'), *(os.path.join(w, x) for x in ('archives', 'partial', 'installed'))): os.makedirs(d)
    def put(p, s):
        with LOCK:
            with open(p, 'w', encoding='utf-8', newline='\n') as f: f.write(s)
            os.chmod(p, 0o755)
    for n, s in (('first', first), ('second', second), ('playwright', playwright), ('dpkg', dpkg)): put(os.path.join(w, n), s + '\n')
    for p in before: put(os.path.join(w, 'installed', p), '')
    for n, s in (('sudo', SUDO), ('python', PYTHON), ('apt-get', APT)): put(os.path.join(bin_, n), s)
    unix = lambda p: subprocess.run([bash, '-c', 'cygpath -u "$1"', '_', p], capture_output=True, text=True).stdout.strip() if os.name == 'nt' else p
    e = unix(etc)
    if mirrors is not None: put(os.path.join(etc, 'apt-mirrors.txt'), mirrors)
    put(os.path.join(etc, 'sources.list.d', 'ubuntu.sources'), 'Types: deb\nURIs: %s\n' % ('mirror+file:' + e + '/apt-mirrors.txt' if sources else 'http://azure.archive.ubuntu.com/ubuntu/'))
    put(os.path.join(top, 's.sh'), text.replace(LIMITS, 'readonly LISTS_LIMIT=5 FIRST_LIMIT=5 SECOND_LIMIT=6 GRACE=1\n').replace('readonly APT=/etc/apt\n', 'readonly APT=%s\n' % e))
    t = time.time()
    with LOCK: r = subprocess.Popen([bash, '-c', 'export PATH="$1:$PATH" W="$2" ETC="$3"; shift 3; exec bash "$@"', '_', unix(bin_), unix(w), e, unix(os.path.join(top, 's.sh')), *args], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace')
    out = r.communicate(timeout=100)[0]
    read = lambda p: open(p, encoding='utf-8').read() if os.path.exists(p) else None
    x = {'code': r.returncode, 'out': out, 'calls': (read(os.path.join(w, 'calls')) or '').splitlines(), 'installed': sorted(os.listdir(os.path.join(w, 'installed'))), 'mirrors': read(os.path.join(etc, 'apt-mirrors.txt')), 'took': time.time() - t, 'list': mirrors}
    time.sleep(0.3); shutil.rmtree(top, ignore_errors=True); return x
# the cases that wait are started together; the others run when they are asked for
SLOW = [dict(first='ok slow'), dict(first='ok stubborn'), dict(first='slow ok'), dict(dpkg='long'), dict(first='ok slow', dpkg='long'), dict(first='slow ok', second='slow ok'),
        *(dict(first='ok ' + a, second='ok ' + b) for a, b in (('slow', 'slow'), ('slow', 'down'), ('down', 'slow'), ('slow', 'cut')))]
pool = ThreadPoolExecutor(5); started = [(k, pool.submit(run, **k)) for k in SLOW]
def go(**k): return next((f.result() for q, f in started if q == k), None) or run(**k)
ALL = ['libone', 'libthree+x', 'libtwo']
used = lambda x, m: any(c.startswith(m + ' ') for c in x['calls'])
def good(x, what, more=True): ok(x['code'] == 0 and x['installed'] == ALL and 'UBUNTU PACKAGES complete' in x['out'] and x['mirrors'] == x['list'] and more, what, x)
def red(x, what, more=True): ok(x['code'] == 1 and 'UBUNTU PACKAGES FAILED: ' in x['out'] and 'complete after' not in x['out'] and x['mirrors'] == x['list'] and more, what, x)
clean = lambda x: not any('--no-download' in c for c in x['calls']) and not x['installed']

x = go(); good(x, 'normal: the first mirror only, everything installed', not used(x, 'second') and x['calls'].count('begin') == 1)
ok([c for c in x['calls'] if c.startswith('first ')][0:2] == ['first update', 'first install -y --no-install-recommends --download-only libone libthree+x libtwo'] or [c for c in x['calls'] if ' got ' not in c][0:2] == ['first update', 'first install -y --no-install-recommends --download-only libone libtwo libthree+x'], 'exactly the packages Playwright names, downloaded before anything is installed', x['calls'])
x = go(first='ok slow'); good(x, 'slow first mirror: stopped at its limit, the second one finishes', 'stopped at the limit of 5 s' in x['out'] and x['took'] < 40 and 'late' not in x['calls'])
ok('first got libone' in x['calls'] and 'kept libone' in x['calls'] and 'second got libone' not in x['calls'] and 'second got libtwo' in x['calls'], 'what was complete is kept, only the rest and the half file are fetched again', x['calls'])
x = go(first='ok stubborn'); good(x, 'a download that ignores the first signal is ended too', 'late' not in x['calls'] and x['took'] < 40)
x = go(first='down ok'); good(x, 'first mirror not available: the second one', used(x, 'second') and 'failed after' in x['out'])
x = go(first='slow ok'); good(x, 'package lists too slow: the second one', used(x, 'second') and 'late' not in x['calls'])
x = go(first='ok down'); good(x, 'packages not available on the first one: the second one')
x = go(first='old down'); good(x, 'server not reachable, as apt says it for the lists (a warning, exit 0): the second one', used(x, 'second'))
x = go(first='ok cut'); good(x, 'connection lost in the middle: the second one goes on', 'kept libone' in x['calls'])
x = go(first='ok bad'); good(x, 'a file that fails its check: fetched again from the second one', 'Hash Sum mismatch' in x['out'] and 'second got libtwo' in x['calls'])
for a, b in (('slow', 'slow'), ('slow', 'down'), ('down', 'slow'), ('down', 'down'), ('bad', 'bad'), ('slow', 'cut')):
    x = go(first='ok ' + a, second='ok ' + b); red(x, 'first %s, second %s: red, nothing installed' % (a, b), clean(x) and 'neither mirror delivered' in x['out'] and x['took'] < 40)
    if (a, b) == ('slow', 'slow'): ok('first mirror, 3 packages: stopped at the limit of 5 s' in x['out'] and re.search(r'second mirror, 3 packages: stopped at the limit of 6 s', x['out']), 'each mirror has its own limit', x['out'])
for a, b in (('slow ok', 'slow ok'), ('down ok', 'down ok')): x = go(first=a, second=b); red(x, 'no package lists from either (%s): red' % a, clean(x))
x = go(first='ok lost'); red(x, 'a package that is said to be there and is not: the installation may not download it, red', not x['installed'])
x = go(dpkg='long'); good(x, 'an installation longer than every limit is not stopped', x['calls'][-1] == 'end' and x['took'] > 8)
x = go(first='ok slow', dpkg='long'); good(x, 'not after a slow mirror either', x['calls'][-1] == 'end')
x = go(dpkg='error'); red(x, 'a failed installation: red', 'the installation did not succeed' in x['out'])
x = go(dpkg='forgets'); red(x, 'a package missing after the installation: red', 'still missing after the installation: libtwo' in x['out'])
x = go(before=ALL); good(x, 'nothing missing: nothing downloaded or installed', not any('install' in c for c in x['calls']))
x = go(before=['libone']); good(x, 'only what is missing', not any('libone' in c for c in x['calls']))
for p in ('broken', 'crash', 'short'): x = go(playwright=p); red(x, 'Playwright gives no usable list (%s): red' % p, clean(x) and 'did not name the packages' in x['out'])
x = go(playwright='early'); good(x, 'no usable list with the first mirror\'s data: the second one', used(x, 'second'))
x = go(playwright='later'); red(x, 'no usable answer after the installation: red, never taken for complete', x['calls'][-1] == 'end' and 'it is not known whether everything is installed' in x['out'])
x = go(mirrors=None); red(x, 'no mirror file: red, said why', 'the runner image has changed' in x['out'] and not x['calls'])
x = go(sources=False); red(x, 'sources that do not use the mirror file: red, the second mirror would be none', 'the runner image has changed' in x['out'] and not x['calls'])
for m in ('http://mirror.example/ubuntu/\tpriority:1\n', 'http://ubuntu.com.example/ubuntu/\n', 'http://notubuntu.com/ubuntu/\n', 'file:/tmp/x\n'): x = go(mirrors=LIST + m); red(x, 'a mirror that is not Ubuntu\'s is refused: ' + m.split()[0], not x['calls'])
x = go(args=()); red(x, 'no browser named: red', not x['calls'])

code = '\n'.join(l for l in text.splitlines() if not l.lstrip().startswith('#'))
apt = re.findall(r'sudo .*apt-get .*', code)
ok(len(apt) == 2 and 'timeout' not in [l for l in code.splitlines() if '--no-download' in l][0] and code.count('timeout ') == 1 and code.count('limited ') == 2, 'one place downloads, with a limit; one installs, without', apt)
ok(not re.search(r'allow-|unauthenticated|insecure|AllowInsecure|trusted|no-check|force|Verify-Peer|apt-key|add-apt|\.deb\b|curl|wget|-o ', code, re.I), 'no option that weakens apt, no other source of packages')
ok(set(re.findall(r'https?://[^\s\'")]+', re.sub(r'\^https\?.*', '', code))) == {SECOND}, 'the only address in it is archive.ubuntu.com, over https')
print('%d passed, %d failed' % (passed, len(failed))); sys.exit(1 if failed else 0)
