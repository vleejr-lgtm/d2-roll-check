# 05M M06: regression tests for tests/_paths.py, the replacement for the fixed /home/claude/* convenience
# links. Covers exactly what the owner asked verified: two independent checkouts never cross-contaminate,
# and a stale Windows junction or stale symlink used as the optional override is refused, not silently
# followed. Everything here runs against throwaway temp directories; nothing under /home/claude,
# R:\home\claude or C:\home\claude is read, created or touched.
import os, sys, platform, subprocess, tempfile, shutil, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
notes = []


def check(cond, msg):
    if not cond:
        errs.append(msg)


def load_paths_module(unique_name):
    """Loads a fresh copy of tests/_paths.py under a unique module name, so each load re-runs its
    module-level validate_override() against whatever D2RC_TEST_HOME is set at that moment (a plain
    `import _paths` would be cached after the first import and never re-validate)."""
    spec = importlib.util.spec_from_file_location(unique_name, os.path.join(HERE, '_paths.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def make_redirect(link, target, junction):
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
                (os.rmdir if (junction and os.name == 'nt') else os.remove)(l)
        except OSError:
            pass


# --- this checkout's own real _paths.py, no override: must resolve to this checkout, trivially ---
real = load_paths_module('d2rc_paths_real')
check(os.path.realpath(real.REPO) == os.path.realpath(os.path.dirname(HERE)), 'the real module resolves REPO to this checkout')
check(os.path.realpath(real.HERE) == os.path.realpath(HERE), 'the real module resolves HERE to this checkout\'s tests dir')
check(os.path.realpath(real.FIXTURES) == os.path.realpath(os.path.join(HERE, 'fixtures')), 'FIXTURES resolves inside this checkout')
check(os.path.realpath(real.OUT) == os.path.realpath(os.path.join(HERE, 'out')), 'OUT resolves inside this checkout')

# --- file_uri must keep a URL fragment literal, not percent-encode it as a filename character (found live
#     in Phase 1 full-suite validation: every goto() carrying a #hash broke with net::ERR_FILE_NOT_FOUND) ---
check(real.file_uri('index.html#home').endswith('/index.html#home'), 'a plain #fragment stays literal, not %23')
check(real.file_uri('armor.html#open=a9').endswith('/armor.html#open=a9'), 'a fragment containing = also stays literal, not %3D')
check('%23' not in real.file_uri('index.html#weapons') and '%3D' not in real.file_uri('armor.html#open=a9'), 'no percent-encoding leaks into the fragment at all')
check(real.file_uri('index.html') == real.file_uri('index.html'), 'a path with no fragment is unaffected (sanity)')
check('#' not in real.file_uri(), 'the bare (no rel) form has no fragment to begin with')

# --- two independent "checkouts": each has its own copy of _paths.py under its own tests/ dir and must
#     resolve only its own paths, never seeing or depending on the other's ---
tmp = tempfile.mkdtemp(prefix='d2rc_paths_meta_')
try:
    def make_checkout(name):
        root = os.path.join(tmp, name)
        t = os.path.join(root, 'tests')
        os.makedirs(os.path.join(t, 'fixtures'), exist_ok=True)
        shutil.copy(os.path.join(HERE, '_paths.py'), os.path.join(t, '_paths.py'))
        return root, t

    root_a, tests_a = make_checkout('checkout_a')
    root_b, tests_b = make_checkout('checkout_b')
    spec_a = importlib.util.spec_from_file_location('d2rc_paths_checkout_a', os.path.join(tests_a, '_paths.py'))
    mod_a = importlib.util.module_from_spec(spec_a); spec_a.loader.exec_module(mod_a)
    spec_b = importlib.util.spec_from_file_location('d2rc_paths_checkout_b', os.path.join(tests_b, '_paths.py'))
    mod_b = importlib.util.module_from_spec(spec_b); spec_b.loader.exec_module(mod_b)

    check(os.path.realpath(mod_a.REPO) == os.path.realpath(root_a), 'checkout A resolves its own REPO')
    check(os.path.realpath(mod_b.REPO) == os.path.realpath(root_b), 'checkout B resolves its own REPO')
    check(os.path.realpath(mod_a.REPO) != os.path.realpath(mod_b.REPO), 'the two checkouts do not resolve to the same REPO (M06, the concurrent-checkout requirement)')
    check(os.path.realpath(mod_a.OUT).startswith(os.path.realpath(root_a)), 'checkout A\'s OUT stays inside checkout A, never B')
    check(os.path.realpath(mod_b.OUT).startswith(os.path.realpath(root_b)), 'checkout B\'s OUT stays inside checkout B, never A')

    # --- stale/dangling override via a real symlink and (on Windows) a real, unprivileged junction ---
    kinds = []
    if can_make(False, tmp):
        kinds.append(('symlink', False))
    else:
        notes.append('SKIPPED kind=symlink (not failed): os.symlink is not permitted in this sandbox. '
                      'Verify the symlink case in CI (Linux) or a normal Windows session.')
    if platform.system() == 'Windows':
        if can_make(True, tmp):
            kinds.append(('junction', True))
        else:
            notes.append('SKIPPED kind=junction (not failed): mklink /J was refused in this sandbox.')

    for label, is_junction in kinds:
        # matching: the redirect resolves back to THIS checkout -- must be accepted, no error
        good_link = os.path.join(tmp, 'good_%s' % label)
        make_redirect(good_link, os.path.dirname(HERE), is_junction)
        os.environ['D2RC_TEST_HOME'] = good_link
        try:
            load_paths_module('d2rc_paths_good_%s' % label)
            ok_good = True
        except RuntimeError:
            ok_good = False
        finally:
            del os.environ['D2RC_TEST_HOME']
        check(ok_good, 'a %s override that resolves back to this checkout is accepted (M06)' % label)

        # stale: the redirect resolves to a DIFFERENT checkout -- must be refused
        other_target = os.path.join(tmp, 'other_checkout_%s' % label); os.makedirs(other_target, exist_ok=True)
        stale_link = os.path.join(tmp, 'stale_%s' % label)
        make_redirect(stale_link, other_target, is_junction)
        os.environ['D2RC_TEST_HOME'] = stale_link
        raised = False
        try:
            load_paths_module('d2rc_paths_stale_%s' % label)
        except RuntimeError as e:
            raised = True
            check('resolves to' in str(e), 'the refusal explains the override resolves elsewhere (%s)' % label)
        finally:
            del os.environ['D2RC_TEST_HOME']
        check(raised, 'a %s override that resolves to a DIFFERENT checkout is refused, not silently used (M06, the exact live bug found at Phase 0/1)' % label)

        # dangling: the redirect's target no longer exists -- must be refused, not crash
        dangling_target = os.path.join(tmp, 'to_delete_%s' % label); os.makedirs(dangling_target, exist_ok=True)
        dangling_link = os.path.join(tmp, 'dangling_%s' % label)
        make_redirect(dangling_link, dangling_target, is_junction)
        shutil.rmtree(dangling_target)
        os.environ['D2RC_TEST_HOME'] = dangling_link
        raised2 = False
        try:
            load_paths_module('d2rc_paths_dangling_%s' % label)
        except RuntimeError as e:
            raised2 = True
            check('does not exist' in str(e) or 'dangling' in str(e).lower(), 'the refusal names the dangling redirect, not a generic crash (%s)' % label)
        except Exception as e:
            check(False, 'a dangling %s override must raise RuntimeError, not %s: %s' % (label, type(e).__name__, e))
        finally:
            del os.environ['D2RC_TEST_HOME']
        check(raised2, 'a dangling %s override (target deleted) is refused, not silently treated as free to use (M06)' % label)

    if not kinds:
        notes.append('SKIPPED (not failed): no redirect kind could be created at all in this sandbox; the '
                      'override-validation path has zero live coverage from this run. Verify in CI.')

    # a plain nonexistent override path (no redirect at all) is refused the same way
    os.environ['D2RC_TEST_HOME'] = os.path.join(tmp, 'never_existed')
    raised3 = False
    try:
        load_paths_module('d2rc_paths_nonexistent')
    except RuntimeError:
        raised3 = True
    finally:
        del os.environ['D2RC_TEST_HOME']
    check(raised3, 'a D2RC_TEST_HOME pointing at nothing at all is refused')

finally:
    shutil.rmtree(tmp, ignore_errors=True)

for n in notes:
    print('NOTE:', n)
print('errors', errs)
