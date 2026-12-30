#!/bin/sh
# The core as wasm, three ways, into $OUT (default rust/dist, which git ignores): plain, simd, threads.
#   sh rust/tools/build-wasm.sh
# The first two need only `rustup target add wasm32-unknown-unknown`. The third needs a nightly with rust-src,
# because the standard library has to be built again for shared memory.
set -e
cd "$(dirname "$0")/.."
OUT=${OUT:-$PWD/dist}
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$PWD/target}
mkdir -p "$OUT"
one() { # name, toolchain, rustflags, more
  name=$1 chain=$2 flags=$3; shift 3
  RUSTFLAGS="$flags" cargo $chain build --release -p piedmont-wasm --target wasm32-unknown-unknown --target-dir "$CARGO_TARGET_DIR/wasm-$name" -j "${JOBS:-16}" "$@"
  cp "$CARGO_TARGET_DIR/wasm-$name/wasm32-unknown-unknown/release/piedmont_wasm.wasm" "$OUT/piedmont-$name.wasm"
}
one plain "" "-C strip=symbols"
RUSTFLAGS="-C strip=symbols" cargo build --release -p piedmont-sample --lib --target wasm32-unknown-unknown --target-dir "$CARGO_TARGET_DIR/wasm-plain" -j "${JOBS:-16}"
RUSTFLAGS="-C strip=symbols" cargo rustc --release -p piedmont-hover --lib --crate-type cdylib --target wasm32-unknown-unknown --target-dir "$CARGO_TARGET_DIR/wasm-plain" -j "${JOBS:-16}"
cp "$CARGO_TARGET_DIR/wasm-plain/wasm32-unknown-unknown/release/piedmont_sample.wasm" "$OUT/sample.wasm"
cp "$CARGO_TARGET_DIR/wasm-plain/wasm32-unknown-unknown/release/piedmont_hover.wasm" "$OUT/hover.wasm"
cargo build --release -p piedmont-guest --example governor --target wasm32-unknown-unknown --target-dir "$CARGO_TARGET_DIR/wasm-plain" -j "${JOBS:-16}"
cp "$CARGO_TARGET_DIR/wasm-plain/wasm32-unknown-unknown/release/examples/governor.wasm" "$OUT/governor.wasm"
one simd "" "-C strip=symbols -C target-feature=+simd128"
if [ "$1" != "--no-threads" ]; then
  L="-C link-arg=--shared-memory -C link-arg=--import-memory -C link-arg=--max-memory=1073741824"
  for s in __stack_pointer __wasm_init_tls __tls_size __tls_align; do L="$L -C link-arg=--export=$s"; done
  one threads +nightly "-C strip=symbols -C target-feature=+simd128,+atomics,+bulk-memory,+mutable-globals $L" -Z build-std=std,panic_abort
fi
ls -l "$OUT"
