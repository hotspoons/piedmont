"""What a map takes from the world's own measurements rather than from its terrain: its nights, its seasons, its weather, its airfields.

    python -m piedmont_bake refresh <slug|all>      add them to maps already baked, without baking again

Every bake ends with these (`export.export_site`), and `refresh` (the editor's "Update climate and sky") runs
the same list over a finished map. A new layer goes in LAYERS and reaches both, and so every map anywhere. Each
is a module with `bake(web, cache)` that writes one small file into `web/`, asks its source once a place, and is
optional: a source that is down costs the map that file and nothing else.
"""
from __future__ import annotations

from importlib import import_module
from pathlib import Path

LAYERS = ("nightsky", "greenness", "climate", "airports")


def add(web: Path, cache: Path) -> list[str]:
    """Write every layer into a map's web/; returns the ones that could not be had."""
    missed = []
    for name in LAYERS:
        try:
            import_module(f".{name}", __package__).bake(web, cache)
        except Exception as exc:
            print(f"  {name} SKIPPED: {exc.__class__.__name__}: {exc}", flush=True)
            missed.append(name)
    return missed
