#!/bin/sh
# The page of the Rust engine (rust/web, crates/web) into $OUT (default rust/dist/web, which git ignores).
#   sh rust/tools/build-web.sh
# It needs `rustup target add wasm32-unknown-unknown` and a wasm-bindgen of the version in rust/Cargo.lock: on the PATH,
# or its place in $WASM_BINDGEN. The files are found from the page itself, so it can be served under any path; the maps
# are asked for at /sites/<map>/web/ as the web game does.
set -e
cd "$(dirname "$0")/.."
OUT=${OUT:-$PWD/dist/web}
T=${CARGO_TARGET_DIR:-$PWD/target}/web
RUSTFLAGS="-C strip=debuginfo -C target-feature=+simd128" cargo build --release -p piedmont-web --target wasm32-unknown-unknown --target-dir "$T" -j "${JOBS:-16}"
mkdir -p "$OUT"
"${WASM_BINDGEN:-wasm-bindgen}" --target web --no-typescript --remove-name-section --remove-producers-section --out-dir "$OUT" "$T/wasm32-unknown-unknown/release/piedmont_web.wasm"
"${WASM_BINDGEN:-wasm-bindgen}" --target web --out-dir "$T/types" "$T/wasm32-unknown-unknown/release/piedmont_web.wasm"
../node_modules/.bin/esbuild web/main.ts --format=esm --target=es2022 --minify --outfile="$OUT/main.js" --log-level=warning
cp web/index.html "$OUT/index.html"
ls -l "$OUT"
