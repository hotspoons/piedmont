# sounds — the game's sound bank

Two makers, one bank (`apps/game/public/sounds/bank.json`). The design — slots, per-vehicle and per-actor
overrides, what plays when — is [docs/dev/specs/SOUNDS.md](../../docs/dev/specs/SOUNDS.md).

- **`slots.json`** is the one list: every slot the game plays, the family whose volume it is under, what it is for, and
  how it is made.
- **`generate.py`** asks a sound-effect model for the takes that list wants and keeps them in `.cache/model/`.
- **`bank.py`** cuts, measures and chooses among them, and writes the clips, the manifest, `report.json` (the figures of
  every candidate that passed, and why each of the others did not), `listen.json` and the game's `audio/slots.ts`.
- **`build.py`** cuts the tires on dry road from the owner's recordings. The crashes, guns, explosions and missile launch are made by the model, like the rest of the effects.
- **`marks.json`** is what somebody listening threw out. `bank.py` never keeps it again.
- **`apps/game/public/sounds/listen.html`** plays every take of every slot, and keeps a list of the bad ones. Numbers
  choose; ears have the last word.

```bash
python3 -m venv pipelines/sounds/.venv
pipelines/sounds/.venv/bin/pip install soundfile numpy scipy matplotlib torch transformers
P="pipelines/sounds/.venv/bin/python -I"
$P pipelines/sounds/generate.py                 # the takes that are not here yet
$P pipelines/sounds/bank.py                     # judge, choose, write: everything a model makes
$P pipelines/sounds/bank.py step.gravel         # one slot
$P pipelines/sounds/bank.py --trains            # does a tire of the bank sound like a train? SOUNDS.md, The tyres
$P pipelines/sounds/bank.py --look              # spectrograms of what was kept, in .cache/look
$P pipelines/sounds/build.py tire.skid          # the tires on dry road, from the owner's recordings; --list has them
```

## The model

Any server that lists its models at `GET /v1/models` and answers `POST /v1/audio/speech` with a wav for
`{model, ambient_sound, duration_seconds}`, as vLLM-Omni serves
[MOSS-SoundEffect](https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect) (version 1; Apache 2.0). `generate.py` reads the
model id from `/v1/models` and sends that id to the speech route. Say where the server is
in the environment or in `pipelines/sounds/.env.local`, which git ignores:

```
SOUND_MODEL_URL=https://…
SOUND_MODEL_INSECURE=1     # only for a private server with a certificate of its own
```

It answers in mono at 24 kHz, so nothing in these clips is above 12 kHz. It takes a `seed` and does not hold to it: the
same question gives another sound every time, and the cache is what makes a build repeatable.

What works, from the takes measured so far:

- Few words, and only what is wanted. "Tires screeching." gives tyres. "…, no engine, no music" gives engines.
- Six seconds for something steady, three for one short event. In fourteen it tells a story: a car comes, passes, goes.
- Many takes. Of the first 174 stretches of tyre squeal ten passed. A take of six seconds takes the server under a second.

CLAP (LAION, `laion/clap-htsat-unfused`, Apache 2.0) scores each candidate against words. Put the files of its Hugging
Face page in `pipelines/sounds/.cache/clap/`; it runs on the processor.

## A slot in `slots.json`

| field | |
| --- | --- |
| `family`, `say` | whose volume it is under (`world`, `weather`, `vehicles`, `weapons`), and what it is for: the editor shows it |
| `from` | the script that cuts it, for a slot that is not made by a model; it has none of the fields below |
| `prompts` | what is asked for: words, or `{text, level, takes, seconds}` |
| `takes`, `seconds` | how many of each prompt, how long |
| `kind` | `shot`: every event of a take is a candidate. `loop`: its steadiest stretches are, closed |
| `length` / `clip` | a loop's wanted and shortest length; a shot's shortest and longest, s |
| `keep`, `lufs` | how many to ship, how loud |
| `ordered` | the prompts' `level`s are steps from light to heavy, and the game crossfades them |
| `lively` | it is meant to come and go (birds, waves): its level is left as it is and may vary more |
| `hp` | everything under this many Hz is cut first |
| `clap`, `clap_min`, `near` | the words it is scored against, the least score, and which wrong things it may be near |
| `expect` | the least and most of any figure in `report.json`: `centroid`, `tone`, `pitch`, `line_db`… |
| `jump`, `attack`, `gap`, `rise`, `per` | how much a loop may change within itself, dB; how slowly a shot may rise, ms; s between events; dB one stands over what was before it; candidates a take |
| `once` | a shot that is one blow: how many dB another one in it must be under the first, and how many it must be down by its second half |
| `spread` | how far under the best score a take may be and still be kept (0.16) |

## Engines

    node pipelines/sounds/engines.mjs check [vehicle ...]   # is every recipe's note the right one? docs/dev/specs/SOUNDS.md, Engines
    node pipelines/sounds/engines.mjs bake                  # the traffic's engines, from the simulator, into .cache/engines
    pipelines/sounds/.venv/bin/python -I pipelines/sounds/bank.py --engines   # and from there into the bank

A slot with `engine` in `slots.json` is one of them: `of` is a vehicle with a recipe or one of the simulator's scripts, with `rpm`
and `pedal`, 0 to 1. `length` is how long the loop is, s.
