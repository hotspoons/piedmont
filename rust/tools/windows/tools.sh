#!/bin/sh
# The tools app.py needs besides Rust and node, into one directory, each of a fixed version and checked:
#   sh rust/tools/windows/tools.sh <dir>
# and then: export MINGW=<dir>/llvm-mingw NSIS=<dir>/nsis SEVENZIP=<dir>/7zz
# llvm-mingw is a compiler with the free headers and import libraries of Windows: nothing of Microsoft's SDK is needed.
# 7-Zip takes the installer apart again, to compare. makensis is built here from its source; what it puts into an installer is the release's own. That needs a C++
# compiler, make and python3.
set -eu
[ $# = 1 ] || { echo "where to?" >&2; exit 2; }
mkdir -p "$1" && cd "$1"
case "$(uname -m)" in
  aarch64|arm64) cpu=aarch64 seven=arm64 zip=edcc408aacce77da5223728f2eceb5e9f6dc713b8a9df934ad21e2a7f7560627
    mingw=8285046ceb5fb848bcdb8db2bdaef075725453b128ab339f8d4498140dd62eb5;;
  x86_64) cpu=x86_64 seven=x64 zip=2b539cf067b2ad48e1baa5093dbaa8818b73542d1222a0ffde9dc5f2922ea62e
    mingw=7f4e94c4c3a22644d55d161c15c3c0cb4aae2373a83af87e460bb8c0af7058be;;
  *) echo "no tools for $(uname -m)" >&2; exit 1;;
esac
# get <address> <sum> <file>: a file that is not the one that was looked at when this was written is not used
get() {
  curl -fsSL --retry 3 -o "$3" "$1"
  echo "$2  $3" | sha256sum -c - >/dev/null || { rm -f "$3"; echo "$1 is not what it was" >&2; exit 1; }
}
if [ ! -x llvm-mingw/bin/x86_64-w64-mingw32-clang ]; then
  rm -rf get-mingw && mkdir get-mingw
  n=llvm-mingw-20261215-ucrt-ubuntu-22.04-$cpu
  get "https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/$n.tar.xz" $mingw get-mingw/a.tar.xz
  tar -xJf get-mingw/a.tar.xz -C get-mingw
  rm -rf llvm-mingw && mv "get-mingw/$n" llvm-mingw && rm -r get-mingw
fi
if [ ! -x nsis/bin/makensis ]; then
  rm -rf get-nsis nsis && mkdir -p get-nsis/zip get-nsis/src get-nsis/zlib
  from="https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13"
  get "$from/nsis-3.13.zip" ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8 get-nsis/a.zip
  get "$from/nsis-3.13-src.tar.bz2" a8ffe024602d46b6d766f9e1ce30c324ad2a24daeacd3efc2642d436a0c157ac get-nsis/a.tar.bz2
  get "https://files.pythonhosted.org/packages/py3/s/scons/scons-4.11.1-py3-none-any.whl" 454cef364348053422696e3d2ecb4fa593c96a624f955842eaaea64f95c8d11d get-nsis/scons-4.11.1-py3-none-any.whl
  get "https://github.com/madler/zlib/releases/download/v1.4/zlib-1.4.tar.gz" 02dd159783677a749c04adbdd02b55b8a2bcc7e054f51b76b549199a916ad584 get-nsis/z.tar.gz
  tar -xzf get-nsis/z.tar.gz -C get-nsis/zlib
  z="$PWD/get-nsis/zlib/zlib-1.4"
  { (cd "$z" && ./configure --static) && make -C "$z" libz.a; } >nsis.log 2>&1 || { tail -20 nsis.log >&2; exit 1; }
  python3 -I -m zipfile -e get-nsis/a.zip get-nsis/zip
  tar -xjf get-nsis/a.tar.bz2 -C get-nsis/src
  # (-I: python takes no module from the directory it is in)
  python3 -I -c 'import sys; sys.path.insert(0, sys.argv.pop(1)); from SCons.Script.Main import main; main()' "$PWD/get-nsis/scons-4.11.1-py3-none-any.whl" \
    -C "$PWD/get-nsis/src/nsis-3.13-src" SKIPSTUBS=all SKIPPLUGINS=all SKIPUTILS=all SKIPMISC=all NSIS_CONFIG_CONST_DATA=no VERSION=3.13 \
    APPEND_CCFLAGS="-I$z" APPEND_LINKFLAGS="-L$z" \
    PREFIX="$PWD/get-nsis/out" install-compiler >nsis.log 2>&1 || { tail -20 nsis.log >&2; exit 1; }
  mv get-nsis/zip/nsis-3.13 nsis && mkdir -p nsis/bin
  cp "$(find get-nsis/out -name makensis -type f | head -1)" nsis/bin/makensis
  rm -r get-nsis nsis.log
fi
if [ ! -x 7zz ]; then
  rm -rf get-7z && mkdir get-7z
  get "https://github.com/ip7z/7zip/releases/download/26.06/7z2606-linux-$seven.tar.xz" $zip get-7z/a.tar.xz
  tar -xJf get-7z/a.tar.xz -C get-7z && mv get-7z/7zz . && rm -r get-7z
fi
echo "export MINGW=$PWD/llvm-mingw NSIS=$PWD/nsis SEVENZIP=$PWD/7zz"
