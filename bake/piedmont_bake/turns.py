"""
Which turns the signs forbid: OpenStreetMap's `type=restriction` relations, for the road graph (roadgraph.py).

A relation names a way it comes from, a node or some ways it goes by, and a way it leads to. `no_...` forbids that turn,
`only_...` every other one. The graph has edges and not ways, so each is looked for at its node by the way that ends
there. What cannot be found (a road that is not in the map) is counted and left out.

Not taken: what holds only at some hours (`restriction:conditional`) or only for lorries, and what excepts cars.
"""
from __future__ import annotations

import json
import time
from collections import Counter, defaultdict
from pathlib import Path

#: what was fetched, beside osm.geojson
FILE = "turns.json"
#: most edges a `via` may run over
LONG = 12


def fetch(site_dir: Path, frame, cache: Path) -> list[dict]:
    """The relations of a map's box, as `[{"id", "kind", "from": [way], "to": [way], "at": [lon, lat] | "via": [way]}]`."""
    from . import osm

    w, s, e, n = frame.bbox_wgs(*json.loads((Path(site_dir) / "site.json").read_text())["bbox_utm"])
    q = f'[out:json][timeout:300];relation({s},{w},{n},{e})["type"="restriction"]["restriction"];out body;node(r:"via");out skel qt;'
    return parse(osm.overpass(q, Path(cache))["elements"])


def parse(elements: list[dict]) -> list[dict]:
    place = {x["id"]: [x["lon"], x["lat"]] for x in elements if x["type"] == "node"}
    out = []
    for x in elements:
        t = x.get("tags") or {}
        kind = str(t.get("restriction") or "")
        if x["type"] != "relation" or not kind.startswith(("no_", "only_")) or "motorcar" in str(t.get("except") or ""):
            continue
        by = defaultdict(list)
        for m in x.get("members") or []:
            by[m["role"], m["type"]].append(m["ref"])
        r = {"id": x["id"], "kind": kind, "from": by["from", "way"], "to": by["to", "way"]}
        nodes = [place[i] for i in by["via", "node"] if i in place]
        if not r["from"] or not r["to"] or not (nodes or by["via", "way"]):
            continue
        out.append({**r, "at": nodes[0]} if nodes else {**r, "via": by["via", "way"]})
    return out


def of(site_dir: Path, frame, cache: Path | None = None, keep: bool = True) -> list[dict] | None:
    """What was fetched for this map before, else what the source says now (with a `cache`). None: not known."""
    p = Path(site_dir) / FILE
    if p.exists():
        return json.loads(p.read_text())["relations"]
    if cache is None:
        return None
    try:
        found = fetch(site_dir, frame, cache)
    except Exception as exc:
        print(f"  turns   not known: {exc.__class__.__name__}: {exc}", flush=True)
        return None
    if keep:
        from . import write_atomic

        write_atomic(p, json.dumps({"fetched": time.strftime("%Y-%m-%d", time.gmtime()), "relations": found}, separators=(",", ":")))
    return found


def barred(relations: list[dict], edges: list[dict], node_at) -> tuple[dict[tuple[int, ...], int], Counter]:
    """
    The runs of edges nobody may drive, `(from, to)` or `(from, over, ..., to)`, each with the node where it leaves `from`,
    and how the relations fared. An edge has
    `from`, `to`, `oneway` and `ways`, the source's ways along it in order; `node_at(lon, lat)` is the graph's node there or None.
    """
    into, off = defaultdict(list), defaultdict(list)  # node: [(edge, the way at that end)]
    for i, e in enumerate(edges):
        if not e.get("ways"):
            continue
        a, b = (e["from"], e["ways"][0]), (e["to"], e["ways"][-1])
        if e["oneway"] != 2:
            off[a[0]].append((i, a[1]))
            into[b[0]].append((i, b[1]))
        if e["oneway"] != 1:
            off[b[0]].append((i, b[1]))
            into[a[0]].append((i, a[1]))
    touch = defaultdict(set)  # way: the nodes it comes to
    for table in (into, off):
        for n, l in table.items():
            for _, w in l:
                touch[w].add(n)
    far = lambda i, n: edges[i]["to"] if edges[i]["from"] == n else edges[i]["from"]  # noqa: E731
    runs: dict[tuple[int, ...], int] = {}
    fared: Counter = Counter()

    def over(e: int, n: int, via: set, to: set) -> tuple | None:
        """The shortest run from edge `e` at node `n` over the ways `via` to a way of `to`, and its nodes."""
        line = [((e,), (n,))]
        for _ in range(LONG):
            more = []
            for run, at in line:
                for i, w in off[at[-1]]:
                    if i in run or w not in via or not set(edges[i]["ways"]) <= via:
                        continue
                    m = far(i, at[-1])
                    last = [j for j, x in off[m] if x in to and j != i and j not in run[1:]]
                    if last:
                        return (*run, i, last[0]), (*at, m)
                    more.append(((*run, i), (*at, m)))
            line = more
        return None

    for r in relations:
        come, to, only = set(r["from"]), set(r["to"]), r["kind"].startswith("only_")
        found = []
        if "at" in r:
            n = node_at(*r["at"])
            if n is None:
                fared["not on this map"] += 1
                continue
            a, b = [i for i, w in into[n] if w in come], [i for i, w in off[n] if w in to]
            if len(a) > len(come) or len(b) > len(to):  # a way that goes on past the node: which side is meant?
                fared["either side"] += 1
                continue
            if only:
                found = [((i, j), n) for i in a for j, _ in off[n] if b and j != i and j not in b]
                fared["already so"] += bool(a and b and not found)
            else:
                found = [((i, j), n) for i in a for j in b if i != j]
                fared["back the same way"] += bool(a and b and not found)
            if not a or not b:
                fared["not on this map"] += 1
                continue
        else:
            via = set(r["via"])
            for n in {m for w in via for m in touch[w]}:
                for i, w in into[n]:
                    if w not in come or w in via:
                        continue
                    way = over(i, n, via, to)
                    if way is None:
                        continue
                    run, at = way
                    if not only:
                        found.append((run, n))
                        continue
                    for k in range(1, len(at)):
                        found += [((*run[: k + 1], j), n) for j, _ in off[at[k]] if j not in (run[k], run[k + 1])]
            if not found:
                fared["not on this map"] += 1
                continue
        if found:
            fared["taken"] += 1
            runs.update(found)
    # a sign never leaves a driver with no way on: where the bans together would, the map is wrong there
    pairs = {q for q in runs if len(q) == 2}
    for n, l in into.items():
        for i, _ in l:
            on = [j for j, _ in off[n] if j != i]
            if on and all((i, j) in pairs for j in on):
                fared["no way on"] += 1
                for j in on:
                    runs.pop((i, j), None)
    # a longer run that holds a barred pair says nothing new
    pairs = {q for q in runs if len(q) == 2}
    return {q: n for q, n in runs.items() if len(q) == 2 or not any(p in pairs for p in zip(q, q[1:]))}, +fared
