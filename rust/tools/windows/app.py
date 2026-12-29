"""Piedmont for Windows on x86-64, made on Linux: built, checked, and put into one installer.

    python3 rust/tools/windows/app.py               # into rust/dist/windows: Piedmont-<version>-setup.exe, and what is in it
    python3 rust/tools/windows/app.py --bundle      # everything but the build: the program is there already
    python3 rust/tools/windows/app.py --map a --map b   # with these baked maps in it (their directories); --map "" for none

It needs Rust with the target x86_64-pc-windows-gnullvm, node (the TypeScript games' modules), libclang, and the tools of
`tools.sh`: $MINGW, $NSIS and $SEVENZIP. Nothing of Microsoft's SDK is used. $VERSION is the version (0.1.0).

The maps are trimmed to what the engine reads (`tools/pack-map.py`). The build is given no address where maps are: it
plays from what the installer puts down, and asks nobody for anything.

It stops when something is wrong with what it made: a library or function that Windows does not have, an address of a private machine,
something that looks like a key, a name out of this repository's history, or a file that does not come out of the installer as it went in.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import importlib.util
import ipaddress
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
RUST = HERE.parents[1]
REPO = RUST.parent
TARGET = "x86_64-pc-windows-gnullvm"
FEATURES = ["--no-default-features", "--features", "quickjs"]  # (there is no V8 for this target)
# NSIS keeps its data in one file that must stay under 2 GB
MOST = 2_000_000_000
# what Windows 10 and 11 have; "api-ms-win-" are names for parts of these
LIBRARIES = """advapi32 avrt bcrypt bcryptprimitives combase crypt32 d3d12 d3dcompiler_47 dcomp dwmapi dxgi gdi32 imm32 kernel32 ntdll ole32 oleaut32 opengl32
propsys psapi rpcrt4 secur32 setupapi shcore shell32 shlwapi ucrtbase user32 userenv uxtheme version winmm ws2_32 xinput1_4""".split()


def load(name: str, at: Path):
    spec = importlib.util.spec_from_file_location(name, at)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


mac = load("macos_app", RUST / "tools" / "macos" / "app.py")  # the icon's picture, the maps and their credits
run, MAPS, MAKER, RIGHTS = mac.run, mac.MAPS, mac.MAKER, mac.RIGHTS


def said(*a: str | Path, **k) -> str:
    return subprocess.run([str(x) for x in a], check=True, capture_output=True, text=True, **k).stdout


def tool(variable: str, *inside: str) -> Path:
    d = os.environ.get(variable) or sys.exit(f"${variable} is needed: rust/tools/windows/tools.sh")
    at = Path(d, *inside).absolute()  # (a tool goes by the name it is called by)
    return at if at.exists() else sys.exit(f"there is no {at}: rust/tools/windows/tools.sh")


# ---- the build


def environment() -> dict[str, str]:
    m = tool("MINGW")
    t, clang = TARGET.replace("-", "_"), m / "bin" / "x86_64-w64-mingw32-clang"
    home = Path(os.environ.get("CARGO_HOME") or Path.home() / ".cargo")
    rustup = said("rustc", "--print", "sysroot", cwd=RUST).strip()
    hide = {RUST: "piedmont", home: "cargo", Path(rustup): "rust", m: "mingw"}
    files = " ".join(f"-ffile-prefix-map={a}={b}" for a, b in hide.items())
    e = {k: v for k, v in os.environ.items() if k not in ("PIEDMONT_DATA_URL", "RUSTFLAGS")}
    return e | {
        f"CARGO_TARGET_{t.upper()}_LINKER": str(clang),
        # (+crt-static: libunwind goes into the program; Windows has none)
        "CARGO_ENCODED_RUSTFLAGS": "\x1f".join(["-Ctarget-feature=+crt-static", "-Cstrip=symbols", *(f"--remap-path-prefix={a}={b}" for a, b in hide.items())]),
        f"CC_{t}": str(clang), f"CXX_{t}": f"{clang}++", f"AR_{t}": str(m / "bin" / "llvm-ar"), f"CFLAGS_{t}": files, f"CXXFLAGS_{t}": files,
        f"BINDGEN_EXTRA_CLANG_ARGS_{t}": f"--target=x86_64-w64-mingw32 --sysroot={m / 'x86_64-w64-mingw32'}",
        "PIEDMONT_PACKED": "1", "PIEDMONT_VERSION": version(),
    }


def version() -> str:
    v = os.environ.get("VERSION", "0.1.0")
    return v if re.fullmatch(r"\d{1,4}\.\d{1,4}\.\d{1,4}", v) else sys.exit(f"$VERSION is three numbers, not {v}")


def picture(n: int) -> bytes:
    """the Mac's icon without the margin it has there: rows of blue, green, red and cover from below, as an .ico has them, or a PNG"""
    turn, rows = 0.18, []
    for y in range(n):
        row = []
        for x in range(n):
            u, v = (x + 0.5) / n, (y + 0.5) / n
            dx, dy = max(abs(u - 0.5) - (0.5 - turn), 0), max(abs(v - 0.5) - (0.5 - turn), 0)
            cover = min(max((turn - math.hypot(dx, dy)) * n + 0.5, 0), 1)
            row.append([*(round(min(max(q, 0), 1) * 255) for q in mac.dot(u, v)), round(cover * 255)])
        rows.append(row)
    if n >= 256:
        part = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))  # noqa: E731
        return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)) + part(b"IDAT", zlib.compress(b"".join(b"\0" + bytes(c for p in r for c in p) for r in rows), 9)) + part(b"IEND", b"")
    dots = b"".join(bytes([b, g, r, a]) for row in reversed(rows) for r, g, b, a in row)
    return struct.pack("<IiiHHIIiiII", 40, n, n * 2, 1, 32, 0, 0, 0, 0, 0, 0) + dots + bytes((n + 31) // 32 * 4 * n)


def ico() -> bytes:
    sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
    all_, at, head = [picture(n) for n in sizes], 6 + 16 * len(sizes), struct.pack("<HHH", 0, 1, len(sizes))
    for n, p in zip(sizes, all_):
        head += struct.pack("<BBBBHHII", n & 255, n & 255, 0, 0, 1, 32, len(p), at)
        at += len(p)
    return head + b"".join(all_)


def side() -> bytes:
    """the same road beside the installer's first and last words: a .bmp, twice as large as it is shown"""
    w, h = 328, 628
    dots = bytearray()
    for y in reversed(range(h)):
        for x in range(w):
            r, g, b = mac.dot(0.5 + ((x + 0.5) / w - 0.5) * 0.55, (y + 0.5) / h)
            dots += bytes(round(min(max(q, 0), 1) * 255) for q in (b, g, r))
        dots += bytes(-w * 3 % 4)
    return b"BM" + struct.pack("<IHHIIiiHHIIiiII", 54 + len(dots), 0, 0, 54, 40, w, h, 1, 24, 0, len(dots), 0, 0, 0, 0) + dots


def resources(work: Path) -> Path:
    """the icon, the version and the manifest, as something the linker takes"""
    (work / "piedmont.ico").write_bytes(ico())
    (work / "side.bmp").write_bytes(side())
    shutil.copy(HERE / "piedmont.manifest", work / "piedmont.manifest")
    v = version()
    (work / "piedmont.rc").write_text(f"""1 ICON "piedmont.ico"
1 24 "piedmont.manifest"
1 VERSIONINFO
FILEVERSION {v.replace('.', ',')},0
PRODUCTVERSION {v.replace('.', ',')},0
FILEOS 0x40004
FILETYPE 1
BEGIN
  BLOCK "StringFileInfo" BEGIN BLOCK "040904b0" BEGIN
    VALUE "FileDescription", "Piedmont"
    VALUE "ProductName", "Piedmont"
    VALUE "FileVersion", "{v}"
    VALUE "ProductVersion", "{v}"
    VALUE "OriginalFilename", "Piedmont.exe"
    VALUE "CompanyName", "{MAKER}"
    VALUE "LegalCopyright", "{RIGHTS}"
  END END
  BLOCK "VarFileInfo" BEGIN VALUE "Translation", 0x409, 1200 END
END
""")
    run(tool("MINGW", "bin", "x86_64-w64-mingw32-windres"), "piedmont.rc", "-O", "coff", "-o", "piedmont.res.o", cwd=work)
    return work / "piedmont.res.o"


def build(o: argparse.Namespace) -> None:
    run("node", RUST / "tools" / "build-script.mjs", cwd=RUST)
    # (cargo does not see that the resource changed)
    main = target() / TARGET / o.profile / "piedmont.exe"
    main.unlink(missing_ok=True)
    run("cargo", "rustc", "--profile", o.profile, "-p", "piedmont", "--bin", "piedmont", *FEATURES, "--target", TARGET, "-j", o.jobs, "--",
        f"-Clink-arg={resources(o.work)}", "-Clink-arg=-Wl,--no-insert-timestamp", cwd=RUST, env=environment())


def target() -> Path:
    return Path(os.environ.get("CARGO_TARGET_DIR") or RUST / "target")


# ---- what can be told of the program without Windows


def examine(exe: Path) -> None:
    b = exe.read_bytes()
    pe = struct.unpack_from("<I", b, 0x3C)[0]
    cpu, opt = struct.unpack_from("<H", b, pe + 4)[0], pe + 24
    system, may = struct.unpack_from("<HH", b, opt + 68)
    if b[pe : pe + 4] != b"PE\0\0" or cpu != 0x8664 or system != 2:
        raise SystemExit("this is not a program with a window for x86-64")
    if may & 0x160 != 0x160:  # high entropy, anywhere, no code in data
        raise SystemExit("it cannot be put anywhere in memory, or its data can be run")
    m = tool("MINGW")
    wanted: dict[str, set[str]] = collections.defaultdict(set)
    dll = ""
    for line in said(m / "bin" / "llvm-readobj", "--coff-imports", exe).splitlines():
        line = line.strip()
        if line.startswith("Name: "):
            dll = line[6:].lower().removesuffix(".dll")
        elif line.startswith("Symbol: "):
            wanted[dll].add(line[8:].rsplit(" (", 1)[0])
    if strange := [d for d in wanted if d not in LIBRARIES and not d.startswith("api-ms-win-")]:
        raise SystemExit(f"it wants {', '.join(strange)}, which a plain Windows has not")
    # each function is in the library's list that came with the compiler
    lost = []
    for d, names in sorted(wanted.items()):
        lib = m / "x86_64-w64-mingw32" / "lib" / f"lib{d}.a"
        if not lib.exists():
            # (the names "api-ms-win-" have been the same since the first Windows 10)
            if not d.startswith("api-ms-win-"):
                print(f"  not looked up, as there is no list of {d}: {' '.join(sorted(names))}")
            continue
        has = set(re.findall(r"^\S* ?[A-Za-z] (?:__imp_)?(\S+)$", subprocess.run([m / "bin" / "llvm-nm", lib], capture_output=True, text=True).stdout, re.M))
        lost += [f"{d}: {n}" for n in sorted(names) if n and n not in has]
    if lost:
        raise SystemExit("nothing says that Windows has these: " + ", ".join(lost))
    if os.environ.get("SHOW"):
        print(*(f"{d}: {' '.join(sorted(n))}" for d, n in sorted(wanted.items())), sep="\n")
    print(f"x86-64, {len(wanted)} libraries, all of them Windows's own, and {sum(map(len, wanted.values()))} functions")


# ---- the folder that is installed


def crates() -> list[dict]:
    """what is compiled into the program, by cargo's own account"""
    tree = said("cargo", "tree", "-p", "piedmont", *FEATURES, "--target", TARGET, "-e", "normal", "--prefix", "none", "--format", "{p}", "--locked", cwd=RUST)
    named = {tuple(l.split()[:2]) for l in tree.splitlines() if l.strip()}
    all_ = json.loads(said("cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", TARGET, cwd=RUST))["packages"]
    return sorted((p for p in all_ if (p["name"], f"v{p['version']}") in named and p["source"]), key=lambda p: (p["name"], p["version"]))


LICENCE = re.compile(r"(licen[cs]e|copying|notice|copyright|unlicense)", re.I)


def third(to: Path) -> None:
    """the licences of all that others made, each text once, with the names of what it is for"""
    texts: dict[str, list[str]] = collections.defaultdict(list)
    listed, bare = [], []

    def add(what: str, files: list[Path]) -> None:
        for f in files:
            texts["\n".join(l.rstrip() for l in f.read_text("utf-8", "replace").strip().splitlines())].append(what)

    for p in crates():
        at, what = Path(p["manifest_path"]).parent, f"{p['name']} {p['version']}"
        files = sorted(f for f in at.rglob("*") if f.is_file() and LICENCE.match(f.name) and f.suffix.lower() in ("", ".txt", ".md", ".apache", ".mit", ".zlib") and "test" not in str(f.relative_to(at)).lower())
        listed.append(f"  {what}  ({p['license'] or 'see its licence below'})")
        add(what, files)
        if not files:
            bare.append(f"  {what}: {p['license']}, {p['repository'] or 'crates.io'}")
    sysroot, m = Path(said("rustc", "--print", "sysroot", cwd=RUST).strip()), tool("MINGW")
    add("Rust's standard library", [sysroot / "share/doc/rust/licenses" / f for f in ("Apache-2.0.txt", "MIT.txt", "LLVM-exception.txt", "Unicode-3.0.txt")])
    add("LLVM's compiler-rt and libunwind, by llvm-mingw", [m / "LICENSE.TXT"])
    add("mingw-w64's start-up code", [m / "x86_64-w64-mingw32/share/mingw32" / f for f in ("COPYING.MinGW-w64-runtime.txt",)])
    add("the installer (NSIS)", [tool("NSIS", "COPYING")])
    add("Engine Simulator", [REPO / "node_modules/@apex/enginesim/wasm/LICENSE-engine-sim.txt"])
    add("the way traffic drives (slop-newyork)", [RUST / "crates/core/src/LICENSE-slop-newyork"])
    # what the TypeScript games' modules were bundled from
    for n in sorted({n for f in (RUST / "dist" / "lib").rglob("*.js") for n in re.findall(r"node_modules/((?:@[\w.-]+/)?[\w.-]+)/", f.read_text())}):
        if not n.startswith("@apex/"):
            add(n, [f for f in (REPO / "node_modules" / n).iterdir() if LICENCE.match(f.name)])
            p = json.loads((REPO / "node_modules" / n / "package.json").read_text())
            source = p.get("repository") or p.get("homepage")
            # (bitECS is under the MPL, which wants it said where its source is)
            listed.append(f"  {n} {p['version']}  ({p.get('license')}), unchanged, in the TypeScript games' modules; its source: {source['url'] if isinstance(source, dict) else source}")
    rule = "\n\n" + "=" * 100 + "\n"
    out = "What others made and is in this program, and the licences they gave it under.\nThe maps' data is in sites\\CREDITS.txt, and the sounds are in sounds\\CREDITS.md.\n\n" + "\n".join(listed)
    out += "\n\nThe packages of these came without a text of the licence, which is one of those below or its standard text:\n" + "\n".join(bare) if bare else ""
    out += "".join(f"{rule}{', '.join(dict.fromkeys(w))}\n\n{t}" for t, w in sorted(texts.items(), key=lambda x: x[1][0].lower()))
    crlf(to, out + "\n")


def crlf(to: Path, text: str) -> None:
    to.write_text(text.replace("\r\n", "\n"), encoding="utf-8", newline="\r\n")


def bundle(exe: Path, to: Path, sites: list[Path]) -> None:
    shutil.rmtree(to, ignore_errors=True)
    to.mkdir(parents=True)
    shutil.copy(exe, to / "Piedmont.exe")
    # (crates/app/src/options.rs looks for these beside the program)
    for d in ("lib", "games"):
        shutil.copytree(RUST / "dist" / d, to / "dist" / d)
    mac.sounds(to / "sounds")
    crlf(to / "sounds" / "CREDITS.md", (to / "sounds" / "CREDITS.md").read_text())
    for f in ("enginesim.wasm", "LICENSE-engine-sim.txt"):
        shutil.copy(REPO / "node_modules/@apex/enginesim/wasm" / f, to / "sounds" / f)
    for s in sites:
        run(sys.executable, "-I", RUST / "tools" / "pack-map.py", s, to)
    if sites:
        crlf(to / "sites" / "CREDITS.txt", mac.CREDITS.replace("The map in this folder is", "The maps in this folder are"))
    (to / "licenses").mkdir()
    crlf(to / "licenses" / "LICENSE.txt", f"Piedmont, by {MAKER}, is under this licence.\n\n" + (REPO / "LICENSE").read_text().split("   APPENDIX: How to apply")[0].rstrip() + "\n")
    crlf(to / "licenses" / "NOTICE.txt", (REPO / "NOTICE").read_text())
    third(to / "licenses" / "THIRD-PARTY.txt")
    crlf(to / "README.txt", (HERE / "README.txt").read_text())
    for f in to.rglob("*"):
        f.chmod(0o755 if f.is_dir() or f.suffix == ".exe" else 0o644)
    mac.pack_map.no_logos(to)


# ---- what must not be in it


def ours() -> set[str]:
    """the names, addresses and machines of those who work on this, out of the repository itself, in small letters"""
    out = set()
    who = collections.Counter(said("git", "log", "--format=%an%x09%ae", cwd=REPO).splitlines())
    for name, mail in (w.lower().split("\t") for w, n in who.items() if n >= 10):
        out |= {name, name.split()[-1], mail, mail.split("@")[-1]}
    for url in re.findall(r"\t(\S+) ", said("git", "remote", "-v", cwd=REPO).lower()):
        host, _, path = re.sub(r"^\w+://([^@/]*@)?", "", url).partition("/")
        out |= {host, ".".join(host.split(".")[1:])} if host != "github.com" else {path.split("/")[0]}
    out |= {str(REPO).lower(), str(Path.home()).lower(), os.uname().nodename.lower()}
    return {w for w in out if len(w) > 4 and w not in ("github.com",)}


ADDRESS = re.compile(rb"https?://(?:[^\s/@\"'<>]*@)?([A-Za-z0-9.-]+)")
NUMBERS = re.compile(rb"(?<![\d.])(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(?:\.\d{1,3}){2,3}(?![\d.])")
KEYS = re.compile(rb"\b(?:[sp]k[-_][A-Za-z0-9_-]{16,}|gh[pousr]_\w{20,}|AKIA[0-9A-Z]{16}|ztp_\w+|xox[bap]-\w+|eyJhbGci[\w.-]+|AIza[\w-]{30,})|-----BEGIN [A-Z ]*PRIVATE KEY-----\s+[A-Za-z0-9+/]{20}")
MAIL = re.compile(rb"\b[A-Za-z0-9][\w.+-]*@[A-Za-z0-9-]+\.(?:[a-z]{2,6}\b)(?:\.[a-z]{2,6}\b)?")

# the author of the ciphers that ring brings; the text says whose they are
MAY = {b"appro@openssl.org"}


def private(host: str) -> bool:
    try:
        return not ipaddress.ip_address(host).is_global
    except ValueError:
        return "." not in host.strip(".") or host.endswith((".internal", ".local", ".lan", ".home", ".corp", ".intranet", ".invalid"))


def search(d: Path) -> None:
    """Stops at what must not be handed out. The hosts that are named are printed, for somebody to look at."""
    wrong, hosts, names = [], collections.defaultdict(set), [w.encode() for w in ours()]
    rights = re.search(r"^Copyright .*", (REPO / "NOTICE").read_text(), re.M)[0].lower().encode()
    for f in sorted(p for p in d.rglob("*") if p.is_file()):
        at, b = str(f.relative_to(d)), f.read_bytes()
        texts = [b, b[::2] if f.suffix != ".exe" else b"\n".join(m[0].replace(b"\0", b"") for m in re.finditer(rb"(?:[\x20-\x7e]\0){5,}", b))]
        # (the maker's name is meant to be there, in those words; and NOTICE says whose the rights are)
        small = [t.lower().replace(MAKER.lower().encode(), b"") for t in texts]
        wrong += [f"{at}: {w.decode()}" for w in [*names, b"logo.dev"] if any(w in s for s in small) and not (f.name == "NOTICE.txt" and w in rights)]
        # (chance writes what looks like a name or a number into a picture)
        if f.suffix in (".ogg", ".ktx2", ".webp", ".jpg", ".png", ".pack"):
            continue
        for t in texts:
            for h in ADDRESS.findall(t):
                h = h.decode().lower().strip(".")
                # (a program's texts lie one behind the other without an end: "https://" and whatever is next)
                if f.suffix != ".exe" or "." in h or h == "localhost":
                    hosts[h].add(at)
            wrong += [f"{at}: {m[0][:40].decode('latin1')}" for m in KEYS.finditer(t)]
            wrong += [f"{at}: {m[0].decode()}" for m in NUMBERS.finditer(t) if m[0].count(b".") == 3 and f.suffix != ".json"]
            if at != "licenses\\THIRD-PARTY.txt".replace("\\", os.sep) and f.name != "LICENSE-engine-sim.txt":
                wrong += [f"{at}: {m[0].decode()}" for m in MAIL.finditer(t) if m[0] not in MAY]
    wrong += [f"{sorted(at)[0]}: {h}" for h, at in hosts.items() if private(h)]
    print("addresses named in the program and its files, none of them asked for by itself:")
    for h, at in sorted(hosts.items()):
        if at != {f"licenses{os.sep}THIRD-PARTY.txt"}:
            print(f"  {h}  ({', '.join(sorted(at)[:3])})")
    if wrong := sorted(set(wrong)):
        raise SystemExit("this must not be handed out:\n  " + "\n  ".join(wrong[:60]))


# ---- the installer


def installer(d: Path, out: Path, work: Path) -> None:
    """NSIS puts the folder into one program. What it is to take away again is listed file by file, so that nothing else ever goes."""
    files = sorted(p.relative_to(d) for p in d.rglob("*") if p.is_file())
    dirs = sorted({q for f in files for q in f.parents if str(q) != "."}, key=lambda q: (-len(q.parts), str(q)))
    win = lambda p: str(p).replace("/", "\\").replace("$", "$$")  # noqa: E731
    put, last = [], None
    for f in files:
        if f.parent != last:
            last = f.parent
            put.append('SetOutPath "$INSTDIR' + ("" if str(last) == "." else "\\" + win(last)) + '"')
        put.append(f'File "{str(d / f).replace("$", "$$")}"')
    (work / "put.nsh").write_text("\n".join(put) + "\n")
    (work / "take.nsh").write_text("".join(f'Delete "$INSTDIR\\{win(f)}"\n' for f in files) + "".join(f'RMDir "$INSTDIR\\{win(q)}"\n' for q in dirs))
    out.unlink(missing_ok=True)
    kb = sum((d / f).stat().st_size for f in files) // 1000
    nsis = tool("NSIS")
    e = os.environ | {"NSISDIR": str(nsis), "NSISCONFDIR": str(nsis)}
    run(nsis / "bin" / "makensis", "-V2", "-WX", f"-DVERSION={version()}", f"-DKB={kb}", f"-DMAKER={MAKER}", f"-DRIGHTS={RIGHTS}", f"-DOUT={out}", f"-DWORK={work}", HERE / "installer.nsi", env=e)
    if out.stat().st_size > MOST:
        raise SystemExit(f"{out.name} is {out.stat().st_size / 1e9:.2f} GB, and NSIS's own data must be under 2 GB: fewer maps, or a data file beside it")


def same(d: Path, exe: Path, work: Path) -> None:
    """takes the installer apart again and compares"""
    z = tool("SEVENZIP")
    with tempfile.TemporaryDirectory(dir=work) as t:
        run(z, "x", "-y", f"-o{t}", exe, stdout=subprocess.DEVNULL)
        for f in sorted(p for p in d.rglob("*") if p.is_file()):
            back = Path(t) / f.relative_to(d)
            if not back.exists() or hashlib.sha256(back.read_bytes()).digest() != hashlib.sha256(f.read_bytes()).digest():
                raise SystemExit(f"{f.relative_to(d)} did not come back out of the installer as it went in")
    print(f"{sum(1 for p in d.rglob('*') if p.is_file())} files came back out of the installer as they went in")


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--bundle", action="store_true", help="do not build")
    a.add_argument("--map", action="append", help=f"a map that goes in, as often as you like ({', '.join(MAPS)} of data/sites)")
    a.add_argument("--profile", default="release")
    a.add_argument("--jobs", default="8")
    a.add_argument("--work", type=Path, default=target() / "windows" / "work")
    a.add_argument("--out", type=Path, default=RUST / "dist" / "windows")
    o = a.parse_args()
    o.work, o.out = o.work.resolve(), o.out.resolve()
    o.work.mkdir(parents=True, exist_ok=True)
    o.out.mkdir(parents=True, exist_ok=True)
    sites = [Path(m).resolve() for m in (o.map if o.map is not None else [str(REPO / "data" / "sites" / m) for m in MAPS]) if m]
    for s in sites:
        if not (s / "web" / "manifest.json").exists():
            raise SystemExit(f"there is no baked map in {s}")
    if not o.bundle:
        build(o)
    elif not (o.work / "side.bmp").exists():
        resources(o.work)
    exe, d = target() / TARGET / o.profile / "piedmont.exe", o.out / "Piedmont"
    examine(exe)
    bundle(exe, d, sites)
    search(d)
    setup = o.out / f"Piedmont-{version()}-setup.exe"
    installer(d, setup, o.work)
    same(d, setup, o.work)
    sum_ = hashlib.sha256(setup.read_bytes()).hexdigest()
    (o.out / "SHA256SUMS").write_text(f"{sum_}  {setup.name}\n")
    print(f"{sum(p.stat().st_size for p in d.rglob('*') if p.is_file()) / 1e6:7.1f} MB  {d}\n{setup.stat().st_size / 1e6:7.1f} MB  {setup}\n{sum_}")


if __name__ == "__main__":
    main()
