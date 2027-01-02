"""Stops a package or a page that has something private in it: names and addresses of those who work on it, their machines, keys.
macos/app.py, windows/app.py, linux/app.py and build-web.sh go through it; `python3 -I rust/tools/private.py <folder>` looks at any other."""

import collections
import ipaddress
import os
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
# who makes it, in these words, here and on Windows: what a system shows as the publisher and in the "About" of the program
MAKER = "Richard Siomporas and patapsco.ai"


def said(*a: str | Path, **k) -> str:
    return subprocess.run([str(x) for x in a], check=True, capture_output=True, text=True, **k).stdout


def ours() -> set[str]:
    """the names, addresses and machines of those who work on this, out of the repository itself, in small letters"""
    out = set()
    git = ("git", "-c", f"safe.directory={REPO}")
    who = collections.Counter(said(*git, "log", "--format=%an%x09%ae", cwd=REPO).splitlines())
    for name, mail in (w.lower().split("\t") for w, n in who.items() if n >= 10):
        out |= {name, name.split()[-1], mail, mail.split("@")[-1]}
    for url in re.findall(r"\t(\S+) ", said(*git, "remote", "-v", cwd=REPO).lower()):
        host, _, path = re.sub(r"^\w+://([^@/]*@)?", "", url).partition("/")
        out |= {host, ".".join(host.split(".")[1:])} if host != "github.com" else {path.split("/")[0]}
    out |= {str(REPO).lower(), str(Path.home()).lower(), os.uname().nodename.lower()}
    # (a program commits as piedmont@localhost: the game's own name, and no machine. An address of that host is found by `inside`)
    return {w for w in out if len(w) > 4 and w not in ("github.com", "piedmont", "localhost")}


ADDRESS = re.compile(rb"https?://(?:[^\s/@\"'<>]*@)?([A-Za-z0-9.-]+)")
NUMBERS = re.compile(rb"(?<![\d.])(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(?:\.\d{1,3}){2,3}(?![\d.])")
KEYS = re.compile(rb"\b(?:[sp]k[-_][A-Za-z0-9_-]{16,}|gh[pousr]_\w{20,}|AKIA[0-9A-Z]{16}|ztp_\w+|xox[bap]-\w+|eyJhbGci[\w.-]+|AIza[\w-]{30,})|-----BEGIN [A-Z ]*PRIVATE KEY-----\s+[A-Za-z0-9+/]{20}")
MAIL = re.compile(rb"\b[A-Za-z0-9][\w.+-]*@[A-Za-z0-9-]+\.(?:[a-z]{2,6}\b)(?:\.[a-z]{2,6}\b)?")

# the author of the ciphers that ring brings; the text says whose they are
MAY = {b"appro@openssl.org"}


def inside(host: str) -> bool:
    try:
        return not ipaddress.ip_address(host).is_global
    except ValueError:
        return "." not in host.strip(".") or host.endswith((".internal", ".local", ".lan", ".home", ".corp", ".intranet", ".invalid"))


def program(f: Path) -> bool:
    return f.suffix in (".exe", ".wasm") or (f.name == "piedmont" and f.parent.name == "MacOS")


def search(d: Path) -> None:
    """Stops at what must not be handed out. The hosts that are named are printed, for somebody to look at."""
    wrong, hosts, names = [], collections.defaultdict(set), [w.encode() for w in ours()]
    rights = re.search(r"^Copyright .*", (REPO / "NOTICE").read_text(), re.M)[0].lower().encode()
    for f in sorted(p for p in d.rglob("*") if p.is_file()):
        at, b = str(f.relative_to(d)), f.read_bytes()
        texts = [b, b[::2] if not program(f) else b"\n".join(m[0].replace(b"\0", b"") for m in re.finditer(rb"(?:[\x20-\x7e]\0){5,}", b))]
        # (the maker's name is meant to be there, in those words; and NOTICE says whose the rights are)
        small = [t.lower().replace(MAKER.lower().encode(), b"") for t in texts]
        wrong += [f"{at}: {w.decode()}" for w in [*names, b"logo.dev"] if any(w in s for s in small) and not (f.name in ("NOTICE", "NOTICE.txt") and w in rights)]
        # (chance writes what looks like a name or a number into a picture)
        if f.suffix in (".ogg", ".ktx2", ".webp", ".jpg", ".png", ".pack"):
            continue
        for t in texts:
            for h in ADDRESS.findall(t):
                h = h.decode().lower().strip(".")
                # (a program's texts lie one behind the other without an end: "https://" and whatever is next)
                if not program(f) or "." in h or h == "localhost":
                    hosts[h].add(at)
            wrong += [f"{at}: {m[0][:40].decode('latin1')}" for m in KEYS.finditer(t)]
            wrong += [f"{at}: {m[0].decode()}" for m in NUMBERS.finditer(t) if m[0].count(b".") == 3 and f.suffix != ".json"]
            if f.name != "THIRD-PARTY.txt" and not f.name.startswith("LICENSE-"):
                wrong += [f"{at}: {m[0].decode()}" for m in MAIL.finditer(t) if m[0] not in MAY]
    wrong += [f"{sorted(at)[0]}: {h}" for h, at in hosts.items() if inside(h)]
    print("addresses named in the program and its files, none of them asked for by itself:")
    for h, at in sorted(hosts.items()):
        if {Path(a).name for a in at} != {"THIRD-PARTY.txt"}:
            print(f"  {h}  ({', '.join(sorted(at)[:3])})")
    if wrong := sorted(set(wrong)):
        raise SystemExit("this must not be handed out:\n  " + "\n  ".join(wrong[:60]))


if __name__ == "__main__":
    search(Path(sys.argv[1]))
