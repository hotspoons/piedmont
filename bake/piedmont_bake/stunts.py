"""All stunts the engine puts up on a map by rule, as a small file beside it: web/stunts-by-rule.json.

The map on the screen shows them from the start with it. Where one stands is the engine's rule and its alone
(rust/crates/engine/src/stunts), so the engine works the list out, with the same code as in a game. It says which rule and
which manifest it is of, and the game does not use a stale one: so this runs last, when nothing writes the manifest any more.
It is not the stunts.json next to a map, which people make in the editor.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

RUST = Path(__file__).resolve().parents[2] / "rust"


def bake(web: Path) -> bool:
    """False, with the reason said: there is no list, and the game finds the stunts as somebody comes by."""
    if not shutil.which("cargo") or not (RUST / "Cargo.toml").exists():
        print("  stunts  SKIPPED: the engine cannot be built here (no cargo)", flush=True)
        return False
    # (for this machine, whatever else is being built)
    env = {k: v for k, v in os.environ.items() if k not in ("CARGO_BUILD_TARGET", "RUSTFLAGS")}
    run = subprocess.run(["cargo", "run", "-q", "--profile", "play", "-p", "piedmont-os", "--example", "stunts-by-rule", "--", str(web.resolve())], cwd=RUST, env=env, capture_output=True, text=True)
    said = (run.stdout if run.returncode == 0 else run.stderr).strip().splitlines()[-1:] or [f"exit code {run.returncode}"]
    print(f"  stunts  {'' if run.returncode == 0 else 'FAILED: '}{said[0]}", flush=True)
    return run.returncode == 0
