"""Piedmont for Linux, made on Linux: built, checked, and put into one archive.

    python3 rust/tools/linux/app.py               # into rust/dist/linux: Piedmont-linux-<arch>.tar.gz, and the folder that is in it
    python3 rust/tools/linux/app.py --bundle      # everything but the build: the program is there already
    python3 rust/tools/linux/app.py --map a --map b   # with these baked maps in it (their directories); --map "" for none

It builds for the machine it runs on: aarch64 or x86-64. $VERSION is the version (0.1.0).

The maps are trimmed to what the engine reads (`tools/pack-map.py`). The build is given no address where maps are: it
plays from what the archive puts down, and asks nobody for anything.

It stops when something is wrong with what it made: a library that is not the system's own, a name of the builder's
directories, something that looks like a key, a name out of this repository's history, or a file that does not come
out of the archive as it went in.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
RUST = HERE.parents[1]
REPO = RUST.parent
ARCH = {"aarch64": "arm64", "arm64": "arm64", "x86_64": "x86-64"}.get(platform.machine())
# what a Linux with a window and Vulkan has; the program may also look for these by a versioned name
LIBRARIES = {
    "linux-vdso.so.1", "ld-linux-aarch64.so.1", "ld-linux-x86-64.so.2",
    "libc.so.6", "libm.so.6", "libdl.so.2", "libpthread.so.0", "librt.so.1", "libgcc_s.so.1", "libstdc++.so.6",
    "libvulkan.so.1", "libX11.so.6", "libX11-xcb.so.1", "libxcb.so.1", "libXau.so.6", "libXdmcp.so.6",
    "libxkbcommon.so.0", "libxkbcommon-x11.so.0", "libwayland-client.so.0", "libwayland-cursor.so.0", "libwayland-egl.so.1",
    "libXcursor.so.1", "libXi.so.6", "libXrandr.so.2", "libXinerama.so.1", "libXext.so.6", "libXfixes.so.3", "libXrender.so.1",
    "libasound.so.2", "libudev.so.1", "libdbus-1.so.3", "libbsd.so.0", "libmd.so.0",
}


def load(name: str, at: Path):
    spec = importlib.util.spec_from_file_location(name, at)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


mac = load("macos_app", RUST / "tools" / "macos" / "app.py")
licences = load("licences", RUST / "tools" / "licences.py")
private = load("private", RUST / "tools" / "private.py")
run, MAPS, MAKER = mac.run, mac.MAPS, mac.MAKER


def said(*a: str | Path, **k) -> str:
    return subprocess.run([str(x) for x in a], check=True, capture_output=True, text=True, **k).stdout


def target() -> Path:
    return Path(os.environ.get("CARGO_TARGET_DIR") or RUST / "target")


def version() -> str:
    v = os.environ.get("VERSION", "0.1.0")
    return v if v.replace(".", "").isdigit() and v.count(".") == 2 else sys.exit(f"$VERSION is three numbers, not {v}")


def build(o: argparse.Namespace) -> None:
    run("node", RUST / "tools" / "build-script.mjs", cwd=RUST)
    home = Path(os.environ.get("CARGO_HOME") or Path.home() / ".cargo")
    rustup = said("rustc", "--print", "sysroot", cwd=RUST).strip()
    env = {k: v for k, v in os.environ.items() if k not in ("PIEDMONT_DATA_URL", "RUSTFLAGS")}
    env["RUSTFLAGS"] = f"-C strip=symbols --remap-path-prefix={RUST}=piedmont --remap-path-prefix={home}=cargo --remap-path-prefix={rustup}=rust"
    # C in a crate (QuickJS) keeps the builder's directories unless the C compiler is told to hide them too
    hide = f"-ffile-prefix-map={RUST}=piedmont -ffile-prefix-map={home}=cargo -ffile-prefix-map={rustup}=rust"
    env["CFLAGS"] = f"{env.get('CFLAGS', '')} {hide}".strip()
    env["CXXFLAGS"] = f"{env.get('CXXFLAGS', '')} {hide}".strip()
    env["PIEDMONT_PACKED"] = "1"
    env["PIEDMONT_VERSION"] = version()
    run("cargo", "build", "--profile", o.profile, "-p", "piedmont", "-j", o.jobs, cwd=RUST, env=env)


def examine(exe: Path) -> None:
    """It is for this machine, wants nothing that a Linux with Vulkan has not, and does not name whoever built it."""
    if ARCH is None:
        raise SystemExit(f"this machine is {platform.machine()}, and the package is for aarch64 or x86-64")
    kind = said("file", "-b", exe).strip()
    want = "ARM aarch64" if ARCH == "arm64" else "x86-64"
    if "ELF" not in kind or want not in kind:
        raise SystemExit(f"this is not a program for {want}: {kind}")
    libs = []
    for line in said("ldd", exe).splitlines():
        name = line.strip().split(" ", 1)[0]
        if name and not name.startswith("linux-vdso"):
            libs.append(Path(name).name)
    strange = [n for n in libs if n not in LIBRARIES and not n.startswith(("ld-linux", "libc.so", "libm.so"))]
    if strange:
        raise SystemExit(f"it wants {', '.join(strange)}, which a plain Linux with Vulkan has not")
    b = exe.read_bytes()
    if named := [w for w in {str(RUST.parent), str(Path.home())} if len(w) > 5 and w.encode() in b]:
        raise SystemExit(f"it names {', '.join(named)}")
    print(f"{ARCH}, {len(libs)} libraries, all of them a Linux with Vulkan has")


def bundle(exe: Path, to: Path, sites: list[Path]) -> None:
    shutil.rmtree(to, ignore_errors=True)
    to.mkdir(parents=True)
    shutil.copy(exe, to / "piedmont")
    (to / "piedmont").chmod(0o755)
    for d in ("lib", "games"):
        shutil.copytree(RUST / "dist" / d, to / "dist" / d)
    mac.sounds(to / "sounds")
    for f in ("enginesim.wasm", "LICENSE-engine-sim.txt"):
        shutil.copy(REPO / "node_modules/@apex/enginesim/wasm" / f, to / "sounds" / f)
    for s in sites:
        run(sys.executable, "-I", RUST / "tools" / "pack-map.py", s, to)
    if sites:
        (to / "sites" / "CREDITS.txt").write_text(mac.CREDITS)
    (to / "licenses").mkdir()
    (to / "licenses" / "LICENSE.txt").write_text(licences.own(MAKER))
    (to / "licenses" / "NOTICE.txt").write_text((REPO / "NOTICE").read_text())
    host = f"{platform.machine()}-unknown-linux-gnu"
    (to / "licenses" / "THIRD-PARTY.txt").write_text(licences.third(host, [], [], "sites/CREDITS.txt", "sounds/CREDITS.md"))
    shutil.copy(HERE / "README.txt", to / "README.txt")
    for f in to.rglob("*"):
        f.chmod(0o755 if f.is_dir() or f.name == "piedmont" else 0o644)
    mac.pack_map.no_logos(to)


def archive(d: Path, out: Path) -> None:
    out.unlink(missing_ok=True)
    with tarfile.open(out, "w:gz") as t:
        t.add(d, arcname="Piedmont")
    with tempfile.TemporaryDirectory() as tmp:
        with tarfile.open(out, "r:gz") as t:
            t.extractall(tmp, filter="data")
        back = Path(tmp) / "Piedmont"
        for f in sorted(p for p in d.rglob("*") if p.is_file()):
            other = back / f.relative_to(d)
            if not other.exists() or hashlib.sha256(other.read_bytes()).digest() != hashlib.sha256(f.read_bytes()).digest():
                raise SystemExit(f"{f.relative_to(d)} did not come back out of the archive as it went in")
    print(f"{sum(1 for p in d.rglob('*') if p.is_file())} files came back out of the archive as they went in")


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--bundle", action="store_true", help="do not build")
    a.add_argument("--map", action="append", help=f"a map that goes in, as often as you like ({', '.join(MAPS)} of data/sites)")
    a.add_argument("--profile", default="release")
    a.add_argument("--jobs", default="8")
    a.add_argument("--out", type=Path, default=RUST / "dist" / "linux")
    o = a.parse_args()
    o.out = o.out.resolve()
    o.out.mkdir(parents=True, exist_ok=True)
    sites = [Path(m).resolve() for m in (o.map if o.map is not None else [str(REPO / "data" / "sites" / m) for m in MAPS]) if m]
    for s in sites:
        if not (s / "web" / "manifest.json").exists():
            raise SystemExit(f"there is no baked map in {s}")
    if not o.bundle:
        build(o)
    exe, d = target() / o.profile / "piedmont", o.out / "Piedmont"
    examine(exe)
    bundle(exe, d, sites)
    private.search(d)
    name = f"Piedmont-linux-{ARCH or platform.machine()}.tar.gz"
    packed = o.out / name
    archive(d, packed)
    sum_ = hashlib.sha256(packed.read_bytes()).hexdigest()
    (o.out / "SHA256SUMS").write_text(f"{sum_}  {packed.name}\n")
    print(f"{sum(p.stat().st_size for p in d.rglob('*') if p.is_file()) / 1e6:7.1f} MB  {d}\n{packed.stat().st_size / 1e6:7.1f} MB  {packed}\n{sum_}")


if __name__ == "__main__":
    main()
