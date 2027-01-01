# Sounds

Which is which is in `listen.json`, and on the page `listen.html`.

## Made by a model

The slots whose `made` is `model` were made with [MOSS-SoundEffect](https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect) (OpenMOSS, version 1), whose code and weights are under the Apache License 2.0. That licence covers the model; it puts no terms on what the model makes, and its model card none either (read 2026-12-28). No recording was given to it: the clips come from the descriptions in `pipelines/sounds/slots.json` alone. The project claims no rights in them beyond its own licence. The crashes, guns, explosions and missile launch are among them.

## Recordings

The tires on dry road, whose `made` is `own`, are cut from recordings Rich Siomporas made, and he is glad to share them. The clips under `old/` were made by the model for the same slots; they are there to compare with; the game does not play them.

The bank used to ship CC0 cuts of the crashes, guns, explosions and missile launch. Those sources are listed so the earlier bank can still be accounted for; the game no longer plays them.

- **Impact Sounds** — Kenney, CC0 1.0. <https://kenney.nl/assets/impact-sounds>
- **Sci-fi Sounds** — Kenney, CC0 1.0. <https://kenney.nl/assets/sci-fi-sounds>
- **Gunshot sounds (CZ-52, Mosin Nagant, SKS, shotgun, recorded at a range)** — Tabasco, CC0 1.0. <https://opengameart.org/content/gunshot-sounds>
- **Impacts and guns SFX** — Eldritch Grim, CC0 1.0. <https://opengameart.org/content/impactsgunsfx>
- **BigSoundBank (individual files, each marked CC0 on its page)** — Joseph Sardin, CC0 1.0. <https://bigsoundbank.com>
  - #0500 Tire squeal <https://bigsoundbank.com/tire-squeal-s0500.html>
  - #2368 Screeching Tires #1 <https://bigsoundbank.com/screeching-tires-1-s2368.html>
  - #2369 Screeching Tires #2 <https://bigsoundbank.com/screeching-tires-2-s2369.html>
  - #2370 Screeching Tires #3 <https://bigsoundbank.com/screeching-tires-3-s2370.html>
  - #2371 Screeching Tires #4 <https://bigsoundbank.com/screeching-tires-4-s2371.html>
  - #1807 Explosion #1 <https://bigsoundbank.com/explosion-1-s1807.html>
  - #1808 Explosion #2 <https://bigsoundbank.com/explosion-2-s1808.html>
  - #1806 Explosion far away #2 <https://bigsoundbank.com/explosion-far-away-2-s1806.html>
  - #1023 Explosion far away #1 <https://bigsoundbank.com/explosion-far-away-s1023.html>
  - #0437 Shot Beretta M12 9mm <https://bigsoundbank.com/shot-beretta-m12-9-mm-s0437.html>
  - #0438 Shot in .357 Magnum <https://bigsoundbank.com/shot-in-357-magnum-9-mm-s0438.html>
  - #0397 Shot of Winchester Magnum XTR <https://bigsoundbank.com/shot-of-winchester-magnum-xtr-s0397.html>
  - #0532 Shotgun: Shots <https://bigsoundbank.com/shotgun-shots-s0532.html>
- **Rocket launch (made in Audacity from noise — the only CC0 launch that sounds like one)** — qubodup, CC0 1.0. <https://opengameart.org/content/rocket-launch>
- **SSE Library: SWOOSHES (archive.org item SSE_Library_SWOOSHES)** — Sound Studio Effects / USC Optical Sound Effects Library, uploaded to the Internet Archive, CC0 1.0 (the item's licenseurl). <https://archive.org/details/SSE_Library_SWOOSHES>
  - #fireworks-launch WHSH-FIREWORKS Fireworks launching swooshes <https://archive.org/download/SSE_Library_SWOOSHES/WHOOSH/WHSH-FIREWORKS_Fireworks%20launching%20swooshes_CS_USC.wav>
- **Rich's own recordings (pipelines/sounds/own/README.md): the Lotus pirouette at an autocross, the Subaru's speed scrub and squeal** — Rich Siomporas, his own, free to share. <https://www.youtube.com/watch?v=qUrz6KlLzkc>

The slot each clip serves is in `bank.json`; a world, vehicle or actor may replace any slot with its own clips (see docs/dev/specs/SOUNDS.md).
