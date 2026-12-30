"""Checkout-local fixture/output paths for the page tests (05M M06).

Every test used to hardcode /home/claude/godroll-checker, /home/claude/probe, /home/claude/wl and
/home/claude/tests -- a single, global, machine-wide location shared by every checkout and worktree on the
machine. On a machine with more than one checkout, only one of them could ever correctly own that location;
every other one silently ran its tests against whichever checkout's code happened to be there. This was
found live, twice, on the project owner's own machine while preparing the 05M Phase 1 worktree: a stale
Git-Bash-visible symlink and a stale Windows directory junction, each left over from a different, unrelated
prior worktree, both still sitting at that same global path.

This module replaces that global indirection: every path below is resolved from this file's own location
(__file__), so it is always *this* checkout's own path, by construction, whether a test is run directly
(`python tests/e2e_x.py`) or through run_all.py. Nothing under /home/claude, R:\\home\\claude or
C:\\home\\claude is read, created or touched by this module.

HERE   -- this checkout's tests/ directory (was: implicit via /home/claude/godroll-checker/tests)
REPO   -- this checkout's repository root (was: /home/claude/godroll-checker)
FIXTURES -- tests/fixtures (was: /home/claude/probe and /home/claude/wl -- both were always this same dir)
OUT    -- tests/out, where screenshots and other test output land (was: /home/claude/tests)

D2RC_TEST_HOME (optional, advanced use only, off by default): if set, must resolve -- directly, or through
a symlink or Windows junction -- to this exact checkout. It exists only as a validated assertion, never as
a way to point tests at a different checkout's code; see validate_override() for why, and
tests/e2e_paths.py for the regression tests (including synthetic stale symlinks and junctions).

KNOWN, UNVALIDATED EXCEPTION (owner decision pending, 05M Phase 1): D2_ROOT, GAMELO_ROOT and SHOTS_ROOT
(e2e_home_banner.py, e2e_item_panel.py, e2e_game_loadouts.py, e2e_menu_geometry.py, shots_studio.py) are
pre-existing, deliberate by-hand overrides that let a developer point a handful of tests at a DIFFERENT
root on purpose (e.g. a staged build) -- unlike D2RC_TEST_HOME, that is their actual, intended job, so
giving them the same checkout-only validation would break the feature, not just close a gap. They fall
back to REPO above when unset, which is validated; an explicit value is not. perf_*.py's --root is the
same kind of intentional cross-checkout tool (comparing against an older build) and is not in scope here
either. Left exactly as found; flagged for the owner rather than silently "fixed" or silently claimed safe.
"""
import os
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
FIXTURES = os.path.join(HERE, 'fixtures')
OUT = os.path.join(HERE, 'out')


def repo(*parts):
    return os.path.join(REPO, *parts)


def fixture(*parts):
    return os.path.join(FIXTURES, *parts)


def out(*parts):
    return os.path.join(OUT, *parts)


def uri_for(root, rel=''):
    """A file:// URL for a path under an arbitrary root (used by the handful of tests that honor their own
    env-var override, e.g. D2_ROOT/SHOTS_ROOT/GAMELO_ROOT, so an overridden root is built correctly too,
    not just this checkout's own REPO). Windows-safe: pathlib's as_uri() does the backslash-to-slash and
    drive-letter handling that a literal 'file://' + path string gets wrong on Windows (that construction,
    used throughout the suite before this migration, happened to still work only because every test ran
    from a POSIX-style path in practice -- the fixed /home/claude/... location -- which is exactly what
    this migration removes). `rel` may carry a URL fragment (e.g. 'index.html#weapons',
    'armor.html#open=a9'): split it off before building the path, or as_uri() percent-encodes the '#' and
    '=' as if they were literal filename characters (found live, Phase 1 validation: every goto() carrying
    a hash landed on a URL like ...index.html%23weapons, which the browser cannot open -- net::ERR_FILE_NOT_FOUND),
    then reattach the fragment untouched."""
    path_part, sep, fragment = rel.partition('#')
    p = Path(root)
    if path_part:
        p = p / path_part
    uri = p.as_uri()
    return uri + sep + fragment if sep else uri


def file_uri(rel=''):
    """A file:// URL for a path inside this checkout's repo root -- see uri_for()."""
    return uri_for(REPO, rel)


def validate_override():
    """If D2RC_TEST_HOME is set, it must resolve to this same checkout (REPO, computed above from this
    file's own location) -- directly, or through a symlink or junction. This is intentionally NOT a way to
    redirect tests at a different checkout: that would reintroduce exactly the hazard this module exists to
    remove. It exists so a future, deliberate per-run override has somewhere safe to be validated, without
    being wired to do anything yet. Raises RuntimeError on any mismatch, including a dangling redirect."""
    override = os.environ.get('D2RC_TEST_HOME')
    if not override:
        return
    if not os.path.exists(override):
        raise RuntimeError(
            "D2RC_TEST_HOME=%s does not exist (or is a dangling symlink/junction). Refusing to use it; "
            "unset it, or point it at this checkout's own root (%s)." % (override, REPO))
    resolved = os.path.realpath(override)
    if resolved != os.path.realpath(REPO):
        raise RuntimeError(
            "D2RC_TEST_HOME=%s resolves to\n    %s\nnot this checkout's own\n    %s\n"
            "An override that points elsewhere -- directly, or through a stale symlink or Windows junction "
            "-- is refused rather than silently used. Unset it, or point it at this checkout." % (override, resolved, REPO))


validate_override()

# A new account starts read only (docs/prompt-06-equipment-management-requirements.md, 9a). For a test about something else that
# needs a player who has turned in-game changes on: as an init script of the page or context. It makes the player's own choice as
# soon as the page has noted the new account, and never touches a record that is there already. Direct builds only: on a cloud
# build the server has to be told (setGameChanges after the page is ready).
PLAYER_ON = """addEventListener('d2rc:gcstate', () => { try { const o = localStorage.getItem('acctOwner'), r = JSON.parse(localStorage.getItem('gameChanges') || 'null').owners[o];
  if (r && r.src === 'new') setGameChanges(o, true, 'user'); } catch {} });"""
