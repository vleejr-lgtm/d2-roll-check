# 05M backlog (requirements only, nothing implemented)

From the 05L staging releases:
1. **Server build stamp validation.** Before any deployment, an automated check must confirm that the built bundle contains the intended build id and fail the deploy otherwise. The `abdf0f0-1` staging deploy lacked the `D2CC_BUILD` definition, so the server recorded no build.
2. **Strict deploys only.** Deploys use `--strict`, `--tag` and the build definition; a script should refuse to run without them.
3. **Secure staging credential storage.** The staging API key currently exists only as a git ignored generated file in one worktree. Move it to a proper secret store with a documented, auditable retrieval path.
4. Keep: key fingerprint check (staging `548353c7609e`, production `d546160c4f8e`), `WRITES_ENABLED` `"false"` check, no pending migrations check, unauthenticated requests redirect to Access.

From the 05L release (Dec 7 2026):

5. **Live smoke check coverage.** `tools/ops/smoke.py` does not open `loadouts.html`, `loadouts.html#optimizer` or `migrate.html`. Add them. They were checked by hand at release with no script errors.
