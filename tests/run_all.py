#!/usr/bin/env python3
"""Runs every tests/e2e_*.py page test (Playwright, Bungie mocked, pages opened from file://).

The result line: each test prints `errors [...]` exactly once, as the last line of its stdout, after everything
it checks. A test passes only when that line is `errors []`. It fails when the list isn't empty, when the line is
missing, printed more than once, not last or on stderr (a part of a test must never speak for the whole), when a
line starts with FAIL or "not ok" although the list is empty, when the process exits nonzero (even if it printed
`errors []` anyway), when it crashes (Traceback), or when it times out. The exit code alone proves nothing: most
tests exit 0 whatever happened. A run that discovers or matches zero tests is also a failure, never a silent
"0 tests, 0 failed" success (05M M01/M02).

Retry policy (05M M07/M08), bounded to one retry, ever, for an eligible failure:
  - a timeout never gets it: a check may have failed before the hang, and what was printed (or only noted) until
    then is mostly lost with the process, so a green second run would hide it;
  - an assertion failure gets it ONLY when every string in its parsed errors list matches one of the named,
    reviewed signatures in ASSERTION_ALLOWLIST below for that exact test file. One unexpected string in an
    otherwise-matching list is enough to refuse the retry.
  - a crash, a nonzero exit despite a clean marker, a missing marker, or any other assertion failure blocks
    immediately: no retry, hard failure on the first attempt.
A failing test's first-attempt reason and any plausibly-related screenshots are preserved to
tests/out/_first_attempt/<test>/ before a retry can overwrite them, whether or not the retry is taken.

Every test's fixed path dependency on a single, global, machine-wide location (previously /home/claude/*)
was removed in the 05M M06 migration: every test now resolves its own checkout from its own __file__ via
tests/_paths.py, so this script no longer links, creates or verifies anything outside the checkout.

Tests start longest first (SHARD_WEIGHTS). `--shard I/N` runs one of N parts of the whole suite (I counts
from 0); `--receipt PATH` with it creates PATH with one line only when that part finished fully green. PATH
must not exist yet and its folder must: the runner never deletes or overwrites a file there. Neither option
takes a name filter.

Usage: python tests/run_all.py [-j 4] [name_filter]
       python tests/run_all.py [-j 4] --shard I/N [--receipt PATH]
perf_*.py are speed benchmarks, run by hand (they compare against an older checkout)."""
import ast, hashlib, os, re, sys, glob, shutil, subprocess, concurrent.futures, time
import _paths

# Windows-only, found running the full suite locally for the first time (05M Phase 1, now possible at all
# thanks to the M06 migration above): a page's own text (an icon glyph, an emoji) can be real UTF-8 that
# this machine's default console codepage (cp1252) cannot encode or decode, crashing both this process's
# own print() of a failing test's output AND the child test's own print() of the page text it read. Forcing
# UTF-8 end to end is a no-op on Linux CI, which is already UTF-8 by default.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, 'reconfigure'):
        _stream.reconfigure(encoding='utf-8', errors='replace')

HERE = _paths.HERE
OUT = _paths.OUT
FIRST_FAILURE_DIR = os.path.join(OUT, '_first_attempt')

# 05M M07: temporary, named exceptions to the otherwise-strict retry policy. Review point: Phase 3, when
# the underlying cause of each is addressed -- remove the entry then, don't just leave it. Never add an
# entry here without the owner's explicit approval (see docs/progress.md and the 05M PR history for why
# e2e_char_all, e2e_studio and e2e_cloud_app are deliberately NOT here).
#
# Phase 3a closed M27: e2e_loadouts_init.py's WebKit contexts now launch with service_workers='block' (see
# that file's own comment), removing the cause these two signatures existed for -- Playwright's own route()
# cannot intercept a request a controlling service worker has already taken (documented on Page.route() and
# BrowserContext.route(), https://github.com/microsoft/playwright/issues/1090). Proven before removal, not
# assumed: a deterministic mechanism reproduction (24/24 runs across two probes: WebKit got a controlling
# service worker and lost the route every time with the worker allowed, and never did with it blocked;
# Chromium never registers one at all on this test's self-signed https origin, so it was never exposed to
# begin with -- not fixed, not needed), 10/10 clean local runs post-fix, and two real GitHub Actions CI runs
# both showing e2e_loadouts_init.py passing on its first attempt with no retry (run ids 48224820654 and
# 48226915721, 05M Phase 3a/3b PR). The two signatures below are removed as of that evidence; if this ever
# flakes again, treat it as new, not a reopening of the old cause.
ASSERTION_ALLOWLIST = {
    'e2e_build_creator.py': [
        (re.compile(r'^page stays responsive during the run \(longest timer gap 2\d\d ms over \d+ ticks\)$'),
         'Phase 3: CI timing jitter around the 200ms responsiveness assertion (observed 207-219ms)'),
    ],
}

# A measurement that is reported for every run of a test, green or red, the first attempt and the retry apart. Reporting
# only: it is read from what the test printed anyway, after the test has ended, and decides nothing about pass, fail or
# retry. It is the longest gap between two ticks of a page timer during one search, and does not say why it was that long.
TIMING = {'e2e_build_creator.py': re.compile(r'^PERF (1500 pieces: \d+ ms engine, \d+\.\d s wall, max gap \d+ ms)$', re.M)}
measured = {}  # name -> the measurement of its latest attempt, taken out when it is printed


def print_timing(name, attempt):
    if name in TIMING:
        print('TIMING %s, %s: %s' % (name, attempt, measured.pop(name, None) or 'no measurement in the output'), flush=True)


def classify(ok, returncode, text, lines, timed_out):
    """Labels a failed attempt so the report (and the retry policy) can tell an infrastructure-shaped
    failure (timeout) apart from a deterministic one (assertion, crash, exit code) -- 05M M07."""
    if ok:
        return 'pass'
    if timed_out:
        return 'timeout'
    if 'Traceback' in text:
        return 'crash'
    if any(l.strip() != 'errors []' for l in lines):
        return 'assertion'
    if len(lines) != 1:
        return 'no-marker'  # none, or more than one: no single line speaks for the whole test
    # printed errors [] but still failed: must be the nonzero-exit case (M01)
    return 'exit-code'


def parse_errors_list(line):
    """Safely extracts the Python list literal from a final `errors [...]` line (`ast.literal_eval`, never
    a raw substring/tail search, which could incidentally match Playwright's own logged text -- 05M M07).
    Returns None -- never a half-parsed guess -- if the line isn't exactly a list-of-strings literal; a
    parse failure is itself treated as not eligible for the allowlist, same as an unexpected error."""
    rest = line[len('errors'):].strip()
    try:
        value = ast.literal_eval(rest)
    except (ValueError, SyntaxError):
        return None
    if not isinstance(value, list) or not all(isinstance(x, str) for x in value):
        return None
    return value


def retry_eligible(name, kind, parsed_errors):
    """Whether a failing test gets the one documented retry. Returns (eligible, reason-or-None)."""
    if kind != 'assertion':
        return False, None
    if not parsed_errors:
        return False, None
    sigs = ASSERTION_ALLOWLIST.get(name)
    if not sigs:
        return False, None
    reasons = []
    for err in parsed_errors:
        matched = next((note for pat, note in sigs if pat.search(err)), None)
        if matched is None:
            return False, None  # one unexpected error in the list refuses the whole retry
        reasons.append(matched)
    return True, '; '.join(sorted(set(reasons)))


def _decode(maybe_bytes):
    if maybe_bytes is None:
        return ''
    if isinstance(maybe_bytes, bytes):
        return maybe_bytes.decode('utf-8', errors='replace')
    return maybe_bytes


# What a failing test printed, kept so the reason can still be read afterwards. stdout (the checks) and stderr
# (browser and server warnings) are reported apart: joined, a run of certificate warnings filled the last 30
# lines and pushed out the FAIL line and its values (Page tests run 51323402105). Reporting only: the pass,
# fail and retry decisions in run() still read the full, unchanged output.
TAIL = 30          # last lines kept per stream
MAX_CHECKS = 40    # failing check lines kept
MAX_EXTRA = 3      # lines kept after a failing check or an exception, for a value that spans lines
MAX_LINE = 4000    # characters kept of one line (the errors line itself is never cut)
CHECK_FAIL = re.compile(r'^\s*(?:FAIL(?:ED)?|not ok)\b')
CHECK_OTHER = re.compile(r'^\s*(?:ok\b|PASS\b|--|errors\b|Traceback\b|$)')
REDACTED = '[redacted]'
SECRET_ENV = re.compile(r'KEY|TOKEN|SECRET|PASSW|CREDENTIAL', re.I)
# every repeat that is followed by something else is bounded, so no input can make a pattern slow
_Q = r'(?:\\?["\'])?'  # an optional quote, also as it looks inside escaped JSON
_PAIR = r'[^\s=;,"\'\\]{1,100}=[^\s;,"\'\\]+'
SECRET_SHAPES = [
    (re.compile(r'\b(Bearer\s{1,4})[A-Za-z0-9._~+/=-]{8,}', re.I), r'\1' + REDACTED),
    (re.compile(r'\b(Basic\s{1,4})[A-Za-z0-9+/=]{16,}', re.I), r'\1' + REDACTED),
    (re.compile(r'\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+)*'), REDACTED),
    (re.compile(r'\b(?:gh[a-z]_|github_pat_)[A-Za-z0-9_]{16,}'), REDACTED),
    # name=value pairs only: whatever a check prints after the cookie stays readable
    (re.compile(r'(cookie' + _Q + r'\s{0,4}[:=,]\s{0,4}' + _Q + ')' + _PAIR + r'(?:;\s{0,2}' + _PAIR + ')*', re.I), r'\1' + REDACTED),
    (re.compile(r'(__Host-[A-Za-z0-9_-]{1,64}=)[^\s;,"\'\\]+'), r'\1' + REDACTED),
    (re.compile(r'([?&#](?:code|state|token|access_token|refresh_token|client_secret|api_?key)=)[^&\s"\'#\\]{8,}', re.I), r'\1' + REDACTED),
    (re.compile(r'((?:token|refresh|client_?secret|api[_-]?key|csrf|password|authorization)' + _Q + r'\s{0,4}[:=]\s{0,4}' + _Q + r')[^\s"\',;&})\\]{16,}', re.I), r'\1' + REDACTED),
    (re.compile(r'(?<![0-9A-Za-z])[0-9a-fA-F]{32}(?![0-9A-Za-z])'), REDACTED),  # the shape of a Bungie API key
]


def redact(text):
    """Removes the common credential shapes, and the value of any secret-named environment variable.
    CI logs and artifacts of this repository are public; the tests use fake data, so this is a safety net."""
    for name, value in os.environ.items():
        if SECRET_ENV.search(name) and len(value) >= 8:
            text = text.replace(value, REDACTED)
    for pat, repl in SECRET_SHAPES:
        text = pat.sub(repl, text)
    return text


def collapse(lines):
    """Runs of the same line become one line with a count, so repeated noise cannot use up the tail."""
    lines = [l if len(l) <= MAX_LINE else '%s... (%d more characters)' % (l[:MAX_LINE], len(l) - MAX_LINE) for l in lines]
    out = []
    for l in lines:
        if out and out[-1][0] == l:
            out[-1][1] += 1
        else:
            out.append([l, 1])
    return [l if n == 1 else '%s  (repeated %d times)' % (l, n) for l, n in out]


def failing_checks(lines):
    """The FAIL lines with the values printed on them, plus up to MAX_EXTRA lines of a value that spans lines."""
    kept, found, extra = [], 0, 0
    for l in lines:
        if CHECK_FAIL.search(l):
            found += 1
            extra = MAX_EXTRA
        elif CHECK_OTHER.search(l) or not extra:
            extra = 0
            continue
        else:
            extra -= 1
        if found <= MAX_CHECKS:
            kept.append(l)
    if found > MAX_CHECKS:
        kept.append('(%d more failing checks not shown)' % (found - MAX_CHECKS))
    return kept


def lost_traceback(lines):
    """The last Traceback of a stream when it starts above the kept tail, else nothing (the tail has it)."""
    starts = [i for i, l in enumerate(lines) if 'Traceback' in l]
    if not starts or starts[-1] >= len(lines) - TAIL:
        return []
    end = starts[-1] + 1
    while end < len(lines) and (not lines[end].strip() or lines[end][0].isspace()):
        end += 1
    block = lines[starts[-1]:end + 1 + MAX_EXTRA]  # up to the exception line, and the start of its details
    return block if len(block) <= TAIL else block[:5] + ['...'] + block[-(TAIL - 6):]


def failure_report(stdout, stderr):
    out, err = (collapse(redact(s).strip().splitlines()) for s in (stdout, stderr))
    sections = [('failing checks', failing_checks(out) + failing_checks(err)),
                ('traceback', lost_traceback(out) + lost_traceback(err)),
                ('end of stdout', out[-TAIL:]), ('end of stderr', err[-TAIL:])]
    return '\n'.join('        [%s]\n%s' % (title, '\n'.join('        | ' + l for l in ls)) for title, ls in sections if ls)


def run(path, timeout=420):
    t0 = time.time()
    timed_out = False
    try:
        child_env = dict(os.environ, PYTHONIOENCODING='utf-8')
        out = subprocess.run([sys.executable, path], capture_output=True, text=True, encoding='utf-8', errors='replace',
                              timeout=timeout, cwd=OUT, env=child_env)
        stdout, stderr = out.stdout, out.stderr
        returncode = out.returncode
    except subprocess.TimeoutExpired as e:
        # the process is already killed by subprocess.run/TimeoutExpired; partial output (bytes even with
        # text=True, per the stdlib) is still evidence -- a timeout must not come back emptier than any
        # other failure (05M M07: this is the single most common flake, e2e_block among others)
        timed_out = True
        stdout, stderr = _decode(e.stdout), _decode(e.stderr)
        returncode = None
    text = stdout + stderr
    secs = time.time() - t0
    name = os.path.basename(path)
    if name in TIMING:
        found = TIMING[name].search(stdout)
        measured[name] = found and found.group(1)
    if timed_out:
        why = ('timed out after %ds' % timeout) + '\n' + failure_report(stdout, stderr)
        return path, False, why, secs, 'timeout', None, _snapshot_candidates(t0, time.time())
    lines = [l for s in (stdout, stderr) for l in s.splitlines() if l.startswith('errors [')]
    bad = [l for l in lines if l.strip() != 'errors []']
    said = [l for l in stdout.splitlines() if l.strip()]
    fails = [l for s in (stdout, stderr) for l in s.splitlines() if CHECK_FAIL.search(l)]
    marker_clean = len(lines) == 1 and not bad and said[-1:] == ['errors []'] and not fails
    ok = returncode == 0 and 'Traceback' not in text and marker_clean
    kind = classify(ok, returncode, text, lines, timed_out)
    if kind == 'exit-code' and returncode == 0:
        kind = 'assertion' if fails else 'no-marker'
    # only a test that ended normally, with its one result line last, can say which checks failed. Anything else wrong
    # with it (an exit code, a second line, output after the line) leaves no list, so it is never retried
    parsed_errors = parse_errors_list(bad[0].strip()) if kind == 'assertion' and returncode == 0 and len(lines) == 1 and said[-1:] == bad else None
    if parsed_errors is not None:  # printed failures that are missing from the list count too, so they refuse a retry
        parsed_errors += [l.strip() for l in fails if not any(x in l for x in parsed_errors)]
    if ok:
        why = ''
    elif kind == 'exit-code':
        why = 'process exited %d despite printing errors []' % returncode
    elif kind == 'no-marker' and not lines:
        why = 'no errors [...] completion marker printed (exit %s)' % returncode
    elif kind == 'no-marker':
        why = 'errors [] printed %d time(s), not once as the last line of stdout (exit %s)' % (len(lines), returncode)
    elif kind == 'crash':
        why = 'crashed (Traceback), exit %s' % returncode
    elif bad:
        why = redact('\n        '.join(bad))
    else:
        why = 'errors [] although a check failed: ' + redact(fails[0].strip()[:MAX_LINE])
    if not ok:
        why = why + '\n' + failure_report(stdout, stderr)
    return path, ok, why, secs, kind, parsed_errors, (None if ok else _snapshot_candidates(t0, time.time()))


def _snapshot_candidates(t0, t1):
    """Best-effort: filenames written into tests/out during [t0, t1]. Under -j >1 these can also catch a
    different test's output that happened to land in the same window -- an accepted limitation of sharing
    one output directory across parallel jobs, not a claim that this proves the file came from this test."""
    try:
        return [f for f in os.listdir(OUT) if os.path.isfile(os.path.join(OUT, f)) and t0 - 1 <= os.path.getmtime(os.path.join(OUT, f)) <= t1 + 1]
    except OSError:
        return []


def preserve_first_failure(name, why, candidates):
    """Keeps the first attempt's full reason and any plausibly-related screenshots before a retry can
    overwrite them in the shared tests/out directory (05M M07). Called for every failing test, whether or
    not it goes on to be retried, so a hard failure (no retry) still leaves this evidence behind too."""
    dest = os.path.join(FIRST_FAILURE_DIR, name.replace('.py', ''))
    os.makedirs(dest, exist_ok=True)
    with open(os.path.join(dest, 'reason.txt'), 'w', encoding='utf-8') as f:
        f.write(why)
    for fname in candidates or []:
        src = os.path.join(OUT, fname)
        try:
            if os.path.isfile(src):
                shutil.copy2(src, os.path.join(dest, fname))
        except OSError:
            pass


def write_job_summary(tests, hard_failed, retried, blocked_no_retry, title='Page tests', problem=''):
    path = os.environ.get('GITHUB_STEP_SUMMARY')
    if not path:
        return
    lines = ['### %s\n' % title, '| Test | Result | Reason / eligibility |', '|---|---|---|']
    for name, (kind, reason) in sorted(retried.items()):
        lines.append('| `%s` | passed on retry | %s: %s |' % (name, kind, reason))
    for name, kind in sorted(blocked_no_retry.items()):
        lines.append('| `%s` | **FAILED (no retry: not eligible)** | %s, not on the reviewed allowlist |' % (name, kind))
    for name in sorted(hard_failed):
        if name not in blocked_no_retry:
            lines.append('| `%s` | **FAILED (twice)** | see job log / `tests/out/_first_attempt/%s/` |' % (name, name.replace('.py', '')))
    if problem:
        lines.append('| (the run itself) | **FAILED** | %s |' % problem)
    if not retried and not hard_failed and not problem:
        lines.append('| (all %d tests%s) | passed first try | |' % (len(tests), '' if title == 'Page tests' else ' of this shard'))
    with open(path, 'a', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')


# Scheduling and sharding. Weights are rough seconds for the slowest tests (CI medians). A test with no
# weight gets DEFAULT_WEIGHT, and a weight for a test that no longer exists is ignored: an outdated table
# changes how fast a run is, never which tests run.
SHARD_WEIGHTS = {'e2e_lookup_requests.py': 260, 
    'e2e_cloud_robust.py': 210, 'e2e_transfer_settle.py': 90, 'e2e_write_state.py': 170, 'e2e_write_state_webkit.py': 80, 'e2e_two_tabs.py': 110, 'e2e_two_tabs_webkit.py': 130, 'e2e_deploy_staging.py': 160, 'e2e_cloud_sync.py': 150, 'e2e_cloud_unit.py': 150,
    'e2e_write_retry.py': 140, 'e2e_cloud_refresh.py': 120, 'e2e_loadouts_init.py': 120, 'e2e_armor_mod_verify.py': 110,
    'e2e_overflow.py': 110, 'e2e_verify_evidence.py': 80, 'e2e_select_apply.py': 80, 'e2e_scan_refresh_backoff.py': 70,
    'e2e_apply.py': 70, 'e2e_game_loadouts.py': 70, 'e2e_studio.py': 60, 'e2e_pin_layout.py': 60,
    'e2e_cloud_app.py': 60, 'e2e_replace_copy.py': 60, 'e2e_account.py': 60, 'e2e_apply_loadout.py': 50,
}
DEFAULT_WEIGHT = 11


def partition(names, weights, n, default):
    """Splits test file names into n shards: heaviest first (then by name), each into the shard with the least
    weight so far (lowest index on a tie). Every shard comes out in that same order. The result depends only on
    the arguments: no clock, network, environment or cache."""
    parts, load = [[] for _ in range(n)], [0] * n
    for name in sorted(names, key=lambda t: (-weights.get(t, default), t)):
        i = load.index(min(load))
        parts[i].append(name)
        load[i] += weights.get(name, default)
    return parts


def refuse(why):
    print(why + ' -- treated as a failure, nothing was run')
    sys.exit(1)


def take_option(args, name):
    """Removes `name value` from args and returns the value, or None when the option is not there."""
    if name not in args:
        return None
    i = args.index(name)
    if i + 1 >= len(args) or args[i + 1].startswith('--'):
        refuse('%s needs a value' % name)
    value = args[i + 1]
    del args[i:i + 2]
    return value


def main():
    args = sys.argv[1:]
    jobs = 4
    if '-j' in args:
        i = args.index('-j'); jobs = int(args[i + 1]); del args[i:i + 2]
    # --receipt and --shard are read from the command line only, never the environment: e2e_run_all.py calls
    # main() from inside a real run, and that nested call must not inherit the outer shard
    receipt = take_option(args, '--receipt')
    if receipt is not None:
        # The runner never deletes, truncates or overwrites anything here: the path must be new, so whatever is
        # at it afterwards was written by this run. lexists, so that a link (even a dangling one) counts too.
        receipt = os.path.abspath(receipt)
        if os.path.lexists(receipt):
            refuse('--receipt path already exists, give a new one')
        if not os.path.isdir(os.path.dirname(receipt)):
            refuse('--receipt folder does not exist')
    shard = take_option(args, '--shard')
    if any(a.startswith('--') for a in args):
        refuse('unknown or repeated option: %s' % ' '.join(a for a in args if a.startswith('--')))
    if receipt is not None and shard is None:
        refuse('--receipt is only for a --shard run')
    index = total = None
    if shard is not None:
        m = re.fullmatch(r'(0|[1-9][0-9]{0,3})/([1-9][0-9]{0,3})', shard)
        if not m or int(m.group(1)) >= int(m.group(2)):
            refuse('--shard must be INDEX/TOTAL with 0 <= INDEX < TOTAL, not %r' % shard)
        index, total = int(m.group(1)), int(m.group(2))
        if args:
            refuse('--shard cannot be combined with a name filter (%s)' % ' '.join(args))
    os.makedirs(OUT, exist_ok=True)
    # a previous local run's preserved evidence must never be mistaken for this run's
    shutil.rmtree(FIRST_FAILURE_DIR, ignore_errors=True)
    tests = sorted(glob.glob(os.path.join(HERE, 'e2e_*.py')))
    if args:
        tests = [t for t in tests if any(a in os.path.basename(t) for a in args)]
    if not tests:
        print('no tests matched (filter: %s) -- treated as a failure, not an empty-but-clean run' % (' '.join(args) if args else '(none found at all)'))
        sys.exit(1)
    # longest first, with or without --shard
    by_name = {os.path.basename(t): t for t in tests}
    names = partition(by_name, SHARD_WEIGHTS, 1, DEFAULT_WEIGHT)[0]
    suite = sorted(by_name)
    if shard is not None:
        parts = partition(by_name, SHARD_WEIGHTS, total, DEFAULT_WEIGHT)
        # all shards are built and checked here, so each job proves the whole split, not only its own part
        if len(parts) != total or sorted(n for p in parts for n in p) != suite:
            refuse('the shards do not cover every test exactly once')
        names = parts[index]
        if not names:
            refuse('shard %s has no tests (%d tests, %d shards)' % (shard, len(suite), total))
        print('shard %s: %d of %d tests' % (shard, len(names), len(suite)), flush=True)
    tests = [by_name[n] for n in names]
    failed = {}  # name -> (why, kind, parsed_errors, candidates)
    finished = []  # one entry per first attempt that returned a result
    with concurrent.futures.ThreadPoolExecutor(jobs) as ex:
        for path, ok, why, secs, kind, parsed_errors, candidates in ex.map(run, tests):
            name = os.path.basename(path)
            finished.append(name)
            print(('PASS ' if ok else 'FAIL ') + name.ljust(26) + ('%5.0fs' % secs) + ('' if ok else '  [%s] %s' % (kind, why)), flush=True)
            print_timing(name, 'first attempt')
            if not ok:
                failed[name] = (why, kind, parsed_errors, candidates)
    retried_kind = {}      # name -> (first-attempt kind, eligibility reason), for names that passed on retry
    blocked_no_retry = {}  # name -> kind, for names that failed once and were refused a retry outright
    if failed:
        for name, (why, kind, parsed_errors, candidates) in failed.items():
            preserve_first_failure(name, why, candidates)
        to_retry = {}
        still = {}
        for name, (why, kind, parsed_errors, candidates) in failed.items():
            eligible, reason = retry_eligible(name, kind, parsed_errors)
            if eligible:
                to_retry[name] = (kind, reason)
            else:
                blocked_no_retry[name] = kind
                still[name] = (why, kind, parsed_errors, candidates)
                not_eligible_reason = {
                    'crash': 'a crash is never retried',
                    'timeout': 'a timeout is never retried, a check may have failed before it',
                    'exit-code': 'a nonzero exit despite a clean marker is never retried',
                    'no-marker': 'a missing or repeated completion marker is never retried',
                }.get(kind, 'no approved signature match on the reviewed allowlist')
                print('FAIL ' + name.ljust(26) + '  [%s] not eligible for retry (%s) -- blocking' % (kind, not_eligible_reason), flush=True)
        if to_retry:
            print('\nRunning %d eligible failed test(s) again, one at a time...' % len(to_retry), flush=True)
            for name, (kind, reason) in to_retry.items():
                path, ok, why2, secs, kind2, parsed2, candidates2 = run(os.path.join(HERE, name))
                if ok:
                    retried_kind[name] = (kind, reason)
                    print('PASS ' + name.ljust(26) + ('%5.0fs' % secs) + '  (retried: first attempt was %s -- %s)' % (kind, reason), flush=True)
                else:
                    still[name] = (why2, kind2, parsed2, candidates2)
                    print('FAIL ' + name.ljust(26) + ('%5.0fs' % secs) + '  [%s] %s' % (kind2, why2), flush=True)
                print_timing(name, 'retry')
        failed = still
    hard_failed = sorted(failed)
    problem = ''
    if sorted(finished) != sorted(names):
        problem = 'the tests that finished are not the tests that were assigned (%d of %d)' % (len(finished), len(names))
    elif receipt is not None and not hard_failed:
        # only for a fully green shard: <index>/<total> <finished> <in the suite> <suite hash> <split hash>. The split is
        # the whole assignment, every shard's tests in order. Any split but a complete one was refused above, so shards that
        # agree on it share out every test exactly once
        sha = lambda rows: hashlib.sha256('\n'.join(rows).encode('utf-8')).hexdigest()
        line = '%d/%d %d %d %s %s\n' % (index, total, len(finished), len(suite), sha(suite), sha('%d %s' % (k, n) for k, p in enumerate(parts) for n in p))
        try:
            # 'x' creates the file and fails if anything appeared at the path since the check at the start
            with open(receipt, 'x', encoding='utf-8', newline='\n') as f:
                f.write(line)
        except OSError as e:
            problem = 'the receipt could not be created (%s) -- treated as a failure' % type(e).__name__
    write_job_summary(tests, hard_failed, retried_kind, blocked_no_retry, 'Page tests' + (', shard ' + shard if shard else ''), problem)
    print('\n%d tests, %d failed%s%s' % (
        len(tests), len(hard_failed),
        (': ' + ', '.join(hard_failed)) if hard_failed else '',
        ('; passed on retry: ' + ', '.join('%s (%s)' % (n, k) for n, (k, _r) in sorted(retried_kind.items()))) if retried_kind else ''))
    if problem:
        print(problem)
    sys.exit(1 if hard_failed or problem else 0)


if __name__ == '__main__':
    main()
