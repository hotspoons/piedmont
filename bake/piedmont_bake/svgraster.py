"""A stranger's SVG as pixels: cleaned to plain shapes here, then drawn in a process of its own.

What survives `clean` is a short list of drawing elements that refer to nothing but themselves: no
script, no entities, no pictures, no links out, no fonts. An SVG with real text in it is refused,
because its letters would be missing. `resvg` (Rust, no scripting, no network) draws the rest, in a
child with a limit on its time and memory, since a small file can still ask for endless work.

Without the `resvg-py` package every SVG is refused and the other pictures of a site are used.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

MAX_BYTES = 1 << 20
MAX_NODES = 6000
WIDE, TALL = 1200, 600
SECONDS = 10
MEMORY = 2 << 30
SVG = "http://www.w3.org/2000/svg"
XLINK = "http://www.w3.org/1999/xlink"
_KEEP = {
    "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "defs", "clipPath", "mask",
    "linearGradient", "radialGradient", "stop", "symbol", "use", "style", "pattern", "switch", "a",
}
_REFUSE = {"image", "foreignObject", "text"}


def _local(tag) -> str:
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def _inside(css: str) -> bool:
    """Does this text refer only to things in its own file?"""
    return all(re.fullmatch(r"""\s*['"]?#[^'")]*['"]?\s*""", u) for u in re.findall(r"url\s*\(([^)]*)\)?", css, re.I)) and "\\" not in css


def _length(v: str | None) -> float | None:
    m = re.fullmatch(r"\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*(px|pt|mm|cm|in|em|rem)?\s*", v or "", re.I)
    return float(m.group(1)) or None if m else None


def clean(body: bytes) -> tuple[str, int] | None:
    """The drawing as safe SVG text and the width to draw it at, or None when it cannot be used."""
    if len(body) > MAX_BYTES:
        return None
    try:
        text = body.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = body.decode("utf-16")
        except UnicodeDecodeError:
            return None
    if re.search(r"<!ENTITY", text, re.I):
        return None
    text = re.sub(r"<!DOCTYPE[^>\[]*>", "", text, flags=re.I)
    if re.search(r"<!DOCTYPE", text, re.I):
        return None
    try:
        root = ET.fromstring(re.sub(r"^\s*<\?xml[^>]*\?>", "", text))
    except (ET.ParseError, ValueError, RecursionError):
        return None
    if _local(root.tag) != "svg":
        return None
    n = 0
    todo = [root]
    while todo:
        e = todo.pop()
        n += 1
        if n > MAX_NODES:
            return None
        for k, v in list(e.attrib.items()):
            name = _local(k)
            if name == "href":
                if not v.strip().startswith("#"):
                    if _local(e.tag) == "use":
                        return None
                    del e.attrib[k]
            elif name.lower().startswith("on") or not _inside(v):
                del e.attrib[k]
        for c in list(e):
            t = _local(c.tag)
            if t in _REFUSE:
                if t != "text" or "".join(c.itertext()).strip():
                    return None
                e.remove(c)
            elif t not in _KEEP:
                e.remove(c)
            else:
                todo.append(c)
        if _local(e.tag) == "style":
            css = e.text or ""
            if not _inside(css) or re.search(r"@import|@font-face", css, re.I):
                return None
        else:
            e.text = None
        e.tail = None
    box = [float(x) for x in re.findall(r"[-+]?\d*\.?\d+(?:e[-+]?\d+)?", root.get("viewBox") or "", re.I)]
    if len(box) != 4:
        w, h = _length(root.get("width")), _length(root.get("height"))
        if not w or not h:
            return None
        box = [0, 0, w, h]
        root.set("viewBox", f"0 0 {w} {h}")
    if not (box[2] > 0 and box[3] > 0) or not 0.02 < box[2] / box[3] < 50:
        return None
    k = min(WIDE / box[2], TALL / box[3])
    wide, tall = max(1, round(box[2] * k)), max(1, round(box[3] * k))
    root.set("width", str(wide))
    root.set("height", str(tall))
    # where a page hides or places its drawing is not part of the drawing
    for k in ("style", "x", "y", "transform", "opacity", "display", "visibility"):
        if k != "style" or not re.search(r"(fill|color|stroke)\s*:", root.get(k) or ""):
            root.attrib.pop(k, None)
        else:
            root.set(k, ";".join(p for p in root.get(k).split(";") if re.match(r"\s*(fill|color|stroke)", p)))
    ET.register_namespace("", SVG)
    ET.register_namespace("xlink", XLINK)
    return ET.tostring(root, encoding="unicode"), wide


def available() -> bool:
    import importlib.util

    return importlib.util.find_spec("resvg_py") is not None


def raster(body: bytes) -> bytes | None:
    """The PNG, or None."""
    got = clean(body)
    if got is None or not available():
        return None
    env = {"PATH": os.environ.get("PATH", ""), "PYTHONPATH": os.pathsep.join(p for p in sys.path if p)}
    try:
        r = subprocess.run([sys.executable, "-m", "piedmont_bake.svgraster"], input=got[0].encode(), capture_output=True, timeout=SECONDS, env=env, cwd="/")
    except (subprocess.TimeoutExpired, OSError):
        return None
    return r.stdout if r.returncode == 0 and r.stdout.startswith(b"\x89PNG") else None


def _child() -> None:
    import resource

    resource.setrlimit(resource.RLIMIT_CPU, (SECONDS, SECONDS))
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY, MEMORY))
    import resvg_py

    sys.stdout.buffer.write(resvg_py.svg_to_bytes(svg_string=sys.stdin.buffer.read().decode(), skip_system_fonts=True, max_depth=64))


if __name__ == "__main__":
    _child()
