# Baker Engine Docs

## Reading order (start here)

About an hour, start to finish:

1. **[ARCHITECTURE.md](./ARCHITECTURE.md)** (15 min): what the engine is, the locked decisions and why, the six layers and their import rules, the contracts, budgets, gates, status, and the decisions log. Everything else hangs off this.
2. **[ROADMAP.md](./ROADMAP.md)** (10 min): M1 (Churn runs on the engine), M2 (the pixel preset through a Pokemon-style slice), M3 (Spellbox keeps its own engine and borrows the renderer-free layers), and the **open questions that need your answers**.
3. **[modules/](./modules/)** (25 min): one reference per layer, in dependency order:
   - [kernel.md](./modules/kernel.md): the rules contract, the RNG, replay. The most important one.
   - [math.md](./modules/math.md): easing, the tween primitive, OKLCH color, deterministic trig.
   - [pixel.md](./modules/pixel.md): pixel art as data.
   - [runtime.md](./modules/runtime.md): clock, fixed-step loop, store, settings, profiler.
   - [render.md](./modules/render.md): Stage, InstancedLayer, picking, the dev page.
   - [audio.md](./modules/audio.md): recipes, modal strikes, the mixer.
   - [music.md](./modules/music.md): `audio/music`: songs written as data, the notation, the instruments and drums, the player, the numbers a song is checked by.
   - [input.md](./modules/input.md): keys, mouse, wheel and gamepad as a game's actions; pointer lock.
   - [nav.md](./modules/nav.md): path graphs, A*, routes, the hop cycle.
   - [physics.md](./modules/physics.md): baked flights, and swept-box collision with the character slide move.
   - [play.md](./modules/play.md): how actors touch, hit and affect each other: reactions, effects, items, throws, strikes, spawners, the event stream.
   - [art.md](./modules/art.md): the toon look, rigs, Bun the rabbit, crowd folk.
   - [world.md](./modules/world.md): crowds, spawning, the backdrop clock, ad screens and viewability.
   - [scenes.md](./modules/scenes.md): Central Park.
   - [fx.md](./modules/fx.md): bursts, rain and snow through the lens, painted fields.
   - [terrain.md](./modules/terrain.md): heightfield land from a map of classes, stamps, erosion.
   - [icons.md](./modules/icons.md): game icons as path data; finding them, extracting a game's own, credits.
   - [tools.md](./modules/tools.md): commands, the architecture test, dev pages, headless screenshots.
4. **[PROVENANCE.md](./PROVENANCE.md)** (5 min): where every file came from and what changed.
5. **[GLOSSARY.md](./GLOSSARY.md)**: look terms up as you go.

## Guides

- **[guides/using-baker-in-a-game.md](./guides/using-baker-in-a-game.md):** installing the engine into a game, Vite and TypeScript setup, packaging and deploy, the shape of a Baker game. (Tested once, by Churn's park backdrop.)
- **[guides/growing-the-engine.md](./guides/growing-the-engine.md):** when code belongs in the engine, and the step-by-step for extracting it.

## Research

Dated snapshots: read for background and for what is left to extract; ARCHITECTURE.md and ROADMAP.md win where they differ.

- **[research/engine-extraction.md](./research/engine-extraction.md):** the study that led to Baker Engine (2026-10-15): what each game is good at, the proposed layering, the pixel preset, what not to build.
- **[research/churn-inventory.md](./research/churn-inventory.md):** every Churn module still to extract (host, server, scene, pieces, input, audio, tooling), with what each needs.
- **[research/spellbox-inventory.md](./research/spellbox-inventory.md):** every Spellbox system, classified, with the battle core it could borrow and Spellbox's own tech-debt list.
- **[research/world-systems.md](./research/world-systems.md):** living backdrops on a budget (2026-10-19): closed-form motion, crowds, paths, physics, cameras, ad screens and viewability, budgets.
- **[research/2026-12-17-sports-framework.md](./research/2026-12-17-sports-framework.md):** turns, dice, a carried ball and a field in `play`, and a turn's ruling played back as motion (2026-12-17), for Ensonya's Sports Ball and any NPC that interacts by turns.
- **[research/creature-craft.md](./research/creature-craft.md):** building cute characters in code (2026-10-19): SDF bodies, shape language, the Dutch rabbit, the hop cycle, Mii-simple crowds, outlines, and an agent's iteration workflow. The reference library for design tooling.

## Keeping these true

- ARCHITECTURE.md's **Status** and **Decisions log** change in the same change as the code they describe.
- A new module gets a `modules/` doc, a PROVENANCE.md row, and a dev page if it draws or plays anything.
- When the real system and a doc disagree, trust the system and fix the doc.
