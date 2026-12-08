# 05M M01/M02/M06/M07/M08: regression tests for tests/run_all.py itself, using synthetic child processes
# and temp directories -- never the real /home/claude paths, and never touching another worktree's links.
#
# Phase 1 found two REAL, live instances of exactly the hazard M06 fixes, on this very machine:
#   - R:\home\claude\godroll-checker (Git Bash's view) is a symlink left over from an unrelated worktree.
#   - /home/claude/godroll-checker, as plain Windows Python resolves it (C:\home\claude\godroll-checker),
#     is a Windows directory JUNCTION to a second, different unrelated worktree. os.path.islink() does NOT
#     report a Windows junction as a link at all (confirmed live), even though os.path.realpath() resolves
#     through it correctly -- a real gap this test exists to pin down, not a hypothetical.
# Neither was touched; this script never writes under the real /home/claude path. All of that is simulated
# here with throwaway symlinks and junctions under a fresh temp directory instead.
import os, sys, platform, subprocess, tempfile, shutil, textwrap, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []


def check(cond, msg):
    if not cond:
        errs.append(msg)


def load_run_all():
    spec = importlib.util.spec_from_file_location('run_all_under_test', os.path.join(HERE, 'run_all.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def write_script(dirpath, name, body):
    path = os.path.join(dirpath, name)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(textwrap.dedent(body))
    return path


def make_redirect(link, target, junction=False):
    """A symlink (POSIX, or Windows with privilege/Developer Mode), or -- the mechanism actually found live
    on this project's Windows checkouts, which needs no special privilege -- a Windows directory junction."""
    if junction:
        r = subprocess.run(['cmd', '/c', 'mklink', '/J', link, target], capture_output=True, text=True)
        if r.returncode != 0:
            raise OSError(r.stderr or r.stdout)
    else:
        os.symlink(target, link, target_is_directory=os.path.isdir(target))


def can_make(junction, tmp):
    t = os.path.join(tmp, '_probe_target_%s' % junction); os.makedirs(t, exist_ok=True)
    l = os.path.join(tmp, '_probe_link_%s' % junction)
    try:
        make_redirect(l, t, junction)
        return True
    except OSError:
        return False
    finally:
        try:
            if os.path.exists(l) or os.path.islink(l):
                os.rmdir(l) if (junction and os.name == 'nt') else os.remove(l)
        except OSError:
            pass


notes = []
ra = load_run_all()
tmp = tempfile.mkdtemp(prefix='run_all_meta_')
try:
    # --- M06: verify_or_link never silently reuses a stale link or junction ---
    checkout_a = os.path.join(tmp, 'checkout_a'); os.makedirs(checkout_a)
    checkout_b = os.path.join(tmp, 'checkout_b'); os.makedirs(checkout_b)

    kinds = []
    if can_make(False, tmp):
        kinds.append(('symlink', False))
    else:
        notes.append('SKIPPED kind=symlink (not failed): os.symlink is not permitted in this sandbox '
                      '(observed: WinError 1314, no privilege/Developer Mode). Linux CI and a normal '
                      'Windows session do not have this limitation -- verify the symlink case there.')
    if platform.system() == 'Windows':
        if can_make(True, tmp):
            kinds.append(('junction', True))
        else:
            notes.append('SKIPPED kind=junction (not failed): mklink /J was refused in this sandbox.')
    if not kinds:
        notes.append('SKIPPED (not failed): no redirect kind could be created at all in this sandbox; '
                      'M06 has zero live coverage from this run. Verify in CI before relying on it.')

    for label, is_junction in kinds:
        link = os.path.join(tmp, 'fake_home_%s' % label)
        if is_junction:
            # production code only ever creates a symlink itself; a junction here simulates a redirect a
            # PREVIOUS run/tool already left behind (exactly how the real C:\home\claude\godroll-checker
            # junction found live on this machine came to exist) -- the fix must still recognize it
            make_redirect(link, checkout_a, junction=True)
        else:
            state = ra.verify_or_link(link, checkout_a)
            check(state == 'created', 'a fresh %s is created on first use (M06)' % label)
        check(os.path.realpath(link) == os.path.realpath(checkout_a), 'the %s really points at checkout A' % label)

        if is_junction:
            check(not os.path.islink(link), 'sanity: a Windows junction is confirmed NOT detected by os.path.islink (the exact gap the fix accounts for)')

        # the runner asks about this already-existing redirect: matching checkout A must be accepted, not re-created or rejected
        state2 = ra.verify_or_link(link, checkout_a)
        check(state2 == 'kept', 'a %s that already matches this checkout is kept, not recreated (M06)' % label)

        # a second, different checkout (simulating another worktree) must be refused, not silently taken over
        raised = False
        try:
            ra.verify_or_link(link, checkout_b)
        except RuntimeError as e:
            raised = True
            check('stale' in str(e).lower(), 'the refusal explains the %s is stale, not a generic error' % label)
        check(raised, 'a stale %s pointing at a different checkout (B) is refused, not reused (M06, the exact live bug found at Phase 0)' % label)
        check(os.path.realpath(link) == os.path.realpath(checkout_a), 'the refusal leaves the existing (correct-for-A) %s untouched rather than repointing it' % label)

        # two independent "checkouts" each resolving their OWN redirect must not interfere with each other
        # (symlink case only: junction creation above is a one-off simulation of pre-existing state, not
        # something verify_or_link itself performs, so there is nothing new to create here for that case)
        if not is_junction:
            link_a2 = os.path.join(tmp, 'home_a_%s' % label); link_b2 = os.path.join(tmp, 'home_b_%s' % label)
            ra.verify_or_link(link_a2, checkout_a)
            ra.verify_or_link(link_b2, checkout_b)
            check(os.path.realpath(link_a2) == os.path.realpath(checkout_a) and os.path.realpath(link_b2) == os.path.realpath(checkout_b),
                  'two concurrent checkouts linking to two different paths do not cross-contaminate (M06, %s)' % label)

    # a real file/directory in the way (not any kind of redirection) is also refused, not treated as fine
    plain = os.path.join(tmp, 'plain_dir'); os.makedirs(plain)
    raised2 = False
    try:
        ra.verify_or_link(plain, checkout_a)
    except RuntimeError:
        raised2 = True
    check(raised2, 'a non-link occupying the path is refused rather than silently ignored')

    # a DANGLING redirect (its target was deleted -- the likely way these actually go stale, e.g. an old
    # worktree removed) must be refused like any other mismatch, not crash with FileExistsError when the
    # code tries to treat the missing path as free to create (the exact bug caught in Phase 1 review)
    if kinds:
        dangling_target = os.path.join(tmp, 'checkout_to_delete'); os.makedirs(dangling_target)
        dangling_label, dangling_junction = kinds[0]
        dangling_link = os.path.join(tmp, 'dangling_%s' % dangling_label)
        make_redirect(dangling_link, dangling_target, dangling_junction)
        shutil.rmtree(dangling_target)  # now the link/junction exists but points at nothing
        check(os.path.exists(dangling_link) is False, 'sanity: the dangling redirect cannot be followed (os.path.exists says no)')
        raised3 = False
        try:
            ra.verify_or_link(dangling_link, checkout_a)
        except RuntimeError as e:
            raised3 = True
            check('dangling' in str(e).lower() or 'stale' in str(e).lower(), 'the refusal names the dangling redirect, not a generic crash')
        except Exception as e:
            check(False, 'a dangling redirect must raise RuntimeError, not %s: %s (this was FileExistsError before the lexists fix)' % (type(e).__name__, e))
        check(raised3, 'a dangling redirect to a deleted checkout is refused, not silently treated as free to recreate (M06)')

    # --- M01/M02/M07/M08: run() classification against synthetic child processes ---
    scripts_dir = os.path.join(tmp, 'scripts'); os.makedirs(scripts_dir)
    out_dir = os.path.join(tmp, 'out'); os.makedirs(out_dir)
    ra.OUT = out_dir  # redirect run()'s cwd/snapshot dir away from the real tests/out

    clean = write_script(scripts_dir, 'ok.py', "print('errors []')\n")
    p, ok, why, secs, kind, cand = ra.run(clean)
    check(ok and kind == 'pass', 'a clean script (errors [], exit 0) passes')

    exit_after_clean = write_script(scripts_dir, 'bad_exit.py', "import sys\nprint('errors []')\nsys.exit(1)\n")
    p, ok, why, secs, kind, cand = ra.run(exit_after_clean)
    check(not ok and kind == 'exit-code', 'a nonzero exit after printing errors [] is a failure, never a pass (M01, the exact spec example)')
    check('exited' in why, 'the reason names the exit-code mismatch, not a generic failure')

    assertion = write_script(scripts_dir, 'assertion.py', "print('errors [\\'something broke\\']')\n")
    p, ok, why, secs, kind, cand = ra.run(assertion)
    check(not ok and kind == 'assertion', 'a non-empty errors [...] list is classified as an assertion failure, not infrastructure')

    crash = write_script(scripts_dir, 'crash.py', "raise RuntimeError('boom')\n")
    p, ok, why, secs, kind, cand = ra.run(crash)
    check(not ok and kind == 'crash', 'a Traceback is classified as a crash')

    silent = write_script(scripts_dir, 'silent.py', "print('nothing resembling a marker')\n")
    p, ok, why, secs, kind, cand = ra.run(silent)
    check(not ok and kind == 'no-marker', 'a script with no errors [...] marker at all fails, not passes (M02-adjacent: a malformed result is not success)')

    slow = write_script(scripts_dir, 'slow.py', textwrap.dedent("""
        import sys, time
        print('partial output before the timeout, flushed')
        sys.stdout.flush()
        time.sleep(2)
        print('errors []')
    """))
    with open(os.path.join(out_dir, 'slow_scan.png'), 'wb') as f:
        f.write(b'fake-screenshot-written-just-before-the-hang')
    p, ok, why, secs, kind, cand = ra.run(slow, timeout=0.3)
    check(not ok and kind == 'timeout', 'a script that outlives its timeout is classified as a timeout (infrastructure-shaped), not an assertion failure')
    check('partial output before the timeout' in why, 'a timeout keeps whatever partial stdout the child managed to flush before being killed, not an empty reason (the exact bug found in advisor review)')
    check(cand is not None and 'slow_scan.png' in cand, 'a timeout still returns screenshot candidates for preservation, not None (same bug)')

    # --- M02: zero matched/discovered tests must fail the run, never report a clean "0 tests" ---
    empty_dir = os.path.join(tmp, 'empty_suite'); os.makedirs(empty_dir)
    real_link_paths = ra.link_paths
    real_here = ra.HERE
    real_argv = sys.argv
    try:
        ra.link_paths = lambda: None  # isolate discovery from the real /home/claude linking, tested above
        ra.HERE = empty_dir
        sys.argv = ['run_all.py']
        code = None
        try:
            ra.main()
        except SystemExit as e:
            code = e.code
        check(code == 1, 'a test directory with zero e2e_*.py files fails the run (exit 1), not "0 tests, 0 failed" success (M02)')
    finally:
        ra.link_paths = real_link_paths
        ra.HERE = real_here
        sys.argv = real_argv

    # an unmatched filter against a directory that does have tests must also fail, not just "0 failed"
    suite_dir = os.path.join(tmp, 'suite_with_tests'); os.makedirs(suite_dir)
    write_script(suite_dir, 'e2e_sample.py', "print('errors []')\n")
    try:
        ra.link_paths = lambda: None
        ra.HERE = suite_dir
        sys.argv = ['run_all.py', 'no_such_test_name_xyz']
        code = None
        try:
            ra.main()
        except SystemExit as e:
            code = e.code
        check(code == 1, 'a filter matching no test fails the run, not "0 tests, 0 failed" success (M02)')
    finally:
        ra.link_paths = real_link_paths
        ra.HERE = real_here
        sys.argv = real_argv

    # --- M07: first-failure evidence is preserved before a retry can overwrite it ---
    ff_dir = os.path.join(tmp, 'first_failure_out'); os.makedirs(ff_dir)
    ra.OUT = ff_dir
    ra.FIRST_FAILURE_DIR = os.path.join(ff_dir, '_first_attempt')
    with open(os.path.join(ff_dir, 'scan.png'), 'wb') as f:
        f.write(b'fake-png-bytes')
    ra.preserve_first_failure('e2e_sample_test.py', 'errors [something]\n   | tail line', ['scan.png'])
    saved_reason = os.path.join(ra.FIRST_FAILURE_DIR, 'e2e_sample_test', 'reason.txt')
    saved_shot = os.path.join(ra.FIRST_FAILURE_DIR, 'e2e_sample_test', 'scan.png')
    check(os.path.isfile(saved_reason), 'the first-failure reason text is preserved to a sidecar file (M07)')
    check(os.path.isfile(saved_shot), 'a screenshot present during the failing run is preserved before retry (M07)')
    # now simulate the retry overwriting tests/out/scan.png -- the preserved copy must be unaffected
    with open(os.path.join(ff_dir, 'scan.png'), 'wb') as f:
        f.write(b'overwritten-by-retry')
    with open(saved_shot, 'rb') as f:
        check(f.read() == b'fake-png-bytes', "the preserved copy survives the retry overwriting tests/out's copy (M07)")

finally:
    shutil.rmtree(tmp, ignore_errors=True)

for n in notes:
    print('NOTE:', n)
print('errors', errs)
