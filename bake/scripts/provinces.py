"""Makes rust/crates/engine/data/provinces.txt: which physiographic province a place of the lower 48 states is in.

    python3 -I bake/scripts/provinces.py physio_shp.zip rust/crates/engine/data/provinces.txt

Source: U.S. Geological Survey, Physiographic divisions of the conterminous U.S. (Fenneman and Johnson 1946),
doi 10.5066/P9B1S3K8; the record states no licence; access constraints: None; used as a US government work.

Its scale is 1:7,000,000, so a border may be off by kilometres. It is kept as squares of about four kilometres, which says
no more than it knows, and two provinces can neither overlap nor leave a gap. Needs nothing but Python.
"""
import struct
import sys
import zipfile

WEST, NORTH, WIDE, HIGH = -125.0, 49.5, 0.05, 0.04
COLS, ROWS = 1170, 630
HEAD = """\
# U.S. Geological Survey, Physiographic divisions of the conterminous U.S. (Fenneman and Johnson 1946), doi 10.5066/P9B1S3K8;
# the record states no licence; access constraints: None; used as a US government work.
# Made by bake/scripts/provinces.py. After `grid` (west, north, degrees to a square east and south, columns, rows) and the names:
# a line to each row from the north, runs of number*squares; 0 is no province; an empty tail is 0.
"""


def shapes(z: zipfile.ZipFile) -> list[tuple[str, list]]:
    """(province, rings) of each polygon."""
    shp, dbf = (z.read(next(n for n in z.namelist() if n.lower().endswith(e))) for e in (".shp", ".dbf"))
    count, head, size = struct.unpack("<IHH", dbf[4:12])
    k, at = 32, 1
    while dbf[k] != 13:
        name, n = dbf[k : k + 11].split(b"\0")[0], dbf[k + 16]
        if name == b"PROVINCE":
            field = (at, at + n)
        k, at = k + 32, at + n
    out, i = [], 100
    for r in range(count):
        length = struct.unpack(">i", shp[i + 4 : i + 8])[0] * 2
        b = shp[i + 8 : i + 8 + length]
        i += 8 + length
        if struct.unpack("<i", b[:4])[0] != 5:
            continue
        parts, points = struct.unpack("<2i", b[36:44])
        first = [*struct.unpack(f"<{parts}i", b[44 : 44 + 4 * parts]), points]
        xy = struct.unpack(f"<{2 * points}d", b[44 + 4 * parts : 44 + 4 * parts + 16 * points])
        rings = [[(xy[2 * j], xy[2 * j + 1]) for j in range(a, e)] for a, e in zip(first, first[1:])]
        row = dbf[head + r * size : head + (r + 1) * size]
        out.append((" ".join(row[field[0] : field[1]].decode("latin1").split()), rings))
    return out


def main() -> None:
    all_ = [s for s in shapes(zipfile.ZipFile(sys.argv[1])) if s[0]]
    names = sorted({n for n, _ in all_})
    grid = [[0] * COLS for _ in range(ROWS)]
    for name, rings in all_:
        cuts: dict[int, list[float]] = {}
        for ring in rings:
            for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
                if y0 == y1:
                    continue
                lo, hi = min(y0, y1), max(y0, y1)
                for r in range(max(0, int((NORTH - hi) / HIGH - 1)), min(ROWS, int((NORTH - lo) / HIGH + 2))):
                    y = NORTH - (r + 0.5) * HIGH
                    if lo <= y < hi:
                        cuts.setdefault(r, []).append(x0 + (x1 - x0) * (y - y0) / (y1 - y0))
        for r, xs in cuts.items():
            xs.sort()
            for a, b in zip(xs[::2], xs[1::2]):
                for c in range(max(0, int((a - WEST) / WIDE)), min(COLS, int((b - WEST) / WIDE) + 1)):
                    if a <= WEST + (c + 0.5) * WIDE < b:
                        grid[r][c] = names.index(name) + 1
    lines = [f"grid {WEST} {NORTH} {WIDE} {HIGH} {COLS} {ROWS}"] + [f"name {i + 1} {n}" for i, n in enumerate(names)]
    for row in grid:
        runs: list[list[int]] = []
        for v in row:
            if runs and runs[-1][0] == v:
                runs[-1][1] += 1
            else:
                runs.append([v, 1])
        if runs[-1][0] == 0:
            runs.pop()
        lines.append("row " + " ".join(f"{v}*{n}" for v, n in runs))
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        f.write(HEAD + "\n".join(lines) + "\n")
    print(len(names), "provinces,", sum(v > 0 for r in grid for v in r), "squares;", {n: sum(r.count(i + 1) for r in grid) for i, n in enumerate(names)})


if __name__ == "__main__":
    main()
