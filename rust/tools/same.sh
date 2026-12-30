#!/bin/sh
# Are one player's pictures, dot for dot, what they were at another commit? For work on the renderer that is to change nothing:
#   sh rust/tools/same.sh [commit]        that commit (default: origin/look/rust) and what lies in this tree now
# Six rows of 26 pictures (crates/app/tests/row.rs): day, night, storm, snow, sea, city; ONLY="day sea" takes some of them.
# $SITES: where the maps are (default: data/sites beside the repository's .git). $JOBS cores (6). VK_DRIVER_FILES: the card or its
# software. What was seen is in rust/target/same. It ends with 0 only if every row asked for was drawn twice and is the same.
cd "$(dirname "$0")/.." || exit 1
NEW=$PWD; JOBS=${JOBS:-6}
SITES=${SITES:-$(dirname "$(cd "$(git rev-parse --git-common-dir)" && pwd)")/data/sites}
T=${CARGO_TARGET_DIR:-$NEW/target}; S=$T/same; W=$S/tree
WAS=$(git rev-parse --verify -q "${1:-origin/look/rust}^{commit}") || { echo "no such commit: $1"; exit 1; }
rm -rf "$S/old" "$S/new"; mkdir -p "$S/old" "$S/new"
git worktree remove --force "$W" 2>/dev/null
git worktree add -q --detach "$W" "$WAS" || exit 1
trap 'git worktree remove --force "$W"; rm -rf "$S/target"' EXIT
trap 'exit 1' INT TERM HUP
# (unwinding everywhere: a test unwinds and the program of this profile does not, and the mixer, whose file has no hash in its name,
# would be made twice into one place)
export CARGO_PROFILE_PLAY_PANIC=unwind
build() { # where, its target, name
  P=$(cd "$1" && CARGO_INCREMENTAL=0 CARGO_TARGET_DIR=$2 cargo build --profile play -j "$JOBS" -p piedmont --test row --message-format=json-render-diagnostics 2>"$S/$3.build" | sed -n 's/.*"executable":"\([^"]*\/row-[^"]*\)".*/\1/p' | tail -1)
  [ -n "$P" ] && cp "$P" "$S/$3/row" || { grep -E -A 9 '^error' "$S/$3.build" | head -40; echo "$3 does not build"; exit 1; }
}
# (the test itself may be younger than that commit)
cp crates/app/tests/row.rs "$W/rust/crates/app/tests/row.rs"
build "$W/rust" "$S/target" old; build "$NEW" "$T" new
echo "$(git log -1 --format=%h "$WAS") against $(git log -1 --format=%h)$([ -z "$(git status --porcelain -uno)" ] || echo ' and what is not committed')"
BAD=0; N=0
row() { # name map hour sky at
  case " ${ONLY:-$1} " in *" $1 "*) ;; *) return ;; esac
  N=$((N + 1))
  for t in old new; do
    mkdir -p "$S/$t/$1"
    (cd "$NEW/crates/app" && LP_NUM_THREADS=${LP_NUM_THREADS:-$JOBS} PIEDMONT_MAP=$SITES/$2 HOUR=$3 SKY=$4 AT=$5 OUT=$S/$t/$1 "$S/$t/row" --ignored --nocapture > "$S/$t/$1/log" 2>&1) || { echo "$1: $t failed"; tail -5 "$S/$t/$1/log"; BAD=1; return; }
    grep '^picture ' "$S/$t/$1/log" > "$S/$t/$1/sums"
  done
  C=$(wc -l < "$S/new/$1/sums")
  if [ "$C" = 26 ] && cmp -s "$S/old/$1/sums" "$S/new/$1/sums"; then echo "$1: the same, $C pictures"
  else echo "$1: DIFFERS in $(diff "$S/old/$1/sums" "$S/new/$1/sums" | grep -c '^>') of $C"; BAD=1; fi
}
row day crofton-md 12:30 clear
row night crofton-md 22:30 rain
row storm crofton-md 16:00 storm
row snow crofton-md 09:00 snow
row sea annapolis-md 18:30 cloudy -178.3,-776.0,153
row city dc-core 08:00 clear
[ $N -gt 0 ] || { echo "no row of that name"; exit 1; }
exit $BAD
