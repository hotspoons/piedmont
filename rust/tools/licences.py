"""What others made that is in a packaged program, and the licences they gave it under: for macos/app.py, windows/app.py and linux/app.py."""

import collections
import json
import re
import subprocess
from pathlib import Path

RUST = Path(__file__).resolve().parents[1]
REPO = RUST.parent


def said(*a: str | Path, **k) -> str:
    return subprocess.run([str(x) for x in a], check=True, capture_output=True, text=True, **k).stdout


def own(maker: str) -> str:
    """the game's own licence, without its appendix on how others would use it"""
    return f"Piedmont, by {maker}, is under this licence.\n\n" + (REPO / "LICENSE").read_text().split("   APPENDIX: How to apply")[0].rstrip() + "\n"


def crates(target: str, features: list[str], program: str = "piedmont") -> list[dict]:
    """what is compiled into the program, by cargo's own account"""
    tree = said("cargo", "tree", "-p", program, *features, "--target", target, "-e", "normal", "--prefix", "none", "--format", "{p}", "--locked", cwd=RUST)
    named = {tuple(l.split()[:2]) for l in tree.splitlines() if l.strip()}
    all_ = json.loads(said("cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", target, cwd=RUST))["packages"]
    return sorted((p for p in all_ if (p["name"], f"v{p['version']}") in named and p["source"]), key=lambda p: (p["name"], p["version"]))


LICENCE = re.compile(r"(licen[cs]e|copying|notice|copyright|unlicense)", re.I)


def third(target: str, features: list[str], more: list[tuple[str, list[Path]]], maps: str, heard: str, program: str = "piedmont") -> str:
    """the licences of all that others made, each text once, with the names of what it is for; `maps`, `heard`: where theirs are"""
    texts: dict[str, list[str]] = collections.defaultdict(list)
    listed, bare = [], []

    def add(what: str, files: list[Path]) -> None:
        for f in files:
            texts["\n".join(l.rstrip() for l in f.read_text("utf-8", "replace").strip().splitlines())].append(what)

    for p in crates(target, features, program):
        at, what = Path(p["manifest_path"]).parent, f"{p['name']} {p['version']}"
        files = sorted(f for f in at.rglob("*") if f.is_file() and LICENCE.match(f.name) and f.suffix.lower() in ("", ".txt", ".md", ".apache", ".mit", ".zlib") and "test" not in str(f.relative_to(at)).lower())
        listed.append(f"  {what}  ({p['license'] or 'see its licence below'})")
        add(what, files)
        if not files:
            bare.append(f"  {what}: {p['license']}, {p['repository'] or 'crates.io'}")
    sysroot = Path(said("rustc", "--print", "sysroot", cwd=RUST).strip())
    add("Rust's standard library", [sysroot / "share/doc/rust/licenses" / f for f in ("Apache-2.0.txt", "MIT.txt", "LLVM-exception.txt", "Unicode-3.0.txt")])
    for what, files in more:
        add(what, files)
    add("Engine Simulator", [REPO / "node_modules/@apex/enginesim/wasm/LICENSE-engine-sim.txt"])
    add("the way traffic drives (slop-newyork)", [RUST / "crates/core/src/LICENSE-slop-newyork"])
    add("the way trees grow (ez-tree)", [RUST / "crates/view/src/trees/LICENSE-ez-tree"])
    add("the letters IBM Plex Sans", [RUST / "crates/view/fonts/LICENSE-IBM-Plex.txt"])
    add("the menu's icons, Phosphor", [RUST / "crates/view/fonts/LICENSE-Phosphor.txt"])
    add("the letters Overpass", [RUST / "crates/view/fonts/LICENSE-Overpass.txt"])
    # what the TypeScript games' modules were bundled from
    for n in sorted({n for f in (RUST / "dist" / "lib").rglob("*.js") for n in re.findall(r"node_modules/((?:@[\w.-]+/)?[\w.-]+)/", f.read_text())}):
        if not n.startswith("@apex/"):
            add(n, [f for f in (REPO / "node_modules" / n).iterdir() if LICENCE.match(f.name)])
            p = json.loads((REPO / "node_modules" / n / "package.json").read_text())
            source = p.get("repository") or p.get("homepage")
            # (bitECS is under the MPL, which wants it said where its source is)
            listed.append(f"  {n} {p['version']}  ({p.get('license')}), unchanged, in the TypeScript games' modules; its source: {source['url'] if isinstance(source, dict) else source}")
    rule = "\n\n" + "=" * 100 + "\n"
    out = "What others made and is in this program, and the licences they gave it under.\n" + f"The maps' data is in {maps}, and the sounds are in {heard}.\n\n" + "\n".join(listed)
    out += "\n\nThe packages of these came without a text of the licence, which is one of those below or its standard text:\n" + "\n".join(bare) if bare else ""
    out += "".join(f"{rule}{', '.join(dict.fromkeys(w))}\n\n{t}" for t, w in sorted(texts.items(), key=lambda x: x[1][0].lower()))
    return out + "\n"
