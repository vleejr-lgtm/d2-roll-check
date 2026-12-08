#!/usr/bin/env python3
"""Runs every tests/e2e_*.py page test (Playwright, Bungie mocked, pages opened from file://).

Each test prints a final line `errors [...]`; a test fails when that list isn't empty, when the process
exits nonzero (even if it printed `errors []` anyway), when it crashes (Traceback), when it never prints a
completion marker at all, or when it times out. A failure is retried once, on its own (busy machines make
page tests time out); only a test that fails twice fails the run. A run that discovers or matches zero
tests is also a failure, never a silent "0 tests, 0 failed" success (05M M01/M02).

The tests were written against fixed paths, so on a fresh machine this script links them to the repo first:
  /home/claude/godroll-checker -> the repo
  /home/claude/probe, /home/claude/wl -> tests/fixtures (trimmed god roll lists)
  /home/claude/tests -> tests/out (screenshots)
If one of those paths already exists and does NOT point at this checkout, that's almost always a stale link
left by a different checkout or worktree; this script refuses to reuse it silently (05M M06) and stops with
an explanation instead of running tests against the wrong code.

Usage: python tests/run_all.py [-j 4] [name_filter]
perf_*.py are speed benchmarks, run by hand (they compare against an older checkout)."""
import os, sys, glob, shutil, subprocess, concurrent.futures, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
OUT = os.path.join(HERE, 'out')
FIRST_FAILURE_DIR = os.path.join(OUT, '_first_attempt')
LINKS = {
    '/home/claude/godroll-checker': REPO,
    '/home/claude/probe': os.path.join(HERE, 'fixtures'),
    '/home/claude/wl': os.path.join(HERE, 'fixtures'),
    '/home/claude/tests': OUT,
}


def _is_redirect(path):
    """True if `path` is some kind of reparse point: a POSIX symlink, or (observed live on this project's
    Windows checkouts, 05M Phase 0/1) a Windows directory junction, which os.path.islink() does NOT detect
    on its own. Used only to word the refusal accurately; the refusal itself does not depend on this."""
    if os.path.islink(path):
        return True
    try:
        attrs = os.lstat(path).st_file_attributes  # Windows only
    except (OSError, AttributeError):
        return False
    return bool(attrs & 0x400)  # FILE_ATTRIBUTE_REPARSE_POINT


def verify_or_link(path, target):
    """Make `path` point at `target` (this checkout's fixture/output location). If `path` already exists,
    only accept it when it resolves (through a symlink or a Windows junction alike) to `target`; anything
    else -- a redirection to somewhere else (a different checkout or worktree), or a real file/directory --
    is refused with a clear error instead of silently reused, so a stale leftover link or junction can
    never make the suite run against the wrong code and still look like it passed. Returns 'created',
    'kept' or raises RuntimeError."""
    target = os.path.realpath(target)
    # lexists (not exists): a link whose target was deleted (the likely way these go stale -- an old
    # worktree removed) still exists AS A LINK even though exists() would say no because it can't be
    # followed; falling through to create a fresh link there would hit FileExistsError instead of refusing
    if os.path.lexists(path):
        is_redirect = _is_redirect(path)
        reachable = os.path.exists(path)
        current = os.path.realpath(path) if reachable else None
        if reachable and current == target:
            return 'kept'
        if is_redirect:
            raise RuntimeError(
                (("%s is a stale link or junction: it resolves to\n    %s\nnot this checkout's\n    %s\n" % (path, current, target))
                 if reachable else
                 ("%s is a dangling link or junction (its target no longer exists), not this checkout's\n    %s\n" % (path, target))) +
                "A different checkout or worktree likely left it behind. Remove ONLY the link itself -- "
                "`rm` without `-r` on Linux/macOS, `rmdir` without `/s` in a Windows cmd shell (never "
                "PowerShell's `Remove-Item -Recurse` on it, which can delete the target worktree's actual "
                "contents through the link) -- only after checking nothing else still depends on it, then "
                "re-run. This script will not silently follow or recreate a redirection that points "
                "elsewhere.")
        raise RuntimeError(
            "%s already exists (a real file or directory, not a redirection) and does not match this "
            "checkout's expected location (%s). Remove or rename it by hand, then re-run." % (path, target))
    parent = os.path.dirname(path)
    if not os.path.isdir(parent):
        subprocess.run(['sudo', 'mkdir', '-p', parent], check=True)
        subprocess.run(['sudo', 'chown', str(os.getuid()), parent], check=True)
    os.symlink(target, path)
    return 'created'


def link_paths():
    os.makedirs(OUT, exist_ok=True)
    # a previous local run's preserved evidence must never be mistaken for this run's
    shutil.rmtree(FIRST_FAILURE_DIR, ignore_errors=True)
    for path, target in LINKS.items():
        state = verify_or_link(path, target)
        print('%s %s -> %s' % (state, path, os.path.realpath(target)), flush=True)


def classify(ok, returncode, text, lines, timed_out):
    """Labels a failed attempt so the report (and the retry policy) can tell an infrastructure-shaped
    failure (timeout) apart from a deterministic one (assertion, crash, exit code) -- 05M M07."""
    if ok:
        return 'pass'
    if timed_out:
        return 'timeout'
    if 'Traceback' in text:
        return 'crash'
    if not lines:
        return 'no-marker'
    if lines[-1].strip() != 'errors []':
        return 'assertion'
    # printed errors [] but still failed: must be the nonzero-exit case (M01)
    return 'exit-code'


def _decode(maybe_bytes):
    if maybe_bytes is None:
        return ''
    if isinstance(maybe_bytes, bytes):
        return maybe_bytes.decode('utf-8', errors='replace')
    return maybe_bytes


def run(path, timeout=420):
    t0 = time.time()
    timed_out = False
    try:
        out = subprocess.run([sys.executable, path], capture_output=True, text=True, timeout=timeout, cwd=OUT)
        text = out.stdout + out.stderr
        returncode = out.returncode
    except subprocess.TimeoutExpired as e:
        # the process is already killed by subprocess.run/TimeoutExpired; partial output (bytes even with
        # text=True, per the stdlib) is still evidence -- a timeout must not come back emptier than any
        # other failure (05M M07: this is the single most common flake, e2e_block among others)
        timed_out = True
        text = _decode(e.stdout) + _decode(e.stderr)
        returncode = None
    secs = time.time() - t0
    if timed_out:
        why = ('timed out after %ds' % timeout) + '\n' + '\n'.join('        | ' + l for l in text.strip().splitlines()[-30:])
        return path, False, why, secs, 'timeout', _snapshot_candidates(t0, time.time())
    lines = [l for l in text.splitlines() if l.startswith('errors')]
    marker_clean = bool(lines) and lines[-1].strip() == 'errors []'
    ok = returncode == 0 and 'Traceback' not in text and marker_clean
    kind = classify(ok, returncode, text, lines, timed_out)
    if ok:
        why = ''
    elif kind == 'exit-code':
        why = 'process exited %d despite printing errors []' % returncode
    elif kind == 'no-marker':
        why = 'no errors [...] completion marker printed (exit %s)' % returncode
    elif kind == 'crash':
        why = 'crashed (Traceback), exit %s' % returncode
    else:
        why = lines[-1]
    if not ok:
        tail = '\n'.join('        | ' + l for l in text.strip().splitlines()[-30:])
        why = why + '\n' + tail
    return path, ok, why, secs, kind, (None if ok else _snapshot_candidates(t0, time.time()))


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
    overwrite them in the shared tests/out directory (05M M07)."""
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


def write_job_summary(tests, hard_failed, retried):
    path = os.environ.get('GITHUB_STEP_SUMMARY')
    if not path:
        return
    lines = ['### Page tests\n', '| Test | Result | First attempt |', '|---|---|---|']
    for name, kind in sorted(retried.items()):
        lines.append('| `%s` | passed on retry | %s |' % (name, kind))
    for name in sorted(hard_failed):
        lines.append('| `%s` | **FAILED (twice)** | see job log / `tests/out/_first_attempt/%s/` |' % (name, name.replace('.py', '')))
    if not retried and not hard_failed:
        lines.append('| (all %d tests) | passed first try | |' % len(tests))
    with open(path, 'a', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')


def main():
    args = sys.argv[1:]
    jobs = 4
    if '-j' in args:
        i = args.index('-j'); jobs = int(args[i + 1]); del args[i:i + 2]
    link_paths()
    tests = sorted(glob.glob(os.path.join(HERE, 'e2e_*.py')))
    if args:
        tests = [t for t in tests if any(a in os.path.basename(t) for a in args)]
    if not tests:
        print('no tests matched (filter: %s) -- treated as a failure, not an empty-but-clean run' % (' '.join(args) if args else '(none found at all)'))
        sys.exit(1)
    failed = {}  # name -> (why, kind, candidates)
    with concurrent.futures.ThreadPoolExecutor(jobs) as ex:
        for path, ok, why, secs, kind, candidates in ex.map(run, tests):
            name = os.path.basename(path)
            print(('PASS ' if ok else 'FAIL ') + name.ljust(26) + ('%5.0fs' % secs) + ('' if ok else '  [%s] %s' % (kind, why)), flush=True)
            if not ok:
                failed[name] = (why, kind, candidates)
    retried_kind = {}  # name -> first-attempt kind, for names that passed on retry
    if failed:
        print('\nRunning %d failed test(s) again, one at a time...' % len(failed), flush=True)
        for name, (why, kind, candidates) in failed.items():
            preserve_first_failure(name, why, candidates)
        still = {}
        for name, (why, kind, candidates) in failed.items():
            path, ok, why2, secs, kind2, candidates2 = run(os.path.join(HERE, name))
            if ok:
                retried_kind[name] = kind
                print('PASS ' + name.ljust(26) + ('%5.0fs' % secs) + '  (flaky: passed on retry; first attempt was %s)' % kind, flush=True)
            else:
                still[name] = (why2, kind2, candidates2)
                print('FAIL ' + name.ljust(26) + ('%5.0fs' % secs) + '  [%s] %s' % (kind2, why2), flush=True)
        failed = still
    hard_failed = sorted(failed)
    write_job_summary(tests, hard_failed, retried_kind)
    print('\n%d tests, %d failed%s%s' % (
        len(tests), len(hard_failed),
        (': ' + ', '.join(hard_failed)) if hard_failed else '',
        ('; passed on retry: ' + ', '.join('%s (%s)' % (n, k) for n, k in sorted(retried_kind.items()))) if retried_kind else ''))
    sys.exit(1 if hard_failed else 0)


if __name__ == '__main__':
    main()
