# The engine in Rust: a proof of concept

What it is for, what it showed and what to do next: [PLAN-RUST-ENGINE.md](../docs/dev/specs/PLAN-RUST-ENGINE.md). The web build needs none of it.

| | |
|---|---|
| `crates/core` | no platform: cloud noise, a map tile's heights and mesh, the traffic; hooks for modules; the field list the script types are written from |
| `crates/wasm` | the core for a page. The page's side is `apps/game/src/rust` |
| `crates/host` | the core outside a page, with WebAssembly modules (wasmtime) and TypeScript games (V8, QuickJS) |
| `crates/native` | draws a real map through wgpu, off the screen, and times the core |
| `crates/sample` | a module as somebody else would write one |
| `script` | `@apex/core`, what a game sees of the core; `three-native.ts`, our own renderer without a browser |
| `tools`, `bench` | builds, comparisons with the TypeScript, measuring in a page |

## Build and test

Rust 1.99 or later, and `npm install` in the repository for the scripts. Output goes to `rust/target` and `rust/dist`, or `$CARGO_TARGET_DIR` and `$OUT`.

```sh
cd rust
cargo test                                   # core against the TypeScript's own answers, and what a module may not do
rustup target add wasm32-unknown-unknown
sh tools/build-wasm.sh --no-threads          # plain, simd, and the sample module
sh tools/build-wasm.sh                       # and with threads: needs a nightly with rust-src
node tools/build-script.mjs                  # the game's modules for the script host
node tools/fixtures.mjs                      # writes the test's answers again from the TypeScript
cargo run -p piedmont-host --bin bindings    # writes script/generated/car.ts (--check: is it up to date?)
```

## Run

`W` is a baked map's `web` directory.

```sh
node tools/network.mjs $W net.txt                             # its roads as the core reads them
node tools/compare.mjs $W                                     # TypeScript and wasm on every tile, and on 2,000 cars
cargo run --release -p piedmont-host -- dist net.txt          # hooks, scripts and what they cost
cargo run --release -p piedmont-native -- draw $W net.txt out.png
cargo run --release -p piedmont-native -- bench $W net.txt
PIEDMONT_DATA=../data node tools/bench.mjs <site>             # in headless Chromium, with threads
node tools/three-native.mjs <deno> $W net.txt out.png         # three.js, our GLSL and clouds, no browser
```

Without a graphics card, `VK_DRIVER_FILES` names a software driver's JSON file; Chromium brings SwiftShader (`libvk_swiftshader.so`).

In the game: put the three `.wasm` files in `rust/` beside the built page and add `?rust` before the `#`. Tiles and clouds then come from the core. If it cannot start,
the console says so and the TypeScript does the work. Threads and shared memory need the page to be cross-origin isolated;
`node tools/serve.mjs 18795 <a running game's origin>` serves one that is, with the wasm in place.

## Licences

Ours is the repository's, Apache-2.0. The rules the drivers follow are from slop-newyork: `crates/core/src/LICENSE-slop-newyork`. Direct dependencies:

| Licence | Crates |
|---|---|
| MIT or Apache-2.0 | `wgpu`, `png`, `image`, `rayon`, `serde_json`, `pollster` |
| Apache-2.0 with the LLVM exception | `wasmtime`; `wat`, for tests |
| MIT | `v8`, `rquickjs`, `oxc_*`, `libm` |
| Zlib, Apache-2.0 or MIT | `wide` |

V8, QuickJS and what the crates bring in are BSD, MIT, ISC, Zlib or Unicode, or offer one of the above. Nothing is under a licence that would bind the engine.
