"""What stands in for a Mac when the game is linked for one on Linux: a compiler, a linker, and a directory that looks like
an SDK to both. Nothing of Apple's is in it. zig brings its own list of what libSystem has; `stubs.txt` is ours, and names
the libraries and frameworks the game uses with the functions it takes from each. The linker writes down that they are
wanted from there, as it would with an SDK, and a Mac finds them when the program starts. A function that is not in the
list stops the link: find out where it lives, and add it.
"""

from __future__ import annotations

import os
import re
import shutil
import stat
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
OLDEST = "11.0"  # the first macOS for Apple silicon


def zig() -> str:
    """the zig that $ZIG names, or the one on the PATH, or the one of the Python package `ziglang`"""
    if z := os.environ.get("ZIG") or shutil.which("zig"):
        return str(Path(z).resolve())
    try:
        import ziglang  # type: ignore
    except ImportError:
        raise SystemExit("zig is needed: $ZIG, or on the PATH, or `pip install ziglang`") from None
    return str(Path(ziglang.__file__).parent / "zig")


def lld() -> str:
    """the linker that came with Rust"""
    root = subprocess.run(["rustc", "--print", "sysroot"], capture_output=True, text=True, check=True, cwd=HERE).stdout.strip()
    found = sorted(Path(root).glob("lib/rustlib/*/bin/gcc-ld/ld64.lld"))
    if not found:
        raise SystemExit(f"no ld64.lld in {root}")
    return str(found[0])


def tbd(where: str, symbols: list[str]) -> str:
    names = ", ".join(f"'{s}'" for s in symbols)
    return f"--- !tapi-tbd\ntbd-version:     4\ntargets:         [ arm64-macos ]\ninstall-name:    '{where}'\ncurrent-version: 1.0\nexports:\n  - targets:     [ arm64-macos ]\n    symbols:     [ {names} ]\n...\n"


def plain(text: str) -> str:
    """zig's list in words the linker knows: without the newest processor, and with arm64 wherever there is arm64e"""

    def one(m: re.Match) -> str:
        names = [n for n in re.split(r"[\s,]+", m[2].strip()) if ".x1" not in n]
        names += ["arm64-macos"] if "arm64e-macos" in names and "arm64-macos" not in names else []
        return f"{m[1]}[ {', '.join(names)} ]"

    return re.sub(r"(targets:\s*)\[([^\]]*)\]", one, text)


def stubs() -> dict[str, list[str]]:
    """`stubs.txt`: a library's place on a Mac at the start of a line, and what is taken from it on the indented ones"""
    out: dict[str, list[str]] = {}
    now: list[str] = []
    for line in (HERE / "stubs.txt").read_text().splitlines():
        line = line.split("#")[0].rstrip()
        if not line:
            continue
        if line[0].isspace():
            now += line.split()
        else:
            now = out.setdefault(line, [])
    return out


def sdk(to: Path, zig_lib: Path) -> None:
    shutil.rmtree(to, ignore_errors=True)
    lib = to / "usr" / "lib"
    lib.mkdir(parents=True)
    system = plain((zig_lib / "libc" / "darwin" / "libSystem.tbd").read_text())
    for name in ("libSystem", "libc", "libm"):  # a Mac has them all in one
        (lib / f"{name}.tbd").write_text(system)
    (to / "SDKSettings.json").write_text('{"Version":"14.0","MaximumDeploymentTarget":"14.99","CanonicalName":"macosx14.0","DefaultProperties":{}}')
    for where, symbols in stubs().items():
        name = Path(where).name
        if ".framework/" in where:
            d = to / where.split(".framework/")[0].lstrip("/")
            d = d.with_name(d.name + ".framework")
        else:
            d, name = lib, name.split(".")[0]
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{name}.tbd").write_text(tbd(where, symbols))


def script(at: Path, text: str) -> str:
    at.write_text("#!/bin/sh\n" + text)
    at.chmod(at.stat().st_mode | stat.S_IXUSR)
    return str(at)


def environment(work: Path) -> dict[str, str]:
    """what cargo needs to be told to build for aarch64-apple-darwin; the tools are made in `work`"""
    work.mkdir(parents=True, exist_ok=True)
    z, root = zig(), work / "sdk"
    lib = subprocess.run([z, "env"], capture_output=True, text=True, check=True).stdout
    zig_lib = next(Path(line.split('"')[-2]) for line in lib.splitlines() if "lib_dir" in line)
    sdk(root, zig_lib)
    # (the target is said to zig in its own words, and what others say of it is left out)
    keep = 'for a do shift; case "$skip$a" in x*) skip=; continue;; -arch|-target|-isysroot) skip=x; continue;; --target=*|-m*os*-version-min=*|-m*os-version-min=*) continue;; esac; set -- "$@" "$a"; done\n'
    cc = script(work / "cc", f'skip=\n{keep}exec "{z}" cc -target aarch64-macos.{OLDEST} "$@"\n')
    cxx = script(work / "c++", f'skip=\n{keep}exec "{z}" c++ -target aarch64-macos.{OLDEST} "$@"\n')
    ar = script(work / "ar", f'exec "{z}" ar "$@"\n')
    # (nobody asks for these two by name: winit takes what is in them for a part of ApplicationServices and of Carbon)
    more = "-framework ColorSync -framework CoreServices"
    # (rustc sees by its name that this is the linker itself and not a compiler that calls one)
    ld = script(work / "ld", f'exec "{lld()}" --error-limit=0 "$@" {more}\n')
    return {
        **os.environ,
        "SDKROOT": str(root),
        "MACOSX_DEPLOYMENT_TARGET": OLDEST,
        "CC_aarch64_apple_darwin": cc,
        "CXX_aarch64_apple_darwin": cxx,
        "AR_aarch64_apple_darwin": ar,
        "CARGO_TARGET_AARCH64_APPLE_DARWIN_LINKER": ld,
        "ZIG_GLOBAL_CACHE_DIR": str(work / "zig-cache"),
        "ZIG_LOCAL_CACHE_DIR": str(work / "zig-cache"),
    }


def raise_(why: str):
    raise SystemExit(why)


if __name__ == "__main__":
    import sys

    env = environment(Path(sys.argv[1]))
    raise SystemExit(subprocess.run(sys.argv[2:], env=env).returncode)
