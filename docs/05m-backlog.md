# 05M backlog (requirements only, nothing implemented)

From the 05L staging releases:
1. **Server build stamp validation.** Before any deployment, an automated check must confirm that the built bundle contains the intended build id and fail the deploy otherwise. The `abdf0f0-1` staging deploy lacked the `D2CC_BUILD` definition, so the server recorded no build.
2. **Strict deploys only.** Deploys use `--strict`, `--tag` and the build definition; a script should refuse to run without them.
3. **Secure staging credential storage.** The staging API key currently exists only as a git ignored generated file in one worktree. Move it to a proper secret store with a documented, auditable retrieval path.
4. Keep: key fingerprint check (staging `548353c7609e`, production `d546160c4f8e`), `WRITES_ENABLED` `"false"` check, no pending migrations check, unauthenticated requests redirect to Access.

From the 05L release (Dec 7 2026):

5. **Live smoke check coverage.** `tools/ops/smoke.py` does not open `loadouts.html`, `loadouts.html#optimizer` or `migrate.html`. Add them. They were checked by hand at release with no script errors.
6. **Test reliability: service workers and request routing.** `tests/e2e_loadouts_init.py` does not block service workers. Once `sw.js` takes control of the page, Playwright's WebKit routes miss its requests and the test fails at random (cause confirmed by probe, `docs/05l-workflows.md`, Release PR CI finding). Proposed fix, test only: `service_workers='block'` in that test's contexts; then check the other tests that load the built site over https. Whether `e2e_cloud_app.py` shares the cause is not established.
