# Test failure evidence held in the Deep Scan record

Outside Deep Scan's research scope. Kept here at the owner's request (Dec 7 2026) until it is given a home. It changes no requirement in any milestone.

CI run `47791200801` on PR 88 head `c849ae7` (Dec 7 2026) finished green: 142 tests, 0 failed, **2 of them passed only on retry**. A green run with retries is not the same as a clean pass.

| Test | First attempt failed with | Retry | Cause |
|---|---|---|---|
| `tests/e2e_loadouts_init.py` | `webkit: the profile request really was left unanswered` | passed | Confirmed for this symptom by an earlier probe: once `sw.js` controls the page, Playwright's WebKit routes miss its requests (`docs/05l-workflows.md`, "Release PR CI finding"). Proposed fix, test only: `service_workers='block'` in that test's contexts, then check the other tests that load the built site over https |
| `tests/e2e_cloud_app.py` | `a failed server sign-out reports the failure and keeps the session`; the status box showed `Could not download wishlist "Community": HTTP 404` | passed | **Not established.** Hypothesis only: a later wishlist error replaced the sign-out failure message. Whether a player can see the same thing is not checked |
