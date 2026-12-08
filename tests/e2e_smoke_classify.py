# 05M M25: pure classify() logic in tools/ops/smoke.py, no browser needed.
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from smoke import classify
errs = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errs.append(m)

clean, evidence = classify([], [])
check(clean == [] and evidence is None, 'a clean first attempt needs no retry and reports nothing')

try:
    classify(['boom'], [])
    check(False, 'a failed first attempt with no second attempt must raise, never silently decide')
except ValueError:
    check(True, 'a failed first attempt with no second attempt raises instead of silently deciding')

clean, evidence = classify([], ['https://x/y.js: HTTP 503'], [], [])
check(clean == [] and evidence == {'recovered_on_retry': True, 'first_attempt': ['https://x/y.js: HTTP 503']},
      'a single 503 that recovers on retry is transient: empty pages[] entry (not a failure), evidence kept')

clean, evidence = classify([], ['https://x/y.js: HTTP 404'], [], ['https://x/y.js: HTTP 404'])
check(clean == ['https://x/y.js: HTTP 404'] and evidence['recovered_on_retry'] is False,
      'two 404s in a row is a repeated failure: pages[] is non-empty (counts as a failure for ops.js)')
check('attempt_1' in evidence and 'attempt_2' in evidence, 'both attempts\' evidence is preserved for a repeated failure')

clean, evidence = classify(['uncaught TypeError'], [], [], [])
check(clean == [] and evidence['recovered_on_retry'] is True, 'a page script error that does not reproduce on retry is also treated as transient, not a hard failure')

clean, evidence = classify([], ['a: HTTP 404'], [], ['b: HTTP 500'])
check(clean == ['b: HTTP 500'] and evidence['attempt_1'] == ['a: HTTP 404'],
      'a repeated failure with a DIFFERENT problem on the second attempt is still a repeated failure, not silently dropped')

# the never-permanent wording: the RETURN VALUE of a repeated failure is evidence (two attempts' error
# text) with no field or flag asserting permanence -- the docstring explains the policy in prose, which
# necessarily discusses the concept while rejecting it, so only the actual returned data is checked here
clean, evidence = classify([], ['a: HTTP 404'], [], ['a: HTTP 404'])
check(not any('perman' in str(k).lower() for k in evidence), 'the repeated-failure result carries no field asserting permanence, only the two attempts\' evidence')

print('errors', errs)
