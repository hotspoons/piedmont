#!/bin/sh
# Brings what is committed here onto look/rust, one worktree after another, so that nobody is overtaken while testing:
#   sh rust/tools/land.sh           waits its turn, merges look/rust, tests, tries real maps and the page where that is needed, pushes
#   sh rust/tools/land.sh who       who is at it, and since when
# It is the only way onto look/rust. Commit first; a merge that does not go by itself is left for you to finish: commit it and
# start again. All worktrees of one repository share the lock (land.lock in its .git). The kernel holds it, and frees it when
# whoever has it ends, dies or is stopped. Nobody keeps it longer than $LIMIT s (2700) or waits longer than $WAIT s (10800).
#   ALL=1    every test, the real maps and the page, whatever was changed
#   AT_ONCE= how many tests on real maps side by side (5; 2 for a machine with 8 processors)
#   DATA=    where the maps are, in sites/ (default: data beside the repository's .git); MAP=dc-core  the one the page opens
# Ends with 0 when it is on look/rust, 75 when its turn never came, 124 after $LIMIT, and with something else when a merge, a test
# or the page went wrong: then nothing was pushed.

say() { echo "land: $*"; }
no() { say "$*"; exit 1; }
clean() { [ -z "$(git status --porcelain --untracked-files=no)" ] || no "there are changes that are not committed"; }
merge() {
  git fetch -q origin look/rust:refs/remotes/origin/look/rust || no "origin cannot be reached"
  git merge -q --no-edit origin/look/rust || no "look/rust does not merge by itself. Settle it, commit, and start again. Nothing was pushed"
}
# the page once, in a browser on a software card: only that shows whether it takes the shaders
page() {
  say "the page"
  rm -rf dist/land; mkdir -p dist/land
  QUICK=1 OUT="$PWD/dist/land/web" sh tools/build-web.sh > dist/land/log 2>&1 || { tail -30 dist/land/log; no "the page does not build. Nothing was pushed"; }
  node tools/browser.mjs dist/land/web "${DATA:-$(dirname "$GIT")/data}" "?mute=1#${MAP:-dc-core}" dist/land/page.png || no "the page does not run. Nothing was pushed"
  say "its picture: $PWD/dist/land/page.png"
}
# Which of the ray tracer's card tests found no card that can trace rays: they pass and have looked at nothing. That is no reason not to
# land, but nobody is to take it for a pass.
untried() {
  [ -s "$PIEDMONT_UNTRIED" ] || return 0
  say "NOT TESTED: $(cut -d: -f1 "$PIEDMONT_UNTRIED" | sort -u | wc -l) card tests of the ray tracer were skipped, as no card here can trace rays:"
  sort -u "$PIEDMONT_UNTRIED" | sed 's/^/land:     /'
  say "a driver of software can (64-bit Arm): \". rust/tools/rays-driver.sh\" in this shell, then land.sh"
}
# What is fired and thrown on real maps, all at once (2 minutes): streets, traffic, weapons and levels decide what is hit there
maps() {
  SITES="${DATA:-$(dirname "$GIT")/data}/sites"
  for m in crofton-md crofton-bowie-md dc-beltway; do [ -d "$SITES/$m" ] || no "streets, traffic, weapons or levels were changed, and the map $m is not in $SITES to try them on. Nothing was pushed"; done
  say "real maps"
  mkdir -p dist/land/maps
  VK_DRIVER_FILES="${VK_DRIVER_FILES:-/usr/share/vulkan/icd.d/lvp_icd.json}" PIEDMONT_SITES="$SITES" PIEDMONT_SHOTS="$PWD/dist/land/maps" nice cargo nextest run --profile maps -j "${AT_ONCE:-5}" --build-jobs "${JOBS:-16}" --no-fail-fast --run-ignored only \
    -E 'package(piedmont) & (test(struck_cars_stay_struck) | test(a_far_car_keeps) | test(a_helicopter_hits) | test(trees_take_so_many) | test(many_missiles))' || no "a test on a real map failed. Nothing was pushed"
}
FIRED='^rust/crates/engine/src/(ends|net|plan|part|roads|route|stunts|lots|bridge|bridgework|tunnel|parked|arms|armout|hits|knock|dents|wreck|solid|stand|level|race|hunt|points|zones)(\.rs|/)|^rust/crates/app/tests/(strikes|parked|dents)\.rs$'
# with the lock
inside() {
  echo "$ME" > "$LOCK.who"
  PIEDMONT_UNTRIED=$(mktemp) || exit 1; export PIEDMONT_UNTRIED
  trap 'rm -f "$PIEDMONT_UNTRIED"; mine && rm -f "$LOCK.who"' EXIT
  trap 'exit 124' TERM INT HUP
  say "it is our turn"
  # (once is enough, unless somebody pushes without this script)
  for turn in 1 2 3; do
    clean; merge
    [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/look/rust)" ] || { say "there is nothing that look/rust has not"; return 0; }
    CHANGED=$(git diff --name-only origin/look/rust HEAD)
    : > "$PIEDMONT_UNTRIED"
    (cd rust && nice sh tools/test.sh ${ALL:+all}) || no "a test failed. Nothing was pushed"
    untried
    if [ -n "$ALL" ] || echo "$CHANGED" | grep -qE "$FIRED"; then (cd rust && maps) || exit 1; fi
    if [ -n "$ALL" ] || echo "$CHANGED" | grep -qE '\.wgsl$|^rust/crates/(web|render)/|^rust/web/|^rust/tools/(build-web\.sh|browser\.mjs)$'; then (cd rust && page) || exit 1; fi
    clean
    mine || no "somebody else has the lock now. Nothing was pushed"
    if git push -q origin HEAD:look/rust; then say "on look/rust: $(git log -1 --format='%h %s')"; untried; return 0; fi
    say "somebody pushed without this script; once more"
  done
  no "overtaken three times. Nothing was pushed"
}
mine() { [ "$(cat "$LOCK.who" 2>/dev/null)" = "$ME" ]; }
main() {
  cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)" || exit 1
  SELF=$PWD/rust/tools/land.sh
  GIT=$(cd "$(git rev-parse --git-common-dir)" && pwd)
  LOCK=$GIT/land.lock
  if [ "$1" = --inside ]; then inside; exit; fi
  if [ "$1" = who ]; then if flock -n -E 75 "$LOCK" true; then say "nobody"; else say "$(cat "$LOCK.who" 2>/dev/null)"; fi; exit 0; fi
  # (before one waits for nothing)
  clean; merge
  flock -n -E 75 "$LOCK" true || say "waits for $(cat "$LOCK.who" 2>/dev/null)"
  ME="$PWD, $(git log -1 --format='%h %s'), since $(date -u +%H:%M) UTC, process $$"
  export ME
  # (-o: what a test leaves running, such as the compiler's cache, must not go on holding the lock)
  flock -o -w "${WAIT:-10800}" -E 75 "$LOCK" timeout -k 30 "${LIMIT:-2700}" sh "$SELF" --inside
  R=$?
  case $R in 75) say "its turn did not come in ${WAIT:-10800} s" ;; 124 | 137) say "it was stopped, or took longer than ${LIMIT:-2700} s. Nothing was pushed unless it says so above" ;; esac
  exit $R
}
# (all of it is read before anything of it runs: the merge may bring another land.sh)
main "$@"; exit
