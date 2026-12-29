"""How the disk image's window looks in Finder: a `.DS_Store` made without a Mac. It says how large the window and the icons
are and where each stands, and names the picture behind them the way Finder does, by an alias: the volume's name and
date, and the numbers of the picture and of its folder in the volume's catalog. So it is made when all else is on the volume.
The two libraries that write the formats (ds_store and mac_alias, MIT) come from tools.sh.
"""

from __future__ import annotations

import datetime
import struct
from pathlib import Path

# points: the picture, an icon, and the middle of each
SIZE = (760, 460)
ICON = 160
PLACES = {"Piedmont.app": (190, 196), "Applications": (570, 196)}
# a window's title is part of its height
TITLE = 28
FOLDER, PICTURE = ".background", "window.tiff"
SINCE = datetime.datetime(1904, 1, 1, tzinfo=datetime.timezone.utc)


def catalog(volume: Path) -> dict[tuple[int, str], tuple[int, int]]:
    """of each file and folder on an HFS+ volume, by its folder's number and its name: its own number, and when it was made"""
    with volume.open("rb") as f:
        f.seek(1024)
        head = f.read(512)
        if head[:2] not in (b"H+", b"HX"):
            raise SystemExit("this is no HFS+ volume")
        block = struct.unpack_from(">I", head, 40)[0]
        tree = b""
        for i in range(8):
            start, count = struct.unpack_from(">II", head, 272 + 16 + 8 * i)
            f.seek(start * block)
            tree += f.read(count * block)
    size, node, out = struct.unpack_from(">H", tree, 32)[0], struct.unpack_from(">I", tree, 24)[0], {}
    while node:
        b = tree[node * size : (node + 1) * size]
        node, _, _, _, many = struct.unpack_from(">IIbBH", b)
        for i in range(many):
            at = struct.unpack_from(">H", b, size - 2 * (i + 1))[0]
            key, parent, n = struct.unpack_from(">HIH", b, at)
            name, rec = b[at + 8 : at + 8 + 2 * n].decode("utf-16-be"), at + 2 + key
            if struct.unpack_from(">H", b, rec)[0] in (1, 2):  # a folder, a file
                out[parent, name] = struct.unpack_from(">II", b, rec + 8)
    return out


def store(volume: Path, name: str, to: Path) -> None:
    """writes the `.DS_Store` for a volume that has everything else on it"""
    from ds_store import DSStore
    from mac_alias import ALIAS_FIXED_DISK, ALIAS_KIND_FILE, Alias, TargetInfo, VolumeInfo

    c = catalog(volume)
    when = lambda s: SINCE + datetime.timedelta(seconds=s)  # noqa: E731
    (_, made), (folder, _), = c[1, name], c[2, FOLDER]
    picture, drawn = c[folder, PICTURE]
    alias = Alias(
        volume=VolumeInfo(name, when(made), b"H+", ALIAS_FIXED_DISK, 0, b"\0\0", posix_path=f"/Volumes/{name}"),
        target=TargetInfo(ALIAS_KIND_FILE, PICTURE, folder, picture, when(drawn), b"\0" * 4, b"\0" * 4, folder_name=FOLDER, cnid_path=[folder], carbon_path=f"{name}:{FOLDER}:\0{PICTURE}", posix_path=f"/{FOLDER}/{PICTURE}"),
    )
    to.unlink(missing_ok=True)
    with DSStore.open(str(to), "w+") as d:
        d["."]["vSrn"] = ("long", 1)
        d["."]["icvl"] = ("type", b"icnv")
        d["."]["bwsp"] = {
            "WindowBounds": f"{{{{240, 180}}, {{{SIZE[0]}, {SIZE[1] + TITLE}}}}}", "ShowSidebar": False, "ContainerShowSidebar": False, "SidebarWidth": 180, "PreviewPaneVisibility": False,
            "ShowStatusBar": False, "ShowPathbar": False, "ShowTabView": False, "ShowToolbar": False,
        }
        d["."]["icvp"] = {
            "viewOptionsVersion": 1, "arrangeBy": "none", "iconSize": float(ICON), "textSize": 14.0, "labelOnBottom": True, "showIconPreview": True, "showItemInfo": False,
            "gridOffsetX": 0.0, "gridOffsetY": 0.0, "gridSpacing": 100.0, "scrollPositionX": 0.0, "scrollPositionY": 0.0,
            "backgroundType": 2, "backgroundColorRed": 1.0, "backgroundColorGreen": 1.0, "backgroundColorBlue": 1.0, "backgroundImageAlias": alias.to_bytes(),
        }
        for n, at in PLACES.items():
            d[n]["Iloc"] = at
        # (for whoever has Finder show what is hidden: well below the window)
        for i, n in enumerate((FOLDER, ".DS_Store", ".fseventsd", ".Trashes")):
            d[n]["Iloc"] = (190 + 200 * i, SIZE[1] + 500)


def check(volume: Path, name: str, at: Path) -> str:
    """reads it back out of a finished image, and holds it to what is on that volume"""
    from ds_store import DSStore
    from mac_alias import Alias

    c = catalog(volume)
    with DSStore.open(str(at), "r") as d:
        icvp, bounds, places = d["."]["icvp"], d["."]["bwsp"]["WindowBounds"], {e.filename: e.value for e in d if e.code == b"Iloc"}
    a = Alias.from_bytes(icvp["backgroundImageAlias"])
    folder = c[2, FOLDER][0]
    if (a.volume.name, a.target.folder_cnid, a.target.cnid) != (name, folder, c[folder, PICTURE][0]) or a.volume.creation_date != SINCE + datetime.timedelta(seconds=c[1, name][1]):
        raise SystemExit("the window's picture is not where the window looks for it")
    seen = sorted(n for p, n in c if p == 2 and n and not n.startswith((".", "\0")))
    if seen != sorted(PLACES) or any(places[n] != PLACES[n] for n in seen) or icvp["iconSize"] != ICON:
        raise SystemExit(f"the window shows {', '.join(seen)}, and has places for {', '.join(PLACES)}")
    return f"the window: {bounds}, icons of {icvp['iconSize']:.0f} points, {', '.join(f'{n} at {places[n]}' for n in seen)}, the picture found by its alias (file {a.target.cnid})"
