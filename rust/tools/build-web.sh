#!/bin/sh
# The page of the Rust engine (rust/web, crates/web) into $OUT (default rust/dist/web, which git ignores).
#   sh rust/tools/build-web.sh
#   QUICK=1 sh rust/tools/build-web.sh   while working: without the slow last step; a little larger and slower, not to be measured
# It needs `rustup target add wasm32-unknown-unknown` and a wasm-bindgen of the version in rust/Cargo.lock: on the PATH,
# or its place in $WASM_BINDGEN. The files are found from the page itself, so it can be served under any path; the maps
# are asked for at /sites/<map>/web/ as the web game does.
set -e
cd "$(dirname "$0")/.."
OUT=${OUT:-$PWD/dist/web}
T=${CARGO_TARGET_DIR:-$PWD/target}/web
P=release
[ -z "$QUICK" ] || P=play
# (what a panic says must not name the directories of whoever built it)
FLAGS="-C strip=debuginfo -C target-feature=+simd128 --remap-path-prefix=$PWD=piedmont --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo --remap-path-prefix=$(rustc --print sysroot)=rust"
RUSTFLAGS="$FLAGS" cargo build --profile $P -p piedmont-web --target wasm32-unknown-unknown --target-dir "$T" -j "${JOBS:-16}"
mkdir -p "$OUT"
"${WASM_BINDGEN:-wasm-bindgen}" --target web --no-typescript --remove-name-section --remove-producers-section --out-dir "$OUT" "$T/wasm32-unknown-unknown/$P/piedmont_web.wasm"
"${WASM_BINDGEN:-wasm-bindgen}" --target web --out-dir "$T/types" "$T/wasm32-unknown-unknown/$P/piedmont_web.wasm"
../node_modules/.bin/esbuild web/main.ts --bundle --external:./piedmont_web.js --format=esm --target=es2022 --minify --outfile="$OUT/main.js" --log-level=warning
../node_modules/.bin/esbuild web/editor.ts --bundle --external:./piedmont_web.js --format=esm --target=es2022 --minify --outfile="$OUT/editor.js" --log-level=warning
# the TypeScript games and what they import (web/index.html says where that is)
# (it goes by $OUT too, and would put them there and leave those of the last time in dist, from where they are taken)
rm -rf dist/lib dist/games
env -u OUT node tools/build-script.mjs
mkdir -p "$OUT/lib/@apex" "$OUT/games"
rm -f "$OUT"/lib/*.js "$OUT"/lib/@apex/*.js "$OUT"/games/*.js
cp dist/lib/*.js "$OUT/lib/"
cp dist/lib/@apex/*.js "$OUT/lib/@apex/"
for g in dist/games/*.ts; do ../node_modules/.bin/esbuild "$g" --format=esm --target=es2022 --outfile="$OUT/games/$(basename "$g" .ts).js" --log-level=warning; done
cp web/index.html "$OUT/index.html"
cp web/editor.html "$OUT/editor.html"
# what is heard: the web game's clips, the mixer, and the engine simulator with its licence
RUSTFLAGS="$FLAGS" cargo rustc --profile $P -p piedmont-mixer --features worklet --crate-type cdylib --target wasm32-unknown-unknown --target-dir "$T" -j "${JOBS:-16}"
rm -rf "$OUT/sounds"
cp -r ../apps/game/public/sounds "$OUT/sounds"
# (the page where sounds are compared, and what it compares them with)
rm -rf "$OUT/sounds/old" "$OUT"/sounds/listen.*
sed -i -e "/pipelines\/sounds\/own\//d" -e "s/recordings [A-Z][a-z]* [A-Z][a-z]* made, and he is glad to share them/recordings by the maker of this program/" "$OUT/sounds/CREDITS.md"
cp "$T/wasm32-unknown-unknown/$P/piedmont_mixer.wasm" "$OUT/sounds/mixer.wasm"
cp web/ears.js "$OUT/sounds/ears.js"
E=../node_modules/@apex/enginesim/wasm
cp "$E/enginesim.wasm" "$E/LICENSE-engine-sim.txt" "$OUT/sounds/"
# (and those of what else others made)
cp crates/view/fonts/LICENSE-*.txt "$OUT/"
# (the fonts of the menu's themes: a page fetches one when a menu is drawn with it)
mkdir -p "$OUT/fonts"
for f in crates/view/fonts/*.ttf; do case "$f" in */IBMPlex*) ;; *) cp "$f" "$OUT/fonts/" ;; esac; done
cp crates/core/src/LICENSE-slop-newyork "$OUT/LICENSE-slop-newyork.txt"
cp crates/view/src/trees/LICENSE-ez-tree "$OUT/LICENSE-ez-tree.txt"
cat web/starter.js "$E/worklet.js" > "$OUT/sounds/enginesim.js"
[ -n "$QUICK" ] || python3 -I tools/private.py "$OUT"
ls -l "$OUT"
