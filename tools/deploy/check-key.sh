#!/usr/bin/env bash
# Fails closed unless BUNGIE_API_KEY (from the environment, never an argument) is this environment's key.
# Usage: BUNGIE_API_KEY=... bash tools/deploy/check-key.sh production|staging
# Prints the verdict only, never the key or its hash. D2RC_KEY_TABLE overrides the table (tests only; the
# deploy workflow must not set it, tests/ci_guard_tests.js).
set -euo pipefail
env_name="${1:-}"
table="${D2RC_KEY_TABLE:-$(dirname "$0")/key-fingerprints.json}"
case "$env_name" in
  production) other=staging ;;
  staging) other=production ;;
  *) echo "key check: name the environment, production or staging" >&2; exit 2 ;;
esac
[[ -r "$table" ]] || { echo "key check: the fingerprint table is missing" >&2; exit 1; }
entry() { sed -n "s/^[[:space:]]*\"$1\"[[:space:]]*:[[:space:]]*\"\([0-9a-f]\{12\}\)\".*/\1/p" "$table"; }
want="$(entry "$env_name")"; wrong="$(entry "$other")"
[[ -n "$want" && -n "$wrong" && "$want" != "$wrong" ]] || { echo "key check: the fingerprint table is incomplete" >&2; exit 1; }
[[ -n "${BUNGIE_API_KEY:-}" ]] || { echo "key check: no API key for $env_name" >&2; exit 1; }
have="$(printf '%s' "$BUNGIE_API_KEY" | sha256sum | cut -c1-12)"
if [[ "$have" == "$want" ]]; then echo "key check: the key matches $env_name"; exit 0; fi
if [[ "$have" == "$wrong" ]]; then echo "key check: STOP, this is the $other key, not the $env_name one" >&2; exit 1; fi
echo "key check: STOP, unknown key for $env_name" >&2; exit 1
