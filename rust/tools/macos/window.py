"""The picture behind the icons in the disk image's window: hills, a road from Piedmont to Applications, and what to do when
macOS will not open an app it does not know. It is drawn once and kept beside this file; app.py only takes it.

    python3 rust/tools/macos/window.py            # writes window.tiff, and window-signed.tiff without that advice; it needs Pillow
    python3 rust/tools/macos/window.py <.DS_Store> <icon.png> <out.png>   # what Finder should make of a finished image, roughly

Both sizes a Mac's screens ask for are in each file, as `tiffutil -cathidpicheck` does it.
"""

import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
FONTS = HERE.parents[1] / "crates" / "view" / "fonts"
sys.path.insert(0, str(HERE))
from finder import ICON, PLACES, SIZE  # noqa: E402

ADVICE = ["If macOS says it could not check Piedmont: press Done, then", "System Settings  >  Privacy & Security  >  Open Anyway. Once is enough."]


def font(weight: str, size: float) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / f"IBMPlexSans-{weight}.ttf"), round(size))


def draw(k: int, advice: bool) -> Image.Image:
    """at k dots a point; drawn four times as fine and brought down"""
    f = k * 4
    w, h = SIZE[0] * f, SIZE[1] * f
    p = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(p)
    # neither light nor dark where the names are: Finder writes them black or white, by how the Mac is set
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=tuple(round(a + (b - a) * t) for a, b in ((126, 150), (157, 176), (186, 190))))
    for base, high, long, at, ink in ((0.60, 14, 210, 0.4, (112, 146, 142)), (0.70, 18, 290, 2.2, (92, 128, 108)), (0.81, 12, 240, 4.0, (62, 92, 70))):
        edge = [(x, h * base - f * high * (math.sin(x / (long * f) * 2 * math.pi + at) + 0.4 * math.sin(x / (long * f) * 5.1 + at * 2))) for x in range(0, w + f, f)]
        d.polygon([*edge, (w, h), (0, h)], fill=ink)
    # the arrow is a piece of road
    (x0, y0), (x1, _) = PLACES["Piedmont.app"], PLACES["Applications"]
    gap = ICON / 2 + 22
    a, b, y = (x0 + gap) * f, (x1 - gap) * f, y0 * f
    road, half, head = (52, 54, 58), 15 * f, 34 * f
    d.rounded_rectangle([a, y - half, b - head + f, y + half], radius=5 * f, fill=road)
    d.polygon([(b - head, y - 32 * f), (b, y), (b - head, y + 32 * f)], fill=road)
    x = a + 9 * f
    while x < b - head - 6 * f:
        d.rounded_rectangle([x, y - 1.8 * f, x + 15 * f, y + 1.8 * f], radius=f, fill=(236, 190, 70))
        x += 25 * f
    p = p.resize((SIZE[0] * k, SIZE[1] * k), Image.LANCZOS)
    d = ImageDraw.Draw(p)
    mid = SIZE[0] * k / 2
    d.text((mid, 40 * k), "Drag Piedmont into Applications", font=font("SemiBold", 21 * k), fill=(22, 28, 34), anchor="mm")
    if advice:
        for i, l in enumerate(ADVICE):
            d.text((mid, (SIZE[1] - 47 + 21 * i) * k), l, font=font("Regular", 14 * k), fill=(238, 241, 236), anchor="mm")
    return p


def main() -> None:
    if len(sys.argv) == 4:
        from ds_store import DSStore

        with DSStore.open(sys.argv[1], "r") as s:
            here, size = {e.filename: e.value for e in s if e.code == b"Iloc"}, s["."]["icvp"]["iconSize"]
        p = Image.open(HERE / "window.tiff").convert("RGB")
        icon, d = Image.open(sys.argv[2]).convert("RGBA").resize((round(size), round(size)), Image.LANCZOS), ImageDraw.Draw(p)
        for name, (x, y) in here.items():
            if 0 < x < SIZE[0] and 0 < y < SIZE[1]:
                at = (round(x - size / 2), round(y - size / 2))
                if name.endswith(".app"):
                    p.paste(icon, at, icon)
                else:
                    d.rounded_rectangle([at[0] + 12, at[1] + 26, at[0] + size - 12, at[1] + size - 22], radius=12, fill=(84, 170, 226))
                d.text((x, y + size / 2 + 12), name.removesuffix(".app"), font=font("Regular", 14), fill=(0, 0, 0), anchor="mm")
        p.save(sys.argv[3])
        return
    for name, advice in (("window.tiff", True), ("window-signed.tiff", False)):
        one, two = draw(1, advice), draw(2, advice)
        one.save(HERE / name, compression="tiff_lzw", dpi=(72, 72), save_all=True, append_images=[two])
        # (Pillow writes one resolution for all: the second picture's is put right by hand)
        fix(HERE / name)


def fix(f: Path) -> None:
    """144 dots an inch in the second picture of a TIFF, tags 282 and 283"""
    import struct

    b = bytearray(f.read_bytes())
    e = "<" if b[:2] == b"II" else ">"
    at, n = struct.unpack_from(e + "I", b, 4)[0], 0
    while at:
        many = struct.unpack_from(e + "H", b, at)[0]
        for i in range(many):
            tag, _, _, v = struct.unpack_from(e + "HHII", b, at + 2 + 12 * i)
            if tag in (282, 283):
                struct.pack_into(e + "II", b, v, 72 * (n + 1), 1)
        at, n = struct.unpack_from(e + "I", b, at + 2 + 12 * many)[0], n + 1
    if n != 2:
        raise SystemExit(f"{f} has {n} pictures and not two")
    f.write_bytes(b)


if __name__ == "__main__":
    main()
