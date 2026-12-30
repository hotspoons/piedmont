"""The channel of a stream as the 1 m survey shows it: where it really runs, how wide the water is at each
station, how high its banks stand, and how rocky it is.

OSM draws a stream as a line and, for all but the great rivers, says nothing of its width. The laser does: water
comes back flat, at the bottom of the transect, and the banks rise from it. On the Northwest Branch under the
Capital Beltway (2026-12-28) the flat floor is 8 to 17 m wide between walls that climb 5 to 10 m in their first
12, where the map had a ribbon of exactly 12 m a few metres off the middle.

`measure_channel` takes the stations of one line and gives back, for each of them:

  P       the middle of the water                        z       its level, never rising downstream
  wide    how wide it is, m                              banks   the ground over the water at `BANK_AT` metres
  rough   0 (still, flat banks) to 9 (a rocky gorge)             past the waterline, left side then right side
  under   runs of stations the survey has buried: a road's fill with a pipe through it, nobody mapped as a culvert

What goes into `water.json` (`fields`), beside `pts` whose fourth number is the width, as with mapped banks:

  banks   a flat list, 2 x len(BANK_AT) whole DECIMETRES a station   rough   one digit a station
  under   [[first, last], ...] station numbers                       bed     rocky | gravel | sandy | muddy
  rock    the rock kit's type under it (cuts.ROCK_TYPES), where the geology is known
  rocky   how much of the roughness was let count: 1 on rock, a quarter on sand and where the rock is not known

All of it is relative to the water or to the station number, so no change of frame touches it, and a viewer that
does not know it draws what it drew before.
"""
from __future__ import annotations

import numpy as np

#: m past the waterline at which the bank's height is kept; past the last the terrain raster is as good
BANK_AT = (1.0, 2.5, 5.0, 8.0)
#: m over the water that is still water: the laser's own noise on a riffle, and a wet margin
FLAT = 0.22
#: how far the course may lie off the mapped line, and the widest water that is believed, by class, m
SEEK = {"river": 14.0, "canal": 8.0, "stream": 7.0, "ditch": 4.0, "drain": 4.0, "tidal_channel": 10.0}
WIDEST = {"river": 44.0, "canal": 24.0, "stream": 12.0, "ditch": 3.5, "drain": 3.0, "tidal_channel": 30.0}
NARROWEST = {"river": 4.0, "canal": 2.5, "stream": 1.2, "ditch": 0.8, "drain": 0.7, "tidal_channel": 2.0}
#: m of ground standing over the water at the line itself: the stream is in a pipe there
BURIED = 1.0
#: stations read from the raster in one window
CLUMP = 60


def soft(v: np.ndarray, sigma: float) -> np.ndarray:
    """A gaussian along the stations, its ends held."""
    n = max(1, int(np.ceil(3 * sigma)))
    k = np.exp(-0.5 * (np.arange(-n, n + 1) / sigma) ** 2)
    return np.convolve(np.pad(v, n, mode="edge"), k / k.sum(), mode="valid")


def median(v: np.ndarray, n: int) -> np.ndarray:
    p = np.pad(v, n, mode="edge")
    return np.median(np.stack([p[i : i + len(v)] for i in range(2 * n + 1)]), axis=0)


def normals(P: np.ndarray) -> np.ndarray:
    """The unit way to the LEFT of the flow at each station."""
    d = np.empty_like(P)
    d[1:-1] = P[2:] - P[:-2]
    d[0], d[-1] = P[1] - P[0], P[-1] - P[-2]
    d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
    return np.column_stack([-d[:, 1], d[:, 0]])


def transects(hz, P: np.ndarray, nrm: np.ndarray, offs: np.ndarray) -> np.ndarray:
    """Ground at each station (rows) and offset to the left (columns)."""
    out = np.full((len(P), len(offs)), np.nan)
    for a in range(0, len(P), CLUMP):
        p, n = P[a : a + CLUMP], nrm[a : a + CLUMP]
        x = p[:, :1] + n[:, :1] * offs[None, :]
        y = p[:, 1:] + n[:, 1:] * offs[None, :]
        out[a : a + CLUMP] = hz.at(x.ravel(), y.ravel()).reshape(x.shape)
    return out


def falling(z: np.ndarray, weight: np.ndarray | None = None) -> np.ndarray:
    """The nearest profile to `z` that never rises (pool adjacent violators).

    The running minimum this replaces let one stray low return, a pit of half a metre, pull the whole stream
    below it down; here it is one voice among its neighbours.
    """
    w = np.ones(len(z)) if weight is None else np.asarray(weight, float)
    vals: list[float] = []
    ws: list[float] = []
    n: list[int] = []
    for v, q in zip(z, w):
        vals.append(float(v)); ws.append(float(q)); n.append(1)
        while len(vals) > 1 and vals[-2] < vals[-1]:
            q2 = ws[-2] + ws[-1]
            vals[-2] = (vals[-2] * ws[-2] + vals[-1] * ws[-1]) / q2
            ws[-2] = q2
            n[-2] += n[-1]
            vals.pop(); ws.pop(); n.pop()
    return np.repeat(vals, n)


def waterline(Z: np.ndarray, offs: np.ndarray, level: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """How far the water reaches to the right (<= 0) and to the left (>= 0) of each station; NaN where no bank ends it."""
    mid = len(offs) // 2
    n = len(Z)
    right, left = np.full(n, np.nan), np.full(n, np.nan)
    for i in range(n):
        over = Z[i] - level[i] - FLAT
        if not np.isfinite(over[mid]):
            continue
        # from the lowest cell near the middle, or a line half a metre off the water would find none
        near = slice(max(0, mid - 4), mid + 5)
        o = np.where(np.isfinite(over[near]), over[near], np.inf)
        start = near.start + int(np.argmin(o + 0.02 * np.abs(offs[near])))
        if over[start] > 0.15:
            continue
        for step, out in ((1, left), (-1, right)):
            k = start
            while 0 <= k + step < len(offs) and np.isfinite(over[k + step]) and over[k + step] <= 0:
                k += step
            j = k + step
            if 0 <= j < len(offs) and np.isfinite(over[j]):
                # the bank crosses the level between the two cells
                a, b = min(over[k], 0.0), over[j]
                out[i] = offs[k] + step * (offs[1] - offs[0]) * (-a / max(b - a, 1e-6))
    return right, left


def _fill(v: np.ndarray, ok: np.ndarray, otherwise: float) -> np.ndarray:
    """The gaps from what was measured on both sides, `otherwise` where nothing was for 12 stations round."""
    i = np.arange(len(v))
    if not ok.any():
        return np.full(len(v), otherwise)
    at = i[ok]
    out = np.interp(i, at, v[ok])
    far = np.min(np.abs(i[:, None] - at[None, :]), axis=1) if len(v) * len(at) < 4e6 else np.zeros(len(v))
    k = np.clip((far - 6) / 12, 0, 1)
    return out * (1 - k) + otherwise * k


def unfold(P: np.ndarray, wide: np.ndarray) -> np.ndarray:
    """Narrow the water where the bend is tighter than it is wide, or its inner edge runs back over itself."""
    if len(P) < 3:
        return wide
    a, b = P[1:-1] - P[:-2], P[2:] - P[1:-1]
    turn = np.abs(np.arctan2(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0], (a * b).sum(axis=1)))
    radius = np.full(len(P), np.inf)
    radius[1:-1] = (np.linalg.norm(a, axis=1) + np.linalg.norm(b, axis=1)) / 2 / np.maximum(turn, 1e-6)
    return np.minimum(wide, np.maximum(1.0, 2 * 0.9 * radius))


def measure_channel(P: np.ndarray, hz, kind: str, width: float, course, known: np.ndarray | None = None, sand: float = 1.0) -> dict | None:
    """The channel round stations `P` (m, in flow order). `known`: widths from mapped banks, `P` then being their middle.

    `course(Z, offs)` finds the lowest smooth way down a set of transects (water._course). `sand` scales the
    rockiness by what the geology says lies there: 1 on rock, a quarter on the coastal plain.
    """
    if len(P) < 3:
        return None
    seek, widest, least = SEEK.get(kind, 7.0), WIDEST.get(kind, 12.0), NARROWEST.get(kind, 1.2)
    P = P.astype(float).copy()
    if known is None:
        # into the channel first, then to the middle of its water
        offs = np.arange(-seek, seek + 0.5, 1.0)
        nrm = normals(P)
        Z = transects(hz, P, nrm, offs)
        if np.isfinite(Z).any(axis=1).sum() < 3:
            return None
        P = P + nrm * course(Z, offs, stray=0.004 * (6.0 / seek) ** 2)[:, None]
        P = np.column_stack([soft(P[:, 0], 0.8), soft(P[:, 1], 0.8)])
    reach = max(widest * 0.75, 12.0)
    offs = np.arange(-np.ceil(reach), np.ceil(reach) + 0.25, 0.5)
    mid = len(offs) // 2
    for turn in range(3):
        nrm = normals(P)
        Z = transects(hz, P, nrm, offs)
        have = np.isfinite(Z[:, mid - 4 : mid + 5]).any(axis=1)
        if have.sum() < 3:
            return None
        inner = Z[:, mid - 4 : mid + 5]
        # the level: low in the middle of the channel, not the lowest pit in it
        low = np.full(len(P), np.nan)
        low[have] = np.nanpercentile(inner[have], 20, axis=1)
        i = np.arange(len(P))
        low = np.interp(i, i[have], low[have])
        run = np.minimum.accumulate(median(low, 2))
        buried = low - run > BURIED
        z = falling(low, np.where(buried, 1e-6, 1.0))
        z = np.where(buried, np.minimum(z, run), z)
        z = np.minimum.accumulate(soft(z, 1.0))
        if known is not None:
            wide = known.astype(float)
            break
        right, left = waterline(Z, offs, np.where(buried, np.nan, np.maximum(z, low)))
        w = left - right
        ok = np.isfinite(w) & (w <= widest) & ~buried
        wide = _fill(np.where(ok, w, 0.0), ok, width)
        wide = np.clip(soft(median(wide, 2), 1.0), least, widest)
        if turn == 2:
            break
        # midway between the banks, a part of the way at a time: a wild station does not throw the line
        shift = np.where(ok, (left + right) / 2, 0.0)
        shift = np.clip(soft(median(np.where(ok, shift, 0.0), 2), 1.2), -3.0, 3.0)
        P = P + nrm * shift[:, None]
        P = np.column_stack([soft(P[:, 0], 0.8), soft(P[:, 1], 0.8)])
    wide = unfold(P, wide)

    # the banks, over the water
    n = len(P)
    banks = np.zeros((n, 2, len(BANK_AT)))
    for side, sgn in enumerate((1.0, -1.0)):
        at = sgn * (wide[:, None] / 2 + np.array(BANK_AT)[None, :])
        g = np.stack([hz.at(P[:, 0] + nrm[:, 0] * at[:, k], P[:, 1] + nrm[:, 1] * at[:, k]) for k in range(len(BANK_AT))], axis=1) if n <= CLUMP else np.concatenate(
            [np.stack([hz.at(P[a : a + CLUMP, 0] + nrm[a : a + CLUMP, 0] * at[a : a + CLUMP, k], P[a : a + CLUMP, 1] + nrm[a : a + CLUMP, 1] * at[a : a + CLUMP, k]) for k in range(len(BANK_AT))], axis=1) for a in range(0, n, CLUMP)])
        h = g - z[:, None]
        h = np.where(np.isfinite(h), h, 0.3)
        for k in range(len(BANK_AT)):
            h[:, k] = soft(median(h[:, k], 1), 0.6)
        # ground beside the water is not under it, or the river would stand in the air
        banks[:, side] = np.maximum(h, np.array([0.12, 0.2, 0.25, 0.25])[None, :])

    step = np.linalg.norm(np.diff(P, axis=0), axis=1)
    along = np.concatenate([[0.0], np.cumsum(step)])
    ahead, behind = np.interp(along + 25, along, z), np.interp(along - 25, along, z)
    slope = (behind - ahead) / np.maximum(np.minimum(along + 25, along[-1]) - np.maximum(along - 25, 0), 5.0)
    wall = banks[:, :, -1].max(axis=1)
    rough = soft(sand * (0.6 * np.clip((slope - 0.003) / 0.022, 0, 1) + 0.6 * np.clip((wall - 1.5) / 5.5, 0, 1)), 3.0)
    under = []
    k = 0
    while k < n:
        if not buried[k]:
            k += 1
            continue
        a = k
        while k < n and buried[k]:
            k += 1
        under.append([int(a), int(k - 1)])
    return {"P": P, "z": z, "wide": wide, "banks": banks, "rough": np.clip(np.round(rough * 9), 0, 9).astype(int), "under": under, "slope": slope, "have": have}


def bed_of(rough: np.ndarray, slope: np.ndarray, sand: float) -> str:
    """What a stream runs over, in one word, for the whole line."""
    if float(np.mean(rough)) >= 4:
        return "rocky"
    if float(np.median(slope)) < 0.0012:
        return "muddy"
    return "sandy" if sand < 0.5 else "gravel"


def fields(c: dict, sand: float, rock: str | None) -> dict:
    """What `water.json` keeps of a channel beside its points."""
    out = {
        "banks": np.clip(np.round(c["banks"].reshape(len(c["P"]), -1) * 10), 0, 600).astype(int).ravel().tolist(),
        "rough": "".join(map(str, c["rough"])),
        "bed": bed_of(c["rough"], c["slope"], sand),
        "rocky": round(float(sand), 2),
    }
    if c["under"]:
        out["under"] = c["under"]
    if rock and rock != "unknown":
        out["rock"] = rock
    return out


def join(lines: list[dict], ends: list[tuple[np.ndarray, np.ndarray]], near: float = 1.0, ease: int = 5) -> int:
    """Bring the ends of the lines back together after each was moved into its own channel.

    `lines`: {"P", "z", "wide"} changed in place; `ends`: the first and last MAPPED point of each. Two lines that
    shared a node share a point again. An end that met the middle of another line is led to that line's new
    middle, over its last `ease` stations. The level of the water that is joined holds: what comes in is
    raised to it where it was lower, and drops into it where it was higher.
    """
    from shapely import STRtree
    from shapely.geometry import LineString, Point

    old = [LineString(l["was"]) for l in lines]
    tree = STRtree(old)
    size = [float(np.median(l["wide"])) * 1000 + len(l["P"]) for l in lines]
    done = 0
    for i, l in enumerate(lines):
        for end in (0, -1):
            p = Point(ends[i][end])
            best = None
            for k in tree.query(p.buffer(near)):
                if k == i or old[k].distance(p) > near:
                    continue
                # an end is led to the bigger water; of two alike, the second to the first
                if (size[k], -k) > (size[i], -i) and (best is None or size[k] > size[best]):
                    best = int(k)
            if best is None:
                continue
            m = lines[best]
            j = int(np.argmin(np.linalg.norm(m["was"] - np.array(p.coords[0]), axis=1)))
            to, level = m["P"][j], float(m["z"][j])
            n = min(ease, len(l["P"]) - 1)
            idx = np.arange(n + 1) if end == 0 else len(l["P"]) - 1 - np.arange(n + 1)
            k = 1 - np.arange(n + 1) / max(n, 1)
            k = k * k * (3 - 2 * k)
            l["P"][idx] += (to - l["P"][idx[0]])[None, :] * k[:, None]
            if end == -1:
                # downstream: into the bigger water
                l["z"][:] = np.maximum(l["z"], level)
                l["z"][-1] = level
                if n >= 2:
                    l["z"][-2] = min(l["z"][-2], max(level, (l["z"][-3] + level) / 2))
            elif l["z"][0] > level:
                l["z"][:] = np.minimum(l["z"], level)
            done += 1
    return done
