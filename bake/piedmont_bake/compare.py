"""What a map had and its new bake has not.

    python -m piedmont_bake compare <slug|all> [--old DIR] [--new DIR] [--show 5]

A bake carries on when a source is down or an input is older than what the live map was made from, and what is
missing then is easy to overlook: 313 ponds went that way once, for the working copy's osm.geojson was older. This
goes over everything a manifest and its tiles hold, near and coarse, and names what is gone. It reads only.

LOST is a layer, a field or a file that was there, or more than `MOST` of an array. A few things less in an array
are listed as `fewer`: a rule may have taken them out on purpose. The exit status is 1 when something is LOST.
"""

from __future__ import annotations

import json
from pathlib import Path

from . import powerdoc

#: this share of an array may go without it being called lost
MOST = 0.005
#: fields that say how a bake went and not what the map holds
PASSING = {"baked_at", "generated_at", "version"}


def _key(item):
    """What makes a thing the same thing in two bakes: its id, else where it is."""
    if not isinstance(item, dict):
        return json.dumps(item)[:200]
    if item.get("id") is not None:
        return str(item["id"])
    for f in ("coords", "ring", "pts", "line"):
        if item.get(f):
            return (f, *(round(float(v)) for v in item[f][0][:2]))
    if "x" in item and "y" in item:
        return ("xy", round(float(item["x"])), round(float(item["y"])))
    return json.dumps(item, sort_keys=True)[:200]


def _arrays(node: dict, into: dict, at: str = "") -> None:
    for k, v in node.items():
        if isinstance(v, list) and v and isinstance(v[0], dict):
            into.setdefault(f"{at}{k}", set()).update(_key(q) for q in v)
        elif isinstance(v, dict) and not at:
            _arrays(v, into, f"{k}.")


def holds(web: Path) -> dict:
    """`{"arrays": {name: keys}, "fields": {...}, "files": {...}, "said": ..., "counted": ...}` of an exported map."""
    m = json.loads((web / "manifest.json").read_text())
    vt = m.get("vt") or {}
    arrays: dict[str, set] = {}
    _arrays({k: v for k, v in m.items() if k not in ("vt", "layers")}, arrays)
    counted: dict[str, int] = {}
    for c in vt.get("cells") or []:
        f = web / vt.get("dir", "vt/0") / f"{c['x']}_{c['y']}.json"
        if not f.exists():
            continue
        cell = json.loads(f.read_text())
        _arrays(cell, arrays)
        for k, v in cell.items():
            for leaf, arr in (v.items() if isinstance(v, dict) else [(k, v)]):
                counted[leaf] = counted.get(leaf, 0) + len(arr)
    for z, level in (vt.get("levels") or {}).items():
        coarse: dict[str, set] = {}
        for t in level.get("tiles") or []:
            f = web / "vt" / str(z) / f"{t['x']}_{t['y']}.json"
            if f.exists():
                _arrays(json.loads(f.read_text()), coarse)
        arrays.update({f"vt/{z} {k}": v for k, v in coarse.items()})
    fields = {k for k, v in m.items() if v not in (None, [], {}) and k not in PASSING}
    # a map that keeps its arrays in tiles has the fields all the same
    fields |= {k.split(".")[0] for k in arrays if not k.startswith("vt/")}
    for name, layer in (m.get("layers") or {}).items():
        fields.add(f"layers.{name}")
        if isinstance(layer, dict):
            fields |= {f"layers.{name}.{k}" for k, v in layer.items() if v not in (None, [], {}, False)}
    files = {f.name for f in web.iterdir()}
    return {"arrays": arrays, "fields": fields, "files": files, "said": vt.get("counts") or {}, "counted": counted, "fused": powerdoc.fused(powerdoc.of(web)[0])}


def compare(old: Path, new: Path) -> list[dict]:
    """`[{"how": "LOST" | "fewer" | "count", "what", "was", "now", "of": some of the keys}]`"""
    a, b = holds(old), holds(new)
    out = []
    for kind in ("fields", "files"):
        for what in sorted(a[kind] - b[kind]):
            out.append({"how": "LOST", "what": f"{kind[:-1]} {what}", "was": 1, "now": 0, "of": []})
    for name, had in sorted(a["arrays"].items()):
        has = b["arrays"].get(name, set())
        gone = had - has
        if gone:
            many = len(gone) > max(1, MOST * len(had)) and len(has) < len(had) * (1 - MOST)
            out.append({"how": "LOST" if many or not has else "fewer", "what": name, "was": len(had), "now": len(has), "of": sorted(map(str, gone))})
    if b["fused"]:
        out.append({"how": "wires", "what": "metres on another line's wires", "was": a["fused"], "now": b["fused"], "of": []})
    # and does the new manifest say what its tiles hold?
    for leaf in sorted(set(b["said"]) | set(b["counted"])):
        if b["said"] and b["said"].get(leaf, 0) != b["counted"].get(leaf, 0):
            out.append({"how": "count", "what": f"vt.counts.{leaf}", "was": b["counted"].get(leaf, 0), "now": b["said"].get(leaf, 0), "of": []})
    return out


def table(slug: str, found: list[dict], show: int = 5) -> str:
    if not found:
        return f"{slug}: nothing lost"
    rows = [f"{slug}: {sum(q['how'] == 'LOST' for q in found)} lost, {sum(q['how'] == 'fewer' for q in found)} with a few less"]
    for q in sorted(found, key=lambda q: ("LOST", "count", "wires", "fewer").index(q["how"])):
        some = f": {', '.join(q['of'][:show])}{' ...' if len(q['of']) > show else ''}" if q["of"] else ""
        rows.append(f"  {q['how']:6s} {q['what']:34s} {q['was']:>8} -> {q['now']:<8}{len(q['of']) or ''}{' gone' if q['of'] else ''}{some}")
    return "\n".join(rows)
