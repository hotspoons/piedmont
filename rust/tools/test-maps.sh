#!/bin/sh
# The tests that need baked maps, which test.sh and land.sh skip (`#[ignore]`), on the maps they name themselves:
#   sh rust/tools/test-maps.sh                     all of them
#   sh rust/tools/test-maps.sh 'binary(levels)'    some, by a filter of nextest's; what follows it goes to nextest too
# Maps are looked for in /workspace/piedmont/data/sites, or $PIEDMONT_SITES for the tests that go through all of them. PIEDMONT_MAP=<folder>
# takes another one for those that play on one. It needs node_modules, for the script host's games, and draws with $VK_DRIVER_FILES, or Mesa's lavapipe.
# JOBS: how many at once (12). What each printed: rust/target/nextest/maps/junit.xml; the pictures are beside it, or in $PIEDMONT_SHOTS.
set -e
cd "$(dirname "$0")/.."
ulimit -d "${MEM:-25165824}"
[ -d "${PIEDMONT_SITES:-/workspace/piedmont/data/sites}" ] || { echo "test-maps.sh: there are no maps in ${PIEDMONT_SITES:-/workspace/piedmont/data/sites}"; exit 3; }
[ -n "$VK_DRIVER_FILES" ] || for f in /usr/share/vulkan/icd.d/lvp_icd*.json; do [ -f "$f" ] && export VK_DRIVER_FILES="$f"; done
node tools/build-script.mjs > /dev/null
SITES="${PIEDMONT_SITES:-/workspace/piedmont/data/sites}"
export PIEDMONT_SHOTS="${PIEDMONT_SHOTS:-$PWD/target/nextest/maps/pictures}" ROADS="${ROADS:-$SITES/dc-beltway/web}" PIEDMONT_BRIDGES="${PIEDMONT_BRIDGES:-$SITES/odenton-md/web/bridges.json}"
mkdir -p "$PIEDMONT_SHOTS"
WHICH="(all())"
case "$1" in ''|-*) ;; *) WHICH="($1)"; shift ;; esac
# what a map alone is not enough for
without() { echo "left out: $1 ($2)"; WHICH="$WHICH & not test(/(^|::)$1\$/)"; }
[ -n "$PIEDMONT_MODELS" ] || without it_finds_what_the_web_game_finds "needs PIEDMONT_MODELS"
[ -f target/ski.txt ] || without on_the_same_ground_the_jet_ski_goes_the_same_way "needs target/ski.txt, from tools/map-fixtures.mjs"
[ -n "$SOUND" ] || without through_the_device "needs a sound device: SOUND=1"
without what_it_saves "measures a card and judges nothing"
without how_long "says how long and judges nothing"
exec cargo nextest run --profile maps --run-ignored only -j "${JOBS:-12}" --build-jobs "${JOBS:-12}" -E "$WHICH" "$@"
