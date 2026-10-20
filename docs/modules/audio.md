# audio: live synthesized sound

`baker-engine/audio` · browser, Web Audio · `src/audio/` · tests: `test/audio.test.ts`

Every sound effect is synthesized live from a recipe: no audio files, so no asset bytes, no license risk, and no two plays exactly alike. The model began as cuelume (MIT, vendored in Spellbox) and grew in Churn: pulse waves, two-operator FM, and modal synthesis of struck materials. Music is separate (a game's radio of licensed tracks) and not part of this layer yet.

## Recipes (`recipe.ts`)

A recipe is a list of layers plus an optional pan and reverb send:

| Layer kind | What it is | Typical use |
|---|---|---|
| `tone` | an oscillator (`sine`, `triangle`, `square`, NES-style `pulse25`/`pulse12`) with an optional pitch glide | blips, coins, UI ticks |
| `noise` | filtered noise (low/high/band-pass, notch) with an optional filter sweep | swishes, hits, rain |
| `fm` | two-operator FM whose index decays: bright attack, pure tail | bells, chimes |
| `strike` | a struck resonator rendered by modal synthesis | tiles, wood, glass, metal |

Each non-strike layer has an attack/decay envelope (`at`, `a`, `d`, `peak`) and no sustain, so every sound ends on its own.

Helpers:
- `scale(root, steps)`: a degree function. `scale(293.66, [0, 2, 4, 7, 9])` is D major pentatonic; degree 5 is an octave up. When every tonal sound in a game picks notes from one scale, sounds that overlap are always consonant.
- `semitone(root, n)`, `jitter(rand, amount)`, `detune(rand, f, cents)`: per-play variation.
- `PLATE`, `WOOD`: partial ratios for a thin struck plate and a wooden bar.

## Modal strikes (`modal.ts`)

`renderStrike(strike, sampleRate, rand)` renders a struck resonator to samples: a sum of exponentially decaying sines at the material's partial ratios, plus a contact click (shorter and brighter for a harder strike) and an optional low "thock". Every call re-rolls each partial's tuning, level and decay a little, so the timbre changes hit to hit and never sounds like one sample replayed. Each partial is a two-multiply recurrence instead of `Math.sin`, so a strike renders in well under a millisecond. Output is normalized, so loudness follows `force` and `peak`, not how many partials rang.

## The engine (`engine.ts`)

`AudioEngine` owns the Web Audio graph: one lazily created context; a `ui` bus and a `game` bus, each with its own level, into a gentle high-pass and a limiter (so a burst of hits never clips); one shared room reverb that recipes send to; a 24-voice cap that fades the oldest voice out fast to make room. Noise reads from one buffer made at unlock, at a random offset; strikes render to small buffers. `play(recipe, delay, bus)` does nothing before unlock or in a hidden tab, and never throws into the click that triggered it.

Games normally use it through the mixer.

## The mixer (`mixer.ts`)

A game's one way to make sound:

```ts
const sounds = {
  hover: (rand: Rand): Recipe => ({ layers: [{ kind: 'tone', f: detune(rand, 880, 8), d: 0.04, peak: 0.08 }] }),
  tile: (rand: Rand, degree: number): Recipe => ({ layers: [{ kind: 'strike', strike: { f: deg(degree), ratios: PLATE, ... } }], send: 0.3 }),
}
const mixer = new Mixer({ sounds, storageKey: 'mygame-sound', ui: ['hover'], gaps: { hover: 40, tile: 30 } })
mixer.install()                        // unlock on first gesture, suspend in hidden tabs, save on exit
mixer.play('tile', 3)                  // parameters type-checked against the recipe
mixer.cues([mixer.cue('tile', 1), after(0.12, mixer.cue('tile', 3))])
mixer.setLevels({ master: 0.7 }); mixer.setMuted(true)
```

- **Typed parameters.** `play('tile', 3)` is checked against `tile`'s signature; `play('tile')` is a type error.
- **Buses.** Names listed in `ui` play on the interface bus; the rest on the game bus. Each has a level in the player's settings.
- **Throttles.** `gaps` sets the least time between two immediate plays of one sound, so sweeping the pointer across buttons ticks rather than buzzes. Delayed (choreographed) cues are not throttled.
- **Lookahead.** Cues more than 0.1 s away are made just before they play, not when scheduled, so a long choreography doesn't fill the voice cap before it starts.
- **Settings.** `{ muted, master, ui, game }`, persisted under the game's own `storageKey` with `Persisted`. Optional `muteCues` play a sound on mute and unmute.

Cues are how presentation code says what to play: a pure function from `(view before, view after, events)` to a list of cues (Churn's `cuesFor`) keeps sound decisions testable in Node.

## Tests

`scale` (root, octaves up and down, steps); `renderStrike` produces a finite, normalized buffer as long as its decay, and two strikes from one source never render identical samples. The engine and mixer need a real `AudioContext` and are exercised in `dev/stage.html` (click the floor). **Not yet checked by ear in Baker**; the same code is Churn's shipped sound.

## Not here yet

Churn's radio (crossfading music with a track manifest), UI sounds through shadow DOM (`ui-sounds.ts`), Spellbox's per-layer pan, tremolo and vibrato, and its sound studio. See `research/churn-inventory.md` and `research/spellbox-inventory.md`.
