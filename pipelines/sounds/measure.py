"""What can be said about a clip without hearing it. Numbers only; whether it is any good is for ears.

Shots: where the event starts and ends, how fast it rises and falls, how far it stands over the noise.
Loops: how steady it is, and whether the place where its end meets its beginning can be told from the rest.
Both: clipping, DC, loudness, where the energy sits, how much of a tone it is.
"""
from __future__ import annotations

import numpy as np
from scipy import signal

EPS = 1e-10


def db(v) -> np.ndarray:
    return 20 * np.log10(np.maximum(np.abs(v), EPS))


def frames(x: np.ndarray, sr: int, win: float) -> np.ndarray:
    """RMS of each `win` seconds"""
    w = max(1, int(win * sr))
    n = len(x) // w
    return np.sqrt((x[: n * w].astype(np.float64).reshape(n, w) ** 2).mean(axis=1) + EPS ** 2) if n else np.zeros(1)


def _k(sr: int) -> list:
    """ITU-R BS.1770 K weighting at any rate: the head's shelf, then the low cut"""
    out = []
    g, q, fc = 3.999843853973347, 0.7071752369554196, 1681.974450955533
    k = np.tan(np.pi * fc / sr)
    vh = 10 ** (g / 20)
    vb = vh ** 0.4996667741545416
    a0 = 1 + k / q + k * k
    out.append(([(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0], [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]))
    q, fc = 0.5003270373238773, 38.13547087602444
    k = np.tan(np.pi * fc / sr)
    a0 = 1 + k / q + k * k
    out.append(([1, -2, 1], [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]))
    return out


def loudness(x: np.ndarray, sr: int, loop: bool) -> float:
    """LUFS. A loop's is the mean over all of it; a shot's its loudest 400 ms, silence round it if it is shorter."""
    y = x.astype(np.float64)
    if not loop:
        y = np.pad(y, int(0.4 * sr))
    for b, a in _k(sr):
        y = signal.lfilter(b, a, y)
    if loop:
        p = (y ** 2).mean()
    else:
        w = int(0.4 * sr)
        c = np.concatenate([[0.0], np.cumsum(y ** 2)])
        p = ((c[w:] - c[:-w]) / w).max()
    return float(-0.691 + 10 * np.log10(max(p, 1e-12)))


def mel(x: np.ndarray, sr: int, hop: float = 0.02, bands: int = 28) -> np.ndarray:
    """dB in `bands` bands spaced as the ear spaces them, one column a hop"""
    n = 1024 if sr <= 24000 else 2048
    f, _, z = signal.stft(x, fs=sr, nperseg=n, noverlap=n - int(hop * sr), boundary=None, padded=False)
    p = np.abs(z) ** 2
    m = lambda h: 2595 * np.log10(1 + h / 700)
    edges = 700 * (10 ** (np.linspace(m(60), m(sr / 2 * 0.96), bands + 2) / 2595) - 1)
    w = np.maximum(0, np.minimum((f[None] - edges[:-2, None]) / (edges[1:-1] - edges[:-2])[:, None], (edges[2:, None] - f[None]) / (edges[2:] - edges[1:-1])[:, None]))
    return 10 * np.log10(w @ p + 1e-12)


def tone(x: np.ndarray, sr: int) -> tuple[float, int]:
    """0 noise … 1 a pure tone: the height of the autocorrelation's best peak at 60 Hz–4 kHz, the middle of all
    frames; and the pitch it stands for. Of peaks nearly as high the shortest, or every tone is also its octaves below."""
    w = int(0.05 * sr)
    out, hz = [], []
    loud = frames(x, sr, 0.05)
    for i in np.nonzero(loud > loud.max() * 0.2)[0][:200]:
        s = x[i * w:(i + 1) * w].astype(np.float64)
        s = (s - s.mean()) * np.hanning(len(s))
        f = np.fft.rfft(s, 2 * len(s))
        r = np.fft.irfft(np.abs(f) ** 2)[: len(s)]
        lo, hi = max(2, int(sr / 4000)), int(sr / 60)
        # past the first dip below zero, or the main lobe counts as a tone
        neg = np.nonzero(r[:hi] < 0)[0]
        lo = max(lo, neg[0]) if len(neg) else hi
        if lo >= hi:
            out.append(0.0)
            continue
        q = r[lo:hi]
        out.append(float(q.max() / (r[0] + EPS)))
        k = np.nonzero((q[1:-1] >= q[:-2]) & (q[1:-1] >= q[2:]) & (q[1:-1] > 0.85 * q.max()))[0]
        hz.append(sr / (lo + (k[0] + 1 if len(k) else int(q.argmax()))))
    return (float(np.median(out)) if out else 0.0), round(float(np.median(hz))) if hz else 0


def line(x: np.ndarray, sr: int) -> tuple[int, float]:
    """The strongest narrow line of the spectrum: where it is, and how many dB it stands over what is round it"""
    n = min(len(x), 2048)
    f, _, z = signal.stft(x, fs=sr, nperseg=n, noverlap=n // 2, boundary=None, padded=False)
    p = np.median(10 * np.log10(np.abs(z) ** 2 + 1e-14), axis=1)
    over = p - signal.medfilt(p, 41 if n == 2048 else 11)
    ok = (f > 150) & (f < min(9000, sr * 0.45)) & (p > p.max() - 25)
    if not ok.any():
        return 0, 0.0
    k = int(np.argmax(np.where(ok, over, -99)))
    return round(float(f[k])), round(float(over[k]), 1)


def common(x: np.ndarray, sr: int) -> dict:
    f, p = signal.welch(x, sr, nperseg=min(2048, len(x)))
    p = p + 1e-20
    c = float((f * p).sum() / p.sum())
    cum = np.cumsum(p) / p.sum()
    near = np.abs(x) > 0.985 * max(EPS, np.abs(x).max())
    t, hz = tone(x, sr)
    line_hz, line_db = line(x, sr)
    flat = int((near[1:] & near[:-1] & (np.abs(np.diff(x)) < 1e-4)).sum())
    return {
        'centroid': round(c),
        'spread': round(float(np.sqrt((((f - c) ** 2) * p).sum() / p.sum()))),
        'low90': round(float(f[np.searchsorted(cum, 0.05)])), 'high90': round(float(f[min(len(f) - 1, np.searchsorted(cum, 0.95))])),
        'flatness': round(float(np.exp(np.log(p).mean()) / p.mean()), 4),
        'tone': round(t, 3), 'pitch': hz, 'line_hz': line_hz, 'line_db': line_db,
        'dc': round(float(abs(x.mean())), 5),
        'clipped': flat,
    }


def train(x: np.ndarray, sr: int, loop: bool = False) -> dict:
    """What made tires sound like trains: a note held still (a horn), most of the weight low down under a level that
    does not move (wheels on rails). `hold`: s the strongest line stays within a third of a semitone; `rumble`: the share
    of the energy under 700 Hz; `swing`: dB from the quietest twentieth of the 50 ms levels to the loudest."""
    if loop:
        # a note may be held over the place where it goes round
        x = np.concatenate([x, x[:sr]])
    n = int(sr * 0.064) // 2 * 2
    n = min(n, len(x))
    f, _, z = signal.stft(x, sr, nperseg=n, noverlap=max(0, n - int(sr * 0.016)), nfft=4 * n, boundary=None, padded=False)
    p = np.abs(z) ** 2
    lo, hi = np.searchsorted(f, 200), np.searchsorted(f, min(6000, sr * 0.45))
    q = p[lo:hi]
    top, all_ = f[lo:hi][q.argmax(axis=0)], q.sum(axis=0)
    top = top[all_ > all_.max() * 0.02]
    run = best = 1
    for a, b in zip(top, top[1:]):
        run = run + 1 if abs(12 * np.log2(b / a)) < 0.35 else 1
        best = max(best, run)
    g, w = signal.welch(x, sr, nperseg=min(2048, len(x)))
    e = db(frames(x, sr, 0.05))
    return {'hold': round(best * 0.016, 2), 'rumble': round(float(w[g < 700].sum() / (w.sum() + 1e-20)), 2), 'swing': round(float(np.percentile(e, 95) - np.percentile(e, 5)), 1)}


# ---------------------------------------------------------------- shots

def events(x: np.ndarray, sr: int, gap: float, rise_db: float = 9.0) -> list[tuple[int, int]]:
    """Where things happen in a take: from each onset to where it has died away or the next begins"""
    hop = 0.005
    e = db(frames(x, sr, hop))
    top = e.max()
    floor = np.percentile(e, 10)
    w = int(hop * sr)
    back = int(0.06 / hop)
    out: list[int] = []
    for i in range(len(e)):
        before = e[max(0, i - back):i].mean() if i else floor
        if e[i] > max(top - 22, floor + 8) and e[i] - before > rise_db and (not out or (i - out[-1]) * hop > gap):
            out.append(i)
    spans = []
    for k, i in enumerate(out):
        end = out[k + 1] - 2 if k + 1 < len(out) else len(e)
        peak = i + int(np.argmax(e[i:min(end, i + int(max(gap, 0.3) / hop))]))
        smooth = np.convolve(e[peak:end], np.ones(9) / 9, 'same')
        quiet = np.nonzero(smooth < max(e[peak] - 42, floor + 3))[0]
        j = min(end, peak + (int(quiet[0]) + 6 if len(quiet) else end))
        spans.append((max(0, i * w - int(0.004 * sr)), min(len(x), j * w)))
    return spans


def second(e: np.ndarray, k: int) -> float:
    """Is there another blow in it? The loudest moment 60 ms or more from the peak that has a dip of 6 dB between, in dB under the peak"""
    best = -60.0
    for way in (e[k:], e[k::-1]):
        low = np.minimum.accumulate(way)
        far = np.arange(len(way)) >= 12
        hit = far & (way - low > 6)
        if hit.any():
            best = max(best, float(way[hit].max() - e[k]))
    return round(best, 1)


def shot(x: np.ndarray, sr: int) -> dict:
    hop = 0.005
    e = db(frames(x, sr, hop))
    k = int(np.argmax(e))
    start = int(np.argmax(e > e[k] - 20))
    after = np.convolve(e[k:], np.ones(5) / 5, 'same')
    d20 = np.nonzero(after < e[k] - 20)[0]
    return {**common(x, sr), 'seconds': round(len(x) / sr, 3), 'lufs': round(loudness(x, sr, False), 1),
            'onset_ms': round(start * hop * 1000), 'attack_ms': round((k - start + 1) * hop * 1000),
            'decay_ms': round((int(d20[0]) if len(d20) else len(after)) * hop * 1000),
            'second_db': second(e, k), 'drop_db': round(float(e[k] - e[int(len(e) * 0.5):max(int(len(e) * 0.75), int(len(e) * 0.5) + 1)].mean()), 1),
            # how far the end has come down from the loudest moment: a tail cut off in the middle stays high
            'tail_db': round(float(e[k] - np.median(e[-6:])), 1)}


# ---------------------------------------------------------------- loops

def close(seg: np.ndarray, n: int, over: int) -> np.ndarray:
    """`n` samples that go round: what comes after them is folded over their beginning. The two are added so that
    the sum is as loud as either, whatever they have in common (all for a tone in step, nothing for noise)."""
    loop = seg[:n].astype(np.float64).copy()
    a, b = seg[:over].astype(np.float64), seg[n:n + over].astype(np.float64)
    r = float(np.clip((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + EPS), 0, 1))
    t = np.linspace(0, 1, over, endpoint=False)
    up, down = np.sin(t * np.pi / 2), np.cos(t * np.pi / 2)
    loop[:over] = (a * up + b * down) / np.sqrt(up ** 2 + down ** 2 + 2 * r * up * down)
    return loop.astype(np.float32)


def seam(loop: np.ndarray, sr: int, over: int) -> dict:
    """The join against the rest of the loop. `seam_z`: how far the change of spectrum across the join and the
    crossfade stands over the changes everywhere else, in their own standard deviations; `seam_db`: how far the
    level over the crossfade is from the loop's; `join_sd`: the change over the
    20 ms at the join, in standard deviations over the loop's others; `click`: the step at the join over the steps within 5 ms of it."""
    two = np.concatenate([loop, loop])
    m = mel(two, sr)
    hop = len(two) / sr / m.shape[1]
    k = 4  # 80 ms against the 80 ms after it
    c = np.cumsum(np.pad(m, ((0, 0), (1, 0))), axis=1)
    mean = (c[:, k:] - c[:, :-k]) / k
    flux = np.sqrt(((mean[:, k:] - mean[:, :-k]) ** 2).mean(axis=0))
    at = np.arange(len(flux)) * hop + k * hop
    mid = len(loop) / sr
    near = (at > mid - 0.06) & (at < mid + over / sr + 0.06)
    rest = (at > 0.3 + over / sr) & (at < mid - 0.2)
    z = (flux[near].max() - flux[rest].mean()) / (flux[rest].std() + 0.05) if near.any() and rest.any() else 9.0
    # the highest of the few near the join against the highest a stretch as long usually has anywhere
    w = max(1, int(near.sum()))
    usual = [flux[rest][i:i + w].max() for i in range(0, max(1, int(rest.sum()) - w), max(1, w // 2))] or [flux.max()]
    d = np.abs(np.diff(two))
    j = len(loop) - 1
    e = int(0.005 * sr)
    lev = db(np.sqrt((loop[:over].astype(np.float64) ** 2).mean())) - db(np.sqrt((loop.astype(np.float64) ** 2).mean()))
    # and over 20 ms, just where it goes round, which is what the ear is told by a tick
    quick = np.sqrt((np.diff(m, axis=1) ** 2).mean(axis=0))
    i, w = int(round(mid / hop)), int(round(mid / hop)) - 4
    others = quick[3:3 + w]
    tick = (quick[max(0, i - 2):i + 3].max() - others.mean()) / (others.std() + 0.05)
    # the greatest change anywhere: one part of a take that sounds like another thing than the rest of it
    return {'jump': round(float(np.percentile(flux, 99.5)), 1), 'seam_z': round(float(z), 2), 'seam_over_usual': round(float(flux[near].max() / (np.percentile(usual, 90) + EPS)), 2),
            'seam_db': round(float(lev), 2), 'join_sd': round(float(tick), 1), 'click': round(float(d[j] / (np.percentile(np.concatenate([d[j - e:j], d[j + 1:j + e]]), 99) + EPS)), 2)}


def steady(x: np.ndarray, sr: int) -> dict:
    e = db(frames(x, sr, 0.1))
    m = mel(x, sr)
    third = m.shape[1] // 3
    drift = np.sqrt(((m[:, :third].mean(axis=1) - m[:, -third:].mean(axis=1)) ** 2).mean())
    return {'level_sd': round(float(e.std()), 2), 'level_range': round(float(np.percentile(e, 98) - np.percentile(e, 2)), 1), 'drift': round(float(drift), 2)}


def highpass(x: np.ndarray, sr: int, hz: float) -> np.ndarray:
    return signal.sosfiltfilt(signal.butter(3, hz, 'highpass', fs=sr, output='sos'), x.astype(np.float64)).astype(np.float32) if hz else x


def even(x: np.ndarray, sr: int, most_db: float = 9.0) -> np.ndarray:
    """The slow swells taken out (over about half a second), so that a stretch of a take can go round"""
    w = 0.05
    e = db(frames(x, sr, w))
    e = np.convolve(np.pad(e, 6, 'edge'), np.hanning(13) / np.hanning(13).sum(), 'valid')
    g = np.clip(np.median(e) - e, -most_db, most_db)
    at = (np.arange(len(g)) + 0.5) * w * sr
    return (x * 10 ** (np.interp(np.arange(len(x)), at, g) / 20)).astype(np.float32)


def loops(x: np.ndarray, sr: int, seconds: tuple[float, float], over_s: float = 0.35, lively: bool = False, most: int = 2) -> list[tuple[np.ndarray, dict]]:
    """The steadiest stretches of a take, their two ends as alike as can be found, closed. `seconds` is the length
    wanted and the shortest that will do. No two of them share more than half of themselves."""
    e = db(frames(x, sr, 0.05))
    m = mel(x, sr)
    hop = 0.02
    k = int(over_s / hop)
    lengths = [n for n in (seconds[0], (seconds[0] * 2 + seconds[1]) / 3, (seconds[0] + seconds[1] * 2) / 3, seconds[1]) if n + over_s < len(x) / sr - 0.25]
    top = np.percentile(e, 90)
    best = []
    for n in lengths:
        for s in np.arange(0.12, len(x) / sr - n - over_s - 0.05, 0.05):
            i, j = int(s / hop), int((s + n) / hop)
            if j + k > m.shape[1]:
                break
            span = e[int(s / 0.05):int((s + n + over_s) / 0.05)]
            # the quiet part of a take, and one with a hole in it, are not what was asked for
            if np.median(span) < top - 14 or span.min() < np.median(span) - (24 if lively else 14):
                continue
            third = (j - i) // 3
            ends = np.sqrt(((m[:, i:i + k].mean(axis=1) - m[:, j:j + k].mean(axis=1)) ** 2).mean())
            drift = np.sqrt(((m[:, i:i + third].mean(axis=1) - m[:, j - third:j].mean(axis=1)) ** 2).mean())
            best.append((ends + 0.6 * drift + (0.3 if lively else 1.0) * span.std() - 2.0 * n / seconds[0], s, n))
    best.sort()
    out, taken = [], []
    for _, s, n in best:
        if len(out) >= most:
            break
        if any(min(s + n, b) - max(s, a) > 0.5 * min(n, b - a) for a, b in taken):
            continue
        taken.append((s, s + n))
        part = x[int(s * sr):int((s + n + over_s + 0.03) * sr)]
        if not lively:
            part = even(part, sr)
        n0, over = int(n * sr), int(over_s * sr)
        # slide the end a little to where the waves are most in step: a tone must not beat with itself
        ref = part[:over].astype(np.float64)
        slide = [(float((ref * part[n0 + d:n0 + d + over]).sum()), d) for d in range(-int(0.02 * sr), int(0.028 * sr), 2) if n0 + d + over <= len(part)]
        d = max(slide)[1]
        loop = close(part, n0 + d, over)
        loop -= loop.mean()
        out.append((loop, {**common(loop, sr), 'seconds': round(len(loop) / sr, 3), 'lufs': round(loudness(loop, sr, True), 1), **steady(loop, sr), **seam(loop, sr, over)}))
    return out
