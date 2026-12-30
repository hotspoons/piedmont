#!/bin/sh
# A software driver that can trace rays, beside the machine's own and without touching it: Mesa 25.0.7 out of Debian's packages, for 64-bit Arm.
# (25.2, which Ubuntu has, falls down when it builds a structure: docs/dev/ray-tracing.md)
#   . rust/tools/rays-driver.sh [folder]     unpacks it there once ($HOME/.cache/piedmont-lavapipe) and points this shell at it
# What is fetched is held to the sums below; nothing is installed, and nothing in it is run but by whoever loads the driver.
RD=${1:-$HOME/.cache/piedmont-lavapipe}
rays_driver() {
  [ "$(uname -m)" = aarch64 ] || { echo "rays-driver: the sums are those of 64-bit Arm" >&2; return 1; }
  mkdir -p "$RD/deb" "$RD/root" || return 1
  while read -r sum path; do
    f=$RD/deb/$(basename "$path")
    [ -s "$f" ] || curl -fsSL -m 300 -o "$f" "http://deb.debian.org/debian/pool/main/$path" || return 1
    echo "$sum  $f" | sha256sum -c --quiet || { rm -f "$f"; return 1; }
    dpkg-deb -x "$f" "$RD/root" || return 1
  done <<END
5ce2741e1e4558909f2701fdd74c7ee9c32f40f9fed493573c1e030fc2687286 m/mesa/mesa-vulkan-drivers_25.0.7-2~bpo12+1_arm64.deb
9eecca617a53fb80ce0de5c6f475817528b3284cd43eec3863126715dc850dd2 l/llvm-toolchain-15/libllvm15_15.0.6-4+b1_arm64.deb
115080b0aee2d75f316da4be24c8a5e88ed7c362c7b4a4cd13f3af9b9da130f2 z/z3/libz3-4_4.8.12-3.1_arm64.deb
4f5d892fd81110435e45ed0a5f1b12899d7ff989d51db283cbc043f5631646d8 i/icu/libicu72_72.1-3+deb12u1_arm64.deb
0bc00975e459387535a4bbabe98a398f0e77c9ab82474face18d01ae8ed0dae4 libx/libxml2/libxml2_2.9.14+dfsg-1.3~deb12u6_arm64.deb
6ca1e355586ebfcfe8122b4d317fcaad4a9a10ca455c6a9bbd36f55bf4be85d3 libe/libedit/libedit2_3.1-20221030-2_arm64.deb
END
  lib=$RD/root/usr/lib/aarch64-linux-gnu
  printf '{"ICD":{"api_version":"1.4.305","library_path":"%s"},"file_format_version":"1.0.0"}\n' "$lib/libvulkan_lvp.so" > "$RD/lvp.json"
  touch "$RD/ready"
}
if [ -e "$RD/ready" ] || rays_driver; then
  export VK_DRIVER_FILES="$RD/lvp.json"
  export LD_LIBRARY_PATH="$RD/root/usr/lib/aarch64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
else echo "rays-driver: it could not be made ready" >&2; false; fi
