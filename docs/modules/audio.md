# audio: live synthesized sound

`baker-engine/audio` · browser, Web Audio · `src/audio/` · tests: `test/audio.test.ts`

Every sound effect is synthesized live from a recipe: no audio files, so no asset bytes, no license risk, and no two plays exactly alike. The model began as cuelume (MIT, vendored in Spellbox) and grew in Churn: pulse waves, two-operator FM, and modal synthesis of struck materials. Music is the radio (`radio.ts`): it plays a game's tracks, which may be files or synthesis. Songs written as data and the synthesizer that plays them are `audio/music`, a subpath of its own with its own doc ([music.md](./music.md)).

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

## The radio (`radio.ts`)

A game's music: one track crossfades into the next, at its natural end (2 s) and on a skip (0.6 s). From Churn's radio, with Spellbox's scripted triggers made first-class as `hold`. It does not know what plays a track: each `Track` opens a `Deck`, which is an audio file (`fileDeck(url, loop)`) or a game's own synthesizer (Ensonya's songs are written in code and played by its deck).

```ts
const radio = new Radio({
  tracks: [{ key: 'road', title: 'The Long Road', artist: 'Ensonya', genre: 'The map', credit: null, open: (loop) => fileDeck('/music/road.mp3', loop) }],
  storageKey: 'mygame.radio.v1',
  reserved: ['battle'],                 // out of rotation until the player puts it in
})
radio.install({ skip: 'Backquote' })    // start on the first gesture, quiet in a hidden tab, save on exit, the skip key
radio.toggle(); radio.skip(); radio.skip(-1); radio.select('road')
radio.setLevel(0.6); radio.setMaster(0) // the saved music level; a game's master or mute over it, not saved
radio.setPlaylist(['road'])             // what fits the game now, for the `auto` mode
radio.setMode('scenes')                 // the player's choice: 'auto', 'own', or only what a scene plays
const release = radio.hold(['battle'])  // a scene takes the radio: its tracks go round until release()
radio.subscribe(redraw); radio.onTrack((t) => toast(t.title))
```

- **Decks.** `play` (rejects until the browser allows sound), `pause`, `fade(to, seconds)`, `setVolume`, `seek`, `position`, `duration` (0 for one that never ends), `close`. The radio opens a new deck for every track it starts and closes it when it has faded out.
- **Holds.** `hold(keys)` plays those tracks in order and round, whatever the rotation and shuffle say; one key alone is opened with `loop` true. The player's own track is paused where it was and fades back in on the release. A second hold replaces the first, whose release then does nothing. A hold changes what plays, never whether: with the music paused it is silent. The player's own `select` ends a hold.
- **Rotation.** Each track is in or out; at least one stays in. `reserved` tracks start out. Skipping from a track that is out of rotation goes to the first track going forward and the last going back.
- **Modes.** What plays between holds, `setMode(mode)`, the player's to choose and saved:
  - `auto`: the tracks the game says fit its state now, `setPlaylist(keys)` (day or night, a level, whose turn). The track playing is not cut short; the next comes from the new list. With no playlist, or one that names no track the radio has, it is the player's ticks. `setInRotation` in `auto` copies the game's list as it stands into the player's own and changes the mode to `own`, so a menu can show the game's list as ticks and let a tick take it over.
  - `own`: the tracks the player ticked. The default, unless the game passes `mode: 'auto'`.
  - `scenes`: nothing, so the only music is a hold's, which fades in from silence and leaves silence behind: battle music with the radio otherwise quiet. `current` is null between holds, `skip` does nothing, and `toggle` still switches all music on and off. `select` is asking for music again and changes the mode to `own`.
- **Keys.** `install({ skip, toggle })` takes `KeyboardEvent.code` values. A held key, a key with Ctrl, Alt or Meta, and a key typed into a field (through shadow roots too) do nothing.
- **Saved.** `{ on, track, shuffle, mode, off, seen, at, level }` under the game's `storageKey`: a reload carries on from the same place in the same track. The game's playlist is not saved; the game says it again. `seen` is every track the save has known, so a `reserved` track a game adds later starts out of a returning player's rotation, as it does for a new one; a save from before `seen` counts a reserved track as known only if it is out.
- **Two tabs.** They share the saved settings and follow each other's (the level, the mode, shuffle, the rotation); a level changed in one is applied in the other. Whether a tab plays, its track and its place are its own while it runs: one tab's pause or pick does not change what the other says it is playing. All of it is still saved, so the next visit carries on from the tab that wrote last, and a tab that never played writes no place.

What changed from Churn's, each a bug there: a tab hidden during a crossfade left the outgoing track playing part-way down until the tab came back; the first-gesture listeners were removed even when the browser refused that gesture, so the music stayed off; a key left in `off` from an older track list counted toward "everything is off"; "previous" from a track out of rotation went to the wrong track; two quick picks announced both tracks. Churn keeps its own copy until it chooses to switch.

## Tests

`scale` (root, octaves up and down, steps); `renderStrike` produces a finite, normalized buffer as long as its decay, and two strikes from one source never render identical samples. The radio is tested over a fake deck with fake timers (`test/radio.test.ts`, 31 tests): crossfades, the end of a track, rotation, shuffle, a refused start, levels, the three modes, saves that meet a new track, a second tab and every `hold` case. The engine and mixer need a real `AudioContext` and are exercised in `dev/stage.html` (click the floor). **Not yet checked by ear in Baker**; the engine and mixer are Churn's shipped sound, and the radio's `fileDeck` has not played a file yet (Ensonya drives the radio with a synthesized deck).

## Not here yet

UI sounds through shadow DOM (`ui-sounds.ts`), Spellbox's per-layer pan, tremolo and vibrato, and its sound studio. See `research/churn-inventory.md` and `research/spellbox-inventory.md`.
