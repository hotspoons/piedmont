#!/usr/bin/env bash
# The Rust engine's build chain: rustup (Debian's rustc is too old), the wasm targets, nightly
# with rust-src for the threaded wasm, the native libraries the game links or loads, and
# rust/tools/machine.sh (mold, sccache, nextest, wasm-bindgen). Idempotent — safe to re-run.
# Called from post-create.sh; run it alone with: bash .devcontainer/rust.sh
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
NEED_RUST=1.99

have() { command -v "$1" >/dev/null 2>&1; }

# rustup puts cargo on PATH in ~/.cargo/env and ~/.bashrc; a non-login post-create shell has neither yet.
export PATH="$HOME/.cargo/bin:$PATH"
if [ -f "$HOME/.cargo/env" ]; then
    # shellcheck disable=SC1091
    . "$HOME/.cargo/env"
fi

# rustup, not apt: rust/README.md asks for 1.99 or later, and trixie ships 1.85.
if ! have rustup; then
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
        | sh -s -- -y --default-toolchain stable --profile default --component rustfmt,clippy
    # shellcheck disable=SC1091
    . "$HOME/.cargo/env"
    export PATH="$HOME/.cargo/bin:$PATH"
fi

# A container that already has rustup still needs a compiler new enough for the engine.
have_rust=$(rustc --version 2>/dev/null | awk '{print $2}')
if [ -z "$have_rust" ] || ! dpkg --compare-versions "$have_rust" ge "$NEED_RUST"; then
    rustup toolchain install stable --profile default --component rustfmt,clippy
    rustup default stable
fi
rustup component add rustfmt clippy >/dev/null

# The page and the sample modules.
rustup target add wasm32-unknown-unknown
# Threaded wasm rebuilds std with atomics (rust/tools/build-wasm.sh).
rustup toolchain install nightly --profile minimal --component rust-src --target wasm32-unknown-unknown
# Cross std for the Mac app and the Windows installer, both made on Linux.
rustup target add aarch64-apple-darwin x86_64-pc-windows-gnullvm

# Native build and run: a C toolchain, Vulkan (lavapipe where there is no card), X11/Wayland,
# ALSA (the speaker dlopens libasound.so.2), libclang for the Windows QuickJS bindings, and
# the headers rust/tools/macos/tools.sh and windows/tools.sh compile against.
sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential pkg-config clang libclang-dev \
    libvulkan-dev mesa-vulkan-drivers vulkan-tools \
    libxkbcommon-dev libxkbcommon-x11-0 libxkbcommon-x11-dev \
    libwayland-dev libx11-dev libxi-dev libxcursor-dev libxrandr-dev libxinerama-dev \
    libasound2t64 libasound2-dev libudev-dev \
    zlib1g-dev libbz2-dev xz-utils
sudo rm -rf /var/lib/apt/lists/*

# mold, sccache, nextest, wasm-bindgen of the version in rust/Cargo.lock. Writes ~/.cargo/config.toml.
(cd "$ROOT" && sh rust/tools/machine.sh)

echo "rust: $(rustc --version), $(cargo --version), wasm-bindgen $("${CARGO_HOME:-$HOME/.cargo}/bin/wasm-bindgen" --version | awk '{print $2}')"
