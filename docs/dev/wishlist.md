# Wishlist

For after the port ([rust-plan.md](rust-plan.md)), unless it says otherwise. Nothing here is promised or has an order yet. Each line says what is wanted and what it would lean on.

## Ways to play

- **VR** through OpenXR, in the native app. Two views at the headset's rate; a cockpit view for every vehicle; the menu and HUD as things in the world.
- **Force feedback** for steering wheels in the native app: the pull of the front tyres, kerbs, the surface, the loss of grip. The car's physics knows these forces already.
- **Playing together** over Cloudflare Workers and Durable Objects. Places are sent as longitude, latitude and height, or with the map's name (see "Worlds that touch" in rust-parity.md).
- **Worlds and games from Piedmont servers**: several servers in one catalogue, sign-in with OIDC, a packaged world editor.

## Characters

- **Pigeons** as a character to play. They are not birds but robots planted by the government, and it should show: a tell-tale lens, a charging spot on the power line, a report to headquarters.
- **A box turtle** to play: slow, low, and shut tight in its shell when something comes at it.

## Games to ship with the engine

- **Find them in the city** (a first example game). You are sent into a city to find certain people. They show up with a beacon, and you tag them with a laser. The laser also harms things when it is held on them for long.

## A world that answers

- **A thousand things people say.** Whenever they are threatened, hurt or bothered, people say something funny, in many voices, picked at random and not twice in a row. Lines are written and looked through first, then spoken by a speech model, and kept as a bank of sounds with the text beside them, by mood and occasion (threatened, hit, nearly hit, stared at, robbed of the car, bitten by a fox). No real person's voice is copied.
- **Damage by explosions** to buildings, and perhaps to roads and earth: holes in walls, craters, rubble. The rule for things that break (trees, poles, barriers) comes first and is the ground for this.
- **Trains** that run on the railways.
- **Neighbouring worlds joined at their edges** while the game runs, with nothing baked again (see "Worlds that touch" in rust-parity.md).

## High quality models

- **A test with really good vehicle models** (`.glb`), once vehicle files with their own models load in Rust (wave 4 of the plan). Two, three and four wheels are found and rigged by themselves, with a suspension that moves as that kind does: fork and swing arm, single front or rear wheel, wishbone, strut, solid axle; steering, brakes and doors where the model has them. The web game's tool for it is the start ([specs/PLAN-RIGGING.md](specs/PLAN-RIGGING.md)). Passed when a model from outside drives without anybody touching it by hand, or says plainly what it could not find.
