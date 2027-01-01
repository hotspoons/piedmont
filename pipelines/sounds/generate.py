"""Takes from a sound-effect model, one per question, kept on disk.

    SOUND_MODEL_URL=https://your-server pipelines/sounds/.venv/bin/python -I pipelines/sounds/generate.py [slot ...]

Asks for every take that slots.json lists and .cache/model/ does not have yet, two at a time. The server
is any that lists its models at GET /v1/models and answers POST /v1/audio/speech with a wav for
{model, ambient_sound, duration_seconds}, the way vLLM-Omni serves MOSS-SoundEffect. The model id comes
from that list. Its address comes from SOUND_MODEL_URL or from pipelines/sounds/.env.local
(ignored by git) and is written nowhere else. The model has no seed that holds, so the same question gives
another sound each time: the cache is what makes a build repeatable, and a take is never asked for twice.
Only the descriptions in slots.json are sent.
"""
from __future__ import annotations

import concurrent.futures as cf
import hashlib
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE = HERE / '.cache' / 'model'
MODEL = 'moss-soundeffect'
_model: str | None = None


def slots() -> dict:
    return json.loads((HERE / 'slots.json').read_text())['slots']


def takes(slot: str, s: dict) -> list[dict]:
    """Every take a slot asks for: its prompt, its length, its level if it has any, and where it is kept."""
    out = []
    for i, p in enumerate(s.get('prompts', [])):
        p = {'text': p} if isinstance(p, str) else p
        for n in range(p.get('takes', s.get('takes', 3))):
            seconds = p.get('seconds', s.get('seconds', 10))
            key = hashlib.sha256(f'{model_id()}|{p["text"]}|{seconds}|{n}'.encode()).hexdigest()[:20]
            out.append({'slot': slot, 'prompt': p['text'], 'seconds': seconds, 'level': p.get('level'), 'id': f'p{i}t{n}', 'path': CACHE / f'{key}.wav'})
    return out


def model_id() -> str:
    """The sound-effect model the server lists at GET /v1/models; that id is what POST /v1/audio/speech is given."""
    global _model
    if _model:
        return _model
    if not setting('SOUND_MODEL_URL'):
        _model = MODEL
        return _model
    try:
        req = urllib.request.Request(setting('SOUND_MODEL_URL') + '/v1/models')
        with urllib.request.urlopen(req, timeout=30, context=context()) as a:
            ids = [m['id'] for m in json.loads(a.read())['data']]
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, KeyError, TypeError):
        _model = MODEL  # bank.py only needs the cache key; generate.py will fail later if the server is gone
        return _model
    if MODEL in ids:
        _model = MODEL
    else:
        hit = [i for i in ids if 'sound' in i.lower() or 'moss' in i.lower()]
        if len(hit) != 1:
            raise SystemExit(f'no sound-effect model in {ids}')
        _model = hit[0]
    return _model


def setting(name: str) -> str:
    v = os.environ.get(name, '')
    f = HERE / '.env.local'
    if not v and f.exists():
        for line in f.read_text().splitlines():
            if line.startswith(name + '='):
                v = line.split('=', 1)[1].strip()
    return v.rstrip('/')


def context() -> ssl.SSLContext:
    c = ssl.create_default_context()
    if setting('SOUND_MODEL_INSECURE') == '1':  # a private server with a certificate of its own
        c.check_hostname = False
        c.verify_mode = ssl.CERT_NONE
    return c


def ask(t: dict) -> str:
    body = json.dumps({'model': model_id(), 'input': '', 'ambient_sound': t['prompt'], 'duration_seconds': t['seconds'], 'response_format': 'wav'}).encode()
    wait = 4.0
    for attempt in range(6):
        try:
            r = urllib.request.Request(setting('SOUND_MODEL_URL') + '/v1/audio/speech', data=body, headers={'content-type': 'application/json'})
            with urllib.request.urlopen(r, timeout=180, context=context()) as a:
                data = a.read()
            if data[:4] != b'RIFF' or len(data) < 4000:
                raise ValueError(f'{len(data)} bytes that are no wav')
            t['path'].parent.mkdir(parents=True, exist_ok=True)
            tmp = t['path'].with_suffix('.part')
            tmp.write_bytes(data)
            tmp.rename(t['path'])
            return 'made'
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as e:
            if isinstance(e, urllib.error.HTTPError) and e.code in (400, 401, 403, 404, 422):
                return f'refused ({e.code})'
            time.sleep(wait)
            wait = min(60, wait * 2)
    return 'failed'


def main(names: list[str]) -> int:
    all_slots = slots()
    unknown = [n for n in names if n not in all_slots]
    if unknown:
        raise SystemExit(f'unknown slot(s) {unknown}')
    want = [t for n in (names or all_slots) for t in takes(n, all_slots[n]) if not t['path'].exists()]
    if not want:
        print('every take is already here')
        return 0
    if not setting('SOUND_MODEL_URL'):
        raise SystemExit(f'{len(want)} takes to make and no SOUND_MODEL_URL (see README.md)')
    print(f'{len(want)} takes to make with {model_id()}')
    bad = 0
    with cf.ThreadPoolExecutor(2) as pool:
        for t, how in zip(want, pool.map(ask, want)):
            if how != 'made':
                bad += 1
                print(f'  {t["slot"]} {t["id"]}: {how}', flush=True)
    print(f'{len(want) - bad} made, {bad} not')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
