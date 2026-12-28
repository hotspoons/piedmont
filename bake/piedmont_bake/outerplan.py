"""Which tiles the outer world is made of, and how two of them share an edge. No files, no network.

The outer world is the map's own quadtree (pyramid.py) carried on past the map's edge, coarser with
distance: what a pixel covers from the air grows with distance too, so every ring costs about the
same. `plan` is a pure function of the map's box and the reach: the same answer every time.
"""
from __future__ import annotations

import math

from .pyramid import Tile, tile_bounds, tile_of

#: the finest level a ring has, and how far past the map's edge it goes, metres
RINGS = ((13, 12_000.0), (12, 40_000.0), (11, 70_000.0), (10, 120_000.0), (9, 200_000.0), (8, 300_000.0), (7, 400_000.0))
#: the horizon from 37,000 ft is 380 km away
REACH_M = 400_000.0
#: the root level: some 240 by 310 km a tile at 39 degrees
ZMIN = 6
#: height samples a side. The viewer's grid has at most 14,000 corners, so 112 is all it can draw
DEM_PX = 112
#: photo pixels a side, as the map's own tiles
TEX_PX = 512
#: tiles a side that are fetched and cut together. Blocks lie on the quadtree, so neighbouring maps share them
BLOCK = 4

M_PER_DEG = 111_320.0


def gap_m(t: Tile, bbox: tuple[float, float, float, float]) -> float:
    """Metres between a tile and the map's lon/lat box; 0 where they touch."""
    w, s, e, n = tile_bounds(t.z, t.x, t.y)
    bw, bs, be, bn = bbox
    dy = max(0.0, bs - n, s - bn)
    dx = max(0.0, bw - e, w - be)
    return math.hypot(dx * math.cos(math.radians((bs + bn) / 2)), dy) * M_PER_DEG


def plan(bbox: tuple[float, float, float, float], reach_m: float = REACH_M, rings=RINGS, zmin: int = ZMIN) -> list[Tile]:
    """Every tile within its ring, quad-closed up to `zmin`: a tile has all four children or none."""
    if reach_m <= 0:
        return []
    want: set[Tile] = set()
    cos = math.cos(math.radians((bbox[1] + bbox[3]) / 2))
    top = max(z for z, _ in rings)
    for z in range(top, zmin - 1, -1):
        r = min(reach_m, dict(rings).get(z, reach_m))
        dy = r / M_PER_DEG
        x0, y1 = tile_of(z, bbox[0] - dy / cos, bbox[1] - dy)
        x1, y0 = tile_of(z, bbox[2] + dy / cos, bbox[3] + dy)
        want.update(t for x in range(x0, x1 + 1) for y in range(y0, y1 + 1) if gap_m(t := Tile(z, x, y), bbox) <= r)
        if z > zmin:
            for t in [t for t in want if t.z == z]:
                want.update(t.quad())
                want.add(t.parent())
    return sorted(want, key=lambda t: (t.z, t.x, t.y))


def blocks(tiles: list[Tile]) -> dict[tuple[int, int, int], list[Tile]]:
    """The tiles by the block they are fetched in."""
    out: dict[tuple[int, int, int], list[Tile]] = {}
    for t in tiles:
        out.setdefault((t.z, t.x // BLOCK, t.y // BLOCK), []).append(t)
    return out


def block_bounds(z: int, bx: int, by: int) -> tuple[float, float, float, float]:
    w, _, _, n = tile_bounds(z, bx * BLOCK, by * BLOCK)
    _, s, e, _ = tile_bounds(z, bx * BLOCK + BLOCK - 1, by * BLOCK + BLOCK - 1)
    return w, s, e, n


def cut_heights(a, row: int, col: int, n: int = DEM_PX):
    """The n x n heights of a tile whose first cell is (row, col) in `a`, which goes on past it.

    The viewer draws a tile's outermost samples ON its edge and the rest at their cells' middles. So
    they are written as the height on the edge, halfway between the cells either side of it, and the
    neighbour, which does the same, has the same numbers: no step between two tiles of a level.
    """
    import numpy as np

    b = np.asarray(a, np.float64)
    rows = b[row : row + n].copy()
    rows[0] = (b[row - 1] + b[row]) / 2
    rows[-1] = (b[row + n - 1] + b[row + n]) / 2
    out = rows[:, col : col + n].copy()
    out[:, 0] = (rows[:, col - 1] + rows[:, col]) / 2
    out[:, -1] = (rows[:, col + n - 1] + rows[:, col + n]) / 2
    return out.astype(np.float32)


def join(inside, mine, other, metres_per_px: tuple[float, float], fade_m: float = 80.0):
    """`mine` where `inside`, `other` elsewhere, `other` brought to `mine` at the line between them.

    Two surveys of one ground differ by a little everywhere. The difference at the nearest place that
    is inside is carried across the line and fades out with distance, so the ground has no step there.
    """
    import numpy as np
    from scipy import ndimage

    if inside.all():
        return mine
    if not inside.any():
        return other
    dist, idx = ndimage.distance_transform_edt(~inside, sampling=metres_per_px[::-1], return_indices=True)
    off = (mine - other)[tuple(idx)]
    fade = np.exp(-dist / fade_m)
    return np.where(inside, mine, other + off * fade)
