# Test failure evidence held in the Deep Scan record

Outside Deep Scan's research scope. Kept here at the owner's request (Dec 7 2026) until it is given a home. It changes no requirement in any milestone.

CI run `47791200801` on PR 88 head `c849ae7` (Dec 7 2026) finished green: 142 tests, 0 failed, **2 of them passed only on retry**. A green run with retries is not the same as a clean pass.

| Test | First attempt failed with | Retry | Cause |
|---|---|---|---|
| `tests/e2e_loadouts_init.py` | `webkit: the profile request really was left unanswered` | passed | Confirmed for this symptom by an earlier probe: once `sw.js` controls the page, Playwright's WebKit routes miss its requests (`docs/05l-workflows.md`, "Release PR CI finding"). Proposed fix, test only: `service_workers='block'` in that test's contexts, then check the other tests that load the built site over https |
| `tests/e2e_cloud_app.py` | `a failed server sign-out reports the failure and keeps the session`; the status box showed `Could not download wishlist "Community": HTTP 404` | passed | **Established later the same day.** The step waited with a string `wait_for_function`, which the page's security policy refuses, so it did not wait and read the older wishlist message. Delaying the failed answer reproduced it. Fixed in the test by PR 91 (locator assertion, policy unchanged). The first hypothesis, a later error replacing the message, was wrong |

Later runs on PR 91 (Dec 7 2026): `e2e_char_all.py` crashed once on `8627ee7` and passed on retry, cause not established. One run on `3dccc2d` was cancelled at the 30 minute job limit after installing the test browsers took about 20 minutes. The `e2e_loadouts_init.py` fix above has not been made.
