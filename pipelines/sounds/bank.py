"""The part of the sound bank that a model made: from the takes generate.py keeps to public/sounds.

    pipelines/sounds/.venv/bin/python -I pipelines/sounds/bank.py [slot ...]   # judge, choose, write
    pipelines/sounds/.venv/bin/python -I pipelines/sounds/bank.py --look       # a sheet of spectrograms per slot in .cache/look
    pipelines/sounds/.venv/bin/python -I pipelines/sounds/bank.py --engines    # the traffic's engines, after `node engines.mjs bake`
    pipelines/sounds/.venv/bin/python -I pipelines/sounds/bank.py --trains     # does a tire of the bank sound like a train?
    pipelines/sounds/.venv/bin/python -I pipelines/sounds/bank.py --page       # listen.json, slots.ts and the credits only

For every slot in slots.json that has prompts: cut the candidates out of the takes (every event of a take for a
shot, the best closed stretch for a loop), measure them (measure.py), ask CLAP how near they are to the words
(judge.py), throw out what fails a rule, and keep the best few. report.json has the figures for all
that passed, and for the ones thrown out the reasons. A slot nothing passed for is reported and left as it was: never filled with
the least bad.
"""
from __future__ import annotations

import concurrent.futures as cf
import io
import json
import os
import sys
from pathlib import Path

os.environ.setdefault('OMP_NUM_THREADS', '1')
import numpy as np  # noqa: E402

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # python -I leaves the script's own folder out
import soundfile as sf  # noqa: E402

import generate  # noqa: E402
import measure as M  # noqa: E402

ROOT = HERE.parent.parent
OUT = ROOT / 'apps' / 'game' / 'public' / 'sounds'
CACHE = HERE / '.cache'
REPORT = HERE / 'report.json'
# what somebody listening threw out: file -> what they said. It outranks every figure
MARKS = HERE / 'marks.json'
CEILING = 10 ** (-1.5 / 20)


def cut_shots(x: np.ndarray, sr: int, s: dict) -> list[np.ndarray]:
    lo, hi = s['clip']
    out = []
    for a, b in M.events(x, sr, s.get('gap', 0.35), s.get('rise', 9)):
        y = x[a:min(b, a + int(hi * sr))].copy()
        if len(y) < lo * sr:
            continue
        y -= y.mean()
        n = min(len(y) // 2, int(0.0015 * sr))
        y[:n] *= np.linspace(0, 1, n)
        # what is left of it fades over its last fifth, so a tail cut short is no click
        t = max(int(0.012 * sr), int(len(y) * 0.2))
        y[-t:] *= np.cos(np.linspace(0, np.pi / 2, t)) ** 2
        out.append(y.astype(np.float32))
    return out[: s.get('per', 6)]


def faults(m: dict, s: dict) -> list[str]:
    bad = []
    if m['clipped'] > 12:
        bad.append(f'{m["clipped"]} flat-topped samples')
    if m['dc'] > 0.01:
        bad.append(f'DC {m["dc"]}')
    for k, (lo, hi) in s.get('expect', {}).items():
        if not lo <= m[k] <= hi:
            bad.append(f'{k} {m[k]} is outside {lo}–{hi}')
    if s['kind'] == 'loop':
        if m['seam_over_usual'] > 1.35:
            bad.append(f'the join shows: {m["seam_over_usual"]} times the usual change')
        if abs(m['seam_db']) > (3 if s.get('lively') else 1.5):
            bad.append(f'the join is {m["seam_db"]} dB off the rest')
        if m['jump'] > s.get('jump', 14 if s.get('lively') else 6):
            bad.append(f'changes by {m["jump"]} dB somewhere')
        if m['join_sd'] > 4.5:
            bad.append(f'a tick where it goes round, {m["join_sd"]} sd over the rest')
        if m['click'] > 2.5:
            bad.append(f'a step at the join {m["click"]} times the ones beside it')
        if m['level_sd'] > (5 if s.get('lively') else 3):
            bad.append(f'level wanders {m["level_sd"]} dB')
        if m['drift'] > 5:
            bad.append(f'its sound drifts {m["drift"]} dB')
    else:
        if m['tail_db'] < 12:
            bad.append(f'the end is only {m["tail_db"]} dB down')
        # one foot, one blow: not two of them, and not a rustle that goes on
        if s.get('once') and m['second_db'] > -s['once'][0]:
            bad.append(f'another blow {m["second_db"]} dB under the first')
        if s.get('once') and m['drop_db'] < s['once'][1]:
            bad.append(f'only {m["drop_db"]} dB down after half of it')
        if m['attack_ms'] > s.get('attack', 400):
            bad.append(f'rises over {m["attack_ms"]} ms')
    if m['clap'] < s.get('clap_min', 0.12):
        bad.append(f'CLAP {m["clap"]}')
    if m['other'] > m['clap'] and m['nearest_other'] not in s.get('near', []):
        bad.append(f'nearer to "{m["nearest_other"]}"')
    return bad


# the tires that sing. What is wet or thrown up may hiss evenly
SINGING = {'tire.squeal.loop', 'tire.howl.loop', 'tire.lock.loop', 'tire.spin.loop', 'tire.truck.loop'}


def trains(m: dict, slot: str) -> list[str]:
    """A tire that sounds like a train, by measure.train. The bounds lie beside the owner's recordings, and are met by
    eight of the ten takes he marked."""
    bad, loop = [], slot.endswith('.loop')
    if m['hold'] > 0.35:
        bad.append(f'like a train: holds one note for {m["hold"]} s')
    if slot in SINGING and m['swing'] < 2.5:
        bad.append(f'like a train: drones, its level moves by {m["swing"]} dB only')
    elif loop and m['rumble'] > 0.4 and m['swing'] < 3:
        bad.append(f'like a train: {round(m["rumble"] * 100)} % of it under 700 Hz, and its level moves by {m["swing"]} dB only')
    return bad


def worth(m: dict, s: dict) -> float:
    """What orders the ones that passed: mostly how near they are to the words, then how clean"""
    v = m['clap'] - 0.3 * max(0, m['other'])
    if s['kind'] == 'loop':
        v -= 0.02 * max(0, m['seam_over_usual'] - 1) + 0.015 * m['level_sd'] * (0.4 if s.get('lively') else 1) + 0.01 * m['drift'] + 0.02 * abs(m['seam_db'])
    else:
        v += 0.001 * min(40, m['tail_db'])
    return v


def cut(job: tuple[str, dict, dict]) -> list[dict]:
    slot, s, t = job
    out = []
    if t['path'].exists():
        x, sr = sf.read(str(t['path']), dtype='float32', always_2d=True)
        x = M.highpass(x.mean(axis=1), sr, s.get('hp', 0))
        if s['kind'] == 'loop':
            got = M.loops(x, sr, tuple(s['length']), s.get('over', 0.35), s.get('lively', False))
        else:
            got = [(y, M.shot(y, sr)) for y in cut_shots(x, sr, s)]
        out = [{'id': t['id'] + f'e{i}', 'take': t['id'], 'level': t['level'], 'x': y, 'sr': sr, 'm': m} for i, (y, m) in enumerate(got)]
    return out


def candidates(slot: str, s: dict) -> list[dict]:
    with cf.ProcessPoolExecutor(8) as pool:
        return [c for got in pool.map(cut, [(slot, s, t) for t in generate.takes(slot, s)]) for c in got]


def choose(got: list[dict], s: dict) -> list[dict]:
    """The best few that passed; a shot's from as many different takes as there are"""
    keep = []
    for level in sorted({c['level'] for c in got}, key=lambda v: -1 if v is None else v):
        ok = sorted((c for c in got if c['level'] == level and not c['faults']), key=lambda c: -c['worth'])
        picked, seen = [], {}
        while ok and len(picked) < s['keep']:
            c = min(ok, key=lambda c: (seen.get(c['take'], 0), -c['worth'])) if s['kind'] == 'shot' else ok[0]
            ok = [o for o in ok if o is not c]
            seen[c['take']] = seen.get(c['take'], 0) + 1
            # far below the best is no variation, it is another sound
            if picked and c['worth'] < picked[0]['worth'] - s.get('spread', 0.16):
                continue
            # two loops out of one take are one sound
            if s['kind'] == 'loop' and seen[c['take']] > 1:
                continue
            picked.append(c)
        keep += picked
    return keep


def level(x: np.ndarray, sr: int, lufs: float, loop: bool) -> np.ndarray:
    y = x * 10 ** ((lufs - M.loudness(x, sr, loop)) / 20)
    top = float(np.abs(y).max())
    return (y * (CEILING / top) if top > CEILING else y).astype(np.float32)


def folder(slot: str) -> Path:
    return OUT / slot.replace('.', '-')


def put(path: Path, y: np.ndarray, sr: int, kind: dict, was: bytes | None) -> None:
    """An encoder stamps every file it writes with a number of its own: what sounds the same stays the file it was"""
    sf.write(str(path), y, sr, compression_level=0.6, **kind)
    if was and len(was) == path.stat().st_size and np.array_equal(sf.read(io.BytesIO(was))[0], sf.read(str(path))[0]):
        path.write_bytes(was)


def heard(z: np.ndarray, sr: int) -> np.ndarray:
    """What comes back from the encoder"""
    f = io.BytesIO()
    sf.write(f, z, sr, format='OGG', subtype='VORBIS', compression_level=0.6)
    f.seek(0)
    return sf.read(f, dtype='float32')[0]


def tick(z: np.ndarray, sr: int) -> float:
    """How far it is heard to go round, M.seam's join_sd"""
    return M.seam(heard(z, sr), sr, int(0.05 * sr))['join_sd']


def turned(y: np.ndarray, sr: int) -> np.ndarray:
    """A loop begun where the encoder leaves no tick at its ends. It has no beginning of its own, so any will do;
    the first, unless what comes back from the encoder is heard to go round."""
    best = (tick(y, sr), 0)
    for k in [*range(4, 64, 4), *(k for k in range(1, 64) if k % 4)]:
        if best[0] < 3:
            break
        by = k * len(y) // 64
        best = min(best, (tick(np.roll(y, -by), sr), by))
    return np.roll(y, -best[1])


def write(slot: str, s: dict, keep: list[dict]) -> dict:
    d = folder(slot)
    d.mkdir(parents=True, exist_ok=True)
    had = {f.name: f.read_bytes() for f in d.iterdir()}
    for old in d.iterdir():
        old.unlink()
    clips = []
    for c in keep:
        y = level(c['x'], c['sr'], s['lufs'], s['kind'] == 'loop')
        if s['kind'] == 'loop':
            y = turned(y, c['sr'])
        name = (f'l{c["level"]}-' if c['level'] is not None else '') + c['id']
        for ext, kind in (('ogg', {'format': 'OGG', 'subtype': 'VORBIS'}), ('mp3', {'format': 'MP3', 'subtype': 'MPEG_LAYER_III'})):
            put(d / f'{name}.{ext}', y, c['sr'], kind, had.get(f'{name}.{ext}'))
        clips.append({'file': f'{d.name}/{name}.ogg', 's': round(len(y) / c['sr'], 3), 'rms': round(float(np.sqrt((y ** 2).mean())), 4),
                      'peak': round(float(np.abs(y).max()), 3), 'lufs': round(M.loudness(y, c['sr'], s['kind'] == 'loop'), 1),
                      **({'level': c['level']} if c['level'] is not None else {})})
    return {'desc': s['say'], **({'loop': True} if s['kind'] == 'loop' else {}), **({'ordered': True} if s.get('ordered') else {}), **({'cycle': True} if s.get('cycle') else {}), 'clips': clips}


def series(x: np.ndarray, sr: int, s: dict) -> np.ndarray:
    """What CLAP is played: one step is no footsteps, so a short sound is heard four times, as it will be in the game"""
    if s['kind'] == 'loop' or len(x) > 0.7 * sr:
        return x
    return np.tile(np.pad(x, (0, max(0, int(0.6 * sr) - len(x)))), 4)


def run(names: list[str], all_slots: dict) -> int:
    from judge import Clap
    clap = Clap()
    marks = json.loads(MARKS.read_text())
    report = json.loads(REPORT.read_text()) if REPORT.exists() else {}
    path = OUT / 'bank.json'
    bank = json.loads(path.read_text())
    empty = []
    for slot in names:
        s = all_slots[slot]
        got = candidates(slot, s)
        if got:
            for c, r in zip(got, clap.score([(series(c['x'], c['sr'], s), c['sr']) for c in got], s.get('clap', s['say']))):
                c['m'].update(r)
        for c in got:
            c['faults'] = faults(c['m'], s)
            if slot.startswith('tire.'):
                c['m'].update(M.train(c['x'], c['sr'], s['kind'] == 'loop'))
                c['faults'] += trains(c['m'], slot)
            name = f'{folder(slot).name}/' + (f'l{c["level"]}-' if c['level'] is not None else '') + c['id']
            if name in marks:
                c['faults'].append(f'marked by ear: {marks[name]}')
            c['worth'] = round(worth(c['m'], s), 3)
        keep = choose(got, s)
        kept = {id(c) for c in keep}
        report[slot] = {'words': s.get('clap', s['say']), 'candidates': [{'id': c['id'], **({'level': c['level']} if c['level'] is not None else {}), 'kept': id(c) in kept, 'worth': c['worth'], **({'faults': c['faults']} if c['faults'] else c['m'])} for c in got]}
        levels = {c['level'] for c in got}
        missing = [v for v in levels if not any(c['level'] == v for c in keep)]
        print(f'{slot:26s} {len(got):3d} cut, {sum(not c["faults"] for c in got):3d} passed, {len(keep):2d} kept' + (f'  NOTHING for level {missing}' if missing else ''), flush=True)
        if not keep or missing:
            empty.append(slot)
            continue
        bank['slots'][slot] = write(slot, s, keep)
    bank['slots'] = dict(sorted(bank['slots'].items()))
    path.write_text(json.dumps(bank, indent=1) + '\n')
    REPORT.write_text('{\n' + ',\n'.join(f'{json.dumps(k)}: {{"words": {json.dumps(v["words"])}, "candidates": [\n' + ',\n'.join('  ' + json.dumps(c, ensure_ascii=False) for c in v['candidates']) + '\n]}' for k, v in sorted(report.items())) + '\n}\n')
    if empty:
        print('nothing good enough for: ' + ', '.join(empty))
    return 1 if empty else 0


def engines(all_slots: dict) -> None:
    """What engines.mjs recorded from the simulator: nothing to choose, only its level to set and its ends to keep quiet"""
    path = OUT / 'bank.json'
    bank = json.loads(path.read_text())
    for slot, s in all_slots.items():
        if 'engine' in s:
            x, sr = sf.read(str(CACHE / 'engines' / f'{slot}.wav'), dtype='float32')
            bank['slots'][slot] = write(slot, s, [{'x': x - x.mean(), 'sr': sr, 'level': None, 'id': 'sim'}])
            print(slot, bank['slots'][slot]['clips'][0], flush=True)
    bank['slots'] = dict(sorted(bank['slots'].items()))
    path.write_text(json.dumps(bank, indent=1) + '\n')


def note(got: dict | None, clips: list) -> dict:
    """What the measuring says of a slot, in one plain line, and whether it is one to listen to first."""
    if not got and clips and clips[0]['file'].endswith('/sim.ogg'):
        return {'weak': False, 'note': 'Its note was checked against the engine speed (engines.mjs check).'}
    if not got:
        return {'weak': False, 'note': 'Recorded, not made here: it was not measured against anything.' if clips else 'Nothing kept.'}
    all_ = got['candidates']
    ok = [c for c in all_ if not c.get('faults')]
    match = sorted(c['clap'] for c in ok if c['kept'])
    mid = match[len(match) // 2] if match else 0
    why = []
    if len(clips) < 2:
        why.append('only one take is good enough, so it is always the same one')
    if len(ok) < 0.12 * len(all_):
        why.append('most takes were thrown away')
    if mid < 0.2:
        why.append('the ones kept only faintly match the words asked for')
    return {'weak': bool(why), 'note': f'{len(ok)} of {len(all_)} takes passed; match to the words {mid:.2f}' + (': ' + ', and '.join(why) if why else '') + '.'}


def page(all_slots: dict) -> None:
    """listen.json: everything the listening page shows. And the list of slots the game's code reads."""
    bank = json.loads((OUT / 'bank.json').read_text())['slots']
    old = OUT / 'old'
    report = json.loads(REPORT.read_text()) if REPORT.exists() else {}
    marks = json.loads(MARKS.read_text())
    slots = [{'slot': k, 'family': s['family'], 'say': s['say'], 'made': 'model' if 'prompts' in s else 'simulator' if 'engine' in s else 'own' if s.get('own') else 'recording', 'loop': bool(bank.get(k, {}).get('loop')),
              **note(report.get(k), bank.get(k, {}).get('clips', [])),
              'clips': bank.get(k, {}).get('clips', []), 'old': [f'old/{f.parent.name}/{f.name}' for f in sorted((old / k.replace('.', '-')).glob('*.ogg'))]} for k, s in all_slots.items()]
    (OUT / 'listen.json').write_text(json.dumps({'slots': slots, 'bad': marks}, ensure_ascii=False, separators=(',', ':')) + '\n')
    q = lambda t: "'" + t.replace('\\', '\\\\').replace("'", "\\'") + "'"
    ts = ['// Generated by pipelines/sounds/bank.py --page from pipelines/sounds/slots.json. Change it there.', '',
          '/** slot → the family whose slider it is under, and what it is for */', 'export const SLOTS = {']
    ts += [f'  {q(k)}: [{q(s["family"])}, {q(s["say"])}],' for k, s in all_slots.items()]
    ts += ['} as const', '', '/** the traffic\'s engines: the slot and the rpm it was recorded at, slowest first */', 'export const ENGINE_LOOPS = {']
    kinds: dict[str, list[str]] = {}
    for k, s in all_slots.items():
        if 'engine' in s:
            kinds.setdefault(k.split('.')[1], []).append(f'{{ slot: {q(k)}, rpm: {s["engine"]["rpm"]} }}')
    ts += [f'  {k}: [{", ".join(v)}],' for k, v in kinds.items()]
    ts += ['} as const', '']
    (ROOT / 'apps/game/src/game/audio/slots.ts').write_text('\n'.join(ts))


def check(all_slots: dict) -> int:
    """--trains: every tire clip of the bank as it is shipped, against the rule for trains"""
    n = 0
    for slot in all_slots:
        if slot.startswith('tire.'):
            for f in sorted(folder(slot).glob('*.ogg')):
                x, sr = sf.read(str(f), dtype='float32')
                m = M.train(x, sr, slot.endswith('.loop'))
                bad = trains(m, slot)
                n += bool(bad)
                print(f'{slot:18s} {f.stem:22s} hold {m["hold"]:4.2f} s  under 700 Hz {m["rumble"]:4.2f}  swing {m["swing"]:4.1f} dB  {"; ".join(bad) or "ok"}')
    return n


def look(names: list[str], all_slots: dict) -> None:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    (CACHE / 'look').mkdir(parents=True, exist_ok=True)
    for slot in names:
        files = sorted(folder(slot).glob('*.ogg'))
        if not files:
            continue
        cols = 4
        rows = -(-len(files) // cols)
        fig, axes = plt.subplots(rows, cols, figsize=(16, 2.1 * rows), squeeze=False)
        for ax in axes.flat:
            ax.axis('off')
        for ax, f in zip(axes.flat, files):
            x, sr = sf.read(str(f))
            # a loop is drawn from its middle to its middle, so its join is in the middle of the picture
            if all_slots[slot].get('kind') == 'loop':
                x = np.roll(x, len(x) // 2)
            ax.specgram(x + 1e-9 * np.random.randn(len(x)), NFFT=512, Fs=sr, noverlap=384, cmap='magma', vmin=-120, vmax=-30)
            ax.set_ylim(0, 12000)
            ax.set_title(f'{slot} {f.stem} {len(x) / sr:.2f}s', fontsize=8)
        plt.tight_layout()
        fig.savefig(CACHE / 'look' / f'{slot}.png', dpi=60)
        plt.close(fig)


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    slots = generate.slots()
    bad = [a for a in args if a not in slots or 'prompts' not in slots[a]]
    if bad:
        raise SystemExit(f'not made by a model: {bad}')
    names = args or [k for k, s in slots.items() if 'prompts' in s]
    if '--engines' in sys.argv:
        engines(slots)
        page(slots)
        sys.exit(0)
    if '--trains' in sys.argv:
        sys.exit(1 if check(slots) else 0)
    if '--look' in sys.argv:
        look(names, slots)
        sys.exit(0)
    code = 0 if '--page' in sys.argv else run(names, slots)
    page(slots)
    sys.exit(code)
