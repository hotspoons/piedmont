"""Piedmont.app for Apple silicon, made on Linux: built, bundled, signed, zipped, and put on a disk image.

    python3 rust/tools/macos/app.py                 # signed without a certificate ("ad hoc"), into rust/dist/macos
    python3 rust/tools/macos/app.py --sign          # with the certificate, and notarized if there is a key for that
    python3 rust/tools/macos/app.py --bundle        # everything but the build: the program is there already

It needs Rust with the target aarch64-apple-darwin, zig ($ZIG), node (the TypeScript games' modules), rcodesign ($CODESIGN) and, for the disk image, mkfs.hfsplus and the two tools of `tools.sh` ($DMG_TOOLS, or the PATH).

Maps go into the app, trimmed to what the engine reads (`tools/pack-map.py`): --map <a baked map's directory>, as often as there are maps, or none with --map "".

The build takes $PIEDMONT_DATA_URL, where maps are asked for when nobody says otherwise; without it there is the map in the
app, and what `--data` or its settings file name. $VERSION is the version (0.1.0), $APP_ID the name a Mac knows it by.

--sign reads what CI has set, each as the path of a file or as the contents:
    APPLE_DEVELOPER_ID_P12        the Developer ID certificate and its key, a .p12 in base64
    APPLE_DEVELOPER_ID_PASSWORD   its password
    APPLE_NOTARY_API_KEY          the App Store Connect key as rcodesign writes it (encode-app-store-connect-api-key); none: not notarized
They are written to files only this user can read, in a directory that is gone afterwards, and never printed. rcodesign takes every variable
that begins with RCODESIGN_ for a setting of its own, so those are kept from it.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import json
import math
import os
import plistlib
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import link  # noqa: E402

spec = importlib.util.spec_from_file_location("pack_map", Path(__file__).resolve().parents[1] / "pack-map.py")
pack_map = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pack_map)
spec = importlib.util.spec_from_file_location("licences", Path(__file__).resolve().parents[1] / "licences.py")
licences = importlib.util.module_from_spec(spec)
spec.loader.exec_module(licences)
spec = importlib.util.spec_from_file_location("private", Path(__file__).resolve().parents[1] / "private.py")
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

RUST = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
README = HERE / "README.txt"
# (a Mac knows an app by this, its settings and its permissions with it: choose it before the first release and keep it)
ID = os.environ.get("APP_ID", "game.piedmont.engine")
TARGET = "aarch64-apple-darwin"
MAKER = guard.MAKER
RIGHTS = f"Copyright 2026 {MAKER}. Apache License 2.0"
# V8 and wasmtime write machine code as they run, which the hardened runtime forbids to whoever does not ask
MAY = {"com.apple.security.cs.allow-jit": True, "com.apple.security.cs.allow-unsigned-executable-memory": True}


def run(*a: str | Path, **k) -> None:
    subprocess.run([str(x) for x in a], check=True, **k)


# ---- the picture on the icon: a road that goes over a hill, drawn by hand so that there is no other file


def dot(u: float, v: float) -> tuple[float, float, float]:
    """the colour at a place, 0 to 1 from the top left"""
    hill = 0.52 + 0.05 * math.sin(u * 5.0 + 0.6)
    if v < hill:
        k = v / hill
        r = math.hypot(u - 0.72, v - 0.27)
        if r < 0.075:
            return (1.0, 0.93, 0.72)
        return (0.30 + 0.45 * k, 0.52 + 0.28 * k, 0.78 + 0.06 * k)
    k = (v - hill) / (1 - hill)
    mid, half = 0.5 + 0.10 * math.sin(k * 2.4) * (1 - k), 0.015 + 0.27 * k
    off = (u - mid) / half
    if abs(off) < 1:
        if abs(abs(off) - 0.06) < 0.028:
            return (0.93, 0.74, 0.20)
        if abs(off) > 0.86 and abs(off) < 0.91:
            return (0.90, 0.90, 0.87)
        return (0.23, 0.24, 0.26)
    return (0.24 + 0.10 * k, 0.40 + 0.08 * k, 0.17 + 0.04 * k)


def picture(n: int) -> bytes:
    """a PNG of n by n dots, with the round corners and the margin a Mac's icons have"""
    edge, turn, rows = 0.0977, 0.2237 * 0.8046, []
    for y in range(n):
        row = bytearray(b"\0")
        for x in range(n):
            u, v = (x + 0.5) / n, (y + 0.5) / n
            dx, dy = max(abs(u - 0.5) - (0.5 - edge - turn), 0), max(abs(v - 0.5) - (0.5 - edge - turn), 0)
            cover = min(max((turn - math.hypot(dx, dy)) * n + 0.5, 0), 1)
            c = dot((u - edge) / (1 - 2 * edge), (v - edge) / (1 - 2 * edge)) if cover else (0, 0, 0)
            row += bytes([*(round(min(max(q, 0), 1) * 255) for q in c), round(cover * 255)])
        rows.append(bytes(row))
    part = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))  # noqa: E731
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)) + part(b"IDAT", zlib.compress(b"".join(rows), 9)) + part(b"IEND", b"")


def icns() -> bytes:
    kinds = {b"icp4": 16, b"icp5": 32, b"icp6": 64, b"ic07": 128, b"ic08": 256, b"ic09": 512, b"ic10": 1024}
    body = b"".join(k + struct.pack(">I", 8 + len(p)) + p for k, p in ((k, picture(n)) for k, n in kinds.items()))
    return b"icns" + struct.pack(">I", 8 + len(body)) + body


# ---- the bundle


CREDITS = """The maps in this folder are made from public data.

Roads, buildings, water, names   (c) OpenStreetMap contributors, under the Open Database License 1.0:
                                 https://www.openstreetmap.org/copyright
                                 The maps' data (manifest.json) are available under the same licence.
Ground, tree heights             U.S. Geological Survey, 3D Elevation Program
Tree heights without lidar       Meta and World Resources Institute, global canopy height, CC BY 4.0
The year's green, the night sky  NASA: MODIS vegetation indices (MOD13Q1, LP DAAC), VIIRS night radiance (GIBS), and haze (POWER)
Aerial photographs               U.S. Department of Agriculture, National Agriculture Imagery Program
The ground round the map         Photographs: ESA WorldCover Sentinel-2 composite 2021 and WorldCover 2021, CC BY 4.0,
                                 https://esa-worldcover.org/ (contains modified Copernicus Sentinel data), and NAIP as above
                                 Heights: 3DEP as above, and Copernicus DEM GLO-90/GLO-30, produced using Copernicus
                                 WorldDEM (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018,
                                 provided under COPERNICUS by the European Union and ESA; all rights reserved
"""


# What goes into the program when nobody says otherwise, here and on Windows; the first is where a new player begins, in the page too.
# The engine has the names from the same file (crates/view/src/menu.rs, OURS).
MAPS = [slug for slug, _ in json.loads((RUST / "tools" / "maps.json").read_text())]


def sounds(to: Path) -> None:
    """the clips that are played. Those under old/ are only for the page where they are compared (listen.html): they stay out, and so do their credits"""
    shutil.copytree(RUST.parent / "apps/game/public/sounds", to, ignore=shutil.ignore_patterns("*.mp3", "old", "listen.*"))
    text = re.sub(r" The clips under `old/`.*", "", (to / "CREDITS.md").read_text())
    text = text.replace("recordings Rich Siomporas made, and he is glad to share them", "recordings by the maker of this program")
    (to / "CREDITS.md").write_text("\n".join(l for l in text.split("\n") if "pipelines/sounds/own/" not in l))


def bundle(exe: Path, app: Path, version: str, sites: list[Path]) -> None:
    shutil.rmtree(app, ignore_errors=True)
    inside = app / "Contents"
    (inside / "MacOS").mkdir(parents=True)
    (inside / "Resources").mkdir()
    shutil.copy(exe, inside / "MacOS" / "piedmont")
    (inside / "MacOS" / "piedmont").chmod(0o755)
    (inside / "Resources" / "Piedmont.icns").write_bytes(icns())
    # the TypeScript games and what they import (crates/app/src/options.rs looks for them here)
    for d in ("lib", "games"):
        shutil.copytree(RUST / "dist" / d, inside / "Resources" / "dist" / d)
    # what is heard: the clips (this program reads Ogg only) with their credits, and the engine simulator with its licence
    sounds(inside / "Resources" / "sounds")
    for f in ("enginesim.wasm", "LICENSE-engine-sim.txt"):
        shutil.copy(RUST.parent / "node_modules/@apex/enginesim/wasm" / f, inside / "Resources" / "sounds" / f)
    for site in sites:
        run(sys.executable, "-I", RUST / "tools" / "pack-map.py", site, inside / "Resources")
    if sites:
        (inside / "Resources" / "sites" / "CREDITS.txt").write_text(CREDITS)
    (inside / "Resources" / "LICENSE").write_text(licences.own(MAKER))
    shutil.copy(RUST.parent / "NOTICE", inside / "Resources" / "NOTICE")
    (inside / "Resources" / "THIRD-PARTY.txt").write_text(licences.third(TARGET, [], [], "sites/CREDITS.txt", "sounds/CREDITS.md"))
    shutil.copy(README, inside / "Resources" / README.name)
    plist = {
        "CFBundleName": "Piedmont", "CFBundleDisplayName": "Piedmont", "CFBundleIdentifier": ID, "CFBundleExecutable": "piedmont", "CFBundleIconFile": "Piedmont",
        "CFBundlePackageType": "APPL", "CFBundleInfoDictionaryVersion": "6.0", "CFBundleShortVersionString": version, "CFBundleVersion": version,
        "NSHumanReadableCopyright": RIGHTS,
        "LSMinimumSystemVersion": link.OLDEST, "LSApplicationCategoryType": "public.app-category.simulation-games", "NSHighResolutionCapable": True, "NSSupportsAutomaticGraphicsSwitching": False,
        # maps may be on somebody's own machine, without a certificate; nothing else is fetched
        "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
    }
    (inside / "Info.plist").write_bytes(plistlib.dumps(plist))
    pack_map.no_logos(app)


def zipped(app: Path, to: Path) -> None:
    """the app and how to open it, with each file's mode: a Mac starts only what may be started"""
    to.unlink(missing_ok=True)
    with zipfile.ZipFile(to, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.write(README, README.name)
        for p in sorted(app.rglob("*")):
            if p.is_file():
                i = zipfile.ZipInfo(str(p.relative_to(app.parent)), (2026, 1, 1, 0, 0, 0))
                i.external_attr, i.compress_type, i.create_system = (0o100000 | (p.stat().st_mode & 0o777)) << 16, zipfile.ZIP_DEFLATED, 3
                z.writestr(i, p.read_bytes())


# ---- what can be told of the program without a Mac


def examine(exe: Path) -> None:
    """It is for arm64 and for the macOS it says, wants nothing that is not part of macOS, and does not name whoever built it."""
    b = exe.read_bytes()
    magic, cpu, _, kind, count, _, flags, _ = struct.unpack_from("<8I", b)
    if (magic, cpu, kind) != (0xFEEDFACF, 0x0100000C, 2) or not flags & 0x200000:
        raise SystemExit("this is not a program for arm64 that can be put anywhere in memory")
    at, libs, oldest, names = 32, [], None, (0, 0, 0)
    for _ in range(count):
        cmd, size = struct.unpack_from("<2I", b, at)
        if cmd in (0xC, 0x80000018, 0x8000001F):  # a library: wanted, wanted if there, passed on
            libs.append(b[at + struct.unpack_from("<I", b, at + 8)[0] : at + size].split(b"\0")[0].decode())
        elif cmd == 2:
            names = struct.unpack_from("<3I", b, at + 8)
        elif cmd == 0x32:
            v = struct.unpack_from("<I", b, at + 12)[0]
            oldest = f"{v >> 16}.{v >> 8 & 255}"
        at += size
    if oldest != link.OLDEST:
        raise SystemExit(f"it is for macOS {oldest} and not {link.OLDEST}")
    if strange := [p for p in libs if not p.startswith(("/usr/lib/", "/System/Library/Frameworks/"))]:
        raise SystemExit(f"it wants {', '.join(strange)}, which no Mac has")
    # Each function that is wanted says from which library. One that is only looked for by its name could be missing on a Mac,
    # and one that is not in `stubs.txt` or in zig's list would not have been linked.
    wanted, (table, many, text) = {}, names
    for i in range(many):
        name, kind, _, desc, _ = struct.unpack_from("<IBBHQ", b, table + 16 * i)
        if kind & 0x0E == 0 and kind & 1:
            wanted.setdefault(desc >> 8, []).append(b[text + name : b.index(b"\0", text + name)].decode())
    if loose := [n for o, l in wanted.items() if not 1 <= o <= len(libs) for n in l]:
        raise SystemExit(f"nothing says where these are: {', '.join(loose)}")
    if hidden := sorted({n for l in wanted.values() for n in l if re.match("_CGS[A-Z]|_LM[A-Z]", n)}):
        raise SystemExit(f"Apple does not document {', '.join(hidden)}")
    if named := [w for w in {str(RUST.parent), str(Path.home())} if len(w) > 5 and w.encode() in b]:
        raise SystemExit(f"it names {', '.join(named)}")
    if os.environ.get("SHOW"):
        print(*(f"{libs[o - 1]}: {' '.join(l)}" for o, l in sorted(wanted.items())), sep="\n")
    print(f"arm64, macOS {oldest} or later, {len(libs)} libraries, all of them macOS's own, and {sum(map(len, wanted.values()))} functions, each from the library that has it")


# ---- the disk image


def tool(name: str) -> str | None:
    d = os.environ.get("DMG_TOOLS")
    return shutil.which(name, path=f"{d}{os.pathsep}{os.environ.get('PATH', '')}{os.pathsep}/usr/sbin:/sbin") if d else shutil.which(name, path=f"{os.environ.get('PATH', '')}:/usr/sbin:/sbin")


def image(app: Path, to: Path, signed: bool) -> bool:
    """An HFS+ volume with the app and a link to Applications in a window of its own (finder.py), packed as Macs pack them; then taken apart again and compared.
    `signed`: macOS knows who made it, and the window has no advice for when it does not. How to open it is in the app too."""
    mkfs, hfs, dmg = tool("mkfs.hfsplus"), tool("hfsplus"), tool("dmg")
    if not (mkfs and hfs and dmg):
        print("no disk image: it needs mkfs.hfsplus (hfsprogs), and hfsplus and dmg (rust/tools/macos/tools.sh)")
        return False
    sys.path[:0] = [str(HERE), str(Path(mkfs).parent.parent / "py"), str(Path(dmg).parent.parent / "py")]
    import finder

    name = "Piedmont"
    quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    to.unlink(missing_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        (t / "stage").mkdir()
        shutil.copytree(app, t / "stage" / app.name)
        (t / "stage" / finder.FOLDER).mkdir()
        shutil.copy(HERE / ("window-signed.tiff" if signed else "window.tiff"), t / "stage" / finder.FOLDER / finder.PICTURE)
        os.symlink("/Applications", t / "stage" / "Applications")
        size = sum(p.stat().st_size for p in app.rglob("*") if p.is_file())
        with open(t / "volume", "wb") as f:
            f.truncate(((size * 23 // 20 >> 20) + 9) << 20)
        run(mkfs, "-v", name, t / "volume", **quiet)
        run(hfs, "--symlinks", "clone_link", "--special-modes", "no", t / "volume", "addall", t / "stage", "/", **quiet)
        finder.store(t / "volume", name, t / "store")
        run(hfs, t / "volume", "add", t / "store", "/.DS_Store", **quiet)
        run(dmg, "--compression", "zlib", "--level", "9", "build", t / "volume", to, **quiet)
        run(dmg, "extract", to, t / "back", **quiet)
        run(hfs, t / "back", "extract", "/.DS_Store", t / "store back", **quiet)
        print(finder.check(t / "back", name, t / "store back"))
        if keep := os.environ.get("KEEP_STORE"):
            shutil.copy(t / "store back", keep)
        for p in sorted(app.rglob("*")):
            if p.is_file():
                run(hfs, t / "back", "extract", "/" + str(p.relative_to(app.parent)), t / "one", **quiet)
                if (t / "one").read_bytes() != p.read_bytes():
                    raise SystemExit(f"{p.name} did not come back out of the disk image as it went in")
                (t / "one").unlink()
    return True


# ---- the signature


def secret(name: str) -> str | None:
    v = os.environ.get(name)
    if v and "\n" not in v and len(v) < 4096 and os.path.isfile(v):
        return Path(v).read_text()
    return v or None


def private(at: Path, b: bytes) -> Path:
    with os.fdopen(os.open(at, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
        f.write(b)
    return at


class Signer:
    def __init__(self, tmp: Path, real: bool):
        self.tool = os.environ.get("CODESIGN") or shutil.which("rcodesign") or link.raise_("rcodesign is needed ($CODESIGN or on the PATH): rust/tools/macos/tools.sh")
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("RCODESIGN_", "APPLE_"))}
        self.real, self.how, self.key = real, [], None
        self.may = private(tmp / "entitlements.plist", plistlib.dumps(MAY))
        if not real:
            return
        cert, password = secret("APPLE_DEVELOPER_ID_P12"), secret("APPLE_DEVELOPER_ID_PASSWORD")
        if not cert or not password:
            raise SystemExit("--sign needs APPLE_DEVELOPER_ID_P12 and APPLE_DEVELOPER_ID_PASSWORD")
        try:
            raw = base64.b64decode("".join(cert.split()), validate=True)
        except ValueError:
            raise SystemExit("APPLE_DEVELOPER_ID_P12 is not base64") from None
        self.how = ["--p12-file", private(tmp / "id.p12", raw), "--p12-password-file", private(tmp / "id.txt", password.rstrip("\n").encode()), "--for-notarization"]
        if key := secret("APPLE_NOTARY_API_KEY"):
            self.key = private(tmp / "notary.json", key.encode())
        else:
            print("no APPLE_NOTARY_API_KEY: signed and not notarized, and a Mac will warn of it")

    def sign(self, what: Path, *more: str | Path) -> None:
        run(self.tool, "sign", *self.how, *more, what, env=self.env)

    def notarize(self, what: Path) -> None:
        if self.key:
            run(self.tool, "notary-submit", "--api-key-file", self.key, "--staple", "--max-wait-seconds", "1800", what, env=self.env)

    def app(self, app: Path) -> None:
        self.sign(app, "--code-signature-flags", "runtime", "--entitlements-xml-file", self.may)
        said = subprocess.run([self.tool, "print-signature-info", app / "Contents" / "MacOS" / "piedmont"], capture_output=True, text=True, check=True, env=self.env).stdout
        wrong = [w for w, ok in {"it has no hardened runtime": "RUNTIME" in said, "it is signed under another name": f"identifier: {ID}" in said, "it may not make code as it runs": "allow-jit" in said, "the certificate was not used": not self.real or "cms: null" not in said}.items() if not ok]
        if wrong:
            raise SystemExit(f"the signature: {'; '.join(wrong)}")
        self.notarize(app)


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--sign", action="store_true", help="with the certificate in the environment")
    a.add_argument("--bundle", action="store_true", help="do not build")
    a.add_argument("--map", action="append", help="a map that goes into the app (those of tools/maps.json, in data/sites)")
    a.add_argument("--profile", default="release")
    a.add_argument("--jobs", default="16")
    a.add_argument("--work", type=Path, default=RUST / "target" / "macos")
    a.add_argument("--out", type=Path, default=RUST / "dist" / "macos")
    o = a.parse_args()
    if not o.bundle:
        run("node", RUST / "tools" / "build-script.mjs", cwd=RUST)
        env = link.environment(o.work)
        # (what a panic says must not name the directories of whoever built it)
        home = Path(env.get("CARGO_HOME") or Path.home() / ".cargo")
        rustup = subprocess.run(["rustc", "--print", "sysroot"], capture_output=True, text=True, check=True, cwd=RUST).stdout.strip()
        env["RUSTFLAGS"] = f"-C strip=symbols --remap-path-prefix={RUST}=piedmont --remap-path-prefix={home}=cargo --remap-path-prefix={rustup}=rust"
        env["PIEDMONT_PACKED"] = "1"
        env["PIEDMONT_VERSION"] = os.environ.get("VERSION", "0.1.0")
        run("cargo", "build", "--profile", o.profile, "-p", "piedmont", "--target", TARGET, "-j", o.jobs, cwd=RUST, env=env)
    target = Path(os.environ.get("CARGO_TARGET_DIR") or RUST / "target")
    o.out.mkdir(parents=True, exist_ok=True)
    app, name = o.out / "Piedmont.app", "Piedmont-macos-arm64"
    examine(target / TARGET / o.profile / "piedmont")
    bundle(target / TARGET / o.profile / "piedmont", app, os.environ.get("VERSION", "0.1.0"), [Path(m) for m in (o.map or [RUST.parent / "data" / "sites" / n for n in MAPS]) if m])
    guard.search(app)
    with tempfile.TemporaryDirectory() as tmp:
        s = Signer(Path(tmp), o.sign)
        s.app(app)
        zipped(app, o.out / f"{name}.zip")
        if image(app, o.out / f"{name}.dmg", o.sign):
            s.sign(o.out / f"{name}.dmg")
            s.notarize(o.out / f"{name}.dmg")
    made = [f for f in (o.out / f"{name}.zip", o.out / f"{name}.dmg") if f.exists()]
    (o.out / "SHA256SUMS").write_text("".join(f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.name}\n" for f in made))
    for f in [app / "Contents" / "MacOS" / "piedmont", *made]:
        print(f"{f.stat().st_size / 1e6:7.1f} MB  {f}")


if __name__ == "__main__":
    main()
