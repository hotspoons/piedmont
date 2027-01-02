#!/bin/bash
# The Mac's disk image, the installer for Windows and the Linux archive of exactly one commit, on Linux, in one command:
#   bash rust/tools/pack.sh <commit> [mac] [windows] [linux]      Mac and Windows when none is named, the Mac's first
# It goes on by itself in the background, whatever becomes of whoever started it, and says where its words go.
#   WAIT=1    stay until it is done, and end with its exit code
#   MAPS="a b"   the maps that go in (crofton-bowie-md), out of $SITES (/workspace/maps/live, or else data/sites); each trimmed by pack-map.py
# What it makes is in $OUT: Piedmont-<commit>-macos-arm64.dmg, Piedmont-<commit>-windows-setup.exe, Piedmont-<commit>-linux-<arch>.tar.gz,
# and beside each a .txt with its size and sum. A package is put there only when all of it went well. The Mac's is not signed by a developer Apple knows.
# It builds in a tree of its own ($TREE) that keeps its target folder, so the next commit takes only what changed.
# The tools: macos/tools.sh and windows/tools.sh, and what they say to export in $TOOLS/env.sh.
REPO=${REPO:-/workspace/piedmont}; TREE=${TREE:-/workspace/wt/builds-release}
[ -n "$SITES" ] || { SITES=/workspace/maps/live; [ -d "$SITES" ] || SITES=$REPO/data/sites; }
OUT=${OUT:-/workspace/scratch/builds}; TOOLS=${TOOLS:-/workspace/tools}; LOCKS=${LOCKS:-/workspace/locks}; JOBS=${JOBS:-12}
MAPS=${MAPS:-crofton-bowie-md}
[ -n "$1" ] || { sed -n '2,12p' "$0"; exit 2; }
C=$(git -C "$REPO" rev-parse --verify -q "$1^{commit}") || { git -C "$REPO" fetch -q origin; C=$(git -C "$REPO" rev-parse --verify -q "$1^{commit}"); } || { echo "there is no commit $1"; exit 2; }
shift; WHAT=${*:-mac windows}
for w in $WHAT; do case $w in mac|windows|linux) ;; *) echo "what is $w?"; exit 2 ;; esac; done
S=${C:0:9}; mkdir -p "$OUT" "$LOCKS"; LOG=$OUT/pack-$S.log
if [ -z "$PACKING" ]; then
  # (a copy: the script may change while it runs)
  cp "$0" "$OUT/.pack-$S.sh"
  echo "$S: $WHAT; its words: $LOG"
  PACKING=1 setsid bash "$OUT/.pack-$S.sh" "$C" $WHAT < /dev/null >> "$LOG" 2>&1 &
  [ -z "$WAIT" ] || { wait $!; exit $?; }
  exit 0
fi
# (build-script.mjs goes by $OUT too, and would put the games there: the package takes them from dist)
export -n OUT
say() { echo "$(date -u +%H:%M:%S) $S $*"; }
fail() { say "NOT PACKED: $*"; exit 1; }
# neither a certificate nor anything else that is for signing is wanted here: it is not looked at, and goes nowhere
for v in $(compgen -e); do case $v in APPLE_*|RCODESIGN_*|CARGO_TARGET_DIR|PIEDMONT_*) unset "$v" ;; esac; done
[ ! -e /workspace/DISK-FULL ] || fail "the disk is full"
. "$TOOLS/env.sh" || fail "no tools in $TOOLS"
export CARGO_INCREMENTAL=0
exec 7> "$TREE.lock"; say "waits for the other packing"; flock 7
# one of the five places for heavy runs, whichever is free first
heavy() { local n; say "waits for a place"; while :; do for n in 1 2 3 4 5; do exec 9>> "$LOCKS/heavy$n"; flock -n 9 && { say "has place $n"; return; }; done; sleep 3; done; }
light() { flock -u 9; }
# <the packer ...>: it holds a place while it compiles, and what comes after (one core, and the disk) goes on without
packs() {
  heavy; local from; from=$(($(wc -l < "$LOG") + 1))
  nice python3 -I "$@" --jobs "$JOBS" "${M[@]}" & local p=$!
  while kill -0 $p 2> /dev/null; do
    if tail -n +$from "$LOG" | grep -q '^ *Finished .* profile'; then light; say "compiled, its place is free"; break; fi
    sleep 2
  done
  wait $p; local r=$?; light; return $r
}
T0=$SECONDS
[ -e "$TREE/.git" ] || git -C "$REPO" worktree add -f --detach "$TREE" "$C" > /dev/null || fail "no tree"
cd "$TREE" || fail "no tree"
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "$TREE is not clean"
git checkout -q --detach "$C" && [ "$(git rev-parse HEAD)" = "$C" ] || fail "no checkout"
[ -e node_modules ] || ln -s "$REPO/node_modules" node_modules
say "begins: $(git log -1 --format=%s | cut -c1-100)"
M=(); for m in $MAPS; do [ -f "$SITES/$m/web/manifest.json" ] || fail "no map $SITES/$m"; M+=(--map "$SITES/$m"); say "map $m, manifest $(sha256sum < "$SITES/$m/web/manifest.json" | cut -c1-16)"; done
maps() { for m in $MAPS; do (cd "$SITES/$m/web" && find . -type f -printf '%P %s %T@\n' | sort); done | sha256sum; }
M0=$(maps)
grep -q 'It is trimmed already' rust/tools/pack-map.py || say "NOTE: this commit's pack-map.py trims a trimmed map again: some far ground at the map's edges stays out"
# <what was made> <its name in $OUT>
give() {
  [ "$(maps)" = "$M0" ] || fail "a map changed meanwhile"
  [ -z "$(git status --porcelain --untracked-files=no)" ] && [ "$(git rev-parse HEAD)" = "$C" ] || fail "the source changed meanwhile"
  cp "$1" "$OUT/.$2" && cmp -s "$1" "$OUT/.$2" && mv "$OUT/.$2" "$OUT/$2" || fail "$2 could not be put into $OUT"
  { echo "commit $C"; echo "path   $OUT/$2"; echo "bytes  $(stat -c %s "$OUT/$2")"; echo "sha256 $(sha256sum < "$OUT/$2" | cut -d' ' -f1)"; } | tee "$OUT/$2.txt"
}
cd rust || fail "no rust"
for w in $WHAT; do
  T1=$SECONDS; rm -rf dist/macos dist/windows dist/linux; say "$w begins"
  case $w in
  mac) packs tools/macos/app.py || fail "the Mac's"
    (cd dist/macos && sha256sum --quiet -c SHA256SUMS) && [ -f dist/macos/Piedmont-macos-arm64.dmg ] || fail "the Mac's disk image"
    give dist/macos/Piedmont-macos-arm64.dmg "Piedmont-$S-macos-arm64.dmg" ;;
  windows) packs tools/windows/app.py || fail "the one for Windows"
    (cd dist/windows && sha256sum --quiet -c SHA256SUMS) || fail "the sum of the one for Windows"
    give "$(ls dist/windows/Piedmont-*-setup.exe)" "Piedmont-$S-windows-setup.exe" ;;
  linux) packs tools/linux/app.py || fail "the one for Linux"
    (cd dist/linux && sha256sum --quiet -c SHA256SUMS) || fail "the sum of the one for Linux"
    give "$(ls dist/linux/Piedmont-linux-*.tar.gz)" "Piedmont-$S-linux-$(uname -m | sed 's/aarch64/arm64/;s/x86_64/x86-64/').tar.gz" ;;
  esac
  say "$w PACKED in $((SECONDS - T1)) s"
done
rm -rf dist/macos dist/windows dist/linux; rm -f "$OUT/.pack-$S.sh"
say "ALL PACKED in $((SECONDS - T0)) s; $(du -sh target | cut -f1) in target"
