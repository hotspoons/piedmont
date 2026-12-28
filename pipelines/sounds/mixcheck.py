"""What came out of the speakers, measured: the .wav files probes/sound.mjs records.

    pipelines/sounds/.venv/bin/python -I pipelines/sounds/mixcheck.py shots/sound/*.wav

For each: the peak and how many samples are flat at the top (clipping); the loudness and the quietest and loudest
0.4 s; how much of it is silence; the largest change from one 0.4 s to the next; clicks, which are single steps far
larger than the steps for 20 ms about them; and seams: does the spectrum change at the same place every time round of a
loop that was playing? The probe's own .jsonl beside the recordings says which were. Each of their lengths is tried as a
period, and the least change that falls at one place in every round is given in standard deviations over the other
places, `seam_sd`; `chance_sd` is what the worst of forty lengths that belong to no loop gets. A seam stands well over it.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402

import measure as M  # noqa: E402

BANK = HERE.parent.parent / 'apps' / 'game' / 'public' / 'sounds' / 'bank.json'


def check(path: str, lengths: dict[float, str]) -> dict:
    x, sr = sf.read(path, dtype='float32', always_2d=True)
    m = x.mean(axis=1)
    if not np.abs(x).max():
        return {'file': Path(path).name, 'seconds': round(len(x) / sr, 1), 'silent': 1.0}
    w = int(0.4 * sr)
    e = 10 * np.log10(np.maximum(1e-12, np.array([(m[i:i + w] ** 2).mean() for i in range(0, len(m) - w, w // 2)])))
    step = np.abs(np.diff(m, 2))
    hop = int(0.02 * sr)
    n = len(step) // hop
    b = np.sort(step[: n * hop].reshape(n, hop), axis=1)
    clicks = np.nonzero((b[:, -1] > 0.02) & (b[:, -1] > 12 * b[:, int(hop * 0.9)]))[0]
    mel = M.mel(m, sr)
    dt = len(m) / sr / mel.shape[1]
    flux = np.sqrt((np.diff(mel, axis=1) ** 2).mean(axis=0))
    def fold(seconds: float) -> float:
        p = int(round(seconds / dt))
        rounds = len(flux) // p if p else 0
        if rounds < 3:
            return 0.0
        # the least change of all the rounds at each place, a frame to either side forgiven: a seam is there every time
        near = np.maximum(flux, np.maximum(np.roll(flux, 1), np.roll(flux, -1)))
        f = near[: rounds * p].reshape(rounds, p).min(axis=0)
        return float((f.max() - f.mean()) / (f.std() + 1e-9))

    worst = max(((fold(s), name) for s, name in lengths.items()), default=(0.0, ''))
    own = [s for s in lengths if len(m) / sr / s >= 3]
    chance = max((fold(s) for s in np.linspace(min(own), max(own) + 0.5, 40) if all(abs(s - o) > 0.06 for o in own)), default=0.0) if own else 0.0
    return {'file': Path(path).name, 'seconds': round(len(x) / sr, 1), 'peak_db': round(20 * np.log10(float(np.abs(x).max())), 1),
            'clipped': int((np.abs(x) > 0.999).sum()), 'lufs': round(M.loudness(m, sr, True), 1), 'quietest_db': round(float(e.min()), 1), 'loudest_db': round(float(e.max()), 1),
            'silent': round(float((e < -75).mean()), 3), 'jump_db': round(float(np.abs(np.diff(e)).max()), 1), 'clicks': len(clicks), 'click_at': [round(float(c * 0.02), 2) for c in clicks[:6]],
            'seam_sd': round(worst[0], 1), 'chance_sd': round(chance, 1), 'seam_of': worst[1]}


if __name__ == '__main__':
    bank = json.loads(BANK.read_text())['slots']
    for f in map(Path, sys.argv[1:]):
        live = set()
        for log in f.parent.glob('*.jsonl'):
            for line in log.read_text().splitlines():
                at = json.loads(line)
                if 'live' in at and f.name.startswith(f'{log.stem}-{at["place"]}-'):
                    live = {x.split(' ')[0] for x in at['live'] if not x.endswith(' 0.000')}
        lengths = {c['s']: f'{k} {c["file"]}' for k, v in bank.items() if v.get('loop') and k in live for c in v['clips']}
        print(json.dumps(check(str(f), lengths)))
