#!/bin/sh
# The tests of what was changed and of all that is built on it, at once, each in a process of its own:
#   sh rust/tools/test.sh                 the crates that differ from origin/look/rust, or here from the last commit
#   sh rust/tools/test.sh engine view     these, and what uses them
#   sh rust/tools/test.sh all             every one
# Where a shader was changed it needs a browser (playwright in node_modules) and fails without one; NO_BROWSER=1 lets that pass.
# What follows -- goes to nextest (--run-ignored only -E 'test(name)'). It builds all the tests even where few are run: asked for
# one crate with -p, cargo builds what lies under it once more with fewer features, which takes far longer.
# A test that takes more than $MEM kB (24 GB) is refused memory, so that a mistake does not take the machine down; the time each may
# take is in .config/nextest.toml.
set -e
cd "$(dirname "$0")/.."
ulimit -d "${MEM:-25165824}"
WHAT=
while [ $# -gt 0 ] && [ "$1" != -- ]; do WHAT="$WHAT $1"; shift; done
[ "$1" = -- ] && shift
FROM=$(git merge-base HEAD origin/look/rust 2>/dev/null || echo HEAD)
if [ -z "$WHAT" ]; then
  WHAT=$( { git diff --name-only --relative "$FROM" -- crates Cargo.toml; git ls-files -o --exclude-standard crates; } | sed -n 's|^crates/\([^/]*\)/.*|\1|p; s|^Cargo.toml$|all|p' | sort -u | tr '\n' ' ')
  [ -n "$WHAT" ] || { echo "no crate was changed"; exit 0; }
  echo "changed: $WHAT"
fi
# (the page is another target, which the tests do not build: that it compiles is seen here)
if rustup target list --installed 2>/dev/null | grep -q wasm32-unknown-unknown; then cargo check -q -j "${JOBS:-16}" --target wasm32-unknown-unknown -p piedmont-web; fi
# (Chromium refuses shaders that naga and the cards at home take: where one was changed, each is shown to its compiler)
if { git diff --name-only --relative "$FROM" -- crates; git ls-files -o --exclude-standard crates; } | grep -q '\.wgsl$'; then
  S=$(mktemp -d)
  SHADERS="$S" cargo nextest run -j "${JOBS:-16}" --build-jobs "${JOBS:-16}" -E 'package(piedmont-render) & test(every_variant_is_good)'
  OK=0; node tools/shaders.mjs "$S" || OK=$?
  rm -rf "$S"
  # (3: there is no browser here, or no node_modules in this worktree: what was not looked at is not good)
  if [ "$OK" = 3 ] && [ -n "$NO_BROWSER" ]; then echo "NO_BROWSER: the shaders go on without a browser's word"
  elif [ "$OK" = 3 ]; then echo "test.sh: a shader was changed and no browser could be asked. Is there a node_modules here? NO_BROWSER=1 goes on without"; exit 3
  else [ "$OK" = 0 ] || exit "$OK"; fi
fi
# (what is handed out has no brand's logo in it)
python3 ../bake/tests/test_pack_map.py -q
case " $WHAT " in *" all "*) exec cargo nextest run -j "${JOBS:-16}" --build-jobs "${JOBS:-16}" "$@" ;; esac
E=
for c in $WHAT; do n=$(sed -n 's/^name = "\(.*\)"/\1/p' "crates/$c/Cargo.toml" | head -1); E="$E${E:+ | }rdeps(=$n)"; done
exec cargo nextest run -j "${JOBS:-16}" --build-jobs "${JOBS:-16}" -E "$E" "$@"
