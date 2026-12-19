import { mod } from '../../math'

/**
 * Music as data: a song is a key, a metre, its parts (who plays) and its sections (what they play),
 * written as short text patterns on a grid of steps. `arrange` turns one into timed notes and drum
 * hits. Pure: no Web Audio here, so every song is checked in Node (`test/music.test.ts`, and a
 * game's own tests of its songs).
 *
 * The notation is the engine's own (written for Ensonya RTS), with ideas from live coding
 * (TidalCycles and Strudel, read for their ideas only: both are GPL or AGPL): a pattern shorter
 * than its section goes round until the section is full, so a one-bar figure is an ostinato, and
 * one that does not divide the bar drifts against it. Pitches are scale degrees, not note names,
 * so a tune moves to another mode or key by changing one field, and a part that follows the chords
 * plays one figure over a whole progression.
 *
 * A melodic pattern is tokens separated by spaces, each one step long unless it says otherwise:
 *
 *   `1`..`7`     a scale degree; `'` an octave up, `,` an octave down (`5,` `1''`); `b` or `#` before
 *                it lowers or raises it a semitone (`#7`, `b2`)
 *   `1+3+5`      those notes together, strummed
 *   `1>3>5`      those notes in turn, very fast, for as long as the token lasts: the old sound-chip
 *                way to play a chord on one voice. Some voices read it their own way: on `sub` and
 *                `pick` a slide from the first note to the last, on `lead` a bend (`4>5`, or up
 *                and back, `4>5>4`), on the plucked and struck ones the notes spread over the token
 *   `-`          a rest
 *   `_`          the note before goes on through this step
 *   `:4`         after any of them, lasts 4 steps (`5:4`, `-:8`)
 *   `!` `?`      last of all, an accent or a ghost (`1:2!`); on `chug` a ghost is a palm mute, and
 *                on `chant` an accent is the open shout
 *   `|`          a bar line: every bar between two of them must hold exactly a bar's steps, which
 *                is what catches a miscounted rhythm
 *
 * A drum pattern is one character a step: `x` a hit, `X` an accent, `o` a ghost, `-` nothing;
 * spaces and bar lines are ignored. A harmony is one chord a bar, as the degree of its root
 * (`1 7 6 7`), `M` or `m` after it to force a major or minor chord where the mode would give the
 * other (`5M`, the major dominant of a minor key), and `:2` or `:0.5` for bars.
 *
 * A section may have its own tempo, metre and key (`bpm`, `meter`, `tonic`, `mode`), so a song can
 * be several acts: one in seven, one a third higher, one at half the speed. How to write a song
 * from the first idea to a game's playlist is `docs/modules/music.md`.
 */

export type Mode = 'ionian' | 'dorian' | 'phrygian' | 'lydian' | 'mixolydian' | 'aeolian'

/** Semitones above the tonic of each mode's seven degrees. */
export const MODES: Readonly<Record<Mode, readonly number[]>> = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
}

export type Tonic = 'C' | 'C#' | 'D' | 'Eb' | 'E' | 'F' | 'F#' | 'G' | 'Ab' | 'A' | 'Bb' | 'B'
const TONICS: readonly Tonic[] = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

/** The instruments (`kit.ts` makes each). */
export type Voice =
  // Racing music: a trance supersaw, a hardstyle screech, an 808, the 808's cowbell as a tune, and an acid bass.
  | 'supersaw' | 'screech' | 'boom' | 'cowbell' | 'acid'
  | 'pulse' | 'lute' | 'harp' | 'flute' | 'strings' | 'horn' | 'bell' | 'bass' | 'drone' | 'timpani' | 'siren' | 'riser'
  | 'reese' | 'fuzz' | 'braam' | 'choir' | 'sub' | 'keys'
  // The band: a lead guitar that bends (`4>5`), a rhythm guitar that palm-mutes its ghost notes (`?`), a picked bass, a drawbar organ.
  | 'lead' | 'chug' | 'pick' | 'organ'
  // A crowd's shout, a wooden bar, and the sound chip's other two tricks: a pulse whose width moves, and its triangle.
  | 'chant' | 'marimba' | 'pwm' | 'tri'
  // A marching band's low brass: it blares, and slides between two notes (`5,>1`).
  | 'trombone'
  // A bass guitar through a fuzz pedal: it growls, barks on an accent (`!`) and opens with `sweep`.
  | 'grind'
  // A Highland bagpipe's chanter: one level, no rests, a band of three or (`thin`) one piper. Its drones are `drone`.
  | 'pipes'
export const DRUMS = [
  'kick', 'war', 'snare', 'hat', 'open', 'tamb', 'frame', 'tom', 'crash', 'impact', 'taiko', 'ka', 'stomp', 'slam', 'clank', 'hiss',
  // Hands and wood, a rock kit's ride and floor tom, a crowd's clap, and the sound chip's kick and snare.
  'conga', 'tumba', 'bongo', 'shaker', 'log', 'clave', 'cowbell', 'clap', 'ride', 'floor', 'blip', 'crunch',
  // A drumline's snare.
  'field',
  // A record's surface, struck once a beat.
  'crackle',
] as const
export type Drum = (typeof DRUMS)[number]

export interface Part {
  readonly voice: Voice
  /** `key`: degrees of the song's scale. `chord`: degrees above the bar's chord root, so one figure follows the harmony. */
  readonly follow: 'key' | 'chord'
  /** The octave degree 1 sits in, as in scientific pitch (4 holds middle C). */
  readonly octave: number
  /** 0..1 in the mix. */
  readonly level: number
  /** -1 (left) .. 1 (right). */
  readonly pan?: number
  /** Sent to the hall, 0..1. */
  readonly hall?: number
  /** Sent to the echo, 0..1. */
  readonly echo?: number
  /** How much of each note's length sounds, 0..1: 1 joins notes, 0.5 is staccato. Default 0.92. */
  readonly gate?: number
  /** Dips under each kick drum, so the low end has room. */
  readonly ducks?: boolean
  /** Attack, seconds, for the voices that have one to choose (`strings`, `horn`, `supersaw`; on `boom` a swell cut dead at the end). */
  readonly attack?: number
  /** One oscillator a note where the voice would use two (`pulse`, `strings`): a busy accompaniment at half the cost. On `choir`, one soloist with vibrato where it would be a section. */
  readonly thin?: boolean
  /**
   * How far the voice's filter is open, 0 shut to 1 wide, at a section's first step and after its
   * last: the slow build of a bass over 16 bars. A held note opens through its length. For the
   * voices with a filter to open (`reese`, `fuzz`, `supersaw`, `screech`, `acid`); without it they sit at their own setting.
   */
  readonly sweep?: readonly [number, number]
}

export interface Section {
  readonly bars: number
  readonly harmony: string
  /** Beats a minute for this section, when not the song's. */
  readonly bpm?: number
  /** This section's metre, when not the song's: an act in seven, a bridge in 6/8. `bpm` counts its beats. */
  readonly meter?: { readonly beats: number; readonly steps: number }
  /** This section's key, when not the song's: every degree and chord in it is read from here. */
  readonly tonic?: Tonic
  readonly mode?: Mode
  /** Part name to its pattern; a part left out rests. */
  readonly parts: Readonly<Record<string, string>>
  readonly drums?: Readonly<Partial<Record<Drum, string>>>
}

export interface Song {
  readonly title: string
  readonly tonic: Tonic
  readonly mode: Mode
  readonly bpm: number
  /** Beats in a bar and steps in a beat: 4 and 4 is 4/4 in sixteenths; 2 and 6 is 6/8 in sixteenths, the beat a dotted quarter. */
  readonly meter: { readonly beats: number; readonly steps: number }
  /** How late every second step falls, as a share of a step, 0..0.5. */
  readonly swing?: number
  /** The echo's delay, steps. Default three quarters of a beat. */
  readonly echoSteps?: number
  readonly parts: Readonly<Record<string, Part>>
  readonly sections: Readonly<Record<string, Section>>
  /** Section names in playing order. */
  readonly form: readonly string[]
  /** Where in `form` a loop goes back to, so an introduction plays once. Default 0. */
  readonly loopFrom?: number
  /**
   * Where in `form` the ending begins. A song played once runs on through it to its last chord; a
   * loop goes back to `loopFrom` before it, so a song can close at home and still go round with no
   * close inside the loop. Left out: no ending, and a loop goes round from the last bar.
   */
  readonly endFrom?: number
  /**
   * How the parts that duck breathe with the kick: the level they dip to, and seconds to come
   * back. Deep and slow, it is the pumping of French house, the whole mix swelling between beats.
   * Default a light dip that only makes room for the kick.
   */
  readonly pump?: { readonly to: number; readonly back: number }
  /**
   * Overdrive on the whole drum kit, 1 a little to 4 a lot: the hits are pushed into each other
   * until they crunch, the sound of an industrial beat. Left out: clean drums.
   */
  readonly grit?: number
  /** The drum kit's level against the parts: 1 as the player sets it (the default), 0.7 to sit it back 3 dB under a tune it would bury. */
  readonly kit?: number
  /** How much of the kit rings in the hall, 0..1. Default 0.12; more puts the drums in a big empty space. */
  readonly room?: number
}

export interface Note {
  /** Seconds from the song's start. */
  readonly t: number
  /** Seconds it sounds. */
  readonly d: number
  readonly part: string
  /** MIDI note numbers: one, a chord's, or an arpeggio's in order. */
  readonly pitches: readonly number[]
  /** `pitches` are played in turn, fast, not together. */
  readonly arp: boolean
  /** 0..1. */
  readonly vel: number
  /** The filter's opening at the note's start and end, from its part's `sweep`. */
  readonly open?: readonly [number, number]
}

export interface Hit {
  readonly t: number
  readonly drum: Drum
  readonly vel: number
}

/** The chord over a stretch of the song: its pitch classes, 0..11 above the song's tonic (whatever key its section is in), root first. */
export interface Chord {
  readonly t: number
  readonly pcs: readonly number[]
}

export interface Arrangement {
  /** In time order. */
  readonly notes: readonly Note[]
  readonly hits: readonly Hit[]
  readonly chords: readonly Chord[]
  /** Each bar's start, seconds. */
  readonly bars: readonly number[]
  /** Each section of the form as played, and its start, seconds. */
  readonly sections: readonly { readonly name: string; readonly t: number; readonly beats: number }[]
  /** Seconds to the end of the last bar. */
  readonly duration: number
  /** Where a loop goes back to, seconds. */
  readonly loopAt: number
  /** Where a loop goes round from, seconds: the start of the song's ending, or `duration` when it has none. */
  readonly loopEnd: number
  /** The echo's delay, seconds. */
  readonly echo: number
}

interface Tone {
  /** 0..6 within the scale. */
  readonly degree: number
  readonly octave: number
  /** Semitones, from `b` or `#`. */
  readonly shift: number
}

type Step =
  | { readonly kind: 'rest' | 'hold'; readonly len: number }
  | { readonly kind: 'note'; readonly len: number; readonly tones: readonly Tone[]; readonly arp: boolean; readonly vel: number }

interface Harmony {
  /** 0..6. */
  readonly root: number
  readonly quality: 'M' | 'm' | null
  readonly steps: number
}

const TOKEN = /^(.+?)(?::(\d+))?([!?]?)$/
const TONE = /^([b#]?)([1-7])([',]*)$/
const CHORD = /^([1-7])([Mm]?)(?::(\d*\.?\d+))?$/
const VELOCITY = { '': 0.8, '!': 1, '?': 0.5 } as const
const DRUM_VELOCITY: Readonly<Record<string, number>> = { x: 0.8, X: 1, o: 0.45 }

function toneOf(text: string, where: string): Tone {
  const m = TONE.exec(text)
  if (!m) throw new Error(`${where}: "${text}" is not a note`)
  const marks = m[3] ?? ''
  const octave = [...marks].reduce((sum, c) => sum + (c === "'" ? 1 : -1), 0)
  return { degree: Number(m[2]) - 1, octave, shift: m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0 }
}

/** A melodic pattern as steps, its bar lines checked against `perBar`. */
export function parsePattern(text: string, perBar: number, where: string): readonly Step[] {
  const steps: Step[] = []
  const bars = text.split('|')
  bars.forEach((bar, index) => {
    let length = 0
    for (const token of bar.split(/\s+/).filter(Boolean)) {
      const m = TOKEN.exec(token)
      if (!m) throw new Error(`${where}: cannot read "${token}"`)
      const [, item = '', count, flag = ''] = m
      const len = count === undefined ? 1 : Number(count)
      if (len < 1) throw new Error(`${where}: "${token}" lasts no steps`)
      length += len
      if (item === '-') steps.push({ kind: 'rest', len })
      else if (item === '_') steps.push({ kind: 'hold', len })
      else {
        const arp = item.includes('>')
        const tones = item.split(arp ? '>' : '+').map((t) => toneOf(t, where))
        steps.push({ kind: 'note', len, tones, arp, vel: VELOCITY[flag as keyof typeof VELOCITY] })
      }
    }
    // A pattern with no bar line is free: an ostinato of any length. With bar lines, every bar is counted.
    if (bars.length > 1 && length !== 0 && length !== perBar) throw new Error(`${where}: bar ${index + 1} has ${length} steps, a bar is ${perBar}`)
  })
  if (!steps.length) throw new Error(`${where}: an empty pattern`)
  return steps
}

function parseHarmony(text: string, perBar: number, where: string): readonly Harmony[] {
  const chords = text
    .replaceAll('|', ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((token): Harmony => {
      const m = CHORD.exec(token)
      if (!m) throw new Error(`${where}: "${token}" is not a chord`)
      const steps = Number(m[3] ?? 1) * perBar
      if (!Number.isInteger(steps) || steps < 1) throw new Error(`${where}: "${token}" does not last whole steps`)
      return { root: Number(m[1]) - 1, quality: m[2] === 'M' || m[2] === 'm' ? m[2] : null, steps }
    })
  if (!chords.length) throw new Error(`${where}: no harmony`)
  return chords
}

/** Semitones above the tonic of scale step `index`, which may run past the octave either way. */
const scaleAt = (mode: Mode, index: number): number => MODES[mode][mod(index, 7)]! + 12 * Math.floor(index / 7)

/**
 * A chord's root as a scale step: the fifth, sixth and seventh degrees sit under the tonic, not over
 * it, so a bass line moves by the short way round and a progression stays in one register.
 */
const rootStep = (chord: Harmony): number => (chord.root >= 4 ? chord.root - 7 : chord.root)

/** Semitones above the tonic of a tone over a chord: the scale's own notes, but for a forced third or fifth. */
function chordTone(mode: Mode, chord: Harmony, tone: Tone): number {
  const root = rootStep(chord)
  if (chord.quality && tone.degree === 2) return scaleAt(mode, root) + (chord.quality === 'M' ? 4 : 3) + 12 * tone.octave + tone.shift
  if (chord.quality && tone.degree === 4) return scaleAt(mode, root) + 7 + 12 * tone.octave + tone.shift
  return scaleAt(mode, root + tone.degree + 7 * tone.octave) + tone.shift
}

/** MIDI number of the tonic in `octave` (octave 4 holds middle C, 60). */
export const tonicMidi = (tonic: Tonic, octave: number): number => 12 * (octave + 1) + TONICS.indexOf(tonic)

/** A MIDI note number as a frequency, Hz (A4, 69, is 440). */
export const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12)

const tokens = (line: string): string[] => line.split(/\s+/).filter(Boolean)

/**
 * A line where every token that gives no length lasts `steps`: a tune written in eighths on a grid
 * of sixteenths (`stretch("1 5 6 5", 2)`), with `5:6` and bar lines left as they are.
 */
export const stretch = (line: string, steps: number): string =>
  tokens(line)
    .map((token) => (token === '|' || token.includes(':') ? token : token.replace(/^(.+?)([!?]?)$/, `$1:${steps}$2`)))
    .join(' ')

/** A line moved whole octaves up (or, negative, down): the tune again for the last chorus, a bass doubling a riff. */
export const lift = (line: string, octaves = 1): string =>
  tokens(line)
    .map((token) => {
      const cut = token.search(/[:!?]/)
      const head = cut < 0 ? token : token.slice(0, cut)
      return head.replace(/[1-7]/g, (degree) => degree + (octaves > 0 ? "'" : ',').repeat(Math.abs(octaves))) + (cut < 0 ? '' : token.slice(cut))
    })
    .join(' ')

/** A drum pattern that hits once and then rests to the end of `steps`: a crash at a section's start. */
export const once = (steps: number, hit = 'x'): string => hit + '-'.repeat(steps - 1)

/**
 * The song as timed notes and hits. Throws, naming the place, on anything that cannot be played: an
 * unknown section or part, a bar with the wrong count, a token that is not a note.
 */
export function arrange(song: Song): Arrangement {
  const notes: Note[] = []
  const hits: Hit[] = []
  const chords: Chord[] = []
  const bars: number[] = []
  const sections: { name: string; t: number; beats: number }[] = []
  let start = 0
  let loopAt = 0
  let loopEnd: number | null = null
  const loopFrom = song.loopFrom ?? 0
  if (!song.form.length) throw new Error(`${song.title}: no form`)
  if (loopFrom < 0 || loopFrom >= song.form.length) throw new Error(`${song.title}: loopFrom is outside the form`)
  if (song.endFrom !== undefined && (song.endFrom <= loopFrom || song.endFrom >= song.form.length))
    throw new Error(`${song.title}: endFrom must fall after loopFrom and inside the form`)

  song.form.forEach((name, index) => {
    const section = song.sections[name]
    if (!section) throw new Error(`${song.title}: the form names "${name}", which is no section`)
    if (index === loopFrom) loopAt = start
    if (index === song.endFrom) loopEnd = start
    const meter = section.meter ?? song.meter
    const mode = section.mode ?? song.mode
    const tonic = section.tonic ?? song.tonic
    /** Semitones this section's key sits above the song's, so chords are told in one frame the whole song through. */
    const lift = tonicMidi(tonic, 0) - tonicMidi(song.tonic, 0)
    const perBar = meter.beats * meter.steps
    const swing = meter.steps % 2 === 0 ? (song.swing ?? 0) : 0
    sections.push({ name, t: start, beats: meter.beats })
    const step = 60 / ((section.bpm ?? song.bpm) * meter.steps)
    const total = section.bars * perBar
    const at = (s: number): number => start + (s + (s % 2 === 1 ? swing : 0)) * step
    for (let b = 0; b < section.bars; b++) bars.push(start + b * perBar * step)

    const harmony = parseHarmony(section.harmony, perBar, `${song.title}, ${name}, harmony`)
    /** The chord sounding at each step. */
    const chordAt: Harmony[] = []
    for (let i = 0; chordAt.length < total; i++) {
      const chord = harmony[i % harmony.length]!
      chords.push({ t: start + chordAt.length * step, pcs: [0, 2, 4].map((d) => mod(lift + chordTone(mode, chord, { degree: d, octave: 0, shift: 0 }), 12)) })
      for (let s = 0; s < chord.steps && chordAt.length < total; s++) chordAt.push(chord)
    }

    for (const [partName, pattern] of Object.entries(section.parts)) {
      const part = song.parts[partName]
      const where = `${song.title}, ${name}, ${partName}`
      if (!part) throw new Error(`${where}: no such part`)
      const steps = parsePattern(pattern, perBar, where)
      const base = tonicMidi(tonic, part.octave)
      const gate = part.gate ?? 0.92
      const sweep = part.sweep
      const openAt = (s: number): number => (sweep ? sweep[0] + ((sweep[1] - sweep[0]) * s) / total : 0)
      /** The last note of this part in this section, and the step it ends on, for `_`. */
      let last: { index: number; end: number } | null = null
      for (let pos = 0, i = 0; pos < total; i++) {
        const s = steps[i % steps.length]!
        const len = Math.min(s.len, total - pos)
        if (s.kind === 'note') {
          const chord = chordAt[pos]!
          const pitches = s.tones.map((tone) =>
            base + (part.follow === 'chord' ? chordTone(mode, chord, tone) : scaleAt(mode, tone.degree + 7 * tone.octave) + tone.shift),
          )
          for (const p of pitches) if (p < 21 || p > 108) throw new Error(`${where}: a note at MIDI ${p} is off the keyboard`)
          last = { index: notes.length, end: pos + len }
          const note: Note = { t: at(pos), d: len * step * gate, part: partName, pitches, arp: s.arp, vel: s.vel }
          notes.push(sweep ? { ...note, open: [openAt(pos), openAt(pos + len)] } : note)
        } else if (s.kind === 'hold' && last && last.end === pos) {
          const held = notes[last.index]!
          notes[last.index] = { ...held, d: held.d + len * step, ...(held.open ? { open: [held.open[0], openAt(pos + len)] as const } : {}) }
          last = { index: last.index, end: pos + len }
        } else last = null
        pos += len
      }
    }

    for (const drum of DRUMS) {
      const pattern = section.drums?.[drum]?.replace(/[\s|]/g, '')
      if (pattern === undefined) continue
      if (!pattern.length || /[^xXo-]/.test(pattern)) throw new Error(`${song.title}, ${name}, ${drum}: a drum pattern is x, X, o and -`)
      for (let s = 0; s < total; s++) {
        const vel = DRUM_VELOCITY[pattern[s % pattern.length]!]
        if (vel !== undefined) hits.push({ t: at(s), drum, vel })
      }
    }
    start += total * step
  })

  notes.sort((a, b) => a.t - b.t)
  hits.sort((a, b) => a.t - b.t)
  const beat = 60 / (song.bpm * song.meter.steps)
  return { notes, hits, chords, bars, sections, duration: start, loopAt, loopEnd: loopEnd ?? start, echo: (song.echoSteps ?? song.meter.steps * 0.75) * beat }
}

/**
 * How well the tunes sit on the harmony: of the notes a part that follows the key starts on a beat,
 * the share that are a note of the chord under them. A check on the writing, not a rule of music:
 * a tune leans on passing notes too, so a good one scores well under 1 and a mistyped one near chance.
 */
export function consonance(song: Song, arrangement: Arrangement = arrange(song)): number {
  let onBeat = 0
  let inChord = 0
  const { chords, bars } = arrangement
  for (const note of arrangement.notes) {
    if (song.parts[note.part]?.follow !== 'key' || note.arp) continue
    let b = 0
    while (b + 1 < bars.length && bars[b + 1]! <= note.t + 1e-6) b++
    const barLength = (bars[b + 1] ?? arrangement.duration) - bars[b]!
    const section = arrangement.sections.findLast((s) => s.t <= note.t + 1e-6)
    const beats = ((note.t - bars[b]!) / barLength) * (section?.beats ?? song.meter.beats)
    if (Math.abs(beats - Math.round(beats)) > 0.02) continue
    let c = 0
    while (c + 1 < chords.length && chords[c + 1]!.t <= note.t + 1e-6) c++
    onBeat++
    if (note.pitches.every((p) => chords[c]!.pcs.includes(mod(p - tonicMidi(song.tonic, 0), 12)))) inChord++
  }
  return onBeat ? inChord / onBeat : 1
}
