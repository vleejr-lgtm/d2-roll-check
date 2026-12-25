# A failed or unfinished suite must never end green. The runner's own rules are tested in e2e_run_all.py; this is about the
# suites the page tests start. Every Node and PowerShell suite is started by a test. A Node suite that runs out of work half way,
# or has a failed check, is red. Not seen here: a process.exit(0) in the middle of a suite. No browser, no network.
import ast, glob, os, re, shutil, subprocess, sys, tempfile, warnings
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import run_all as ra
warnings.simplefilter('ignore', SyntaxWarning)   # odd escapes in the files it reads are not its subject
errs = []
def check(cond, msg, more=''):
    print(('ok   ' if cond else 'FAIL ') + msg + ('' if cond else ' ' + repr(more)[:400]))
    if not cond: errs.append(msg)
read = lambda p: open(p, encoding='utf-8').read()
UNFINISHED = 'process.exitCode = 97;'

def code_strings(path):
    """Every string in the code of a Python file: not its comments, not its docstrings."""
    tree = ast.parse(read(path))
    docs = {id(n.value) for n in ast.walk(tree) if isinstance(n, ast.Expr) and isinstance(n.value, ast.Constant)}
    return {n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str) and id(n) not in docs}

# ---- every suite is started by a test ----
names = {os.path.basename(p): code_strings(p) for p in glob.glob(os.path.join(HERE, 'e2e_*.py')) if os.path.abspath(p) != os.path.abspath(__file__)}
suites = sorted(p for ext in ('js', 'mjs', 'ps1') for p in glob.glob(os.path.join(HERE, '**', '*_tests.' + ext), recursive=True) if 'node_modules' not in p)
cloud = [p for p in suites if os.path.basename(os.path.dirname(p)) == 'cloud']
check(len(suites) > 40 and len(cloud) > 10, 'the suites are found (%d, %d of them cloud)' % (len(suites), len(cloud)))
unit = read(os.path.join(HERE, 'e2e_cloud_unit.py'))
own = ast.literal_eval(re.search(r'^OWN = (\{.*\})$', unit, re.M).group(1))
check("glob.glob(os.path.join(HERE, 'cloud', '*_tests.mjs'))" in unit and 'for name in SUITES:' in unit, 'e2e_cloud_unit.py takes every cloud suite from the folder')
def started(p):
    b = os.path.basename(p)
    if p in cloud and b[:-len('_tests.mjs')] not in own: return True
    return any(re.fullmatch(r'(?:[^\s]*/)?' + re.escape(b), s.replace('\\', '/')) for strings in names.values() for s in strings)   # a path, not a sentence that names it
check(not [p for p in suites if not started(p)], 'every suite is started by a page test', [os.path.basename(p) for p in suites if not started(p)])
check(all(k + '_tests.mjs' in names.get(v, ()) for k, v in own.items()), 'the cloud suites left out there have their own test', own)

# ---- every Node suite starts as unfinished and ends itself ----
node = [p for p in suites if not p.endswith('.ps1')] + [os.path.join(HERE, 'artifact_real_check.js')]
def code_start(s):
    return re.match(r"(?:\s+|//[^\n]*\n|#![^\n]*\n|/\*.*?\*/|'use strict';)*", s, re.S).end()
bad = []
for p in node:
    s = read(p)
    if p in cloud: marked = re.search(r"import \{[^}]*\bsuite\b[^}]*\} from '\./harness\.mjs'", s)
    else: marked = s.startswith(UNFINISHED, code_start(s))
    ends = re.search(r'process\.exit\([^)]*(\?|\b[a-z]+\b)', s[-600:])
    if not marked or not ends or re.search(r'^\s*done\(\);\s*$', s, re.M): bad.append(os.path.basename(p))
check(not bad, 'every Node suite starts with "%s" (cloud: suite() of harness.mjs) and ends with process.exit(<its failures>)' % UNFINISHED, bad)

# ---- the one test that expects failures (e2e_cloud_sync.py): exactly the five known ones, and nothing else wrong ----
import e2e_cloud_sync as sync
five = sync.PHASE3
def report(names, printed=None, end=''): return '  ok   fine\n' + ''.join('  FAIL %s  [1]\n' % x for x in (names if printed is None else printed)) + 'errors %r\n' % list(names) + end
for label, args, green in (('the five known failures', (0, report(five), 'a warning'), True), ('a sixth failure', (0, report(five + ['new']), ''), False),
                           ('only four of them', (0, report(five[:4]), ''), False), ('a printed failure that is not listed', (0, report(five, five + ['new']), ''), False),
                           ('one with a longer name', (0, report(five, five[:4] + [five[4] + ' twice']), ''), False), ('a failure on stderr', (0, report(five), '  FAIL new'), False),
                           ('an exit code', (3, report(five), ''), False), ('a crash after the list', (1, report(five), 'Traceback (most recent call last):'), False),
                           ('an error only in a background task', (0, report(five), 'Task exception was never retrieved\nTraceback (most recent call last):'), False),
                           ('no list', (0, '  ok   fine\n', ''), False), ('output after the list', (0, report(five, end='more\n'), ''), False), ('all fixed', (0, report([]), ''), False)):
    lines, bad = sync.judge(*args)
    check((not bad) == green, 'expected failures: ' + label + (': accepted' if green else ': red'), bad)
check(not any(ra.CHECK_FAIL.search(l) for l in sync.judge(0, report(five), '')[0]), 'the known failures are not printed as FAIL lines')
check(any(ra.CHECK_FAIL.search(l) for l in sync.judge(0, report(five + ['new']), '')[0]), 'a new one is')

# ---- the same, shown: made up suites, and the real runner judging a test that wraps one ----
tmp = tempfile.mkdtemp(prefix='d2rc-integrity-')
try:
    os.makedirs(os.path.join(tmp, 'out'))
    def put(name, text):
        with open(os.path.join(tmp, name), 'w', encoding='utf-8', newline='\n') as f: f.write(text)
        return os.path.join(tmp, name)
    def node_exit(path): return subprocess.run(['node', path], capture_output=True, text=True, encoding='utf-8', timeout=60)
    ra.OUT = os.path.join(tmp, 'out')
    def judged(path):
        """The runner's verdict on a page test that starts this suite the way the real ones do."""
        t = put('e2e_wrap.py', "import subprocess\nr = subprocess.run(['node', %r], capture_output=True, text=True)\nprint(r.stdout)\nprint('errors', [] if r.returncode == 0 else ['the suite failed'])\n" % path)
        return ra.run(t)[1]
    body = "let bad = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  NO   ') + m); if (!c) bad++; };\n"
    whole = "(async () => { ok(true, 'one'); await null; ok(%s, 'two'); process.exit(bad ? 1 : 0); })();\n"
    stall = "(async () => { ok(%s, 'one'); await new Promise(() => {}); ok(true, 'two'); process.exit(bad ? 1 : 0); })();\n"
    head = UNFINISHED + '\n'
    check(node_exit(put('bare.js', body + stall % 'true')).returncode == 0, 'why this is needed: without the line a suite that stops half way exits 0')
    for label, text, green in (('a whole, clean suite', whole % 'true', True), ('a failed check', whole % 'false', False),
                               ('a suite that stops half way', stall % 'true', False), ('a failed check, then it stops half way', stall % 'false', False)):
        p = put('s.js', head + body + text); r = node_exit(p)
        check((r.returncode == 0) == green and judged(p) == green, label + (': green' if green else ': red'), (r.returncode, r.stdout, r.stderr))
    harness = 'file:///' + os.path.join(HERE, 'cloud', 'harness.mjs').replace('\\', '/').lstrip('/')
    top = "import { suite } from '%s'; const { ok, done } = suite();\n" % harness
    if os.path.isdir(os.path.join(HERE, '..', 'worker', 'app', 'node_modules', 'miniflare')):
        for label, text, green in (('a clean cloud suite', "ok(true, 'one'); process.exit(done() ? 1 : 0);", True),
                                   ('a failed check in a cloud suite', "ok(false, 'one'); process.exit(done() ? 1 : 0);", False),
                                   ('a cloud suite that ends with a bare done()', "ok(false, 'one'); done();", False),
                                   ('a cloud suite that stops half way', "ok(true, 'one'); await new Promise(() => {}); process.exit(done() ? 1 : 0);", False),
                                   ('a cloud suite that checks nothing', 'process.exit(done() ? 1 : 0);', False)):
            r = node_exit(put('c.mjs', top + text))
            check((r.returncode == 0) == green, label + (': green' if green else ': red'), (r.returncode, r.stdout, r.stderr[-300:]))
    else: check(False, 'worker/app dependencies are not installed: run npm ci in worker/app')
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print('errors', errs)
