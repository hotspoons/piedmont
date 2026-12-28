"""A listener that is not a person. It is asked, never trusted alone: measure.py has the other half.

How near a clip is to a description, by LAION's CLAP (Apache-2.0, on the CPU), and which of a few
things it must not be (speech, music) it is nearer to. Put the model's files in .cache/clap/ (README.md).
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from scipy import signal

HERE = Path(__file__).resolve().parent
NOT = ['a person speaking', 'music playing', 'a person singing', 'electronic beeps and synthesizer tones']


class Clap:
    def __init__(self, folder: Path = HERE / '.cache' / 'clap'):
        import torch
        from transformers import ClapFeatureExtractor, ClapModel, RobertaTokenizerFast
        torch.set_num_threads(8)  # the machine is shared
        self.torch = torch
        self.model = ClapModel.from_pretrained(str(folder), local_files_only=True).eval()
        self.ears = ClapFeatureExtractor.from_pretrained(str(folder), local_files_only=True)
        self.words = RobertaTokenizerFast.from_pretrained(str(folder), local_files_only=True)
        self.known: dict[str, np.ndarray] = {}

    def _unit(self, out) -> np.ndarray:
        v = out if isinstance(out, self.torch.Tensor) else out.pooler_output
        v = v.detach().numpy()
        return v / np.linalg.norm(v, axis=1, keepdims=True)

    def texts(self, t: list[str]) -> np.ndarray:
        new = [x for x in t if x not in self.known]
        if new:
            with self.torch.no_grad():
                e = self._unit(self.model.get_text_features(**self.words(new, padding=True, return_tensors='pt')))
            self.known.update(zip(new, e))
        return np.stack([self.known[x] for x in t])

    def sounds(self, clips: list[tuple[np.ndarray, int]]) -> np.ndarray:
        out = []
        for i in range(0, len(clips), 8):
            xs = []
            for x, sr in clips[i:i + 8]:
                y = signal.resample_poly(x, 48000 // sr, 1) if 48000 % sr == 0 else signal.resample(x, int(len(x) * 48000 / sr))
                xs.append((y / (np.abs(y).max() + 1e-9) * 0.7).astype(np.float32)[:480000])
            f = self.ears(xs, sampling_rate=48000, return_tensors='pt')
            with self.torch.no_grad():
                out.append(self._unit(self.model.get_audio_features(**f)))
        return np.concatenate(out)

    def score(self, clips: list[tuple[np.ndarray, int]], want: str) -> list[dict]:
        t = self.texts([want] + NOT)
        s = self.sounds(clips) @ t.T
        return [{'clap': round(float(r[0]), 3), 'other': round(float(r[1:].max()), 3), 'nearest_other': NOT[int(r[1:].argmax())]} for r in s]

