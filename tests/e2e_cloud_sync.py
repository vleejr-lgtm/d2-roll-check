# 05M Phase 1: inventory reconciliation against a Bungie that answers late, on the built cloud site. The checks live in
# tests/repro/inventory_sync.py. Five of them belong to Phase 3 (the app server refuses the second step of a two step
# move) and are expected to fail until then. This test passes only when exactly those five fail: anything else
# failing is a regression, and one of them starting to pass means this list and the Phase 3 record need updating.
import ast, os, subprocess, sys
PHASE3 = ['P3-1 both legs of a character to character move are sent while the reads still show the start',
          'P3-2 and the item is shown on the other character',
          'P3-3 a half way answer does not send it back to the vault',
          'P3-4 Vault to equipped: the move and the equip are both sent',
          'P3-5 and it is shown equipped']

def judge(code, out, err):
    """(what to print, errors) for one run of the reproduction. Only the five listed failures, by their full name, are expected;
    everything else that is wrong with the run counts: another failure, an unlisted FAIL line, an exit code, a traceback."""
    fails = [x.strip()[5:].split('  ')[0] for x in (out + '\n' + err).splitlines() if x.strip().startswith('FAIL ')]
    last = [x for x in out.splitlines() if x.startswith('errors ')]
    try: got = ast.literal_eval(last[-1][7:]) if len(last) == 1 and out.strip().endswith(last[-1]) else None
    except (ValueError, SyntaxError): got = None
    shown = [x for x in out.splitlines() if x.startswith(('  ok', '  FAIL')) or (x and x[0].islower() and ' ' not in x)]
    known = lambda x: x.startswith('  FAIL ') and x[7:].split('  ')[0] in PHASE3
    lines = [('  known Phase 3 failure: ' + x[7:] if known(x) else x)[:300] for x in shown]
    if got is None: return lines, ['the reproduction did not finish: ' + err[-800:]]
    errs = ['unexpected failure: ' + x for x in got if x not in PHASE3]
    errs += ['Phase 3 check no longer fails, update PHASE3 and the docs: ' + x for x in PHASE3 if x not in got]
    errs += ['printed as failed but missing from its list: ' + x for x in fails if x not in got]
    if code or 'Traceback' in out + err: errs.append('the reproduction ended badly (exit %s): ' % code + err[-800:])
    lines.append('known Phase 3 failures: %d of %d' % (len([x for x in PHASE3 if x in got]), len(PHASE3)))
    return lines, errs

if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    r = subprocess.run([sys.executable, os.path.join(here, 'repro', 'inventory_sync.py')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=400)
    lines, errs = judge(r.returncode, r.stdout, r.stderr)
    print('\n'.join(lines))
    print('errors', errs)
