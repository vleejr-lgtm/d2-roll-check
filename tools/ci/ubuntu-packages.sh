#!/usr/bin/env bash
# Ubuntu packages for Playwright's browsers on a GitHub runner, downloaded with a time limit.
#   tools/ci/ubuntu-packages.sh chromium webkit firefox        (then: python -m playwright install chromium webkit firefox)
# Why: apt leaves a mirror that is silent, never one that is only slow (actions/runner-images#14823). One such machine needed
# 20 of a job's 30 minutes for 140 MB.
# What: Playwright names the missing packages. They are only downloaded first: from the runner's own mirror, then, when that is too slow
# or fails, from archive.ubuntu.com. apt keeps what is complete and checked. Then everything is installed from those files, offline.
# Limits: package lists 60 s and packages 60 s, from the second mirror 60 s and 180 s: 6 minutes, and up to 5 s each to stop. The
# installation itself has no limit and is never stopped.
# apt checks Ubuntu's signatures and every file as always: no option here changes that. Anything missing, unreadable or wrong ends with
# exit 1. Tests: tests/ubuntu_packages_tests.py. For a runner that is thrown away, not for a computer you keep.
set -euo pipefail
readonly APT=/etc/apt
readonly MIRRORS=$APT/apt-mirrors.txt
readonly SECOND_MIRROR=https://archive.ubuntu.com/ubuntu/
readonly LISTS_LIMIT=60 FIRST_LIMIT=60 SECOND_LIMIT=180 GRACE=5
PACKAGES=()

say(){ echo "UBUNTU PACKAGES $*"; }
die(){ say "FAILED: $*"; exit 1; }

# the packages Playwright still misses. Only its two known answers count, and the number it gives must fit the list
find_missing(){
  local out rc=0 count
  out=$(python -m playwright install-deps --dry-run "$@" 2>&1) || rc=$?
  PACKAGES=()
  if [[ $rc == 0 ]] && grep -qx 'All system dependencies are installed\.' <<< "$out"; then return; fi
  count=$(sed -nE 's/^Missing system dependencies \(([0-9]+)\):$/\1/p' <<< "$out")
  mapfile -t PACKAGES < <(sed -nE '/^Missing system dependencies \([0-9]+\):$/,$ s/^  ([a-z0-9][a-z0-9+.:-]*)$/\1/p' <<< "$out")
  [[ $rc == 1 && -n $count && $count != 0 && $count == "${#PACKAGES[@]}" ]] || { echo "$out"; say "Playwright did not name the packages it needs"; return 1; }
}

# apt-get with a time limit. Only for what may be stopped at any time: package lists and downloads
limited(){
  local what=$1 seconds=$2 from=$SECONDS rc=0; shift 2
  sudo timeout --kill-after="$GRACE" "$seconds" apt-get "$@" < /dev/null || rc=$?
  case $rc in
    0) say "$what: done in $((SECONDS - from)) s" ;;
    124|137) say "$what: stopped at the limit of $seconds s" ;;
    *) say "$what: failed after $((SECONDS - from)) s (apt-get exit $rc)" ;;
  esac
  return "$rc"
}

download(){
  local mirror=$1 seconds=$2; shift 2
  limited "$mirror, package lists" "$LISTS_LIMIT" update || return 1
  find_missing "$@" || return 1
  [[ ${#PACKAGES[@]} != 0 ]] || return 0
  limited "$mirror, ${#PACKAGES[@]} packages" "$seconds" install -y --no-install-recommends --download-only "${PACKAGES[@]}"
}

[[ $# != 0 ]] || die "name the browsers"
# the runner's own mirrors must be Ubuntu's, and the package sources must use this file: otherwise a change to it would do nothing
[[ -s $MIRRORS ]] || die "$MIRRORS is missing: the runner image has changed"
if grep -qvE '^(#.*)?$|^https?://([a-z0-9-]+\.)*ubuntu\.com/' "$MIRRORS"; then die "$MIRRORS names a server that is not Ubuntu's"; fi
grep -rqsF "mirror+file:$MIRRORS" "$APT/sources.list" "$APT/sources.list.d" || die "the package sources do not use $MIRRORS: the runner image has changed"

if ! download "first mirror" "$FIRST_LIMIT" "$@"; then
  keep=$(mktemp); cp "$MIRRORS" "$keep"
  trap 'sudo cp "$keep" "$MIRRORS"; rm -f "$keep"' EXIT      # the runner's own list comes back, however this ends
  printf '%s\tpriority:1\n' "$SECOND_MIRROR" | sudo tee "$MIRRORS" > /dev/null
  say "going on with $SECOND_MIRROR"
  download "second mirror" "$SECOND_LIMIT" "$@" || die "neither mirror delivered the packages (above). Nothing was installed. If both were slow or down: status.canonical.com, actions/runner-images#14823"
fi

if [[ ${#PACKAGES[@]} != 0 ]]; then
  from=$SECONDS
  sudo apt-get install -y --no-install-recommends --no-download "${PACKAGES[@]}" < /dev/null || die "the installation did not succeed"
  say "installed ${#PACKAGES[@]} packages in $((SECONDS - from)) s"
fi
find_missing "$@" || die "it is not known whether everything is installed"
[[ ${#PACKAGES[@]} == 0 ]] || die "still missing after the installation: ${PACKAGES[*]}"
say "complete after $SECONDS s"
