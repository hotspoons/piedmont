"""Read `osm.geojson` one feature at a time.

The Beltway file is 475 MB. `json.loads` of it is several gigabytes of Python objects, and the
11 GB machine killed the bake when a later stage parsed it again. A reader that yields one feature
and drops it keeps only what the caller keeps.
"""
from __future__ import annotations

import json
from pathlib import Path


def iter_features(path: Path):
    """Yield each feature of a GeoJSON FeatureCollection, without holding the rest of the file."""
    decoder = json.JSONDecoder()
    with Path(path).open(encoding="utf-8") as fh:
        buf = ""
        while '"features"' not in buf:
            chunk = fh.read(1 << 16)
            if not chunk:
                raise ValueError(f"{path}: no features array")
            buf += chunk
            if len(buf) > 1 << 20 and '"features"' not in buf:
                buf = buf[-32:]
        i = buf.find('"features"')
        while True:
            j = buf.find("[", i)
            if j >= 0:
                buf = buf[j + 1 :]
                break
            chunk = fh.read(1 << 16)
            if not chunk:
                raise ValueError(f"{path}: features is not an array")
            buf += chunk
        while True:
            buf = buf.lstrip(" \t\r\n,")
            if buf.startswith("]"):
                return
            if not buf:
                chunk = fh.read(1 << 20)
                if not chunk:
                    raise ValueError(f"{path}: features array ended early")
                buf += chunk
                continue
            try:
                obj, end = decoder.raw_decode(buf)
            except json.JSONDecodeError:
                chunk = fh.read(1 << 20)
                if not chunk:
                    raise
                buf += chunk
                continue
            yield obj
            buf = buf[end:]
