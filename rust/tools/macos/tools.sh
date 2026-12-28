#!/bin/sh
# The tools app.py needs besides Rust and node, into one directory, each of a fixed version and checked:
#   sh rust/tools/macos/tools.sh <dir>
# and then: export ZIG=<dir>/ziglang/zig CODESIGN=<dir>/rcodesign DMG_TOOLS=<dir>/bin
# The disk image's two are built here. That needs git, cmake, make, a C compiler, zlib1g-dev and libbz2-dev; app.py also
# needs mkfs.hfsplus, of the package hfsprogs.
set -eu
[ $# = 1 ] || { echo "where to?" >&2; exit 2; }
mkdir -p "$1" && cd "$1"
case "$(uname -m)" in
  aarch64|arm64) cpu=aarch64 wheel=manylinux_2_17_aarch64.manylinux2014_aarch64.musllinux_1_1_aarch64
    zig=b7c5f02fccd40f89b999ee16a1f5ddced56e6182370f8affe494bcf8a28cf07e sign=4af92c87ddf52f5f2d1258a3b4e56c7dcb8f1b2468df744976c5f139e031961f;;
  x86_64) cpu=x86_64 wheel=manylinux_2_12_x86_64.manylinux2010_x86_64.musllinux_1_1_x86_64
    zig= sign=dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002;;
  *) echo "no tools for $(uname -m)" >&2; exit 1;;
esac
if [ ! -x ziglang/zig ]; then
  # (pip checks what it gets against the index; the sum is checked again where it is known)
  python3 -m pip download -q --no-deps --only-binary :all: -d . ziglang==0.17.1
  [ -z "$zig" ] || echo "$zig  ziglang-0.17.1-py3-none-$wheel.whl" | sha256sum -c - >/dev/null
  python3 -m zipfile -e ziglang-0.17.1-*.whl . && rm ziglang-0.17.1-*.whl && chmod +x ziglang/zig
fi
if [ ! -x rcodesign ]; then
  n=apple-codesign-0.29.0-$cpu-unknown-linux-musl
  curl -fsSLo sign.tar.gz "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/$n.tar.gz"
  echo "$sign  sign.tar.gz" | sha256sum -c - >/dev/null
  tar -xzf sign.tar.gz "$n/rcodesign" && mv "$n/rcodesign" . && rm -r "$n" sign.tar.gz
fi
if [ ! -x bin/dmg ] || [ ! -x bin/hfsplus ]; then
  rm -rf dmg && git clone -q https://github.com/mozilla/libdmg-hfsplus dmg
  git -C dmg checkout -q e18579b391950589b9ed16ee630c54ce4319bb29
  cmake -S dmg -B dmg/build -DCMAKE_BUILD_TYPE=Release >dmg.log 2>&1 && make -C dmg/build >>dmg.log 2>&1 || { tail dmg.log >&2; exit 1; }
  mkdir -p bin && cp dmg/build/hfs/hfsplus dmg/build/dmg/dmg bin/ && rm -rf dmg dmg.log
fi
echo "export ZIG=$PWD/ziglang/zig CODESIGN=$PWD/rcodesign DMG_TOOLS=$PWD/bin"
