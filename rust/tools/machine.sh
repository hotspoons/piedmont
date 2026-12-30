#!/bin/sh
# Sets a Linux machine up for quick builds: a linker that takes a tenth of the time (mold), one store of what was compiled
# for all worktrees (sccache), the runner that has all tests going at once (nextest), and what the page needs.
#   sh rust/tools/machine.sh [dir]
# Everything it fetches is kept in dir (default ~/.cache/piedmont-tools), and is looked at by its sum before it is used. Where
# a container forgets its home, give it a place that lasts, and call this once after each start: then it takes a second.
# Cargo hears of it in $CARGO_HOME/config.toml, not in the repository: without this script everything builds as well, slower.
#   sh rust/tools/machine.sh tidy       only takes away old build output of this worktree, which cargo never does: a kind of build
# that nobody made for $DAYS days (2), or that has grown over $ROOM GB (25). It is made again when it is wanted, mostly out of the
# store. What is being built in at the moment is left alone. A call without a word does this as well.
set -e
tidy() {
  T=$(cd "$(dirname "$0")/.." && pwd)/target
  [ ! -L "$T" ] && [ -d "$T" ] || return 0
  # (cargo holds this file of a profile while it builds there)
  find "$T" -maxdepth 4 -name .cargo-lock | while read -r l; do
    p=$(dirname "$l"); gb=$(($(du -sk "$p" | cut -f1) / 1048576)); why=
    [ -n "$(find "$p" -type f -mmin "-$((${DAYS:-2} * 1440))" -print -quit)" ] || why="not built for ${DAYS:-2} days"
    [ "$gb" -le "${ROOM:-25}" ] || why="$gb GB"
    [ -n "$why" ] || continue
    if flock -n "$l" rm -rf "$p"; then echo "took away $p: $why"; else echo "in use, stays: $p"; fi
  done
}
if [ "$1" = tidy ]; then tidy; exit 0; fi
D=${1:-$HOME/.cache/piedmont-tools}
mkdir -p "$D/bin" "$D/store"
D=$(cd "$D" && pwd)
case $(uname -s)-$(uname -m) in
  Linux-aarch64) A=aarch64 ;;
  Linux-x86_64) A=x86_64 ;;
  *) echo "machine.sh is for Linux on aarch64 or x86_64; cargo works here without it" >&2; exit 1 ;;
esac
get() { # file to have, its sum, its address, how much of the path in it to leave out
  [ -e "$D/have-$1" ] && [ "$(cat "$D/have-$1")" = "$2" ] && return 0
  curl -fsSL --retry 3 "$3" -o "$D/new.tgz"
  echo "$2  $D/new.tgz" | sha256sum -c --quiet -
  rm -rf "$D/$1"; mkdir -p "$D/$1"
  tar xzf "$D/new.tgz" -C "$D/$1" --strip-components="$4"
  rm "$D/new.tgz"; echo "$2" > "$D/have-$1"; echo "fetched $1"
}
G=https://github.com
if [ $A = aarch64 ]; then
  get sccache 1fbb6f1e11cd2ffff123b448c45d4b436f79f308a7134a9f1bfb3f1138109007 $G/mozilla/sccache/releases/download/v0.23.0/sccache-v0.23.0-aarch64-unknown-linux-musl.tar.gz 1
  get mold 0d909d590c4e4bdba49722cf7a6c5afabc1475823d27e5af677eb58bb8f4118e $G/rui314/mold/releases/download/v3.1.0/mold-3.1.0-aarch64-linux.tar.gz 1
  get nextest 991bd6d0abb41769429936b95e3ae3f925e61a6098cc205d73aca3b1bffabe80 $G/nextest-rs/nextest/releases/download/cargo-nextest-0.9.154/cargo-nextest-0.9.154-aarch64-unknown-linux-gnu.tar.gz 0
  get wasm-bindgen 53f98cf62011e94bf073516921f15e48498a153677959921280a075797ca4709 $G/wasm-bindgen/wasm-bindgen/releases/download/0.2.131/wasm-bindgen-0.2.131-aarch64-unknown-linux-gnu.tar.gz 1
else
  get sccache 14a7dbbc66390341a5107c442d01e2c79b384d9730eaa5e480c7fbb75133fecb $G/mozilla/sccache/releases/download/v0.23.0/sccache-v0.23.0-x86_64-unknown-linux-musl.tar.gz 1
  get mold 9254744b9abdc64614d3a1fdd9b651344f5e41d2519e1a17dc41ff65a37bd76d $G/rui314/mold/releases/download/v3.1.0/mold-3.1.0-x86_64-linux.tar.gz 1
  get nextest 4168dffaa1d41dd9490c7027e4f59fe654d0a139cebcc96bf418d42c7c4b0e31 $G/nextest-rs/nextest/releases/download/cargo-nextest-0.9.154/cargo-nextest-0.9.154-x86_64-unknown-linux-gnu.tar.gz 0
  get wasm-bindgen 98086fb6ceb07d67906c476c7d1ea86fa1a0c6b8ccf5d1023acdaf7088fec862 $G/wasm-bindgen/wasm-bindgen/releases/download/0.2.131/wasm-bindgen-0.2.131-x86_64-unknown-linux-musl.tar.gz 1
fi
H=${CARGO_HOME:-$HOME/.cargo}
mkdir -p "$H/bin" "$HOME/.config/sccache"
for f in sccache/sccache mold/bin/mold nextest/cargo-nextest wasm-bindgen/wasm-bindgen wasm-bindgen/wasm-bindgen-test-runner; do ln -sf "$D/$f" "$H/bin/$(basename "$f")"; done
rustup target list --installed | grep -q '^wasm32-unknown-unknown$' || rustup target add wasm32-unknown-unknown
printf '[cache.disk]\ndir = "%s/store"\nsize = 64424509440\n' "$D" > "$HOME/.config/sccache/config"
# (a file somebody wrote themselves is left alone)
C=$H/config.toml
if [ -e "$C" ] && ! grep -q '^# from rust/tools/machine.sh' "$C"; then echo "$C is yours and stays as it is: put rustc-wrapper = \"$D/sccache/sccache\" and mold into it"; else
  cat > "$C" <<E
# from rust/tools/machine.sh
[build]
rustc-wrapper = "$D/sccache/sccache"
[target.$A-unknown-linux-gnu]
rustflags = ["-C", "link-arg=-B$D/mold/libexec/mold"]
E
fi
tidy
echo "ready: $("$D/mold/bin/mold" --version | cut -d' ' -f1,2), $("$D/sccache/sccache" --version), $("$D/nextest/cargo-nextest" nextest --version | head -1), $("$D/wasm-bindgen/wasm-bindgen" --version)"
