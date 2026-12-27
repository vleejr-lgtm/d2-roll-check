# 05M M01/M02/M07/M08: regression tests for tests/run_all.py itself, using synthetic child processes and a
# temp directory. M06's own regression tests (two independent checkouts, stale symlinks and Windows
# junctions) moved to tests/e2e_paths.py when run_all.py's old /home/claude linking logic was replaced by
# tests/_paths.py; nothing here depends on that mechanism any more.
import os, sys, tempfile, shutil, textwrap, time, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []


def check(cond, msg, debug=None):
    if not cond:
        errs.append(msg + ('' if debug is None else (' -- %r' % (debug,))))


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


ra = load_run_all()
tmp = tempfile.mkdtemp(prefix='run_all_meta_')
# regression: a ra.main() call below must NEVER touch the real tests/out/_first_attempt/, even though
# main() clears that directory unconditionally near its own start (found in review: an earlier version of
# this file redirected ra.HERE for the M02 calls but not ra.OUT/ra.FIRST_FAILURE_DIR, so those calls
# rmtree'd the real one). Plant a sentinel there now and check it survives every ra.main() call below.
real_ffd_sentinel_dir = os.path.join(ra.FIRST_FAILURE_DIR, '_e2e_run_all_sentinel')
os.makedirs(real_ffd_sentinel_dir, exist_ok=True)
sentinel_file = os.path.join(real_ffd_sentinel_dir, 'sentinel.txt')
with open(sentinel_file, 'w') as f:
    f.write('planted by e2e_run_all.py -- must survive every ra.main() call in this file')
try:
    # --- M01/M07/M08: run() classification against synthetic child processes ---
    scripts_dir = os.path.join(tmp, 'scripts'); os.makedirs(scripts_dir)
    out_dir = os.path.join(tmp, 'out'); os.makedirs(out_dir)
    ra.OUT = out_dir  # redirect run()'s cwd/snapshot dir away from the real tests/out

    clean = write_script(scripts_dir, 'ok.py', "print('errors []')\n")
    p, ok, why, secs, kind, parsed, cand = ra.run(clean)
    check(ok and kind == 'pass', 'a clean script (errors [], exit 0) passes')

    exit_after_clean = write_script(scripts_dir, 'bad_exit.py', "import sys\nprint('errors []')\nsys.exit(1)\n")
    p, ok, why, secs, kind, parsed, cand = ra.run(exit_after_clean)
    check(not ok and kind == 'exit-code', 'a nonzero exit after printing errors [] is a failure, never a pass (M01, the exact spec example)')
    check('exited' in why, 'the reason names the exit-code mismatch, not a generic failure')

    assertion = write_script(scripts_dir, 'assertion.py', "print('errors [\\'something broke\\']')\n")
    p, ok, why, secs, kind, parsed, cand = ra.run(assertion)
    check(not ok and kind == 'assertion', 'a non-empty errors [...] list is classified as an assertion failure, not infrastructure')
    check(parsed == ['something broke'], 'the errors list is safely parsed (ast.literal_eval), not just kept as raw text')

    crash = write_script(scripts_dir, 'crash.py', "raise RuntimeError('boom')\n")
    p, ok, why, secs, kind, parsed, cand = ra.run(crash)
    check(not ok and kind == 'crash', 'a Traceback is classified as a crash')

    silent = write_script(scripts_dir, 'silent.py', "print('nothing resembling a marker')\n")
    p, ok, why, secs, kind, parsed, cand = ra.run(silent)
    check(not ok and kind == 'no-marker', 'a script with no errors [...] marker at all fails, not passes (M02-adjacent: a malformed result is not success)')

    malformed = write_script(scripts_dir, 'malformed.py', "print('errors [unterminated')\n")
    p, ok, why, secs, kind, parsed, cand = ra.run(malformed)
    check(not ok and kind == 'assertion' and parsed is None, 'an errors line that is not valid Python list syntax parses to None, not a guess (05M M07)')

    slow = write_script(scripts_dir, 'slow.py', textwrap.dedent("""
        import sys, time
        print('partial output before the timeout, flushed')
        sys.stdout.flush()
        time.sleep(2)
        print('errors []')
    """))
    with open(os.path.join(out_dir, 'slow_scan.png'), 'wb') as f:
        f.write(b'fake-screenshot-written-just-before-the-hang')
    p, ok, why, secs, kind, parsed, cand = ra.run(slow, timeout=0.3)
    check(not ok and kind == 'timeout', 'a script that outlives its timeout is classified as a timeout (infrastructure-shaped), not an assertion failure')
    check('partial output before the timeout' in why, 'a timeout keeps whatever partial stdout the child managed to flush before being killed, not an empty reason')
    check(cand is not None and 'slow_scan.png' in cand, 'a timeout still returns screenshot candidates for preservation, not None')

    # --- failure output: the failing check lines and their values survive any amount of warning noise ---
    noisy = write_script(scripts_dir, 'noisy.py', """
        import sys
        print('  ok   an earlier check')
        print('  FAIL the value is kept  {"offered": true, "waited": 25}')
        for i in range(60): print('  ok   later check %d' % i)
        for i in range(400): print('HTTP connection failed: TLS handshake failed: CertificateUnknown', file=sys.stderr)
        print("errors ['the value is kept']")
    """)
    p, ok, why, secs, kind, parsed, cand = ra.run(noisy)
    check(not ok and kind == 'assertion' and parsed == ['the value is kept'], 'noise does not change how a failure is classified or parsed')
    check(why.startswith("errors ['the value is kept']\n"), 'the reason still starts with the errors line')
    check('| ' + '  FAIL the value is kept  {"offered": true, "waited": 25}' in why, 'the FAIL line keeps its values under 400 warnings and 60 later checks', why)
    check(why.count('CertificateUnknown') == 1 and '(repeated 400 times)' in why, 'repeated warnings are one line with a count', why)
    check(why.index('[failing checks]') < why.index('[end of stdout]') < why.index('[end of stderr]'), 'failing checks come first, stderr is apart from stdout')
    check('later check 59' in why and 'later check 5\n' not in why, 'the stdout tail is still kept, and still bounded')

    varied = write_script(scripts_dir, 'varied.py', """
        import sys
        print('FAIL first line\\nsecond line of the value\\n  ok   next')
        for i in range(200): print('warning %d' % i, file=sys.stderr)
        print("errors ['first line']")
    """)
    why = ra.run(varied)[2]
    check('FAIL first line' in why and 'second line of the value' in why.split('[end of stdout]')[0], 'a value that spans lines is kept, also when every warning is different', why)
    check('next' not in why.split('[end of stdout]')[0], 'the check after it is not taken for part of the value')

    many = ra.failing_checks(['FAIL %d' % i for i in range(100)])
    check(len(many) == ra.MAX_CHECKS + 1 and '60 more' in many[-1], 'the list of failing checks is bounded and says how many are missing', many[-1:])

    buried = write_script(scripts_dir, 'buried.py', """
        import sys, traceback
        try: raise RuntimeError('the real cause')
        except RuntimeError: traceback.print_exc()
        for i in range(100): print('warning %d' % i, file=sys.stderr)
        sys.exit(1)
    """)
    p, ok, why, secs, kind, parsed, cand = ra.run(buried)
    check(kind == 'crash' and 'RuntimeError: the real cause' in why, 'a traceback above the tail is kept', why)

    fail_then_hang = write_script(scripts_dir, 'fail_then_hang.py', """
        import sys, time
        print('  FAIL seen before the hang  42', flush=True)
        for i in range(100): print('warning %d' % i, file=sys.stderr)
        sys.stderr.flush(); time.sleep(20)
    """)
    p, ok, why, secs, kind, parsed, cand = ra.run(fail_then_hang, timeout=3)
    check(kind == 'timeout' and 'FAIL seen before the hang  42' in why, 'a timeout keeps the failing checks printed before it', why)
    check(ra.run(clean)[2] == '', 'a passing test still has no reason text')

    # credentials never reach the log or the evidence (all values here are made up)
    fake_key, fake_env = 'ab12' * 8, 'made-up-env-value-123'
    os.environ['D2RC_META_TEST_TOKEN'] = fake_env
    try:
        leaky = write_script(scripts_dir, 'leaky.py', """
            import sys
            k, e = %r, %r
            print('  FAIL headers  {"X-API-Key": "' + k + '", "Authorization": "Bearer abcdefgh12345678"} status 401')
            print('  FAIL url  https://localhost/?code=onetimecode99&view=home')
            print('  FAIL cookie: __Host-d2rc_s=sessionvalue1; csrf=csrfvalue1')
            print('jwt eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.sigsigsig', file=sys.stderr)
            print('  FAIL env ' + e)
            print('errors', ['headers ' + k])
        """ % (fake_key, fake_env))
        p, ok, why, secs, kind, parsed, cand = ra.run(leaky)
    finally:
        del os.environ['D2RC_META_TEST_TOKEN']
    for secret in (fake_key, fake_env, 'abcdefgh12345678', 'onetimecode99', 'sessionvalue1', 'csrfvalue1', 'eyJ'):
        check(secret not in why, 'redacted from the reason: ' + secret[:6], why)
    check('status 401' in why and 'view=home' in why, 'the rest of a redacted line is kept', why)
    check(parsed[:1] == ['headers ' + fake_key] and len(parsed) == 5 and all(x.startswith('FAIL ') for x in parsed[1:]) and parsed[-1] == 'FAIL env ' + fake_env,
          'the retry decision still reads the real, unredacted errors list, and the printed failures missing from it', len(parsed or []))
    plain = 'apiKey: missing, cookie: must be Secure, item 6917529000000000701, build a80e03eedab606daa8561e7cc862fb3fe33429ec'
    check(ra.redact(plain) == plain, 'ordinary diagnostics are not redacted', ra.redact(plain))
    for keep in ('Basic authentication required', 'url ?state=open&x=1', "{'un': True, 'turnon': False}", 'token: missing'):
        check(ra.redact(keep) == keep, 'left alone: ' + keep, ra.redact(keep))
    v = 'Zz9-made_up.value-0001'  # made up; each shape is checked on its own so one pattern cannot hide another
    for shape in ('__Host-d2rc_s=%s', '{"token":"%s"}', '{"refresh": "%s"}', 'access_token=%s', 'api_key: %s', 'Authorization: %s', 'x-csrf: %s',
                  '{\\"access_token\\": \\"%s\\"}', '/#code=%s', '["Set-Cookie", "sid=%s; Path=/"]', 'Bearer %s'):
        check(v not in ra.redact(shape % v), 'redacted on its own: ' + shape, ra.redact(shape % v))
    check('Zz9madeup' not in ra.redact('ghp_Zz9madeup00000000001'), 'a GitHub token shape is redacted')
    got = ra.redact('FAIL cookie: sid=x; csrf=y; expected 3 got 4 status 401')
    check('sid=x' not in got and 'csrf=y' not in got and 'expected 3 got 4 status 401' in got, 'only the cookie pairs go, the values after them stay', got)
    # no input may make a pattern slow: this runs after the child, outside its time limit
    t0 = time.time()
    for bad in ('cookie:aaaa', '__Host-', 'cookie:a=b;', 'token', 'Bearer ', 'eyJaaaaaaaa.', 'cookie: a=b; '):
        ra.redact(bad * 40000)
    check(time.time() - t0 < 10, 'redaction stays fast on repeated near matches', round(time.time() - t0, 1))
    long_line = ra.failure_report('  FAIL long ' + 'x' * 100000, '')
    check(len(long_line) < 3 * ra.MAX_LINE and 'more characters' in long_line, 'a huge line is cut and says so', len(long_line))

    # --- M02: zero matched/discovered tests must fail the run, never report a clean "0 tests" ---
    empty_dir = os.path.join(tmp, 'empty_suite'); os.makedirs(empty_dir)
    real_here = ra.HERE
    real_argv = sys.argv
    real_out = ra.OUT
    real_ffd = ra.FIRST_FAILURE_DIR
    try:
        ra.HERE = empty_dir
        # main() clears FIRST_FAILURE_DIR before its empty-discovery check even runs -- redirect it (and
        # OUT, which it's derived from) to this temp dir first, or main() rmtree's the REAL
        # tests/out/_first_attempt and destroys this run's own preserved evidence (found in review)
        ra.OUT = os.path.join(empty_dir, 'out'); os.makedirs(ra.OUT, exist_ok=True)
        ra.FIRST_FAILURE_DIR = os.path.join(ra.OUT, '_first_attempt')
        sys.argv = ['run_all.py']
        code = None
        try:
            ra.main()
        except SystemExit as e:
            code = e.code
        check(code == 1, 'a test directory with zero e2e_*.py files fails the run (exit 1), not "0 tests, 0 failed" success (M02)')
    finally:
        ra.HERE = real_here
        sys.argv = real_argv
        ra.OUT = real_out
        ra.FIRST_FAILURE_DIR = real_ffd

    # an unmatched filter against a directory that does have tests must also fail, not just "0 failed"
    suite_dir = os.path.join(tmp, 'suite_with_tests'); os.makedirs(suite_dir)
    write_script(suite_dir, 'e2e_sample.py', "print('errors []')\n")
    try:
        ra.HERE = suite_dir
        ra.OUT = os.path.join(suite_dir, 'out'); os.makedirs(ra.OUT, exist_ok=True)
        ra.FIRST_FAILURE_DIR = os.path.join(ra.OUT, '_first_attempt')
        sys.argv = ['run_all.py', 'no_such_test_name_xyz']
        code = None
        try:
            ra.main()
        except SystemExit as e:
            code = e.code
        check(code == 1, 'a filter matching no test fails the run, not "0 tests, 0 failed" success (M02)')
    finally:
        ra.HERE = real_here
        sys.argv = real_argv
        ra.OUT = real_out
        ra.FIRST_FAILURE_DIR = real_ffd

    # regression: prove main() never touches the real tests/out/_first_attempt/ when properly redirected --
    # plant a sentinel there first and confirm it survives both calls above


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
    with open(os.path.join(ff_dir, 'scan.png'), 'wb') as f:
        f.write(b'overwritten-by-retry')
    with open(saved_shot, 'rb') as f:
        check(f.read() == b'fake-png-bytes', "the preserved copy survives the retry overwriting tests/out's copy (M07)")

    # --- M07: the named, signature-matched allowlist, owner-approved entries only ---
    # Phase 3a closed M27 (deterministic mechanism reproduction, 10/10 local runs, two real CI first-pass
    # runs -- see run_all.py's own comment and the Phase 3a/3b PR): e2e_loadouts_init.py is no longer here.
    check(set(ra.ASSERTION_ALLOWLIST) == {'e2e_build_creator.py'},
          'only the one owner-approved test is allowlisted -- nothing added on our own initiative, and the closed M27 entry is gone', set(ra.ASSERTION_ALLOWLIST))
    for allowlisted_name in ra.ASSERTION_ALLOWLIST:
        check(os.path.isfile(os.path.join(HERE, allowlisted_name)), 'allowlist entry %s names a real, existing test file' % allowlisted_name)

    eligible, reason = ra.retry_eligible('e2e_build_creator.py', 'assertion', ['page stays responsive during the run (longest timer gap 213 ms over 540 ticks)'])
    check(eligible and reason, 'a build_creator timing value inside the bounded 200-299ms pattern is eligible')

    # --- the closed M27 signature is no longer eligible anywhere, now that its test is off the allowlist ---
    eligible, reason = ra.retry_eligible('e2e_loadouts_init.py', 'assertion', ['webkit: the profile request really was left unanswered'])
    check(not eligible, 'the old WebKit service-worker signature is no longer eligible -- e2e_loadouts_init.py was removed from the allowlist once M27 was fixed and proven')
    eligible, reason = ra.retry_eligible('e2e_loadouts_init.py', 'assertion',
                                          ['webkit: the profile request really was left unanswered', 'webkit: profile never answers: the page ends in an error with Try again'])
    check(not eligible, 'both old companion signatures together are also no longer eligible')

    # --- unexpected errors must NOT be allowlisted (owner's explicit regression requirement) ---
    eligible, reason = ra.retry_eligible('e2e_build_creator.py', 'assertion', ['something completely unrelated went wrong'])
    check(not eligible, 'an unexpected assertion string in an allowlisted TEST is still refused a retry -- the test name alone is not enough')

    eligible, reason = ra.retry_eligible('e2e_build_creator.py', 'assertion',
                                          ['page stays responsive during the run (longest timer gap 213 ms over 540 ticks)', 'a second, unknown error'])
    check(not eligible, 'one matching error plus one unmatched error in the same list refuses the whole retry (every error must match)')

    eligible, reason = ra.retry_eligible('e2e_build_creator.py', 'assertion', ['page stays responsive during the run (longest timer gap 900 ms over 540 ticks)'])
    check(not eligible, 'a 900ms responsiveness regression does NOT match the bounded 200-299ms pattern -- a real regression is never mistaken for the known jitter')

    eligible, reason = ra.retry_eligible('e2e_char_all.py', 'assertion', ['anything at all'])
    check(not eligible, 'e2e_char_all is not on the allowlist at all, per the owner\'s explicit instruction')
    eligible, reason = ra.retry_eligible('e2e_studio.py', 'assertion', ['anything at all'])
    check(not eligible, 'e2e_studio is not on the allowlist at all, per the owner\'s explicit instruction')
    eligible, reason = ra.retry_eligible('e2e_cloud_app.py', 'assertion', ['anything at all'])
    check(not eligible, 'e2e_cloud_app is not on the allowlist at all, per the owner\'s explicit instruction')

    eligible, reason = ra.retry_eligible('e2e_build_creator.py', 'crash', None)
    check(not eligible, 'a crash is never eligible, even in an allowlisted test (crashes always block)')
    eligible, reason = ra.retry_eligible('e2e_build_creator.py', 'exit-code', None)
    check(not eligible, 'an exit-code failure is never eligible, even in an allowlisted test (always blocks)')
    eligible, reason = ra.retry_eligible('e2e_build_creator.py', 'no-marker', None)
    check(not eligible, 'a missing completion marker is never eligible, even in an allowlisted test (always blocks)')
    eligible, reason = ra.retry_eligible('e2e_build_creator.py', 'assertion', None)
    check(not eligible, 'an unparseable errors line is never eligible, even in an allowlisted test')

    for name in ('e2e_block.py', 'e2e_build_creator.py'):
        check(not ra.retry_eligible(name, 'timeout', None)[0], 'a timeout is never retried: a check may have failed before it (%s)' % name)

    # --- end to end through main(): allowlisted assertion really retries and can recover; unexpected
    #     kinds block immediately, with no retry attempt made at all ---
    # Repointed from e2e_loadouts_init.py (Phase 3a/3b: removed from the allowlist, M27 closed) to
    # e2e_build_creator.py, the one remaining allowlisted test, using its own real signature text.
    e2e_dir = os.path.join(tmp, 'policy_suite'); os.makedirs(e2e_dir)
    counter_file = os.path.join(e2e_dir, 'build_creator_attempts.txt')
    # fails exactly once (the documented, allowlisted signature), then recovers on the one permitted retry
    write_script(e2e_dir, 'e2e_build_creator.py', """
        import os
        p = %r
        n = int(open(p).read()) + 1 if os.path.exists(p) else 1
        open(p, 'w').write(str(n))
        if n == 1:
            print("errors ['page stays responsive during the run (longest timer gap 213 ms over 540 ticks)']")
        else:
            print('errors []')
    """ % counter_file)
    write_script(e2e_dir, 'e2e_char_all.py', "raise RuntimeError('simulated crash')\n")
    write_script(e2e_dir, 'e2e_studio.py', "print(\"errors ['an unexpected, non-allowlisted assertion']\")\n")
    try:
        ra.HERE = e2e_dir
        ra.OUT = os.path.join(e2e_dir, 'out'); os.makedirs(ra.OUT, exist_ok=True)
        ra.FIRST_FAILURE_DIR = os.path.join(ra.OUT, '_first_attempt')
        sys.argv = ['run_all.py', '-j', '1']
        import io, contextlib
        buf = io.StringIO()
        code = None
        try:
            with contextlib.redirect_stdout(buf):
                ra.main()
        except SystemExit as e:
            code = e.code
        out = buf.getvalue()
        check(code == 1, 'the policy suite still fails overall (char_all and studio block; build_creator alone recovers)')
        check(int(open(counter_file).read()) == 2, 'the allowlisted test was actually invoked a second time -- the retry really happened, not just "was eligible"')
        check('e2e_build_creator.py' not in out.split('\n')[-1], 'the recovered allowlisted test is not in the final failed list')
        check('passed on retry' in out and 'e2e_build_creator.py' in out, 'the console output shows the allowlisted test passed on retry')
        check('not eligible for retry' in out, 'the console output shows the non-allowlisted failures were never retried at all')
        reason_char_all = os.path.join(ra.FIRST_FAILURE_DIR, 'e2e_char_all', 'reason.txt')
        reason_studio = os.path.join(ra.FIRST_FAILURE_DIR, 'e2e_studio', 'reason.txt')
        check(os.path.isfile(reason_char_all), 'e2e_char_all\'s first-attempt evidence is preserved even though it got no retry')
        check(os.path.isfile(reason_studio), 'e2e_studio\'s first-attempt evidence is preserved even though it got no retry')
    finally:
        ra.HERE = real_here
        sys.argv = real_argv

    # --- sharding: the split itself ---
    import glob, hashlib, io, contextlib, random
    real = sorted(os.path.basename(f) for f in glob.glob(os.path.join(HERE, 'e2e_*.py')))
    newer = ['e2e_aa_new_%d.py' % i for i in range(25)] + ['e2e_zz_new.py']
    tables = [ra.SHARD_WEIGHTS, {}, dict(ra.SHARD_WEIGHTS, **{'e2e_removed_long_ago.py': 500})]
    bad = []
    for n in range(1, 9):
        for names in (real, real + newer):
            for w in tables:
                shuffled = list(names); random.Random(n).shuffle(shuffled)
                parts = ra.partition(names, w, n, ra.DEFAULT_WEIGHT)
                order = lambda t: (-w.get(t, ra.DEFAULT_WEIGHT), t)
                if (len(parts) != n or sorted(t for p in parts for t in p) != sorted(names) or not all(parts)
                        or parts != ra.partition(shuffled, w, n, ra.DEFAULT_WEIGHT) or any(p != sorted(p, key=order) for p in parts)):
                    bad.append((n, len(names), len(w)))
    check(not bad, 'for 1 to 8 shards every test is in exactly one shard, the split is the same for any input order, each shard is heaviest first', bad[:5])
    check(ra.partition(['b', 'a', 'd', 'c'], {}, 2, 1) == [['a', 'c'], ['b', 'd']], 'equal weights: by name, and a tie goes to the lowest shard')
    check(ra.partition(['a', 'b', 'c', 'd'], {'d': 9}, 2, 1) == [['d'], ['a', 'b', 'c']], 'the heavy test is placed first and alone')

    # --- sharding and receipts, end to end through main() ---
    def run_main(suite, argv, out_dir=None, summary=None):
        """main() on a folder of tests, with everything it writes redirected (under out_dir when the folder is
        not a throwaway one). No job summary: a nested run must not add its made-up results to the real one."""
        keep = (ra.HERE, ra.OUT, ra.FIRST_FAILURE_DIR, sys.argv, os.environ.pop('GITHUB_STEP_SUMMARY', None))
        ra.HERE = suite
        ra.OUT = out_dir or os.path.join(suite, 'out')
        ra.FIRST_FAILURE_DIR = os.path.join(ra.OUT, '_first_attempt')
        sys.argv = ['run_all.py'] + argv
        if summary:
            os.environ['GITHUB_STEP_SUMMARY'] = summary
        buf, code = io.StringIO(), None
        try:
            with contextlib.redirect_stdout(buf):
                ra.main()
        except SystemExit as e:
            code = e.code
        finally:
            ra.HERE, ra.OUT, ra.FIRST_FAILURE_DIR, sys.argv = keep[:4]
            os.environ.pop('GITHUB_STEP_SUMMARY', None)
            if keep[4] is not None:
                os.environ['GITHUB_STEP_SUMMARY'] = keep[4]
        return code, buf.getvalue()

    def make_suite(label, bodies):
        d = os.path.join(tmp, label); os.makedirs(d)
        for name, body in bodies.items():
            write_script(d, name, body)
        return d

    # one marker file per execution: parallel tests appending to one shared log can lose lines
    ran_dir = os.path.join(tmp, 'ran'); os.makedirs(ran_dir)
    records = ("import os, tempfile\nos.close(tempfile.mkstemp(prefix=os.path.basename(__file__) + '@', dir=%r)[0])\n"
               "print('errors []')\n") % ran_dir
    names = ['e2e_cloud_robust.py', 'e2e_studio.py'] + ['e2e_s%d.py' % i for i in range(5)]
    suite = make_suite('shard_suite', {n: records for n in names})
    want_hash = hashlib.sha256('\n'.join(sorted(names)).encode('utf-8')).hexdigest()
    receipts = []

    def fresh():
        """A receipt path that does not exist yet: the runner refuses any other."""
        receipts.append(os.path.join(tmp, 'receipt-%d.txt' % len(receipts)))
        return receipts[-1]

    def read(path):
        with open(path, 'rb') as f:
            return f.read()

    def ran():
        got = os.listdir(ran_dir)
        for f in got:
            os.remove(os.path.join(ran_dir, f))
        return sorted(f.split('@')[0] for f in got)

    def expected(names, n):
        """The documented split, written again here: heaviest first, then by name, into the lightest shard."""
        weight = lambda t: ra.SHARD_WEIGHTS.get(t, 11)
        parts, load = [[] for _ in range(n)], [0] * n
        for t in sorted(names, key=lambda t: (-weight(t), t)):
            i = min(range(n), key=lambda k: (load[k], k))
            parts[i].append(t)
            load[i] += weight(t)
        return parts

    def split_hash(names, n):
        """The whole assignment, every shard's tests in order, as the receipt must name it."""
        return hashlib.sha256('\n'.join('%d %s' % (i, t) for i, p in enumerate(expected(names, n)) for t in p).encode('utf-8')).hexdigest()

    for n in range(1, 5):
        everything, finished = [], 0
        for i in range(n):
            rec = fresh()
            code, out = run_main(suite, ['-j', '2', '--shard', '%d/%d' % (i, n), '--receipt', rec])
            executed = ran()
            everything += executed
            finished += len(executed)
            check(code == 0 and read(rec) == ('%d/%d %d %d %s %s\n' % (i, n, len(executed), len(names), want_hash, split_hash(names, n))).encode(),
                  'shard %d/%d is green and its receipt says what really ran' % (i, n), (code, out[-300:]))
        check(sorted(everything) == sorted(names) and finished == len(names), '%d shards: every file really executed exactly once' % n, everything)
    check(sorted(f for f in os.listdir(tmp) if f.startswith('receipt')) == sorted(os.path.basename(r) for r in receipts),
          'a receipt is the only file a run leaves beside its path')

    # really executed, one at a time: the order inside a shard
    code, out = run_main(suite, ['-j', '1', '--shard', '1/2'])
    check(code == 0 and [l.split()[1] for l in out.splitlines() if l.startswith('PASS ')] == ['e2e_studio.py'] + names[2:]
          and ran() == sorted(names[1:]), 'the lighter shard of two holds the rest, longest first', out[-300:])

    code, out = run_main(suite, ['-j', '1'])
    order = [l.split()[1] for l in out.splitlines() if l.startswith('PASS ')]
    check(code == 0 and ran() == sorted(names) and order == ['e2e_cloud_robust.py', 'e2e_studio.py'] + names[2:]
          and '7 tests, 0 failed' in out and 'shard' not in out,
          'without --shard every test runs, longest first, and the summary line is unchanged', out[-300:])

    # a nested call takes no shard from the environment
    env_keys = ('SHARD', 'SHARD_INDEX', 'SHARD_TOTAL', 'D2RC_SHARD')
    old = {k: os.environ.get(k) for k in env_keys}
    os.environ.update(SHARD='0/3', SHARD_INDEX='0', SHARD_TOTAL='3', D2RC_SHARD='0/3')
    try:
        code, out = run_main(suite, ['-j', '2'])
    finally:
        for k, v in old.items():
            os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)
    check(code == 0 and sorted(ran()) == sorted(names), 'shard settings in the environment are ignored', out[-300:])

    # bad options: refused, nothing run, no receipt
    with_receipt = [['--shard', v] for v in ('3/3', '4/3', '-1/3', '01/3', '0/0', '0/03', 'a/b', '1', '', '0/3 ', ' 0/3')]
    with_receipt += [['--shard'], [], ['--shard', '0/3', 'e2e_s1'], ['--shard', '0/3', '--shard', '1/3'], ['--shard=0/3'],
                     ['--shard', '0/3', '--unknown'], ['--shard', '7/8'], ['--shard', '0/3', '--receipt', fresh()]]
    for argv in with_receipt:
        rec = fresh()
        code, out = run_main(suite, ['--receipt', rec] + argv)
        check(code == 1 and not ran() and not os.path.lexists(rec) and 'nothing was run' in out, 'refused with no receipt: %r' % argv, (code, out[-200:]))
    for argv in (['--receipt'], ['--receipt', '--shard', '0/3'], ['--shard', '0/3', '--receipt'], ['--shard=0/3'],
                 ['--shard', '0/3', '--receipt', os.path.join(tmp, 'no_such_folder', 'r.txt')]):
        code, out = run_main(suite, argv)
        check(code == 1 and not ran() and 'nothing was run' in out, 'refused before anything runs: %r' % argv, (code, out[-200:]))

    # --- an existing path is never deleted, truncated or overwritten ---
    keep_dir = make_suite('keep', {'e2e_ok.py': records, 'e2e_bad.py': "print(\"errors ['broken']\")\n"})

    def put(name, data):
        p = os.path.join(keep_dir, name)
        with open(p, 'wb') as f:
            f.write(data)
        return p

    hard_source = put('hard_source.txt', b'linked content')
    hard = os.path.join(keep_dir, 'hard_link.txt'); os.link(hard_source, hard)
    a_dir = os.path.join(keep_dir, 'a_folder'); os.makedirs(a_dir)
    held = put(os.path.join('a_folder', 'inside.txt'), b'inside a folder')
    existing = {'a foreign file': put('notes.txt', b'mine'), 'a genuine receipt': put('old.txt', b'0/1 2 2 ' + b'a' * 64 + b'\n'),
                'an empty file': put('empty.txt', b''), 'a binary file': put('blob.bin', bytes(range(256))),
                'a failing test file': os.path.join(keep_dir, 'e2e_bad.py'), 'a hard link': hard, 'a folder': a_dir}
    watched = [p for p in existing.values() if os.path.isfile(p)] + [hard_source, held]
    # links: CI (Linux) must be able to make them; Windows may refuse without the privilege
    target = put('link_target.txt', b'behind a link')
    for label, link, to in (('a symlink', 'sym.txt', target), ('a dangling symlink', 'dangling.txt', os.path.join(keep_dir, 'never_made.txt'))):
        try:
            os.symlink(to, os.path.join(keep_dir, link))
            existing[label] = os.path.join(keep_dir, link)
        except (OSError, NotImplementedError) as e:
            check(os.name == 'nt', 'a symlink could not be made: ' + label, str(e))
            print('not checked here (%s): %s' % (type(e).__name__, label))
    watched.append(target)
    if os.name == 'nt':
        import _winapi
        junction = os.path.join(keep_dir, 'junction'); _winapi.CreateJunction(a_dir, junction)
        existing['a junction'] = junction
        gone = os.path.join(keep_dir, 'gone_folder'); os.makedirs(gone)
        _winapi.CreateJunction(gone, os.path.join(keep_dir, 'dangling_junction')); os.rmdir(gone)
        existing['a dangling junction'] = os.path.join(keep_dir, 'dangling_junction')
    before = {p: (read(p), os.stat(p).st_mtime_ns) for p in watched}
    names_before = sorted(os.listdir(keep_dir))
    for label, path in existing.items():
        for argv in (['--shard', '0/1'], [], ['--shard', '9/3']):
            code, out = run_main(keep_dir, ['--receipt', path] + argv, out_dir=os.path.join(tmp, 'keep_out'))
            check(code == 1 and not ran() and 'already exists' in out and os.path.lexists(path),
                  'an existing path is refused and nothing runs: %s %r' % (label, argv), (code, out[-200:]))
    check({p: (read(p), os.stat(p).st_mtime_ns) for p in watched} == before and sorted(os.listdir(keep_dir)) == names_before,
          'no existing file, test file or link target was changed, and nothing was added')
    check(not os.path.exists(os.path.join(keep_dir, 'never_made.txt')), 'nothing was created behind a dangling link')

    # --- the path is taken or lost while the tests run: exclusive create fails, the run is red ---
    for label, action in (('a file appears at the path', "open(%r, 'x').write('someone else')"),
                          ('a folder appears at the path', "os.makedirs(%r)"),
                          ('the folder disappears', "os.rmdir(os.path.dirname(%r))")):
        room = os.path.join(tmp, 'room_' + label.replace(' ', '_')); os.makedirs(room)
        rec = os.path.join(room, 'r.txt')
        racing = make_suite('race_' + label.replace(' ', '_'), {'e2e_ok.py': "import os\n" + action % rec + "\nprint('errors []')\n"})
        code, out = run_main(racing, ['--shard', '0/1', '--receipt', rec])
        check(code == 1 and '1 tests, 0 failed' in out and 'receipt could not be created' in out, 'no success without a receipt of its own: ' + label, (code, out[-300:]))
        if label == 'a file appears at the path':
            check(read(rec) == b'someone else', 'a file that appeared during the run is left as it was')

    # a write that fails part way is a failure too
    class Full:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def write(self, data): raise OSError('disk full')
    ra.open = lambda path, mode='r', *a, **k: Full() if mode == 'x' else open(path, mode, *a, **k)
    try:
        code, out = run_main(suite, ['--shard', '0/1', '--receipt', fresh()])
    finally:
        del ra.open
    ran()
    check(code == 1 and 'receipt could not be created' in out, 'a receipt that cannot be written makes the run fail', (code, out[-200:]))

    # a split that loses or repeats a test is refused before anything runs
    real_partition = ra.partition
    for label, broken in (('loses a test', lambda p: [p[0]] + [q[1:] for q in p[1:]]), ('repeats a test', lambda p: [p[0] + p[1][:1]] + p[1:]),
                          ('loses one and repeats another', lambda p: [p[0], p[1], p[2][:-1] + p[0][:1]])):
        ra.partition = lambda nm, w, n, d, broken=broken: broken(real_partition(nm, w, n, d)) if n > 1 else real_partition(nm, w, n, d)
        try:
            rec = fresh()
            code, out = run_main(suite, ['--shard', '0/3', '--receipt', rec])
        finally:
            ra.partition = real_partition
        check(code == 1 and not ran() and not os.path.exists(rec) and 'exactly once' in out, 'a split that %s is refused' % label, out[-200:])

    # a result that belongs to another test than the one assigned: red, no receipt
    real_run = ra.run
    ra.run = lambda p, timeout=420: (os.path.join(suite, 'e2e_s0.py'),) + real_run(p, timeout)[1:]
    try:
        rec = fresh()
        code, out = run_main(suite, ['--shard', '0/2', '--receipt', rec])
    finally:
        ra.run = real_run
    ran()
    check(code == 1 and not os.path.exists(rec) and 'not the tests that were assigned' in out, 'finished tests that differ from the assigned ones fail the shard', out[-200:])

    # no receipt after any kind of failed test
    for label, body in (('assertion', "print(\"errors ['broken']\")\n"), ('crash', "raise RuntimeError('x')\n"),
                        ('no marker', "print('nothing')\n"), ('exit code', "import sys\nprint('errors []')\nsys.exit(3)\n"),
                        ('timeout', "import time\ntime.sleep(30)\n"),
                        # a part of a test must not speak for the whole, and the exit code (0 in all of these) proves nothing
                        ('earlier part failed', "print(\"errors ['part 1']\")\nprint('errors []')\n"),
                        ('marker per part', "print('errors []')\nprint('errors []')\n"),
                        ('stopped after a part', "import sys\nprint('errors []')\nprint('part 2 starts')\nsys.exit(0)\n"),
                        ('marker on stderr', "import sys\nprint(\"errors ['x']\")\nprint('errors []', file=sys.stderr)\n"),
                        ('only on stderr', "import sys\nprint('errors []', file=sys.stderr)\n"),
                        ('malformed', "print('errors [')\n"), ('trailing words', "print('errors [] or so')\n"), ('other word', "print('errors: 0')\n"),
                        ('glued marker', "import sys\nsys.stdout.write('half a line')\nprint('errors []')\n"),
                        ('unlisted FAIL', "print('ok   one')\nprint('FAIL two')\nprint('errors []')\n"),
                        ('unlisted not ok', "print('not ok 2 - x')\nprint('errors []')\n"),
                        # recovers on a second run: without a retry the first failure stands
                        ('silent failure, then a hang once', "import os, time\nif os.path.exists('second'): print('errors []')\nelse:\n    open('second', 'w').close(); errs = ['noted, not printed']; time.sleep(30)\n"),
                        ('printed failure, then a hang once', "import os, time\nif os.path.exists('second'): print('errors []')\nelse:\n    open('second', 'w').close(); print('FAIL x', flush=True); time.sleep(30)\n")):
        failing = make_suite('fail_' + label.replace(' ', '_'), {'e2e_ok.py': "print('errors []')\n", 'e2e_bad.py': body})
        if label == 'timeout' or 'hang' in label:
            ra.run = lambda p, timeout=1.5: real_run(p, timeout)
        try:
            rec = fresh()
            code, out = run_main(failing, ['--shard', '0/1', '--receipt', rec])
        finally:
            ra.run = real_run
        check(code == 1 and not os.path.exists(rec) and '1 failed: e2e_bad.py' in out and 'passed on retry' not in out,
              'red, no retry and no receipt after a failed test: ' + label, (code, out[-200:]))
    # and a whole, clean test stays green, also with noise around it
    good = make_suite('good', {'e2e_a.py': "import sys\nprint('ok   one')\nprint('0 failed')\nprint('errors: 0')\nprint('a warning', file=sys.stderr)\nprint('errors', [])\n"})
    rec = fresh(); code, out = run_main(good, ['--shard', '0/1', '--receipt', rec])
    check(code == 0 and os.path.exists(rec), 'a complete clean test passes', (code, out[-300:]))

    # the job summary is written last and says what the run ended as
    def summary_of(argv, folder, change=None):
        path = os.path.join(tmp, 'summary-%d.md' % len(os.listdir(tmp)))
        if change:
            ra.run = change
        try:
            code, out = run_main(folder, argv, summary=path)
        finally:
            ra.run = real_run
        return code, read(path).decode('utf-8').replace('\r\n', '\n')
    code, text = summary_of(['--shard', '0/2'], suite); ran()
    check(code == 0 and '### Page tests, shard 0/2' in text and 'of this shard) | passed first try' in text, 'the summary of a green shard speaks for that shard only', text)
    code, text = summary_of([], suite); ran()
    check(code == 0 and '### Page tests\n' in text and '(all 7 tests) | passed first try' in text, 'the summary of a whole run is unchanged', text)
    code, text = summary_of(['--shard', '0/2'], suite, lambda p, timeout=420: (os.path.join(suite, 'e2e_s0.py'),) + real_run(p, timeout)[1:]); ran()
    check(code == 1 and '**FAILED**' in text and 'passed first try' not in text, 'a run that fails at the end never says that all tests passed', text)

    # the one permitted retry still works inside a shard, and then the receipt is written
    flag = os.path.join(tmp, 'retried.flag')
    retrying = make_suite('retry_shard', {'e2e_build_creator.py': (
        "import os\nif os.path.exists(%r): print('errors []')\nelse:\n    open(%r, 'w').close()\n"
        "    print(\"errors ['page stays responsive during the run (longest timer gap 213 ms over 540 ticks)']\")\n") % (flag, flag)})
    rec = fresh()
    code, out = run_main(retrying, ['--shard', '0/1', '--receipt', rec])
    check(code == 0 and 'passed on retry' in out and os.path.exists(rec) and read(rec).startswith(b'0/1 1 1 '),
          'an eligible retry that passes gives a receipt', (code, out[-300:]))

    # but not when the test also printed a failure that is missing from its list: the retry would hide that one
    # and not when anything else was wrong with that run. Every second run here is clean
    sig = 'page stays responsive during the run (longest timer gap 213 ms over 540 ticks)'
    said = "print('errors', [%r])" % sig
    for i, (label, first, want) in enumerate((
            ('alone', said, 0), ('with its own FAIL line', "print('FAIL ' + %r); " % sig + said, 0),
            ('with another FAIL line', "print('FAIL something else'); " + said, 1),
            ('with another error in the list', "print('errors', [%r, 'something else'])" % sig, 1),
            ('then a nonzero exit', said + '; sys.exit(3)', 1), ('then killed', said + '; sys.stdout.flush(); os._exit(139)', 1),
            ('then more output', said + "; print('one more thing')", 1), ('then a clean line', said + "; print('errors []')", 1),
            ('then a crash', said + "; raise RuntimeError('x')", 1), ('then a hang', said + '; sys.stdout.flush(); time.sleep(30)', 1),
            ('as an empty list', "print('errors [ ]')", 1))):
        flag = os.path.join(tmp, 'retried-%d.flag' % i)
        two = make_suite('retry_with_%d' % i, {'e2e_build_creator.py': (
            "import os, sys, time\nif os.path.exists(%r): print('errors []')\nelse:\n    open(%r, 'w').close(); %s\n") % (flag, flag, first)})
        if 'hang' in label: ra.run = lambda p, timeout=1.5: real_run(p, timeout)
        try: rec = fresh(); code, out = run_main(two, ['--shard', '0/1', '--receipt', rec])
        finally: ra.run = real_run
        check(code == want and os.path.exists(rec) == (not want), 'the approved failure %s: %s' % (label, 'retried' if not want else 'red, no retry'), (code, out[-300:]))

    # the timing of the build creator test is reported for every attempt, green or red, and changes no result
    perf = 'PERF 1500 pieces: 2801 ms engine, 3.1 s wall, max gap %d ms'
    with open(os.path.join(HERE, 'e2e_build_creator.py'), encoding='utf-8') as f:
        real_test = f.read()
    check("print('PERF 1500 pieces: %d ms engine, %.1f s wall, max gap %d ms' % (ms, time.time() - t1, gaps[0]), flush=True)" in real_test
          and 'check(gaps[0] < 200, ' in real_test, 'the real test still prints the line that is read here at once, and its limit is still 200 ms')
    late = "print(%r); print('errors', [%r])" % (perf % 213, sig)
    first, again = 'TIMING e2e_build_creator.py, first attempt: ', 'TIMING e2e_build_creator.py, retry: '
    for i, (label, one, two, want, lines) in enumerate((
            ('green', "print(%r); print('errors []')" % (perf % 26), '', 0, [first + (perf % 26)[5:]]),
            ('retried, then green', late, "print(%r); print('errors []')" % (perf % 31), 0, [first + (perf % 213)[5:], again + (perf % 31)[5:]]),
            ('red twice', late, late.replace('213', '250'), 1, [first + (perf % 213)[5:], again + (perf % 250)[5:]]),
            ('red without a retry', "print(%r); print('errors', ['something else'])" % (perf % 900), '', 1, [first + (perf % 900)[5:]]),
            ('a hang after the measurement', "print(%r); sys.stdout.flush(); time.sleep(30)" % (perf % 40), '', 1, [first + (perf % 40)[5:]]),
            ('a crash before it', "raise RuntimeError('x')", '', 1, [first + 'no measurement in the output']),
            ('green without it', "print('errors []')", '', 0, [first + 'no measurement in the output']),
            ('retried, the retry without it', late, "print('errors []')", 0, [first + (perf % 213)[5:], again + 'no measurement in the output']))):
        flag = os.path.join(tmp, 'timing-%d.flag' % i)
        folder = make_suite('timing_%d' % i, {'e2e_other.py': "print('PERF 1500 pieces: 1 ms engine, 1.0 s wall, max gap 1 ms'); print('errors []')\n", 'e2e_build_creator.py': (
            "import os, sys, time\nif os.path.exists(%r):\n    %s\nelse:\n    open(%r, 'w').close(); %s\n") % (flag, two or 'pass', flag, one)})
        if 'hang' in label: ra.run = lambda p, timeout=8: real_run(p, timeout)  # long enough for a slow start: the line must be out before
        try: rec = fresh(); code, out = run_main(folder, ['--shard', '0/1', '--receipt', rec])
        finally: ra.run = real_run
        check(code == want and os.path.exists(rec) == (not want) and [l for l in out.splitlines() if l.startswith('TIMING')] == lines,
              'timing, %s: one line per attempt, the result as before' % label, (code, out[-600:]))

    # --- results that are missing, repeated or someone else's ---
    import types, inspect, re
    seen_workers = []

    def with_results(change, argv, folder, out_dir=None):
        """main() with an executor whose list of results is changed by `change`."""
        class Pool:
            def __init__(self, workers): seen_workers.append(workers)
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def map(self, fn, items): return change([fn(x) for x in items])
        real_concurrent = ra.concurrent
        ra.concurrent = types.SimpleNamespace(futures=types.SimpleNamespace(ThreadPoolExecutor=Pool))
        try:
            return run_main(folder, argv, out_dir)
        finally:
            ra.concurrent = real_concurrent

    for label, change in (('one result is missing', lambda r: r[:-1]), ('one result comes twice', lambda r: r + r[:1]),
                          ('one twice and another missing, same count', lambda r: r[:-1] + r[:1]), ('no results at all', lambda r: [])):
        rec = fresh()
        code, out = with_results(change, ['--shard', '1/2', '--receipt', rec], suite)  # 6 tests
        ran()
        check(code == 1 and not os.path.exists(rec) and 'not the tests that were assigned' in out, 'red with no receipt when ' + label, (code, out[-200:]))
    del seen_workers[:]
    with_results(lambda r: r, [], suite); with_results(lambda r: r, ['-j', '3'], suite)
    ran()
    check(seen_workers == [4, 3], '4 workers by default, -j sets the number', seen_workers)
    check(inspect.signature(ra.run).parameters['timeout'].default == 420, 'the time limit per test is still 420 s')
    check(not any(re.search(r'\b(environ|getenv)\b', inspect.getsource(f)) for f in (ra.main, ra.take_option, ra.partition)),
          'the options and the split read nothing from the environment')

    # --- the real suite: discovery, weights and order against an inventory of our own ---
    inventory = sorted(f for f in os.listdir(HERE) if f.startswith('e2e_') and f.endswith('.py'))

    check(ra.DEFAULT_WEIGHT == 11, 'an unknown test weighs 11')
    calls = []
    stub_run = ra.run

    def recording(path, timeout=420):
        calls.append(os.path.basename(path))
        return path, True, '', 0.0, 'pass', None, None

    ra.run = recording
    try:
        full = os.path.join(tmp, 'real_out')
        code, out = run_main(HERE, ['-j', '1'], out_dir=full)
        check(code == 0 and calls == expected(inventory, 1)[0], 'unsharded: every test file in the folder, longest first', (len(calls), len(inventory), calls[:4]))
        everything = []
        for i in range(3):
            del calls[:]
            rec = fresh()
            code, out = run_main(HERE, ['-j', '1', '--shard', '%d/3' % i, '--receipt', rec], out_dir=full)
            everything += calls
            digest = hashlib.sha256('\n'.join(inventory).encode('utf-8')).hexdigest()
            check(code == 0 and calls == expected(inventory, 3)[i], 'real shard %d/3 runs exactly its weighted part, in that order' % i, calls[:6])
            check(os.path.isfile(rec) and read(rec).decode() == '%d/3 %d %d %s %s\n' % (i, len(calls), len(inventory), digest, split_hash(inventory, 3)),
                  'real shard %d/3: the receipt names the whole inventory' % i, rec)
        check(sorted(everything) == inventory, 'the three real shards together are the inventory, each file once', (len(everything), len(inventory)))
    finally:
        ra.run = stub_run

finally:
    shutil.rmtree(tmp, ignore_errors=True)

check(os.path.isfile(sentinel_file), 'the real tests/out/_first_attempt/ sentinel survived every ra.main() call in this file -- none of them touched it')
shutil.rmtree(real_ffd_sentinel_dir, ignore_errors=True)

print('errors', errs)
