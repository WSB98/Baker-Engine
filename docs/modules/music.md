# audio/music: songs written as data, played by synthesis

`baker-engine/audio/music`. A song is a data file: a key, a metre, its parts and its sections, written as short text patterns. `arrange` turns it into timed notes, a kit of synthesized instruments plays them, and a deck hands the result to the `Radio` (`audio.md`). No samples and no package. It lives inside the `audio` layer and imports `math` and the radio's `Deck` shape only; games import it by its own subpath so a page that plays no music never downloads it.

Written for Ensonya RTS and moved here on 2026-12-16 (`PROVENANCE.md`). Ensonya's 25 songs are the worked examples (`src/client/audio/music/songs/` in that repository), and its `docs/music-guide.md` is the composing workflow: brief, draft check, measuring a render, recipes by style.

Nobody who has written for it could hear the result but the owner. The method follows from that: write from theory, check by numbers (`analysis.ts`), render offline and measure the level, and say plainly what was not heard.

## The files

- **`notation.ts`**, pure (no Web Audio; runs in Node). The shapes `Song`, `Part`, `Section`, `Voice`, `Drum`, `Mode`, `Tonic`; `arrange(song)` gives an `Arrangement` (`notes`, `hits`, `chords`, `bars`, `sections`, `duration`, `loopAt`, `loopEnd`, all in seconds from the start); `parsePattern` reads one melodic pattern and throws with the place and the count when a bar is short; `consonance(song)` is the share of the tune's on-beat notes that are in the chord; `tonicMidi`, `hz`; the pattern helpers `once`, `stretch`, `lift`; the tables `MODES` and `DRUMS`.
- **`kit.ts`**, Web Audio. `createKit(ctx, seed)` gives a `Kit`: `voice(part, dest, t, note)` and `hit(drum, dest, t, vel)` build one note's oscillators, noise and filters at the moment it is scheduled, and `drive(amount)` is an overdrive for a bus. It takes any `BaseAudioContext`, so the same code plays live and renders offline.
- **`player.ts`**, Web Audio. `createMix(ctx, seed)` is the mix every song shares (a generated hall, a peak limiter, the level). A `Desk` owns it: `liveDesk()` for a page, which makes its audio context on the first click or key and rests the audio thread when nothing plays, or `fixedDesk(mix)` over an offline context. `createDeck(desk, song, arrangement, options)` gives a `SongDeck`, which is a radio `Deck` plus `schedule(until)` for offline renders; `options.loop` goes round from the loop point, `options.only` plays some parts alone for measuring. `lengthOf(arrangement)` is the song with the hall's tail. For meters there are two places to listen: `Mix.meter`, the whole mix after the limiter and its trim and before the level (what an offline render measures, whatever the volume), and `options.tap`, which is handed each run's stems by part name, with `drums` for the kit: the dry sound as it leaves its strip, with its level and pan, before the ducking, its hall and echo, and the limiter. A run ends at a pause or a seek and its nodes with it, so `tap` is called again for the next, and a meter lets go of the old nodes then (what was scheduled ahead still sounds into them for 0.4 s).
- **`analysis.ts`**, pure. `rub(song, arrangement)`: seconds of two pitched notes a semitone apart, in any octave, per second of music. `rubPairs`: the same by pair of parts, to find which two. `tuneShape(arrangement, part)`: a tune's note count, range, steps and leaps, first note and how often its most repeated four-note shape returns. `endsOpen`: the loop's last chord is not the tonic, so a loop is pulled round (with an ending, the chord before it).

A game's use is a few lines: `arrange` each song once, and give the radio a track whose `open` returns `createDeck(desk, song, arrangement, { loop })` over one shared `liveDesk()`.

## The notation

A song is text patterns on a grid of steps. `meter: { beats: 4, steps: 4 }` is 4/4 in sixteenths, so a bar is 16 steps; `{ beats: 4, steps: 6 }` is twelve-eight in sixths of a beat, 24 steps.

| Token | Meaning |
| --- | --- |
| `1` to `7` | a scale degree of the key (or of the chord, for a part with `follow: 'chord'`) |
| `'` and `,` | an octave up or down: `5,` `1''` |
| `b` and `#` | before the degree, a semitone down or up: `b2`, `#7` |
| `1+3+5` | notes together |
| `1>3>5` | notes in turn, very fast (the chip arpeggio); a slide on `sub` and `pick`, a bend on `lead` |
| `-` | a rest |
| `_` | the note before goes on through this step |
| `:4` | lasts 4 steps: `5:4`, `-:8`, `1+5:16` |
| `!` and `?` | an accent or a ghost, last of all: `1:2!`. A palm mute on `chug`, the open shout on `chant`, an open "ah" and a hum on `choir` |
| `\|` | a bar line; every bar between two must count exactly a bar's steps |

A pattern shorter than its section goes round until the section is full, so one bar of bass is an ostinato. A drum pattern is one character a step: `x` a hit, `X` an accent, `o` a ghost, `-` nothing. A harmony is one chord a bar by the degree of its root (`1 6 4 5`); `5M` or `2m` forces major or minor; `1:2` lasts two bars and `4:0.5 5:0.5` share one.

A part with `follow: 'chord'` reads its degrees above the bar's chord, so one figure (`1 3 5 3`) follows a whole progression. A part with `follow: 'key'` reads them in the key: use it for tunes.

A section may carry its own `bpm`, `meter`, `tonic` and `mode`. That is how a song has acts: a bridge in seven (`meter: { beats: 7, steps: 2 }`), a last chorus a tone up (`tonic: 'B'`), a breakdown at half the speed. Patterns in that section count that section's bar. An arrangement's chords are told from the song's own tonic whatever the section's key, so the analysis compares like with like.

Patterns are plain strings, so a song file may build them: `'x-'.repeat(8)`, one tune moved over each chord. Three helpers come with the notation: `once(16)` (a drum pattern that hits once), `stretch(line, 2)` (every token with no length lasts 2 steps, so a tune can be written in eighths on a grid of sixteenths) and `lift(line)` (the line an octave up; `lift(line, -1)` down).

A key change can drop a part instead of raising it: degree 1 of octave 4 is the C to B above middle C, so A is high in its octave and C is low. Going from A to C, `lift` the tune or it falls a sixth.

## A song's and a part's settings

A song: `swing` (0 to 0.5, how late every second step falls), `echoSteps` (the echo's delay), `pump` (`{ to, back }`: how far the ducking parts dip under each low drum and how long they take to come back), `grit` (1 to 4, overdrive on the whole drum kit), `kit` (the drum kit's level, 1 as it comes; 0.7 sits it 3 dB back), `room` (how much of the kit rings in the hall), `loopFrom` (the index in `form` a loop returns to, so an introduction plays once), `endFrom` (the index in `form` where the ending begins: a song played once goes on through it, and a deck that loops goes back to `loopFrom` before it, so a song can close at home and still loop with no close inside the loop; `Arrangement.loopEnd` is where it starts, or `duration` without one).

A part: `octave` (where degree 1 sits; 4 holds middle C), `level`, `pan`, `hall`, `echo`, `gate` (the share of each note that sounds: 0.92 joins, 0.5 is staccato, 0.3 is a peck), `ducks` (dips under the kick; give it to the bass and the pads), `attack`, `thin`, and `sweep` (`[from, to]`, a filter opening over the section: on `reese` and `fuzz` the growl that builds, on `lead` a wah pedal).

## The voices

| Voice | What it is | Write for it | A first level |
| --- | --- | --- | --- |
| `pulse` | the chip lead: two pulse waves, late vibrato | tunes, fast arpeggios (`1>3>5`) | 0.8 |
| `pwm` | a chip lead whose width moves | long lead notes, a second chip colour beside `pulse` | 0.8 |
| `tri` | the chip's triangle | chip bass, bubbling arpeggios | 0.7 |
| `lute`, `harp` | plucked strings | arpeggios, hocket, a folk tune | 1, 0.9 |
| `marimba` | a wooden bar | ostinatos, interlocking patterns, a soft tune | 0.9 |
| `flute` | breath and a sine | a lone call, a quiet tune | 0.7 |
| `strings` | a bowed section | pads, stabs with `attack: 0.01` | 0.6 |
| `horn`, `braam` | brass, and low brass in a blast | calls; `braam` on long low notes | 0.7, 0.6 |
| `trombone` | a marching band's low brass, which blares | slow tunes in long notes; `5,>1` slides; `1+5` for a section; an octave down it is the tuba | 0.8 |
| `choir` | a choir with no words: two singers on each note of a chord, four on a line | pads; a line of single notes with `attack: 0.08` is sung legato (level 0.3); `?` hums, `!` opens to "ah"; `thin` is one soloist with vibrato | 0.6 |
| `chant` | a crowd's shout, five men a note | short notes low down, `1+5` for more men, `!` for "ha" | 0.7 |
| `bell`, `keys` | a bell, a dark electric piano | sparks, chords, hocket | 0.4, 0.5 |
| `organ` | a tonewheel organ, turning speaker | held chords under a band, a fast solo | 0.6 |
| `lead` | a lead guitar, full sustain | tunes and solos; `4>5` bends, long notes feed back | 0.8 |
| `chug` | a rhythm guitar | `1+5` or `1+5+1'` power chords; `?` palm mutes | 0.8 |
| `fuzz` | a synth pushed into a guitar | riffs with a `sweep`, industrial chords | 0.7 |
| `pick` | a bass guitar | rock and groove bass lines; `1>3` slides | 0.9 |
| `grind` | a bass guitar through a fuzz pedal | a line that leads or answers, at octave 1: `!` barks, `?` is damped, `1'+5'` a power chord, `1>2` a slide, `sweep` the pedal's filter opening over a build | 0.8 |
| `bass` | a synth bass | steady eighths under anything | 0.9 |
| `sub` | a sine under everything | one long note a bar; `5,>1` slides | 0.5 |
| `reese` | two saws that roll | a bass that builds with `sweep` | 0.7 |
| `drone`, `timpani` | a held low fifth, a tuned drum | under an introduction; hits on the root | 0.5, 0.8 |
| `pipes` | a Highland bagpipe's chanter: one level, no rests, no vibrato | a tune inside nine notes (the flat seventh under the tonic to the tonic above, Mixolydian), `gate: 1`; gracenotes as notes about 50 ms long on a fine grid; three chanters, or one with `thin`; `drone` under it as `1,+1` an octave down | 0.8 |
| `siren`, `riser` | a rising wail, a swell into a drop | one long note at the end of a build | 0.5, 0.6 |
| `supersaw` | seven detuned saws a note, the trance lead and pad | riffs in sixteenths with `gate` 0.45; long leads; `attack` for a pad, `thin` for chords; `sweep` opens its filter | 0.6 to 0.9 lead, 0.3 pad |
| `screech` | a clipped saw and square through a moving resonance, the hardstyle screech | riffs that scoop into each note; `4>5` bends; `sweep` sets how piercing | 0.6 to 0.7 |
| `boom` | an 808: a sine falling onto its note, clipped harder the louder it is | phonk's bass on the beat, `1>1'` glides; an accent is a hardstyle kick's tail; with `attack` the reverse bass | 0.6 to 0.85 |
| `cowbell` | the 808 cowbell as a tune | phonk's riff in sixteenths, short (`gate` 0.6) | 0.45 to 0.8 |
| `acid` | a 303: a saw through a resonant filter struck open on each note | acid lines in sixteenths, accents on the climbs, `1>1'` slides; `sweep` sets the cutoff | 0.8 |

Guitar writing. A riff is `chug` on the low strings (octave 2): accented power chords with palm-muted single notes between them, as `1+5:2! 1? 1? 3+7:2 1? 1?`. A solo is `lead` (octave 4, up to 5 at its peak) made of four things in turn: a run of fast notes, a bend held long (`4>5:8`), a phrase repeated with its ending changed, and a rest. The rest matters most. Give the lead `echo: 0.3` and `hall: 0.2`, and let the organ or the rhythm guitar hold the chord under it.

Voice writing. `choir` and `chant` have no words, so write what a voice does without them. A pad is a chord of two or three notes held for a bar or more: its singers drift apart and its vowel opens a little while it is held, which a short note has no time for. A tune is a line of single notes with `attack: 0.08`: a note that begins within 0.14 s of the last one's end (the default `gate`, on notes shorter than 1.7 s) is sung on from it with a slide and no new breath, and a rest, or a `gate` under about 0.75, starts a new syllable, so phrase with rests where a singer would breathe. A ghost (`?`) is close to a hum, a plain note lies between "oh" and "ah", an accent (`!`) is an open "ah": use them as the shape of a phrase, not for loudness alone. `thin` makes the line one soloist with vibrato. Every note is as loud to the ear as its neighbours and 3 dB louder an octave up, so a level set from one phrase holds for the rest. `chant` is for shouts of under about half a second on a chord's root and fifth, an octave or two below the tune; it holds its pitch for as long as it is held and falls off it only as it lets go. Neither can talk: a part on one pitch in the rhythm of speech reads as a machine, and goes to an instrument that slides.

## The drums

| Drum | What it is |
| --- | --- |
| `kick`, `stomp` | a kick; a heavier, slower one |
| `snare`, `slam` | a snare; a big one in a big room |
| `field` | a drumline's snare: dry, high, taps far under accents, so rolls and ghost notes (`o`) read |
| `hat`, `open`, `ride`, `crash` | closed and open hats, a ride for long solos, a crash |
| `tom`, `floor` | a tom; a floor tom for rolls and tribal patterns |
| `war`, `taiko`, `ka` | war drums, and the sticks on the rim between hits |
| `frame`, `tamb` | a bodhran and a tambourine, for folk pieces |
| `conga`, `tumba`, `bongo` | hand drums: open tone, low, and high |
| `shaker`, `clave`, `cowbell`, `log` | a shaker, two sticks, a cowbell, a hollow log |
| `clap` | a crowd clapping |
| `clank`, `hiss` | a hammer on iron, steam: the industrial kit |
| `impact` | the hit a drop lands on |
| `blip`, `crunch` | the chip's kick and snare |
| `crackle` | a record's surface: hiss and dust clicks, struck once a beat |

The parts marked `ducks` dip under `kick`, `taiko`, `stomp`, `impact` and `blip`.

## Invariants, and why

- **Music never wakes the stage.** Notes are scheduled on the audio context's clock from a timer, 0.4 s ahead with a look every 60 ms (longer than the usual 0.1 s and 25 ms, because a game builds its world on the main thread and a stall longer than the window is a hole in the music). Nothing here touches a `FrameClock` or asks for a frame.
- **No audio context before a gesture.** `liveDesk` makes its context on the first click or key; one made earlier starts suspended and the browser logs a warning. With nothing playing for 4 s the context is suspended, so a paused radio costs no audio thread.
- **A pause throws the wiring away.** A note already handed to the audio clock cannot be unscheduled, so each run of a deck has its own nodes, dropped whole on pause.
- **A finished note leaves the graph.** Every note and drum hit is built into a gate of its own (`gated` in `kit.ts`), which shuts 0.25 s after the note's last source stops and is unplugged the next time a note is made. Every source's `stop` goes through `until`, which is how the kit knows when that is; `test/music.test.ts` holds the rule. Without it a finished note is still rendered: Chrome puts a chain to sleep once its source has stopped only where every node has one input, and most voices mix several sources into one node (a chord, two detuned waves, a pick's noise beside an oscillator). Those notes stayed, silent and worked on, until the garbage collector took their nodes. Measured in an offline render: 2,000 finished notes of one oscillator each cost 0 to 1 ms for every 2 s of sound, and the same notes with two oscillators into one gain cost 450 to 800 ms, for as long as the render ran. With every note over, 150 notes of the `lead` cost 0.47 s for every 2 s of sound, and 16 of the 24 voices probed did the same on a smaller scale; a live deck playing a guitar piece ran the audio thread out of time 60 s in and lost 63 s of sound to dropouts by its end (Ensonya RTS, 2026-12-16; its `docs/research/2026-12-15-code-music.md`, section 15). The gate shuts before the unplugging so that when the unplugging happens changes no sample.
- **The deck watches the audio thread.** A thread that cannot keep up plays crackle, and its clock loses time against the wall clock. A deck that sees 0.1 s go missing within 2 s moves its next notes to fresh wiring at the next bar line, at most once in 8 s; the old wiring rings out for 4 s past its last note and is then unplugged, so nothing is cut. It is a fail-safe for whatever might build up in a run's wiring: with finished notes leaving the graph, nothing known does.
- **A limiter, not a compressor.** The mix is left alone below about -3 dBFS and held under full scale above it. The browser's limiter adds a gain of its own that it does not report, 1.4 dB at these settings, which the trim after it (0.85) takes back: a quiet 1 kHz sine put on the bus came out 0.03 dB down, so a stem's level on its strip is the level it lands in the mix at. The 30 Hz filter before the limiter lifts what is just above it (1.1 dB at 60 Hz). The drum kit sits at 0.36 of its own level in the mix: at full level it measured 15 dB over a lead and clipped.
- **Seeded, and the same to the ear, not to the bit.** The hall, the noise and the small looseness in each note's time and loudness come from `math`'s `stream`, so the arrangement and everything the kit hands the audio clock are the same every time, and a render can be measured: two renders of one song agree in peak and mean to 0.0001 dB. Their samples are not the same bit for bit in Chromium, and a test must not compare them that way. Where three or more sounding connections meet at one node, the browser adds them in an order that changes from one context to the next (it keeps a node's connections in a set ordered by where they sit in memory: `HashSet<AudioNodeOutput*>` in `audio_summing_junction.h`), and adding floats in another order moves the last bit. Measured with plain Web Audio and none of this module (Chrome 156, Windows, 2026-12-16): two oscillators into one gain rendered the same 8 times of 8; three gave 3 different renders and five gave 6, the largest difference 0.00000006; three or five added two at a time through a chain of gains rendered the same 8 times of 8. In the kit a `tom`, `hat` or `hiss` (one source) and a `kick` (two) repeat exactly, and a `stomp` or `slam` (three) and a `clank` (five) do not. The mix's filters and limiter carry the difference on: over three whole songs the largest was 0.00014 of full scale (77 dB under it) and its mean 97 to 102 dB under. A render also depends, in its last bits, on how it is fed once the hall is in the path: one part fed 0.25 s at a time, 0.5 s at a time and all at once gave three renders (largest difference 0.000005), each the same every time, and the same one render without the hall. Not fixed: every voice with three sources, every strip and the mix would have to add in pairs, which is more nodes for a difference nobody can hear. Ensonya RTS's `docs/research/2026-12-15-code-music.md`, section 20, has the measurements.
- **An offline render is fed a stretch at a time** (`schedule(until)`): all at once a song is tens of thousands of nodes from its first sample and the render takes minutes.

## Tests

`test/music.test.ts` (16 tests, Node; one reads `kit.ts` and holds that every source stops through `until`): degrees to pitches and steps to seconds; octave marks, accidentals, lengths, ties, accents, chords and arpeggios; a pattern going round; a part following the chords; a sweep through a held note; bar counting and its errors; swing and drum patterns; a section's own metre, tempo and key; `once`, `stretch`, `lift`; the loop point and the ending a loop leaves out; `rub`, `rubPairs`, `tuneShape`, `endsOpen`. The kit and the player are Web Audio and have no Node test; they are exercised by Ensonya's music lab (`dev/music.html` there), which renders each song offline and prints its peak, mean, clipped samples and each part alone, and by Ensonya's tests of its 25 songs.

## Not here yet

- A dev page in this repository. The lab that plays and measures songs is Ensonya's, and so is the draft checker (`test/music-draft.test.ts` there: one song's length, on-chord share, rub by parts and tune shape against bounds). Both move when a second game writes songs.
- Sung words, and sampled sound of any kind.
- A tempo that changes inside a section (an accelerando is written as short sections, each a little faster).
- Triplets on a grid of four (choose `steps: 6` or `steps: 12` for that section).
- More than one reverb and one echo for a song.
- A consonant other than the shout's "h". `choir` and `chant` were rebuilt on 2026-12-16 from measurements alone (formants that move, pitches that are not steady, singers that do not start together, a level even across pitches); nobody who built them has heard them.
- The voices have been measured for level and never heard by their author: whether `lead` reads as a guitar and `chant` as a crowd is the owner's to say, and each is a few numbers in `kit.ts`.
