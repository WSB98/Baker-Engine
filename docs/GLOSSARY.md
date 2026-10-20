# Glossary

Terms used across the engine and its games, in the sense the code means them.

| Term | Meaning |
|---|---|
| **Actor** | Who sends an intent: a player's seat, or the host itself (`'system'` in Churn) for clock-driven intents. |
| **Ambient motion** | Idle animation (bobbing, swaying) that keeps a low frame rate going when nothing else animates. Gated in shaders by `uAmbient`. |
| **Applied** | The reducer's answer: `{ ok: true, state, events }` or `{ ok: false, reason }`. |
| **Authority / host** | The process that owns the true state, runs every intent through the rules, and sends each viewer their view plus events. A Web Worker in single player, a Durable Object online. Not yet in the engine (M1). |
| **Bus** | A mixer channel with its own level: `ui` for interface sounds, `game` for the rest. |
| **Cue** | A sound to play: a name, its parameters, and a delay. Presentation code produces lists of cues; the mixer plays them. |
| **Dev page** | A page under `dev/` that exercises engine layers in a real browser, with URL presets and a `window.baker` hook. |
| **Draft** | A private mutable deep copy of state for one reducer call; dropped on refusal. |
| **Event** | Something that happened, returned by the reducer. Public: any viewer may see any event. Presentation animates events. |
| **Extract, don't design** | The engine's founding rule: modules enter from a working game, and that game moves onto them. |
| **FrameClock** | The presentation clock. Everything that animates reads it; freezing it pins every animation. |
| **GameRules** | The interface a game's rules implement: `version`, `create`, `apply`, `view`. |
| **IndexedImage** | Pixel art as palette indices (`Uint8Array`, 0 transparent). The GPU-ready form of the glyph format. |
| **InstancedLayer** | The batching primitive: one draw call for a family of similar things, animated from per-instance attributes. Sync or ring mode. |
| **Intent** | A request to change the game, sent by an actor. Clients send intents, never state. |
| **Intent log** | The ordered list of accepted `[actor, intent]` pairs. With the init, it is the save. |
| **Layer (architecture)** | One of the engine's source folders (`kernel`, `math`, `pixel`, `runtime`, `render`, `audio`), with rules on what it may import. |
| **Layer (render)** | An `InstancedLayer`; context makes clear which is meant. |
| **Mixer** | A game's sound player: its sound table, settings, buses, throttles and scheduling. |
| **Pure** | No DOM, timers, ambient randomness or wall-clock time. Pure code runs identically everywhere. |
| **Recipe** | A sound as data: layers of tone, noise, FM and strikes with envelopes. |
| **Reducer** | `apply(state, actor, intent)`: the one function through which all game change happens. |
| **Render on demand** | The stage renders only while something animates (`wake(until)`), and sleeps at zero frames otherwise. |
| **Ring mode** | Fire-and-forget use of an InstancedLayer: each `emit` stamps a start and duration into `aSpan`, and the GPU animates it. |
| **Seat** | A player's position in a game; in Churn, 0 to 7. A viewer is usually a seat. |
| **Stage** | Renderer, orthographic camera and render-on-demand loop, plus camera moves and hooks. |
| **Sync mode** | Mirror use of an InstancedLayer: `sync(items)` rewrites every instance from a list. |
| **Tween** | A start time and a duration (plus an ease), read against a clock: `progress(tween, now)`. |
| **uTime** | The shader uniform carrying the stage clock's time, shared by every material on a stage. |
| **View** | What one viewer may see of the state: `view(state, viewer)`. Never the RNG, never others' hidden information. |
| **Wake** | `stage.wake(until)`: render now and keep rendering until `until`. |
