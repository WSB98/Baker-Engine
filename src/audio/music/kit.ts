import { stream } from '../../math'
import { hz, type Drum, type Part, type Voice } from './notation'

/**
 * The instruments, each made from oscillators, noise and filters as its note is scheduled: no
 * samples. Built the way Baker's sound effects are (band-limited pulse waves, FM with a falling
 * index, strings rendered to a buffer in JS, envelopes that start from true silence), with what
 * music needs and an effect does not: notes that hold, vibrato, and a real low end.
 *
 * It takes any `BaseAudioContext`, so the same code plays live and renders offline to be measured.
 * Levels here are each instrument's own; a part's place in the mix is the song's (`Part.level`).
 */

/** One note as an instrument hears it. */
export interface Sounding {
  /** MIDI note numbers. */
  readonly pitches: readonly number[]
  /** Seconds the note is held; most voices ring on a little after. */
  readonly d: number
  /** 0..1. */
  readonly vel: number
  readonly arp: boolean
  /** The filter's opening at the note's start and end, 0..1 (`Part.sweep`). */
  readonly open?: readonly [number, number]
}

export interface Kit {
  voice(part: Part, dest: AudioNode, t: number, note: Sounding): void
  hit(drum: Drum, dest: AudioNode, t: number, vel: number): void
  /** An overdrive to put a whole bus through (`Song.grit`). */
  drive(amount: number): AudioNode
}

type Formants = readonly [number, number, number]
/**
 * The vowels a choir with no words sings, each as the mouth's first three resonances (its
 * formants), Hz: a closed "oo", a rounded "oh" and an open "ah", for men (`low`: the mean of a
 * bass and a tenor) and for women (`high`: of an alto and a soprano), whose mouths are smaller
 * and ring higher. From the table of sung vowels in the Csound manual, appendix D.
 */
const VOWELS: Readonly<Record<'low' | 'high', Readonly<Record<'oo' | 'oh' | 'ah', Formants>>>> = {
  low: { oo: [350, 600, 2550], oh: [400, 775, 2500], ah: [625, 1060, 2450] },
  high: { oo: [325, 700, 2615], oh: [450, 800, 2830], ah: [800, 1150, 2850] },
}
/** How wide each of the three resonances is, Hz. The table's widths (60 to 120) are one trained singer's; a section's mouths differ, so these are a little wider. */
const WIDTHS: Formants = [85, 105, 150]
/**
 * How far each resonance stands over the buzz around it, dB, for a closed vowel and an open one:
 * the second and third are weak in "oo" and strong in "ah". With these a held chord of plain
 * notes measures, for each Hz against its first formant, 8 dB down at the second formant, 26 dB
 * at 2 to 2.5 kHz and 39 at 5 kHz: a soft, dark choir, with no bright edge to it.
 */
const LIFTS: readonly [Formants, Formants] = [[16, 7, 3], [16, 12, 7]]
/**
 * A shout's two vowels, men's: "ho" from a rounded mouth, and "ha" from an open one for the
 * accents. A shouting jaw drops, which lifts the first resonance over the same vowel sung
 * (Lienard and Di Benedetto, 1999), and a throat pressed that hard loses more, so they are wider.
 */
const SHOUT: Readonly<Record<'ho' | 'ha', Formants>> = { ho: [480, 820, 2550], ha: [780, 1180, 2650] }
const SHOUT_WIDTHS: Formants = [110, 130, 190]
const SHOUT_LIFTS: Readonly<Record<'ho' | 'ha', Formants>> = { ho: [15, 9, 6], ha: [15, 12, 8] }
/** What a shout keeps of its buzz: all of it under this, Hz. A sung note keeps less the softer it is (`choir`). */
const SHOUT_EDGE = 5500
/** That low-pass's `Q`, dB: -3 has no peak of its own at the cutoff. */
const EDGE_Q = -3
/** The two voices' levels, set so the songs written for the kit's first choir and chant measure as they did (Ensonya RTS, 2026-12-16). */
const CHOIR_LEVEL = 0.86
const CHANT_LEVEL = 0.2
/**
 * A voice is louder the higher it sings: this many dB an octave, level at A3 (MIDI 57). The
 * kit's first choir and chant rose about as much from C2 to C5, between peaks and holes of
 * 10 dB where a harmonic met a formant or missed one; the rise is kept and the holes are not.
 */
const CLIMB = 3
/** A crowd is nobody quite in tune: cents each voice of a shout sits off the note. */
const CROWD = [-31, -12, 0, 9, 24] as const
/** The same for a choir's singers: four on a line sung in unison, the outer two of them on each note of a chord. A section's pitches lie 20 to 30 cents apart (Ternstrom, 2003). */
const SECTION = [-11, 12, 4, -5] as const
/** Where the men's voices end and the women's begin, as MIDI notes: G3 and under is all men, G4 and over all women, a mix between. */
const REGISTER = [55, 67] as const
/**
 * A line's next note is sung on from the last, with no new breath, when it begins within `gap`
 * seconds of the last one's end (and within `share` of that note's length, so a staccato line is
 * still separate syllables). The pitch then slides there over about three times `slide` seconds,
 * and the note before is faded in `fade`.
 */
const LEGATO = { gap: 0.14, share: 0.3, early: 0.05, slide: 0.022, fade: 0.04 } as const
/** The unsteadiness every singer's pitch has, as one loop of this many seconds that each takes from a different place at a different speed. */
const WANDER_SECONDS = 4
/**
 * What the loop is made of, as bands of sines by cycles a loop (so it joins its own start):
 * [first, last, step, share, tilt]. A slow drift under 2.5 Hz, most of it at its low end; a
 * flutter from 4 to 12 Hz, where Klatt's synthesizer put its three (4.7, 7.1 and 12.7 Hz); and
 * from 14 to 40 Hz the jitter that makes one cycle of a throat a little longer than the next.
 */
const WANDER_BANDS = [[1, 10, 1, 1, 0.5], [16, 48, 2, 0.45, 0], [56, 160, 4, 0.6, 0]] as const
/** A marimba's bar is cut so its second mode is two octaves up, which is why it sings where an anvil clanks: [ratio, share, life in seconds]. */
const MARIMBA_MODES = [[1, 1, 0.45], [4, 0.28, 0.12], [10, 0.07, 0.04]] as const
/**
 * A supersaw's seven saws: [cents off the note, side (0 left, 1 middle, 2 right), share]. The
 * spread widens toward the outside and the outer saws are quieter, as on the JP-8000; about a
 * quarter of a semitone each way at the edge.
 */
const SAWS = [[-38, 0, 0.55], [-24, 2, 0.75], [-11, 0, 0.9], [0, 1, 1], [11, 2, 0.9], [24, 0, 0.75], [38, 2, 0.55]] as const
/** A struck bar of metal's first modes, as ratios of its lowest, with each one's share and life, seconds: uneven, so it clanks and does not ring a note. */
const BAR_MODES = [[1, 1, 0.22], [2.76, 0.6, 0.16], [5.4, 0.35, 0.09], [8.93, 0.2, 0.05]] as const

/** The sound chips' frame, seconds: a fast arpeggio steps every two of them, 30 notes a second. */
const FRAME = 1 / 60
const NOISE_SECONDS = 2
/**
 * How long after a note's last source stops its gate shuts, seconds: room for its filters to ring
 * out. A source stops about 50 dB under its note's peak, so what the gate cuts is under that.
 */
const RING = 0.25
/** Strings rendered so far are kept; a song uses a few dozen pitches. */
const MOST_STRINGS = 160

export function createKit(ctx: BaseAudioContext, seed = 7): Kit {
  const rand = stream(seed)
  const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * NOISE_SECONDS, ctx.sampleRate)
  const white = noiseBuffer.getChannelData(0)
  for (let i = 0; i < white.length; i++) white[i] = rand() * 2 - 1
  const waves = { thin: pulseWave(ctx, 0.125), reed: pulseWave(ctx, 0.25), square: pulseWave(ctx, 0.5), organ: drawbars(ctx) }
  const strings = new Map<string, { readonly buffer: AudioBuffer; readonly rate: number }>()
  /** The singers' own chances (who starts late, who is flat), apart from `rand`: a song's other instruments sound the same with or without its voices. */
  const crowd = stream(seed + 53)
  /** Made when the first voice sings: a song with none never pays for it. */
  let drift: AudioBuffer | null = null
  /** The last note each sung line gave, so the next can be sung on from it (`LEGATO`). */
  const sung = new WeakMap<Part, { readonly midi: number; readonly end: number; readonly d: number; readonly out: GainNode }>()

  /**
   * The notes still plugged in, each behind a gate of its own, and when each is over. A note
   * leaves the graph when it ends; without this a finished note is still worked on. Chrome puts a
   * chain to sleep once its source has stopped only where every node has one input, and a chord,
   * or an oscillator with a pick's noise beside it, mixes several into one: those were rendered,
   * silent, until the garbage collector took their nodes, which can be minutes. 150 finished notes
   * of the `lead` cost 0.47 s of rendering for every 2 s of sound, and a guitar piece ran the
   * audio thread out of time 60 s in, heard as crackle (Ensonya RTS, 2026-12-16).
   */
  const sounding: { readonly gate: GainNode; readonly over: number }[] = []
  /** When the last source of the note being built stops, seconds. */
  let last = 0
  /** Every source's `stop` goes through this, so the kit knows when its note is over. */
  const until = (time: number): number => {
    last = Math.max(last, time)
    return time
  }

  /** Unplug the notes that are over. Called as each new one is made, so it needs no timer of its own. */
  const tidy = (): void => {
    const now = ctx.currentTime
    let kept = 0
    for (const note of sounding) {
      if (note.over < now) note.gate.disconnect()
      else sounding[kept++] = note
    }
    sounding.length = kept
  }

  /** Build one note or hit into a gate of its own, to be unplugged when it is over. */
  const gated = (dest: AudioNode, build: (gate: AudioNode) => void): void => {
    tidy()
    const gate = ctx.createGain()
    last = 0
    build(gate)
    if (last === 0) return
    // Shut before it is unplugged, so when `tidy` gets to it cuts nothing off. (A render's last bits still move with how it is fed: `docs/modules/music.md`, "Seeded".)
    const over = last + RING
    gate.gain.setValueAtTime(0, over)
    gate.connect(dest)
    sounding.push({ gate, over })
  }

  /** A gain that is silent until its envelope says otherwise: at its default of 1, a source's first samples leak through before the start time. */
  const quiet = (): GainNode => {
    const g = ctx.createGain()
    g.gain.value = 0
    return g
  }

  const filter = (type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode => {
    const node = ctx.createBiquadFilter()
    node.type = type
    node.frequency.value = f
    node.Q.value = q
    return node
  }

  const level = (value: number): GainNode => {
    const g = ctx.createGain()
    g.gain.value = value
    return g
  }

  /** A bump (or a dip) of `db` around `f`: an amplifier's tone stack, a speaker's presence. */
  const peaking = (f: number, q: number, db: number): BiquadFilterNode => {
    const node = filter('peaking', f, q)
    node.gain.value = db
    return node
  }

  /**
   * Attack in a straight line from silence (an exponential rise is a step, heard as a click), a
   * settle to `sustain`, and a release from `off`. Returns when it is quiet enough to stop.
   */
  const shape = (gain: AudioParam, t: number, attack: number, peak: number, sustain: number, settle: number, off: number, release: number): number => {
    const end = Math.max(off, t + attack + 0.005)
    gain.setValueAtTime(0, t)
    gain.linearRampToValueAtTime(peak, t + attack)
    gain.setTargetAtTime(peak * sustain, t + attack, settle / 3)
    gain.setTargetAtTime(0, end, release / 3)
    return end + release * 2
  }

  const clips = new Map<number, ReturnType<typeof softClip>>()
  /**
   * Overdrive: a tanh curve that squares off a wave's peaks into the odd harmonics an amplifier
   * pushed too hard is made of. The harder `amount`, the more a synth sounds like a guitar.
   */
  const drive = (amount: number): WaveShaperNode => {
    let curve = clips.get(amount)
    if (!curve) clips.set(amount, (curve = softClip(amount)))
    const node = ctx.createWaveShaper()
    node.curve = curve
    // Clipping makes harmonics past the top of hearing, which fold back down as hiss without this.
    node.oversample = '2x'
    return node
  }

  /** A filter's cutoff from an opening, 0..1: evenly by ear (by octaves) from `shut` to `wide`, Hz. */
  const opening = (open: number, shut: number, wide: number): number => shut * (wide / shut) ** Math.max(0, Math.min(1, open))

  /** A struck or plucked thing: up at once, then dying away by itself. Returns when to stop. */
  const strike = (gain: AudioParam, t: number, peak: number, life: number, attack = 0.002): number => {
    gain.setValueAtTime(0, t)
    gain.linearRampToValueAtTime(peak, t + attack)
    gain.setTargetAtTime(0, t + attack, life / 3)
    return t + attack + life * 2
  }

  /** A slow wobble of pitch that comes in after the note has started, as a player's does. */
  const vibrato = (targets: readonly AudioParam[], t: number, end: number, cents: number, rate = 5.5, after = 0.2): void => {
    if (end - t < after + 0.15) return
    const lfo = ctx.createOscillator()
    lfo.frequency.value = rate
    const depth = quiet()
    depth.gain.setValueAtTime(0, t + after)
    depth.gain.linearRampToValueAtTime(cents, t + after + 0.18)
    lfo.connect(depth)
    for (const target of targets) depth.connect(target)
    lfo.start(t + after)
    lfo.stop(until(end))
  }

  /**
   * A throat is never steady: `cents` of slow drift on one oscillator's pitch, with a flutter and
   * a jitter on top in proportion (`WANDER_BANDS`). It is what a machine's note lacks, and with
   * several singers it is the whole of a section's sound: voices that drift apart and together
   * with no pattern, where two oscillators a fixed few cents apart beat like a clock.
   */
  const wander = (target: AudioParam, t: number, stop: number, cents: number): void => {
    drift ??= wanderLoop(ctx, crowd)
    const source = ctx.createBufferSource()
    source.buffer = drift
    source.loop = true
    // No two alike: each starts somewhere else in the loop and takes it at a speed of their own.
    source.playbackRate.value = 0.8 + crowd() * 0.4
    source.connect(level(cents)).connect(target)
    source.start(t, crowd() * (WANDER_SECONDS - 0.01))
    source.stop(until(stop))
  }

  /**
   * A mouth: three resonances one after another, each a peak that stands `lifts` dB over the
   * buzz passing through and rings as a formant `widths` Hz wide does. Three band-passes side by
   * side, the kit's first mouth, pass the three bands and nothing else: no body under the first
   * formant, a hole between each two, the sound of a vowel with no voice in it. A peak leaves
   * the throat's own spectrum where it is and raises the formants out of it. `from` is the shape
   * the note begins in, `to` the vowel it opens to with a time constant of `opens` seconds from
   * `at` on; at `end` it starts to close toward `shut` again. Returns where the buzz goes in and
   * the sound comes out.
   */
  const mouth = (
    widths: Formants,
    lifts: Formants,
    at: number,
    end: number,
    opens: number,
    shapes: { readonly from: Formants; readonly to: Formants; readonly later?: Formants; readonly shut: Formants },
  ): { readonly into: AudioNode; readonly out: AudioNode } => {
    const nodes = shapes.to.map((f, i) => {
      const node = peaking(shapes.from[i]!, sharpness(f, widths[i]!, lifts[i]!), lifts[i]!)
      // A mouth moves slowly: the filter is worked out once a block, not once a sample.
      node.frequency.automationRate = 'k-rate'
      node.frequency.setValueAtTime(shapes.from[i]!, at)
      node.frequency.setTargetAtTime(f, at, opens)
      // Held, a sung vowel goes on opening a little.
      if (shapes.later) node.frequency.setTargetAtTime(shapes.later[i]!, at + opens * 4 + 0.3, 0.7)
      node.frequency.setTargetAtTime(shapes.shut[i]!, end, 0.14)
      return node
    })
    nodes[0]!.connect(nodes[1]!).connect(nodes[2]!)
    return { into: nodes[0]!, out: nodes[2]! }
  }

  const noise = (t: number, seconds: number): AudioBufferSourceNode => {
    const source = ctx.createBufferSource()
    source.buffer = noiseBuffer
    // Round and round: a cymbal's tail is longer than the buffer.
    source.loop = true
    source.start(t, rand() * (NOISE_SECONDS - 0.01))
    source.stop(until(t + seconds))
    return source
  }

  /** A burst of filtered noise: every drum's skin, and a flute's breath. */
  const burst = (dest: AudioNode, t: number, type: BiquadFilterType, f: number, q: number, peak: number, life: number): void => {
    const g = quiet()
    const stop = strike(g.gain, t, peak, life, 0.001)
    noise(t, stop - t)
      .connect(filter(type, f, q))
      .connect(g)
      .connect(dest)
  }

  /** A sine that falls in pitch as it dies: a drum's body. */
  const thump = (dest: AudioNode, t: number, from: number, to: number, fall: number, peak: number, life: number): void => {
    const osc = ctx.createOscillator()
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + fall)
    const g = quiet()
    const stop = strike(g.gain, t, peak, life)
    osc.connect(g).connect(dest)
    osc.start(t)
    osc.stop(until(stop))
  }

  /** The note's pitch over time on one oscillator: held, or stepping through an arpeggio every two frames. */
  const pitch = (osc: OscillatorNode, t: number, note: Sounding, octave = 1): void => {
    const f = note.pitches.map((p) => hz(p) * octave)
    if (!note.arp || f.length < 2) {
      osc.frequency.setValueAtTime(f[0]!, t)
      return
    }
    const steps = Math.min(96, Math.ceil(note.d / (FRAME * 2)) + 1)
    for (let i = 0; i < steps; i++) osc.frequency.setValueAtTime(f[i % f.length]!, t + i * FRAME * 2)
  }

  /**
   * A plucked string by Karplus and Strong's method: a burst of noise goes round a delay one period
   * long, averaged a little each time, so the high harmonics die first as a real string's do. Rendered
   * to a buffer here, as Baker's struck tiles are: in a live feedback loop a delay cannot be shorter
   * than 128 samples, which would cap the pitch near 350 Hz. The loop is a whole number of samples, so
   * the buffer is played a touch fast or slow to land on the pitch.
   */
  const string = (midi: number, bright: number, life: number): { readonly buffer: AudioBuffer; readonly rate: number } => {
    const key = `${midi}:${bright}:${life}`
    const known = strings.get(key)
    if (known) return known
    const f = hz(midi)
    const rate = ctx.sampleRate
    const period = Math.max(2, Math.round(rate / f))
    // Low strings ring longer than high ones.
    const seconds = Math.min(4, life * (220 / f) ** 0.3)
    const out = new Float32Array(Math.ceil(rate * seconds))
    let low = 0
    let mean = 0
    for (let i = 0; i < period; i++) {
      low += bright * (rand() * 2 - 1 - low)
      out[i] = low
      mean += low / period
    }
    for (let i = 0; i < period; i++) out[i]! -= mean
    // Each trip round loses this much, so the note is 60 dB down at `seconds`; the averaging loses the highs sooner.
    const keep = 0.001 ** (1 / (f * seconds))
    const blend = Math.max(0.06, Math.min(0.5, 150 / f))
    let peak = 0
    for (let i = period; i < out.length; i++) {
      out[i] = keep * ((1 - blend) * out[i - period]! + blend * out[i - period - 1 < 0 ? 0 : i - period - 1]!)
    }
    for (const v of out) peak = Math.max(peak, Math.abs(v))
    const tail = Math.floor(rate * 0.03)
    for (let i = 0; i < out.length; i++) out[i] = (out[i]! / (peak || 1)) * Math.min(1, (out.length - i) / tail)
    const buffer = ctx.createBuffer(1, out.length, rate)
    buffer.copyToChannel(out, 0)
    const made = { buffer, rate: (f * period) / rate }
    if (strings.size >= MOST_STRINGS) strings.clear()
    strings.set(key, made)
    return made
  }

  /** Plucked strings: a chord is strummed, low string first; an arpeggio is spread across the note. */
  const plucked = (dest: AudioNode, t: number, note: Sounding, bright: number, life: number, ring: number, peak: number): void => {
    const gap = note.arp ? note.d / note.pitches.length : 0.014
    note.pitches.forEach((midi, i) => {
      const { buffer, rate } = string(midi, bright, life)
      const at = t + i * gap
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.playbackRate.value = rate
      const g = quiet()
      g.gain.setValueAtTime(0, at)
      g.gain.linearRampToValueAtTime(note.vel * peak, at + 0.002)
      // It rings on past the written note, as an open string does, then is damped.
      const damp = at + note.d + ring
      g.gain.setTargetAtTime(0, damp, 0.07)
      source.connect(g).connect(dest)
      source.start(at)
      source.stop(until(damp + 0.4))
    })
  }

  const VOICES: Readonly<Record<Voice, (part: Part, dest: AudioNode, t: number, note: Sounding) => void>> = {
    /**
     * The sound chip's lead: two pulse waves of different widths a few cents apart (the pair of
     * channels the old composers doubled for thickness), vibrato that arrives late, and on an
     * accent a one-frame flick far above the note, the chip's way of faking a pick.
     */
    pulse(part, dest, t, note) {
      const out = quiet()
      const stop = shape(out.gain, t, 0.004, note.vel * 0.4, 0.7, 0.12, t + note.d, 0.07)
      const tone = filter('lowpass', 6500)
      tone.connect(out).connect(dest)
      const detunes: AudioParam[] = []
      const pair = [[waves.reed, 0, 1], [waves.square, 9, 0.5]] as const
      for (const [wave, cents, share] of part.thin ? pair.slice(0, 1) : pair) {
        const osc = ctx.createOscillator()
        osc.setPeriodicWave(wave)
        osc.detune.value = cents
        pitch(osc, t, note)
        if (!note.arp && note.vel >= 0.95) {
          const f = hz(note.pitches[0]!)
          osc.frequency.setValueAtTime(f * 3, t + FRAME)
          osc.frequency.setValueAtTime(f, t + FRAME * 2)
        }
        osc.connect(level(share)).connect(tone)
        osc.start(t)
        osc.stop(until(stop))
        detunes.push(osc.detune)
      }
      if (!note.arp) vibrato(detunes, t, stop, 10)
    },

    lute: (_part, dest, t, note) => plucked(dest, t, note, 0.32, 1.5, 0.35, 0.5),
    harp: (_part, dest, t, note) => plucked(dest, t, note, 0.6, 3.2, 1.4, 0.7),

    /** A whistle or flute: a triangle and its octave, a breath at the start, vibrato late. */
    flute(_part, dest, t, note) {
      const f = hz(note.pitches[0]!)
      const out = quiet()
      const stop = shape(out.gain, t, 0.045, note.vel * 0.42, 0.85, 0.3, t + note.d, 0.12)
      const tone = filter('lowpass', 2800)
      tone.connect(out).connect(dest)
      const detunes: AudioParam[] = []
      for (const [type, octave, share] of [['triangle', 1, 1], ['sine', 2, 0.22]] as const) {
        const osc = ctx.createOscillator()
        osc.type = type
        pitch(osc, t, note, octave)
        osc.connect(level(share)).connect(tone)
        osc.start(t)
        osc.stop(until(stop))
        detunes.push(osc.detune)
      }
      burst(dest, t, 'bandpass', Math.min(6000, f * 2.5), 2.2, note.vel * 0.07, 0.05)
      vibrato(detunes, t, stop, 8, 5)
    },

    /** A string section: for each note two saws a few cents apart, one each side (one in the middle when thin), through a low-pass that opens with loudness. */
    strings(part, dest, t, note) {
      const attack = part.attack ?? 0.14
      const out = quiet()
      const peak = (note.vel * (part.thin ? 0.34 : 0.25)) / Math.sqrt(note.pitches.length)
      const stop = shape(out.gain, t, attack, peak, 0.9, 0.4, t + note.d, attack < 0.05 ? 0.12 : 0.35)
      const tone = filter('lowpass', 1300 + note.vel * 1900, 0.5)
      tone.connect(out).connect(dest)
      const sides = (part.thin ? [0] : [-0.35, 0.35]).map((pan) => {
        const side = ctx.createStereoPanner()
        side.pan.value = pan
        side.connect(tone)
        return side
      })
      const detunes: AudioParam[] = []
      for (const midi of note.pitches) {
        sides.forEach((side, i) => {
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          osc.frequency.setValueAtTime(hz(midi), t)
          osc.detune.value = part.thin ? 0 : i ? 6 : -6
          osc.connect(side)
          osc.start(t)
          osc.stop(until(stop))
          detunes.push(osc.detune)
        })
      }
      vibrato(detunes, t, stop, 6, 5.2, 0.35)
    },

    /** Brass: saws behind a filter that opens on the attack, brighter the louder, with a small scoop up to the note. */
    horn(part, dest, t, note) {
      const out = quiet()
      const stop = shape(out.gain, t, part.attack ?? 0.06, note.vel * 0.34, 0.85, 0.25, t + note.d, 0.16)
      const tone = filter('lowpass', 250, 1.1)
      const open = 500 + note.vel * 2400
      tone.frequency.setValueAtTime(250, t)
      tone.frequency.linearRampToValueAtTime(open, t + 0.07)
      tone.frequency.setTargetAtTime(open * 0.6, t + 0.07, 0.12)
      tone.connect(out).connect(dest)
      const detunes: AudioParam[] = []
      for (const cents of [-5, 5]) {
        const osc = ctx.createOscillator()
        osc.type = 'sawtooth'
        pitch(osc, t, note)
        osc.detune.setValueAtTime(cents - 25, t)
        osc.detune.linearRampToValueAtTime(cents, t + 0.06)
        osc.connect(tone)
        osc.start(t)
        osc.stop(until(stop))
        detunes.push(osc.detune)
      }
      vibrato(detunes, t, stop, 6, 5, 0.3)
    },

    /**
     * Trombones: low brass that blares. Two saws for each note, and a square an octave under them,
     * pressed through a soft clip, behind a filter that opens past its mark as the note speaks and
     * settles back, further the louder the note. Every note is smeared up into from a quarter tone
     * under it, as a slide finds its place. Written `5,>1` it slides from its first note to its
     * last over the first part of the note: the section's sweep. A chord is a section in harmony.
     */
    trombone(part, dest, t, note) {
      const attack = part.attack ?? 0.05
      const pitches = note.arp ? [note.pitches[0]!] : note.pitches
      const slide = note.arp ? hz(note.pitches.at(-1)!) / hz(note.pitches[0]!) : 1
      const out = quiet()
      const stop = shape(out.gain, t, attack, (note.vel * 0.42) / Math.sqrt(pitches.length), 0.85, 0.3, t + note.d, 0.14)
      const tone = filter('lowpass', 200, 1.4)
      const open = 380 + note.vel * note.vel * 2200
      tone.frequency.setValueAtTime(200, t)
      tone.frequency.linearRampToValueAtTime(open * 1.5, t + attack + 0.04)
      tone.frequency.setTargetAtTime(open * 0.75, t + attack + 0.04, 0.2)
      const bell = drive(2)
      bell.connect(tone).connect(out).connect(dest)
      // A slide takes a third of a second, or half the note if that is shorter.
      const arrive = t + Math.min(0.32, note.d * 0.5)
      const detunes: AudioParam[] = []
      for (const midi of pitches) {
        const f = hz(midi)
        for (const [type, octave, cents, share] of [['sawtooth', 1, -6, 0.45], ['sawtooth', 1, 5, 0.45], ['square', 0.5, 0, 0.2]] as const) {
          // Under a tuba's note the octave below is felt as a flutter, not heard as a pitch.
          if (f * octave < 45) continue
          const osc = ctx.createOscillator()
          osc.type = type
          osc.frequency.setValueAtTime(f * octave, t)
          if (slide !== 1) osc.frequency.exponentialRampToValueAtTime(f * octave * slide, arrive)
          osc.detune.setValueAtTime(cents - 50, t)
          osc.detune.linearRampToValueAtTime(cents, t + 0.07)
          osc.connect(level(share / pitches.length)).connect(bell)
          osc.start(t)
          osc.stop(until(stop))
          detunes.push(osc.detune)
        }
      }
      vibrato(detunes, t, stop, 5, 4.6, 0.45)
    },

    /** A small bell by FM: a modulator at an uneven ratio whose depth falls away, so the strike is bright and the tail pure. */
    bell(_part, dest, t, note) {
      for (const midi of note.pitches) {
        const f = hz(midi)
        const out = quiet()
        const stop = strike(out.gain, t, note.vel * 0.3, 1.3)
        const carrier = ctx.createOscillator()
        carrier.frequency.value = f
        const modulator = ctx.createOscillator()
        modulator.frequency.value = f * 3.51
        const depth = ctx.createGain()
        depth.gain.setValueAtTime(f * 2.2 * note.vel, t)
        depth.gain.exponentialRampToValueAtTime(f * 0.08, t + 0.5)
        modulator.connect(depth).connect(carrier.frequency)
        carrier.connect(out).connect(dest)
        for (const osc of [carrier, modulator]) {
          osc.start(t)
          osc.stop(until(stop))
        }
      }
    },

    /** The bass: the chip's triangle for its hollow character, and a low-passed saw under it for the weight the chip never had. */
    bass(_part, dest, t, note) {
      const out = quiet()
      const stop = shape(out.gain, t, 0.006, note.vel * 0.3, 0.8, 0.15, t + note.d, 0.06)
      out.connect(dest)
      const body = ctx.createOscillator()
      body.type = 'triangle'
      pitch(body, t, note)
      body.connect(out)
      const edge = ctx.createOscillator()
      edge.type = 'sawtooth'
      pitch(edge, t, note)
      edge.connect(filter('lowpass', 420, 0.8)).connect(level(0.4)).connect(out)
      for (const osc of [body, edge]) {
        osc.start(t)
        osc.stop(until(stop))
      }
    },

    /** A hurdy-gurdy's or a bagpipe's drone: reedy waves through a nasal band, with the slow throb of the crank. */
    drone(_part, dest, t, note) {
      const out = quiet()
      const stop = shape(out.gain, t, 0.25, (note.vel * 0.3) / Math.sqrt(note.pitches.length), 1, 0.3, t + note.d, 0.5)
      const throb = level(1)
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 3.2
      lfo.connect(level(0.14)).connect(throb.gain)
      const tone = filter('bandpass', 950, 0.7)
      tone.connect(throb).connect(out).connect(dest)
      lfo.start(t)
      lfo.stop(until(stop))
      for (const midi of note.pitches) {
        for (const [wave, cents] of [[waves.reed, 0], [waves.thin, -7]] as const) {
          const osc = ctx.createOscillator()
          osc.setPeriodicWave(wave)
          osc.frequency.value = hz(midi)
          osc.detune.value = cents
          osc.connect(tone)
          osc.start(t)
          osc.stop(until(stop))
        }
      }
    },

    /**
     * A Highland bagpipe's chanter. Its reed is on or off: there is no loud or soft, so every
     * note is one level whatever its mark (`!` and `?` do nothing), and no vibrato. A bag's air
     * never stops, so a note starts at once, holds to its very end and overlaps the next by a few
     * milliseconds: with the part's `gate` at 1 a line is unbroken, as a piper's is. What a piper
     * has in place of tonguing is the gracenote, a flick to another note for a twentieth of a
     * second; write those as notes on a fine grid. It is a pipe band, three chanters none quite
     * in tune with the others; `thin` is one piper. The drones are the `drone` voice, one and two
     * octaves under the chanter's low tonic.
     */
    pipes(part, dest, t, note) {
      const end = Math.max(t + note.d, t + 0.012)
      const band = part.thin ? [0] : [-9, 0, 7]
      const pitches = note.arp ? [note.pitches[0]!] : note.pitches
      const peak = 0.23 / Math.sqrt(band.length * pitches.length)
      const out = quiet()
      out.gain.setValueAtTime(0, t)
      out.gain.linearRampToValueAtTime(peak, t + 0.004)
      out.gain.setValueAtTime(peak, end)
      out.gain.linearRampToValueAtTime(0, end + 0.006)
      const into = level(1)
      // A narrow pulse is a double reed's buzz; the two peaks are the nasal ring of a conical bore.
      into
        .connect(filter('highpass', 380))
        .connect(peaking(1300, 1.4, 5))
        // At 8 dB and open to 7.5 kHz, three fifths of its power was over 2.5 kHz (Ensonya's music lab, 2026-12-18): shrill by the numbers.
        .connect(peaking(2900, 1.2, 5))
        .connect(filter('lowpass', 6000))
        .connect(out)
        .connect(dest)
      for (const midi of pitches) {
        for (const cents of band) {
          const osc = ctx.createOscillator()
          osc.setPeriodicWave(waves.thin)
          osc.frequency.value = hz(midi)
          osc.detune.value = cents
          osc.connect(into)
          osc.start(t)
          osc.stop(until(end + 0.01))
        }
      }
    },

    /** A kettledrum: a drumhead's own uneven partials, the low ones ringing longest, under the stick's knock. */
    timpani(_part, dest, t, note) {
      const f = hz(note.pitches[0]!)
      const partials = [[1, 5, 0.9], [1.5, 4, 0.6], [1.98, 3, 0.4], [2.44, 1, 0.25]] as const
      for (const [ratio, share, life] of partials) {
        const osc = ctx.createOscillator()
        osc.frequency.setValueAtTime(f * ratio * 1.03, t)
        osc.frequency.exponentialRampToValueAtTime(f * ratio, t + 0.04)
        const g = quiet()
        const stop = strike(g.gain, t, (note.vel * 0.45 * share) / 13, life)
        osc.connect(g).connect(dest)
        osc.start(t)
        osc.stop(until(stop))
      }
      burst(dest, t, 'highpass', 1800, 0.7, note.vel * 0.05, 0.03)
    },

    /**
     * A siren's wail: two squares a little apart, so they beat against each other, and a saw an
     * octave under them, rising from the note to the next one written with it (`1+#4`, a tritone)
     * and winding back down to where it began, with a fast unsteady wobble. A pitch that will not
     * settle is what makes it uneasy: an air-raid siren and a besieged town's horn calls share it.
     * One note alone rises a fourth. Over one held chord only: against a change of chord its glide
     * through every pitch between sounds out of tune (the owner's ear, 2026-12-15).
     */
    siren(_part, dest, t, note) {
      const low = hz(note.pitches[0]!)
      const high = note.pitches.length > 1 ? hz(note.pitches.at(-1)!) : low * 2 ** (5 / 12)
      const out = quiet()
      const stop = shape(out.gain, t, Math.min(0.4, note.d * 0.25), note.vel * 0.26, 0.9, 0.3, t + note.d, 0.4)
      const tone = filter('lowpass', 2600, 0.9)
      tone.connect(out).connect(dest)
      const top = t + note.d * 0.4
      const turn = t + note.d * 0.7
      const detunes: AudioParam[] = []
      for (const [type, octave, cents, share] of [['square', 1, 0, 0.5], ['square', 1, 14, 0.45], ['sawtooth', 0.5, 0, 0.5]] as const) {
        const osc = ctx.createOscillator()
        osc.type = type
        osc.detune.value = cents
        osc.frequency.setValueAtTime(low * octave, t)
        osc.frequency.exponentialRampToValueAtTime(high * octave, top)
        osc.frequency.setValueAtTime(high * octave, turn)
        osc.frequency.exponentialRampToValueAtTime(low * octave, stop)
        osc.connect(level(share)).connect(tone)
        osc.start(t)
        osc.stop(until(stop))
        detunes.push(osc.detune)
      }
      vibrato(detunes, t, stop, 22, 6.5, 0.1)
    },

    /**
     * A riser, the build into a drop: a swell, not a glide. Noise like a cymbal played backwards
     * through a gentle low-pass opening from dark to bright, and the note's own pitches (`1+5`, the
     * chord's root and fifth) held on saws behind the same filter, louder all the way, then cut dead
     * at the note's end so the beat after it lands out of silence. Its first form glided its saws up
     * an octave through a narrow, whistling band of noise: a theremin and a howling wind, heard as
     * Halloween (the owner, 2026-12-15). Held pitches stay in tune with whatever plays over them.
     */
    riser(_part, dest, t, note) {
      const end = t + Math.max(0.2, note.d)
      const stop = end + 0.08
      const out = quiet()
      // Quiet for its first half, most of its rise in the second: how a build feels like it is speeding up.
      out.gain.setValueAtTime(0, t)
      out.gain.linearRampToValueAtTime(note.vel * 0.08, t + (end - t) * 0.55)
      out.gain.linearRampToValueAtTime(note.vel * 0.28, t + (end - t) * 0.85)
      out.gain.linearRampToValueAtTime(note.vel * 0.65, end)
      out.gain.setTargetAtTime(0, end, 0.008)
      out.connect(dest)
      const open = filter('lowpass', 300, 0.6)
      open.frequency.setValueAtTime(300, t)
      open.frequency.exponentialRampToValueAtTime(12000, end)
      // Its low end goes as it brightens, so the swell thins into the hit instead of muddying the bass under it.
      const thin = filter('highpass', 60, 0.6)
      thin.frequency.setValueAtTime(60, t)
      thin.frequency.exponentialRampToValueAtTime(700, end)
      open.connect(thin).connect(out)
      noise(t, stop - t)
        .connect(level(0.9))
        .connect(open)
      const tone = level(0.35 / Math.sqrt(note.pitches.length))
      tone.connect(open)
      for (const midi of note.pitches) {
        for (const cents of [-5, 5]) {
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          osc.frequency.value = hz(midi)
          osc.detune.value = cents
          osc.connect(tone)
          osc.start(t)
          osc.stop(until(stop))
        }
      }
    },

    /**
     * Low brass in a blast, the modern film score's dread: three saws a few cents apart and a square
     * an octave under them for each note, overdriven a little, through a low-pass that opens as the
     * section swells and closes back to a growl. Held, it is a war horn heard from a long way off.
     */
    braam(_part, dest, t, note) {
      const out = quiet()
      const stop = shape(out.gain, t, 0.12, (note.vel * 0.55) / Math.sqrt(note.pitches.length), 0.75, 0.6, t + note.d, 0.7)
      const tone = filter('lowpass', 150, 1.5)
      tone.frequency.setValueAtTime(150, t)
      tone.frequency.exponentialRampToValueAtTime(700 + note.vel * 1400, t + 0.25)
      tone.frequency.setTargetAtTime(600 + note.vel * 400, t + 0.25, 0.4)
      const grit = drive(3)
      grit.connect(tone).connect(out).connect(dest)
      for (const midi of note.pitches) {
        const f = hz(midi)
        for (const [type, octave, cents, share] of [['sawtooth', 1, -6, 0.4], ['sawtooth', 1, 0, 0.4], ['sawtooth', 1, 6, 0.4], ['square', 0.5, 0, 0.3]] as const) {
          const osc = ctx.createOscillator()
          osc.type = type
          osc.frequency.value = f * octave
          osc.detune.value = cents
          osc.connect(level(share / note.pitches.length)).connect(grit)
          osc.start(t)
          osc.stop(until(stop))
        }
      }
    },

    /**
     * The building bass: two saws out of tune by a quarter of a semitone, so they roll against each
     * other, and a sine an octave under them for weight, overdriven, then through a resonant low-pass
     * that the part's `sweep` opens over a section. Shut, it is a growl felt more than heard; open,
     * it snarls. Each note bites a little brighter on its attack.
     */
    reese(_part, dest, t, note) {
      const [from, to] = note.open ?? [0.6, 0.6]
      const out = quiet()
      const stop = shape(out.gain, t, 0.008, note.vel * 0.3, 0.85, 0.2, t + note.d, 0.06)
      const start = opening(from, 90, 3200)
      const tone = filter('lowpass', start, 5)
      tone.frequency.setValueAtTime(start * (1 + note.vel), t)
      tone.frequency.exponentialRampToValueAtTime(start, t + 0.08)
      tone.frequency.exponentialRampToValueAtTime(opening(to, 90, 3200), Math.max(t + 0.09, t + note.d))
      const grit = drive(2.5)
      grit.connect(tone).connect(out).connect(dest)
      for (const [type, octave, cents, share] of [['sawtooth', 1, -13, 0.5], ['sawtooth', 1, 13, 0.5], ['sine', 0.5, 0, 0.9]] as const) {
        const osc = ctx.createOscillator()
        osc.type = type
        osc.detune.value = cents
        pitch(osc, t, note, octave)
        osc.connect(level(share)).connect(grit)
        osc.start(t)
        osc.stop(until(stop))
      }
    },

    /**
     * A synth pushed until it behaves like an electric guitar: two saws a few cents apart into a hard
     * overdrive, a low-pass to take the fizz off (which `sweep` may open), and a high-pass to keep it
     * out of the bass's way. Power chords (`1+5`) chug; one note sings.
     */
    fuzz(_part, dest, t, note) {
      const [from, to] = note.open ?? [0.7, 0.7]
      const out = quiet()
      const stop = shape(out.gain, t, 0.003, note.vel * 0.28, 0.8, 0.15, t + note.d, 0.05)
      const tone = filter('lowpass', opening(from, 700, 6000), 1.2)
      tone.frequency.setValueAtTime(opening(from, 700, 6000), t)
      tone.frequency.linearRampToValueAtTime(opening(to, 700, 6000), Math.max(t + 0.01, t + note.d))
      const grit = drive(7)
      grit.connect(tone).connect(filter('highpass', 110)).connect(out).connect(dest)
      // Into the clip a chord is no louder than a note, only rougher: that is how a distorted chord sounds.
      const into = level(0.9 / (note.arp ? 1 : note.pitches.length))
      into.connect(grit)
      const voices = note.arp ? [note.pitches[0]!] : note.pitches
      for (const midi of voices) {
        for (const cents of [-8, 8]) {
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          osc.detune.value = cents
          if (note.arp) pitch(osc, t, note)
          else osc.frequency.setValueAtTime(hz(midi), t)
          osc.connect(into)
          osc.start(t)
          osc.stop(until(stop))
        }
      }
    },

    /**
     * A choir with no words. Every singer is a throat's buzz (a saw) with a pitch that is never
     * steady (`wander`), tuned a little off the others, starting a little after them and
     * reaching the note from just under it. They stand in two groups, left and right, each
     * singing through a mouth of its own size (`mouth`): closed as the note begins, opening to
     * the vowel, opening a little more while it is held and closing as it dies. A quiet note
     * (`?`) is nearer a hum, "oo"; a plain one lies between "oh" and "ah"; an accent (`!`) is an
     * open "ah". The louder the note the brighter the buzz, and there is breath in it, loudest as
     * the note starts, shaped by the same mouths and chopped at the pitch as a throat chops it.
     *
     * Two singers for each note of a chord; four on a line of single notes, which is sung
     * legato: a note that follows the last one closely is slid to with the mouth already open
     * (`LEGATO`), and only a note after a rest starts a new syllable. Low notes are men and high
     * ones women (`REGISTER`). A note is as loud to the ear as its neighbours, whatever harmonics
     * its pitch puts on the formants (`heard`), and a little louder the higher it is (`CLIMB`).
     * With `thin` it is one singer in the middle, with a soloist's vibrato. Slow to come in as a
     * pad (`attack`).
     */
    choir(part, dest, t, note) {
      const attack = part.attack ?? 0.3
      const end = t + note.d
      const count = note.pitches.length
      const solo = part.thin === true
      const each = solo ? 1 : count === 1 ? 4 : 2
      const before = count === 1 ? sung.get(part) : undefined
      const gap = before ? t - before.end : Infinity
      const joined = before !== undefined && gap > -LEGATO.early && gap < Math.min(LEGATO.gap, before.d * LEGATO.share)
      // The note before gives way as this one takes over.
      if (joined) before.out.gain.setTargetAtTime(0, t, LEGATO.fade)
      const out = level(1)
      out.connect(dest)
      if (count === 1) sung.set(part, { midi: note.pitches[0]!, end, d: note.d, out })

      const high = (note.pitches.reduce((sum, midi) => sum + midi, 0) / count - REGISTER[0]) / (REGISTER[1] - REGISTER[0])
      const open = (note.vel - 0.45) / 0.5
      const top = hz(Math.max(...note.pitches))
      const opens = 0.02 + attack * 0.15
      // How much of the buzz's edge is let through: more the harder it is sung, less as the note starts and as it dies.
      const bright = opening(note.vel, 1200, 6000)
      const edge = filter('lowpass', bright, EDGE_Q)
      edge.frequency.automationRate = 'k-rate'
      edge.frequency.setValueAtTime(joined ? bright : bright * 0.5, t)
      edge.frequency.setTargetAtTime(bright, t, 0.02 + attack / 2)
      edge.frequency.setTargetAtTime(bright * 0.4, end, 0.15)
      edge.connect(out)
      const groups = (solo ? [[0, 1]] : [[-0.45, 0.965], [0.45, 1.04]]).map(([pan, size], g) => {
        // No two groups, and no two notes, on quite the same vowel.
        const lean = open + (crowd() - 0.5) * 0.14
        const to = vowelAt(lean, high, size!, top)
        const later = note.d > 0.9 ? vowelAt(lean + 0.12, high, size!, top) : null
        const lifts = between(LIFTS[0], LIFTS[1], Math.max(0, Math.min(1, lean)))
        const mouthed = mouth(WIDTHS, lifts, t + g * 0.012, end, opens, {
          from: joined ? to : vowelAt(0, high, size!, top),
          to,
          ...(later ? { later } : {}),
          shut: vowelAt(lean - 0.5, high, size!, top),
        })
        const side = ctx.createStereoPanner()
        side.pan.value = pan!
        mouthed.out.connect(side).connect(edge)
        // The note is evened out by the shape it spends its length in: halfway to where a held one drifts.
        return { into: mouthed.into, held: later ? vowelAt(lean + 0.06, high, size!, top) : to, lifts }
      })

      // A chord is quieter the more notes it has, 6 dB for two and 9.5 for three, as the kit's first choir was: the levels of every song with a choir pad were set against that.
      const loud = (note.vel * CHOIR_LEVEL) / (count * Math.sqrt(count * each))
      // Nobody in a section starts together: within 25 to 45 ms of each other, closer when the line is being sung on.
      const spread = joined ? 0.008 : Math.min(0.045, 0.015 + attack * 0.12)
      const slide = joined && Math.abs(before.midi - note.pitches[0]!) <= 12 ? hz(before.midi) : 0
      const detunes: AudioParam[] = []
      const throats: OscillatorNode[] = []
      let stop = 0
      let even = 0
      note.pitches.forEach((midi, p) => {
        const f = hz(midi)
        for (let s = 0; s < each; s++) {
          const group = groups[(p + s) % groups.length]!
          const at = throats.length ? t + crowd() * spread : t
          const cents = solo ? 0 : SECTION[s]! + (crowd() - 0.5) * 6
          const share = climb(midi) / Math.sqrt(heard(f, group.held, WIDTHS, group.lifts, bright))
          even += share / (count * each)
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          if (slide) {
            osc.frequency.setValueAtTime(slide, at)
            osc.frequency.setTargetAtTime(f, at, LEGATO.slide)
          } else osc.frequency.setValueAtTime(f, at)
          // A note after a breath is reached from a little under it.
          osc.detune.setValueAtTime(joined ? cents : cents - 20 - crowd() * 50, at)
          osc.detune.setTargetAtTime(cents, at, 0.03 + crowd() * 0.03)
          const g = quiet()
          const over = shape(g.gain, at, joined ? Math.min(attack, 0.05) : attack * (0.75 + crowd() * 0.5), loud * share, 0.9, 0.5, end, 0.5)
          wander(osc.detune, at, over, solo ? 5 : 7)
          osc.connect(g).connect(group.into)
          osc.start(at)
          osc.stop(until(over))
          detunes.push(osc.detune)
          throats.push(osc)
          stop = Math.max(stop, over)
        }
      })
      // A soloist's vibrato comes a moment into a note, and is already there in one sung on from the last.
      if (solo) vibrato(detunes, t, stop, 26, 5.2 + crowd() * 0.6, joined ? 0.04 : 0.28)

      // The breath: a little under the note for as long as it is held, and a puff in front of a syllable that starts quickly.
      const air = quiet()
      const held = note.vel * CHOIR_LEVEL * even * 0.1
      const puffed = t + Math.max(0.02, attack * 0.6)
      air.gain.setValueAtTime(0, t)
      air.gain.linearRampToValueAtTime(joined ? held : held * (attack < 0.15 ? 3 : 1.2), puffed)
      air.gain.setTargetAtTime(held, puffed, 0.04)
      air.gain.setTargetAtTime(0, end, 0.12)
      // Air passes only while the throat is open, once a cycle, which is what makes it part of the voice and not a hiss beside it.
      const chop = level(0.5)
      throats[0]!.connect(level(0.5)).connect(chop.gain)
      noise(t, stop - t)
        .connect(filter('highpass', 900))
        .connect(chop)
        .connect(air)
      for (const group of groups) air.connect(group.into)
    },

    /**
     * A sub bass, the long low boom under a modern beat: a sine that drops onto its note like a
     * drum and then holds, overdriven a little so a small speaker that cannot play the note still
     * plays its harmonics. Written as `5,>1` it slides from its first note to its last partway
     * through, the slide of an 808.
     */
    sub(_part, dest, t, note) {
      const from = hz(note.pitches[0]!)
      const to = hz(note.pitches.at(-1)!)
      const out = quiet()
      const stop = shape(out.gain, t, 0.006, note.vel * 0.5, 0.7, 0.4, t + note.d, 0.1)
      const osc = ctx.createOscillator()
      osc.frequency.setValueAtTime(from * 1.5, t)
      osc.frequency.exponentialRampToValueAtTime(from, t + 0.04)
      if (note.arp && to !== from) {
        osc.frequency.setValueAtTime(from, t + note.d * 0.45)
        osc.frequency.exponentialRampToValueAtTime(to, t + note.d * 0.7)
      }
      osc.connect(level(0.9)).connect(drive(2)).connect(filter('lowpass', 400)).connect(out).connect(dest)
      osc.start(t)
      osc.stop(until(stop))
    },

    /**
     * Dark keys, an electric piano with the lid down: for each note a sine bent by another at the
     * same pitch (FM), hard at the strike and hardly at all after, so the hammer is bright and the
     * tail round. Chords are rolled, low note first; an arpeggio is spread across the note.
     */
    keys(_part, dest, t, note) {
      const gap = note.arp ? note.d / note.pitches.length : 0.012
      const held = note.arp ? gap : note.d
      const tone = filter('lowpass', 2600, 0.5)
      tone.connect(dest)
      note.pitches.forEach((midi, i) => {
        const at = t + i * gap
        const f = hz(midi)
        const out = quiet()
        strike(out.gain, at, (note.vel * 0.34) / Math.sqrt(note.arp ? 1 : note.pitches.length), 1.6, 0.004)
        // The key comes up: the damper stops what is left.
        const damp = at + held + 0.25
        out.gain.setTargetAtTime(0, damp, 0.08)
        const carrier = ctx.createOscillator()
        carrier.frequency.value = f
        const modulator = ctx.createOscillator()
        modulator.frequency.value = f
        const depth = ctx.createGain()
        depth.gain.setValueAtTime(f * 1.7 * note.vel, at)
        depth.gain.exponentialRampToValueAtTime(f * 0.12, at + 0.4)
        modulator.connect(depth).connect(carrier.frequency)
        carrier.connect(out).connect(tone)
        for (const osc of [carrier, modulator]) {
          osc.start(at)
          osc.stop(until(damp + 0.5))
        }
      })
    },

    /**
     * A lead guitar through an amplifier turned all the way up: a saw and a narrow pulse into a
     * mid-heavy tone stack, a hard clip that holds the note level for as long as it is held (the
     * sustain a solo lives on), and a speaker that passes little above 4 kHz. `4>5` is a bend, the
     * string pushed from one pitch to the next with no new pick, and `5>4>5` a bend let down and
     * pushed again. A long note takes a wide vibrato, and one held past a second and a half blooms
     * into feedback a twelfth above. A chord (`1+5`) is a double stop. With a `sweep` it is a wah
     * pedal: the tone stack's peak rocks forward on each note, as far as the sweep stands between
     * heel (0) and toe (1).
     */
    lead(_part, dest, t, note) {
      const end = t + note.d
      const out = quiet()
      const stop = shape(out.gain, t, 0.004, (note.vel * 0.2) / Math.sqrt(note.arp ? 1 : note.pitches.length), 0.92, 0.3, end, 0.08)
      const stack = peaking(900, 0.8, 8)
      if (note.open) {
        stack.Q.value = 2.5
        stack.gain.value = 14
        // The foot rocks forward on every note, from well back of where the sweep stands to it: the "wah" itself.
        stack.frequency.setValueAtTime(opening(note.open[0] - 0.45, 450, 2200), t)
        stack.frequency.exponentialRampToValueAtTime(opening(note.open[1], 450, 2200), t + Math.min(0.16, note.d * 0.6))
      }
      const into = level(0.8)
      into
        .connect(stack)
        .connect(drive(14))
        .connect(filter('highpass', 180))
        .connect(peaking(2400, 1.2, 5))
        .connect(filter('lowpass', 4200, 0.8))
        .connect(out)
        .connect(dest)
      // The pick on the string, through the amplifier like everything else.
      burst(into, t, 'bandpass', 2200, 1, note.vel * 0.5, 0.012)
      const paths = note.arp ? [note.pitches.map(hz)] : note.pitches.map((p) => [hz(p)])
      const detunes: AudioParam[] = []
      for (const path of paths) {
        const span = note.d / Math.max(1, path.length - 1)
        for (const [wave, cents, share] of [[null, -4, 0.7], [waves.reed, 5, 0.45]] as const) {
          const osc = ctx.createOscillator()
          if (wave) osc.setPeriodicWave(wave)
          else osc.type = 'sawtooth'
          osc.detune.value = cents
          osc.frequency.setValueAtTime(path[0]!, t)
          for (let i = 1; i < path.length; i++) {
            const from = t + (i - 1) * span + Math.min(0.03, span * 0.1)
            osc.frequency.setValueAtTime(path[i - 1]!, from)
            osc.frequency.exponentialRampToValueAtTime(path[i]!, from + Math.min(0.16, span * 0.6))
          }
          osc.connect(level(share / paths.length)).connect(into)
          osc.start(t)
          osc.stop(until(stop))
          detunes.push(osc.detune)
        }
      }
      vibrato(detunes, t, stop, 30, 5.6, 0.22)
      if (note.d > 1.5) {
        const howl = ctx.createOscillator()
        howl.frequency.value = paths[0]!.at(-1)! * 3
        const g = quiet()
        g.gain.setValueAtTime(0, t + 0.9)
        g.gain.linearRampToValueAtTime(0.3, Math.min(end, t + 1.9))
        howl.connect(g).connect(into)
        howl.start(t + 0.9)
        howl.stop(until(stop))
      }
    },

    /**
     * A rhythm guitar: plucked strings (Karplus and Strong's, as the lute's) into the lead's
     * amplifier, which is all an electric guitar is. A power chord (`1+5+1'`) is struck across its
     * strings and rings; a ghost note (`?`) is palm-muted, the edge of the hand on the bridge:
     * dull, short and as loud, the chug between the chords. An arpeggio is picked string by string.
     */
    chug(_part, dest, t, note) {
      const muted = note.vel < 0.6
      const count = note.pitches.length
      const end = t + note.d
      const into = level(1.5 / Math.sqrt(note.arp ? 1 : count))
      into
        .connect(peaking(160, 1, muted ? 7 : 3))
        .connect(drive(9))
        .connect(filter('highpass', 85))
        .connect(filter('lowpass', muted ? 1700 : 4400, 0.8))
        .connect(level(muted ? 0.21 : note.vel * 0.24))
        .connect(dest)
      const gap = note.arp ? note.d / count : 0.006
      note.pitches.forEach((midi, i) => {
        // The clip holds a dying string at full level until it is nearly gone, so a mute's string is a very short one.
        const { buffer, rate } = string(midi, muted ? 0.35 : 0.65, muted ? 0.18 : 3.5)
        const at = t + i * gap
        const source = ctx.createBufferSource()
        source.buffer = buffer
        source.playbackRate.value = rate
        const g = quiet()
        g.gain.setValueAtTime(0, at)
        g.gain.linearRampToValueAtTime(1, at + 0.002)
        g.gain.setTargetAtTime(0, end, 0.02)
        source.connect(g).connect(into)
        source.start(at)
        source.stop(until(end + 0.15))
      })
    },

    /**
     * A bass guitar played with a pick: one plucked string, a sine under it for the weight a loop of
     * noise lacks, a little overdrive, and the top rolled off. `1>3` slides up the neck partway
     * through the note. It plays one note at a time: of a chord, the lowest.
     */
    pick(_part, dest, t, note) {
      const midi = note.pitches[0]!
      const { buffer, rate } = string(midi, 0.45, 2.4)
      const slide = note.arp ? hz(note.pitches.at(-1)!) / hz(midi) : 1
      const end = t + note.d
      const out = quiet()
      out.gain.setValueAtTime(0, t)
      // In a first song it measured 3 dB over the tune at the level every other bass sits at (the music lab, 2026-12-16).
      out.gain.linearRampToValueAtTime(note.vel * 0.36, t + 0.003)
      out.gain.setTargetAtTime(0, end, 0.03)
      const tone = filter('lowpass', 1500 + note.vel * 1500, 0.8)
      tone.connect(drive(2)).connect(out).connect(dest)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      const body = ctx.createOscillator()
      const weight = quiet()
      strike(weight.gain, t, 0.5, 0.7, 0.004)
      for (const [param, at] of [[source.playbackRate, rate], [body.frequency, hz(midi)]] as const) {
        param.setValueAtTime(at, t)
        if (slide === 1) continue
        param.setValueAtTime(at, t + note.d * 0.4)
        param.exponentialRampToValueAtTime(at * slide, t + note.d * 0.7)
      }
      source.connect(tone)
      body.connect(weight).connect(tone)
      for (const node of [source, body]) {
        node.start(t)
        node.stop(until(end + 0.2))
      }
    },

    /**
     * A bass guitar through a fuzz pedal, split two ways as a distorted bass is recorded: the low
     * end kept clean (a sine at the note, which no clip has smeared), and the string pushed hard
     * into a clip with a peak where a bass growls, the fizz rolled off as a bass cabinet does. An
     * accent (`!`) barks: brighter and louder. A ghost (`?`) is the string damped. `1+5` is a power
     * chord, which the clip makes one rough note; `1>2` slides up the neck; `sweep` opens the
     * tone, the pedal's filter turned over a section. Its home is octave 1.
     */
    grind(_part, dest, t, note) {
      const muted = note.vel < 0.6
      const [from, to] = note.open ?? [0.55, 0.55]
      const pitches = note.arp ? [note.pitches[0]!] : note.pitches
      const slide = note.arp ? hz(note.pitches.at(-1)!) / hz(pitches[0]!) : 1
      const end = t + note.d
      const bark = muted ? 0.5 : note.vel * note.vel
      const slid = (param: AudioParam, at: number): void => {
        param.setValueAtTime(at, t)
        if (slide === 1) return
        param.setValueAtTime(at, t + note.d * 0.35)
        param.exponentialRampToValueAtTime(at * slide, t + note.d * 0.7)
      }
      const off = (gain: AudioParam, peak: number): void => {
        gain.setValueAtTime(0, t)
        gain.linearRampToValueAtTime(peak, t + 0.004)
        gain.setTargetAtTime(0, end, muted ? 0.012 : 0.025)
      }

      const shut = muted ? 600 : 900
      const settled = opening(from, shut, 4200)
      const tone = filter('lowpass', settled, 0.9)
      tone.frequency.setValueAtTime(settled * (1 + bark), t)
      tone.frequency.exponentialRampToValueAtTime(settled, t + 0.09)
      tone.frequency.linearRampToValueAtTime(opening(to, shut, 4200), Math.max(t + 0.1, end))
      const dirty = quiet()
      // At a part's level of 0.8 it sits with `pick` at 0.75: it measured 3 dB over before this (Ensonya's music lab, 2026-12-17).
      off(dirty.gain, muted ? 0.09 : 0.07 + bark * 0.085)
      const into = level(2.2 / Math.sqrt(pitches.length))
      into
        .connect(peaking(240, 0.9, 8))
        .connect(drive(14))
        // Under this the clean side has the note; the clip's own lows only beat against it.
        .connect(filter('highpass', 95))
        .connect(peaking(900, 1.2, 4))
        .connect(tone)
        .connect(dirty)
        .connect(dest)
      for (const midi of pitches) {
        // The clip holds a dying string at full level until it is nearly gone, so a damped string is a very short one.
        const { buffer, rate } = string(midi, muted ? 0.3 : 0.6, muted ? 0.25 : 3.5)
        const source = ctx.createBufferSource()
        source.buffer = buffer
        slid(source.playbackRate, rate)
        source.connect(into)
        source.start(t)
        source.stop(until(end + 0.15))
      }

      const body = ctx.createOscillator()
      slid(body.frequency, hz(Math.min(...pitches)))
      const clean = quiet()
      off(clean.gain, muted ? 0.11 : 0.14 + bark * 0.07)
      body.connect(drive(1.5)).connect(filter('lowpass', 260)).connect(clean).connect(dest)
      body.start(t)
      body.stop(until(end + 0.15))
    },

    /**
     * A tonewheel organ through a turning speaker, the keyboard of 1970s rock: each note one
     * oscillator of the drawbar wave, on at once and off at once with a key's click, the whole
     * chord wobbling in pitch and level together as the horn goes round, warmed by a little
     * overdrive. It holds for as long as the key does, which nothing plucked or struck can.
     */
    organ(_part, dest, t, note) {
      const voices = note.arp ? [note.pitches[0]!] : note.pitches
      const out = quiet()
      const stop = shape(out.gain, t, 0.006, (note.vel * 0.55) / Math.sqrt(voices.length), 1, 0.1, t + note.d, 0.03)
      const horn = level(1)
      const into = level(0.5)
      into.connect(drive(2.5)).connect(filter('lowpass', 5200)).connect(horn).connect(out).connect(dest)
      const spin = ctx.createOscillator()
      spin.frequency.value = 6.4
      spin.connect(level(0.13)).connect(horn.gain)
      const wobble = level(7)
      spin.connect(wobble)
      spin.start(t)
      spin.stop(until(stop))
      burst(into, t, 'highpass', 2500, 0.7, note.vel * 0.25, 0.006)
      for (const midi of voices) {
        const osc = ctx.createOscillator()
        osc.setPeriodicWave(waves.organ)
        // The wave's first harmonic is the 16' bar, an octave under the key.
        if (note.arp) pitch(osc, t, note, 0.5)
        else osc.frequency.setValueAtTime(hz(midi) / 2, t)
        wobble.connect(osc.detune)
        osc.connect(into)
        osc.start(t)
        osc.stop(until(stop))
      }
    },

    /**
     * A crowd shouting on a note: five men a note in two groups, left and right, none quite in
     * tune and none quite together, each with an unsteady pitch (`wander`), scooping up to the
     * note and dropping off it only as the shout lets go, so a long shout holds its pitch. Each
     * group's throats are pressed hard together (a clip, which also brightens the shout as it
     * swells and softens it as it dies) and shaped by a mouth that snaps open from an "h" of
     * breath: "ho", or on an accent (`!`) an open "ha". Short notes are a war chant; a fifth
     * (`1+5`) or an octave is a bigger crowd. Sits best an octave or two under a tune.
     */
    chant(part, dest, t, note) {
      const end = t + note.d
      const count = note.pitches.length
      // An accent is played at 0.93 or over (the player's looseness takes up to 7% off it), and a plain note under 0.86.
      const to = note.vel >= 0.9 ? SHOUT.ha : SHOUT.ho
      const top = hz(Math.max(...note.pitches))
      const lifts = note.vel >= 0.9 ? SHOUT_LIFTS.ha : SHOUT_LIFTS.ho
      const out = level((note.vel * CHANT_LEVEL) / Math.sqrt(count))
      const edge = filter('lowpass', SHOUT_EDGE, EDGE_Q)
      edge.connect(out).connect(dest)
      const groups = ([[-0.4, 0.96], [0.4, 1.05]] as const).map(([pan, size]) => {
        const vowel = sized(to, size, top)
        const mouthed = mouth(SHOUT_WIDTHS, lifts, t, end - 0.02, 0.015, {
          from: [vowel[0] * 0.7, vowel[1] * 0.9, vowel[2]],
          to: vowel,
          // The mouth closes on the end of a shout: "ho" ends as "hou".
          shut: [vowel[0] * 0.75, vowel[1] * 0.85, vowel[2]],
        })
        const throat = drive(3)
        const into = level(0.8 / count)
        into.connect(throat).connect(mouthed.into)
        const side = ctx.createStereoPanner()
        side.pan.value = pan
        // As loud to the ear whatever the notes, but for the rise with pitch: the mean over the chord's.
        const even = 1 / Math.sqrt(note.pitches.reduce((sum, midi) => sum + heard(hz(midi), vowel, SHOUT_WIDTHS, lifts, SHOUT_EDGE) / climb(midi) ** 2, 0) / count)
        mouthed.out.connect(level(even)).connect(side).connect(edge)
        return { into, mouth: mouthed.into }
      })
      // A crowd is looser than a choir, but a short shout must still land on its beat.
      const spread = Math.min(0.04, note.d * 0.2)
      let stop = 0
      note.pitches.forEach((midi, p) => {
        const f = hz(midi)
        CROWD.forEach((cents, k) => {
          const at = p + k === 0 ? t : t + crowd() * spread
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          osc.detune.value = cents + (crowd() - 0.5) * 12
          osc.frequency.setValueAtTime(f * (0.9 + crowd() * 0.05), at)
          osc.frequency.linearRampToValueAtTime(f, at + 0.03 + crowd() * 0.03)
          // The drop comes with the release, not before it: at any length the held part of a shout is on its note.
          osc.frequency.setTargetAtTime(f * (0.86 + crowd() * 0.06), Math.max(at + 0.09, end - 0.04), 0.1)
          const g = quiet()
          const over = shape(g.gain, at, (part.attack ?? 0.03) * (0.8 + crowd() * 0.5), 1, 0.7, 0.15, end, 0.1)
          wander(osc.detune, at, over, 12)
          osc.connect(g).connect(groups[(p + k) % 2]!.into)
          osc.start(at)
          osc.stop(until(over))
          stop = Math.max(stop, over)
        })
      })
      // The "h": breath through the same mouths, in front of the vowel.
      const breath = quiet()
      const gone = strike(breath.gain, t, 0.35, 0.05, 0.004)
      noise(t, gone - t)
        .connect(filter('highpass', 600))
        .connect(breath)
      for (const group of groups) breath.connect(group.mouth)
    },

    /** A marimba: a wooden bar under a soft mallet, round and short. Chords are rolled; an arpeggio is spread across the note. */
    marimba(_part, dest, t, note) {
      const gap = note.arp ? note.d / note.pitches.length : 0.012
      const share = note.vel * 0.42 / Math.sqrt(note.arp ? 1 : note.pitches.length)
      note.pitches.forEach((midi, i) => {
        const at = t + i * gap
        const f = hz(midi)
        // Low bars ring longer than high ones.
        const ring = (330 / f) ** 0.5
        for (const [ratio, part, life] of MARIMBA_MODES) {
          if (f * ratio > 12000) continue
          const osc = ctx.createOscillator()
          osc.frequency.value = f * ratio
          const g = quiet()
          const stop = strike(g.gain, at, share * part, life * ring, 0.002)
          osc.connect(g).connect(dest)
          osc.start(at)
          osc.stop(until(stop))
        }
        burst(dest, at, 'lowpass', 1800, 0.7, note.vel * 0.05, 0.008)
      })
    },

    /**
     * The sound chip's lead with its width moving: a thin pulse and a square at one pitch, one
     * fading into the other and back a little over twice a second, the timbre that never sits still
     * in a Follin tune. Arpeggios step every two frames, as `pulse`'s do.
     */
    pwm(_part, dest, t, note) {
      const out = quiet()
      const stop = shape(out.gain, t, 0.004, note.vel * 0.45, 0.75, 0.12, t + note.d, 0.06)
      const tone = filter('lowpass', 7000)
      tone.connect(out).connect(dest)
      const sweep = ctx.createOscillator()
      sweep.frequency.value = 2.3
      sweep.start(t)
      sweep.stop(until(stop))
      const detunes: AudioParam[] = []
      for (const [wave, sign] of [[waves.thin, -1], [waves.square, 1]] as const) {
        const osc = ctx.createOscillator()
        osc.setPeriodicWave(wave)
        pitch(osc, t, note)
        const share = level(0.5)
        sweep.connect(level(sign * 0.45)).connect(share.gain)
        osc.connect(share).connect(tone)
        osc.start(t)
        osc.stop(until(stop))
        detunes.push(osc.detune)
      }
      if (!note.arp) vibrato(detunes, t, stop, 12, 6, 0.18)
    },

    /** The sound chip's triangle: no volume but on and off, round and hollow. Its bass, and the bubbling arpeggios under a lead. */
    tri(_part, dest, t, note) {
      const out = quiet()
      const stop = shape(out.gain, t, 0.002, note.vel * 0.42, 1, 0.1, t + note.d, 0.012)
      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      pitch(osc, t, note)
      osc.connect(out).connect(dest)
      osc.start(t)
      osc.stop(until(stop))
    },

    /**
     * The trance lead and pad, a supersaw: seven saws for each note spread over and under it, the
     * outer ones furthest and quietest as Roland's JP-8000 spread them (`SAWS`), three left, three
     * right and one in the middle, behind a low-pass that `sweep` opens (the filter-swept build and
     * the drop) and a high-pass that keeps it off the bass. The saws start up to 4 ms apart, so they
     * are out of phase from the first cycle and do not set off together as one click. `thin` is the
     * middle three, for a busy chord. `attack` swells it in, a pad; a short `gate` chops it, the
     * gated pad.
     */
    supersaw(part, dest, t, note) {
      const [from, to] = note.open ?? [0.75, 0.75]
      const attack = part.attack ?? 0.005
      const pitches = note.arp ? [note.pitches[0]!] : note.pitches
      const out = quiet()
      // At 0.3 a riff measured 12 dB under a four-to-the-floor kit at the levels every other lead sits at (Ensonya's music lab, 2026-12-17).
      const stop = shape(out.gain, t, attack, (note.vel * 0.6) / Math.sqrt(pitches.length), 0.9, 0.25, t + note.d, Math.max(0.08, attack * 0.6))
      const tone = filter('lowpass', opening(from, 350, 12000), 1.1)
      tone.frequency.setValueAtTime(opening(from, 350, 12000), t)
      tone.frequency.exponentialRampToValueAtTime(opening(to, 350, 12000), Math.max(t + 0.01, t + note.d))
      tone.connect(filter('highpass', 140)).connect(out).connect(dest)
      const sides = [-0.6, 0, 0.6].map((pan) => {
        const side = ctx.createStereoPanner()
        side.pan.value = pan
        side.connect(tone)
        return side
      })
      const saws = part.thin ? SAWS.slice(2, 5) : SAWS
      const each = 1 / Math.sqrt(saws.length)
      for (const midi of pitches) {
        for (const [cents, side, share] of saws) {
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          if (note.arp) pitch(osc, t, note)
          else osc.frequency.setValueAtTime(hz(midi), t)
          osc.detune.value = cents
          osc.connect(level(share * each)).connect(sides[side]!)
          osc.start(t + rand() * 0.004)
          osc.stop(until(stop))
        }
      }
    },

    /**
     * The hardstyle screech: a saw and a square a little apart into a hard clip, then a tall
     * resonant peak that rises through each note as a mouth opening, and a wobble on that peak and
     * on the pitch, fast and wide. A new note screams in from a fifth above and falls onto its
     * pitch in 50 ms. `4>5` glides as the lead's bend does. `sweep` sets where the peak opens to,
     * dark (0) to piercing (1).
     */
    screech(_part, dest, t, note) {
      const [from, to] = note.open ?? [0.6, 0.6]
      const end = t + note.d
      const out = quiet()
      const stop = shape(out.gain, t, 0.004, (note.vel * 0.2) / Math.sqrt(note.arp ? 1 : note.pitches.length), 0.9, 0.2, end, 0.07)
      const mouth = peaking(opening(from - 0.35, 500, 4200), 3, 15)
      mouth.frequency.setValueAtTime(opening(from - 0.35, 500, 4200), t)
      mouth.frequency.exponentialRampToValueAtTime(opening(to, 500, 4200), t + Math.min(0.22, Math.max(0.02, note.d * 0.7)))
      const into = level(0.9)
      into
        .connect(drive(16))
        .connect(mouth)
        .connect(filter('highpass', 260))
        .connect(filter('lowpass', 7000, 0.7))
        .connect(out)
        .connect(dest)
      const wobble = ctx.createOscillator()
      wobble.frequency.value = 7.5
      wobble.connect(level(500)).connect(mouth.detune)
      wobble.start(t)
      wobble.stop(until(stop))
      const paths = note.arp ? [note.pitches.map(hz)] : note.pitches.map((p) => [hz(p)])
      const detunes: AudioParam[] = []
      for (const path of paths) {
        const span = note.d / Math.max(1, path.length - 1)
        for (const [type, cents, share] of [['sawtooth', -9, 0.7], ['square', 9, 0.5]] as const) {
          const osc = ctx.createOscillator()
          osc.type = type
          osc.detune.value = cents
          osc.frequency.setValueAtTime(path[0]! * 1.5, t)
          osc.frequency.exponentialRampToValueAtTime(path[0]!, t + Math.min(0.05, note.d * 0.5))
          for (let i = 1; i < path.length; i++) {
            const at = t + (i - 1) * span + Math.min(0.05, span * 0.3)
            osc.frequency.setValueAtTime(path[i - 1]!, at)
            osc.frequency.exponentialRampToValueAtTime(path[i]!, at + Math.min(0.12, span * 0.5))
          }
          osc.connect(level(share / paths.length)).connect(into)
          osc.start(t)
          osc.stop(until(stop))
          detunes.push(osc.detune)
        }
      }
      vibrato(detunes, t, stop, 40, 7.5, 0.12)
    },

    /**
     * An 808, the long distorted boom under phonk and trap, and the tuned tail of a hardstyle kick:
     * a sine that falls an octave onto its note in 40 ms, a click in front, and a clip that grows
     * with the note's loudness, so a plain note is round and an accent (`!`) is the snarling,
     * clipped boom, falling two octaves onto its note as a hardstyle kick's tail does. The clip's
     * own harmonics are what a phone's speaker plays of it. `5,>1` (or `1>5>1`) glides from note
     * to note, the drift-phonk slide. With `attack` it swells instead of striking and is cut dead
     * at its end: the reverse bass of hardstyle, on the offbeat.
     */
    boom(part, dest, t, note) {
      const end = t + note.d
      const hot = note.vel >= 0.95
      const swell = part.attack !== undefined
      const out = quiet()
      const peak = note.vel * (hot ? 0.3 : 0.4)
      let stop: number
      if (swell) {
        out.gain.setValueAtTime(0, t)
        out.gain.linearRampToValueAtTime(peak, Math.max(t + 0.005, Math.min(end, t + part.attack!)))
        out.gain.setTargetAtTime(0, end, 0.006)
        stop = end + 0.05
      } else stop = shape(out.gain, t, 0.003, peak, 0.75, 0.6, end, 0.05)
      // Rounded to halves so the clip's curves are shared between notes (`drive` keeps one each).
      const clip = drive(hot ? 9 : Math.round((2 + note.vel * 3) * 2) / 2)
      clip.connect(filter('lowpass', hot ? 2400 : 1100, 0.7)).connect(out).connect(dest)
      const path = note.arp ? note.pitches.map(hz) : [hz(note.pitches[0]!)]
      const osc = ctx.createOscillator()
      // An accent falls two octaves over 90 ms, the hardstyle kick's tail (its tools default to 24 semitones over 120 ms); a plain note one octave in 40 ms.
      osc.frequency.setValueAtTime(swell ? path[0]! : path[0]! * (hot ? 4 : 2), t)
      osc.frequency.exponentialRampToValueAtTime(path[0]!, t + (hot ? 0.09 : 0.04))
      // A glide waits until the note has sounded, then takes a fifth of it: slower than the sub's.
      const span = note.d / Math.max(1, path.length - 1)
      for (let i = 1; i < path.length; i++) {
        const at = t + (i - 1) * span + span * 0.4
        osc.frequency.setValueAtTime(path[i - 1]!, at)
        osc.frequency.exponentialRampToValueAtTime(path[i]!, at + span * 0.35)
      }
      osc.connect(clip)
      osc.start(t)
      osc.stop(until(stop))
      if (!swell) burst(dest, t, 'lowpass', 4000, 0.7, note.vel * (hot ? 0.09 : 0.05), 0.006)
    },

    /**
     * The drum machine's cowbell played as a tune, the lead of drift phonk: the cowbell's two
     * squares (as the `cowbell` drum's, the upper 1.48 times the lower), moved to each note so the
     * lower is the note, through a band between them, with a fast first fall and a ring after it.
     * Echo carries it.
     */
    cowbell(_part, dest, t, note) {
      const end = t + note.d
      for (const midi of note.pitches) {
        const f = hz(midi)
        const g = quiet()
        // Its narrow band keeps little of the squares: at 0.3 a cowbell hook measured 14 dB under the 808 it rides on (Ensonya's music lab, 2026-12-17).
        const peak = (note.vel * 0.6) / Math.sqrt(note.pitches.length)
        g.gain.setValueAtTime(0, t)
        g.gain.linearRampToValueAtTime(peak, t + 0.001)
        g.gain.setTargetAtTime(peak * 0.4, t + 0.001, 0.012)
        g.gain.setTargetAtTime(0, t + 0.04, 0.1)
        // A short note is damped where it ends; a long one rings out by itself.
        g.gain.setTargetAtTime(0, Math.max(t + 0.04, end), 0.025)
        const stop = Math.min(t + 0.7, Math.max(t + 0.04, end) + 0.15)
        // Between the upper square and the lower one's third harmonic: the 808's own band sits 4.5 times its lower square, too thin for a tune.
        const band = filter('bandpass', f * 2.4, 1.2)
        band.connect(g).connect(dest)
        for (const [ratio, share] of [[1, 1], [1.48, 0.7]] as const) {
          const osc = ctx.createOscillator()
          osc.setPeriodicWave(waves.square)
          osc.frequency.value = f * ratio
          osc.connect(level(share)).connect(band)
          osc.start(t)
          osc.stop(until(stop))
        }
      }
    },

    /**
     * An acid bass, the squelch of a 303: one saw through two low-passes at one cutoff, the first
     * resonant, that jumps open on each note and falls back, further and with a louder ring on an
     * accent (`!`), then a little overdrive. `sweep` sets where the cutoff rests, the knob turned
     * through a whole track. `1>1'` is the 303's slide: the pitch glides and the filter is not
     * struck again.
     */
    acid(_part, dest, t, note) {
      const [from, to] = note.open ?? [0.35, 0.35]
      const hot = note.vel >= 0.95
      const end = t + note.d
      const out = quiet()
      const stop = shape(out.gain, t, 0.003, note.vel * (hot ? 0.2 : 0.24), 0.85, 0.2, end, 0.03)
      const rest = opening(from, 160, 3200)
      const later = opening(to, 160, 3200)
      const struck = Math.min(9000, rest * (hot ? 7 : 3.5))
      const decay = Math.min(end, t + (hot ? 0.16 : 0.11))
      const shaped = [filter('lowpass', rest, hot ? 17 : 12), filter('lowpass', rest, 0)]
      for (const node of shaped) {
        node.frequency.setValueAtTime(struck, t)
        node.frequency.exponentialRampToValueAtTime(rest, Math.max(t + 0.01, decay))
        node.frequency.exponentialRampToValueAtTime(later, Math.max(t + 0.02, end))
      }
      shaped[0]!
        .connect(shaped[1]!)
        .connect(drive(2.5))
        .connect(filter('highpass', 45))
        .connect(out)
        .connect(dest)
      const path = note.arp ? note.pitches.map(hz) : [hz(note.pitches[0]!)]
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(path[0]!, t)
      const span = note.d / Math.max(1, path.length - 1)
      for (let i = 1; i < path.length; i++) {
        // The 303's slide takes the same 60 ms whatever the tempo.
        const at = t + i * span - Math.min(0.06, span * 0.5)
        osc.frequency.setValueAtTime(path[i - 1]!, at)
        osc.frequency.exponentialRampToValueAtTime(path[i]!, t + i * span)
      }
      osc.connect(shaped[0]!)
      osc.start(t)
      osc.stop(until(stop))
    },
  }

  const HITS: Readonly<Record<Drum, (dest: AudioNode, t: number, vel: number) => void>> = {
    /** The kick the sound chips lacked: a sine dropping two octaves in under a tenth of a second, and a click to find it by. */
    kick(dest, t, vel) {
      thump(dest, t, 165, 46, 0.09, vel * 0.8, 0.2)
      burst(dest, t, 'lowpass', 3000, 0.7, vel * 0.12, 0.012)
    },
    /** A great war drum: lower and longer than the kick, with the skin's slap and a second mode over it. */
    war(dest, t, vel) {
      thump(dest, t, 100, 50, 0.16, vel * 0.75, 0.5)
      thump(dest, t, 152, 78, 0.12, vel * 0.22, 0.22)
      burst(dest, t, 'lowpass', 520, 0.7, vel * 0.3, 0.1)
    },
    snare(dest, t, vel) {
      thump(dest, t, 195, 160, 0.05, vel * 0.22, 0.1)
      burst(dest, t, 'highpass', 1400, 0.7, vel * 0.3, 0.16)
    },
    hat: (dest, t, vel) => burst(dest, t, 'highpass', 7500, 0.7, vel * 0.11, 0.035),
    open: (dest, t, vel) => burst(dest, t, 'highpass', 7000, 0.7, vel * 0.1, 0.28),
    /** A tambourine: two quick shakes of the jingles. */
    tamb(dest, t, vel) {
      burst(dest, t, 'bandpass', 7200, 1.6, vel * 0.1, 0.08)
      burst(dest, t + 0.022, 'bandpass', 8100, 1.6, vel * 0.06, 0.09)
    },
    /** A frame drum, the bodhran: soft, low, the beater's tap on the skin. */
    frame(dest, t, vel) {
      thump(dest, t, 135, 88, 0.06, vel * 0.45, 0.2)
      burst(dest, t, 'lowpass', 1100, 0.7, vel * 0.1, 0.035)
    },
    tom: (dest, t, vel) => thump(dest, t, 190, 110, 0.1, vel * 0.45, 0.3),
    crash(dest, t, vel) {
      burst(dest, t, 'highpass', 5200, 0.7, vel * 0.14, 1.4)
      burst(dest, t, 'bandpass', 9000, 1.2, vel * 0.08, 0.9)
    },
    /** The hit a drop lands on: a sine falling from 72 Hz to 28 over half a second and ringing on, a low thud of noise, and air over it. */
    impact(dest, t, vel) {
      thump(dest, t, 72, 28, 0.5, vel * 0.95, 1.2)
      burst(dest, t, 'lowpass', 700, 0.7, vel * 0.4, 0.25)
      burst(dest, t, 'highpass', 3000, 0.7, vel * 0.07, 1.1)
    },
    /** A great ensemble drum: deeper and longer than the war drum, a second mode over its body, and the heavy stick's slap. */
    taiko(dest, t, vel) {
      thump(dest, t, 88, 40, 0.2, vel * 0.85, 0.7)
      thump(dest, t, 140, 68, 0.1, vel * 0.25, 0.25)
      burst(dest, t, 'lowpass', 900, 0.7, vel * 0.35, 0.06)
    },
    /** The drummers' sticks struck on the rim between the big hits: a dry wooden click. */
    ka(dest, t, vel) {
      burst(dest, t, 'bandpass', 2400, 3, vel * 0.3, 0.02)
      thump(dest, t, 900, 700, 0.01, vel * 0.12, 0.03)
    },
    /** A heavy boot of a kick for a slow beat: lower and longer than the kick, with a knock on top of it. */
    stomp(dest, t, vel) {
      thump(dest, t, 130, 38, 0.11, vel * 0.9, 0.32)
      thump(dest, t, 260, 90, 0.03, vel * 0.25, 0.05)
      burst(dest, t, 'lowpass', 1500, 0.7, vel * 0.25, 0.02)
    },
    /** A big snare in a big room: the drum's body, a wide crack, and a long bright tail. */
    slam(dest, t, vel) {
      thump(dest, t, 210, 140, 0.06, vel * 0.3, 0.12)
      burst(dest, t, 'bandpass', 1900, 0.8, vel * 0.45, 0.14)
      burst(dest, t, 'highpass', 3500, 0.7, vel * 0.2, 0.3)
    },
    /** Metal on metal: a hammer on an anvil, a pipe struck. A bar's uneven modes, each dying faster than the one under it. */
    clank(dest, t, vel) {
      for (const [ratio, share, life] of BAR_MODES) {
        const osc = ctx.createOscillator()
        osc.frequency.value = 540 * ratio
        const g = quiet()
        const stop = strike(g.gain, t, vel * 0.16 * share, life, 0.001)
        osc.connect(g).connect(dest)
        osc.start(t)
        osc.stop(until(stop))
      }
      burst(dest, t, 'highpass', 4000, 0.7, vel * 0.12, 0.012)
    },
    /** Steam let go: bright noise that swells for a moment and trails off. */
    hiss(dest, t, vel) {
      const g = quiet()
      const stop = shape(g.gain, t, 0.04, vel * 0.12, 0.5, 0.1, t + 0.12, 0.2)
      noise(t, stop - t)
        .connect(filter('highpass', 4500))
        .connect(g)
        .connect(dest)
    },
    /** A conga's open tone: the palm's edge on the skin, a short round note. */
    conga(dest, t, vel) {
      thump(dest, t, 330, 235, 0.03, vel * 0.5, 0.16)
      burst(dest, t, 'bandpass', 1300, 1, vel * 0.12, 0.02)
    },
    /** The low conga beside it. */
    tumba(dest, t, vel) {
      thump(dest, t, 225, 150, 0.04, vel * 0.55, 0.24)
      burst(dest, t, 'bandpass', 800, 1, vel * 0.1, 0.025)
    },
    /** A bongo: small, high and dry, for the fast figures between the congas. */
    bongo(dest, t, vel) {
      thump(dest, t, 540, 410, 0.02, vel * 0.4, 0.08)
      burst(dest, t, 'bandpass', 2600, 1.2, vel * 0.12, 0.015)
    },
    /** A shaker: the seeds thrown forward, so it swells into the beat and has no click. */
    shaker(dest, t, vel) {
      const g = quiet()
      const stop = shape(g.gain, t, 0.018, vel * 0.1, 0.3, 0.03, t + 0.03, 0.05)
      noise(t, stop - t)
        .connect(filter('highpass', 6000))
        .connect(g)
        .connect(dest)
    },
    /** A log drum, a hollowed trunk struck on its tongue: a low wooden note with a knock on it. */
    log(dest, t, vel) {
      thump(dest, t, 196, 174, 0.02, vel * 0.5, 0.2)
      thump(dest, t, 520, 500, 0.01, vel * 0.14, 0.05)
      burst(dest, t, 'bandpass', 950, 4, vel * 0.2, 0.012)
    },
    /** Claves: two sticks of hard wood, one bright knock. */
    clave(dest, t, vel) {
      thump(dest, t, 2500, 2450, 0.01, vel * 0.22, 0.04)
      thump(dest, t, 3700, 3650, 0.01, vel * 0.08, 0.02)
    },
    /** A cowbell: two squares a sour interval apart through a narrow band, as the drum machines made theirs. */
    cowbell(dest, t, vel) {
      const g = quiet()
      const stop = strike(g.gain, t, vel * 0.28, 0.16, 0.001)
      const band = filter('bandpass', 2000, 1.5)
      band.connect(g).connect(dest)
      for (const f of [587, 845]) {
        const osc = ctx.createOscillator()
        osc.type = 'square'
        osc.frequency.value = f
        osc.connect(band)
        osc.start(t)
        osc.stop(until(stop))
      }
    },
    /** A crowd's clap: a few hands not quite together, then the room. */
    clap(dest, t, vel) {
      for (const late of [0, 0.011, 0.023]) burst(dest, t + late, 'bandpass', 1300, 1, vel * 0.8, 0.012)
      burst(dest, t + 0.03, 'bandpass', 1500, 0.8, vel * 0.6, 0.12)
    },
    /** A ride cymbal: the stick's ping on the bow and a wash under it, for time kept over a long solo. */
    ride(dest, t, vel) {
      burst(dest, t, 'bandpass', 5200, 3, vel * 0.14, 0.35)
      burst(dest, t, 'highpass', 9000, 0.7, vel * 0.1, 0.05)
    },
    /** A floor tom: the rock kit's low drum, between the tom and the war drum. */
    floor(dest, t, vel) {
      thump(dest, t, 125, 72, 0.14, vel * 0.6, 0.42)
      burst(dest, t, 'lowpass', 800, 0.7, vel * 0.2, 0.04)
    },
    /** The sound chip's kick, as its composers made one: the triangle channel dropped three octaves in a twentieth of a second, a blip of noise on top. */
    blip(dest, t, vel) {
      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(320, t)
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.05)
      const g = quiet()
      const stop = strike(g.gain, t, vel * 0.75, 0.1, 0.001)
      osc.connect(g).connect(dest)
      osc.start(t)
      osc.stop(until(stop))
      burst(dest, t, 'highpass', 5000, 0.7, vel * 0.1, 0.01)
    },
    /** The sound chip's snare: its noise channel, coarse because the chip clocked it slowly. The kit's noise played at a fifth of its speed. */
    crunch(dest, t, vel) {
      const g = quiet()
      const stop = strike(g.gain, t, vel * 0.55, 0.1, 0.001)
      const source = noise(t, stop - t)
      source.playbackRate.value = 0.2
      source.connect(filter('highpass', 500)).connect(g).connect(dest)
    },
    /**
     * A field drum, the marching snare: a head tuned high, a hard stick's crack and a short buzz of
     * wires, dry enough that a roll is heard as strokes. A tap is far under an accent (a ghost is
     * 11 dB down, where the other drums' is 7), only the hardest hits have the rim in them, and no
     * two strokes are tuned quite alike, so a roll is hands and not a machine. It is short, so it
     * is struck harder than the kit's snare to be as loud: measured, a drumline's bar at the first
     * levels sat 5.6 dB under the bars with brass in them.
     */
    field(dest, t, vel) {
      const hit = vel ** 1.6
      const tune = 1 + (rand() - 0.5) * 0.05
      thump(dest, t, 340 * tune, 255 * tune, 0.02, hit * 0.5, 0.07)
      burst(dest, t, 'bandpass', 4200 * tune, 1.2, hit * 0.75, 0.014)
      burst(dest, t, 'highpass', 2000, 0.7, hit * 0.55, 0.09)
      const rim = Math.max(0, vel - 0.85)
      if (rim > 0) thump(dest, t, 620, 560, 0.01, rim * 1.4, 0.035)
    },
    /**
     * A record's surface: a faint hiss for 0.45 s and dust clicks at random through it, one in five
     * louder. Struck once a beat it is a record turning under the whole song, drift phonk's grit;
     * the hiss overlaps the next hit at any tempo over 135.
     */
    crackle(dest, t, vel) {
      const bed = quiet()
      const stop = shape(bed.gain, t, 0.03, vel * 0.018, 1, 0.1, t + 0.42, 0.04)
      noise(t, stop - t)
        .connect(filter('bandpass', 2600, 0.5))
        .connect(bed)
        .connect(dest)
      for (let i = 0; i < 5; i++) {
        const dust = vel * (0.05 + rand() * 0.12) * (rand() < 0.2 ? 2.5 : 1)
        burst(dest, t + rand() * 0.44, 'bandpass', 1500 + rand() * 5000, 1.2, dust, 0.0015)
      }
    },
  }

  return {
    voice: (part, dest, t, note) => gated(dest, (gate) => VOICES[part.voice](part, gate, t, note)),
    hit: (drum, dest, t, vel) => gated(dest, (gate) => HITS[drum](gate, t, vel)),
    drive,
  }
}

const between = (a: Formants, b: Formants, k: number): Formants => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]

/**
 * A vowel in a mouth of a given `size` (1 the table's; a group of smaller people rings a few
 * percent higher). A singer whose note is over the first formant opens the jaw until the
 * formant is back over the note, or the note would have no body: so does this, up to 1 kHz.
 */
const sized = (vowel: Formants, size: number, top: number): Formants => [Math.max(vowel[0] * size, Math.min(1000, top * 1.05)), vowel[1] * size, vowel[2] * size]

/** The vowel `open` of the way from "oo" (0) through "oh" (0.5) to "ah" (1), in a voice `high` of the way from a man's (0) to a woman's (1). */
function vowelAt(open: number, high: number, size: number, top: number): Formants {
  const o = Math.max(0, Math.min(1, open)) * 2
  const of = (who: 'low' | 'high'): Formants => (o < 1 ? between(VOWELS[who].oo, VOWELS[who].oh, o) : between(VOWELS[who].oh, VOWELS[who].ah, o - 1))
  return sized(between(of('low'), of('high'), Math.max(0, Math.min(1, high))), size, top)
}

/** The ear's own tilt (the A curve) at `f` Hz, as a gain: 1 at 1 kHz, a twentieth at 100 Hz. */
function earAt(f: number): number {
  const f2 = f * f
  return (1.2589 * (12194 ** 2 * f2 * f2)) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2))
}

/**
 * How loud to the ear a buzz at `f0` comes out of a mouth, as a power: a saw's harmonics, each
 * through the three resonances and weighed by the ear's tilt. A harmonic that lands on a formant
 * comes out many times louder than one between two, so a voice with fixed formants is uneven
 * from note to note (the kit's first choir swung 11 dB between notes half an octave apart).
 * A singer evens it out without thinking; here each note is divided by this.
 */
function heard(f0: number, formants: Formants, widths: Formants, lifts: Formants, edge: number): number {
  const damp = 10 ** (-EDGE_Q / 10)
  let power = 0
  for (let k = 1; k <= 80 && k * f0 < 9000; k++) {
    const f = k * f0
    const e2 = (f / edge) ** 2
    // The saw's harmonic, through the low-pass that sets its edge.
    let through = 1 / (k * k * ((1 - e2) ** 2 + e2 * damp))
    for (let i = 0; i < 3; i++) {
      // A peaking filter, as the browser makes one: its gain is `lifts` dB at the formant and nothing far from it.
      const a = 10 ** (lifts[i]! / 40)
      const q = sharpness(formants[i]!, widths[i]!, lifts[i]!)
      const x2 = (f / formants[i]!) ** 2
      through *= ((1 - x2) ** 2 + (x2 * a * a) / (q * q)) / ((1 - x2) ** 2 + x2 / (a * a * q * q))
    }
    power += through * earAt(f) ** 2
  }
  return power
}

/**
 * The `Q` that makes a peaking filter `lift` dB tall ring as a formant `width` Hz wide does. The
 * filter's own resonance is its `Q` times the square root of its gain, so a taller peak of the
 * same `Q` rings longer.
 */
const sharpness = (f: number, width: number, lift: number): number => f / (width * 10 ** (lift / 40))

/** How much louder a voice is at a MIDI pitch than at A3, as a gain (`CLIMB`). */
const climb = (midi: number): number => 10 ** ((((midi - 57) / 12) * CLIMB) / 20)

/** The loop every singer's unsteadiness is read from (`WANDER_BANDS`): about 1 in its slow drift, to be scaled to cents. */
function wanderLoop(ctx: BaseAudioContext, rand: () => number): AudioBuffer {
  // Nothing in it is faster than 50 Hz, so a low rate holds it; 8 kHz is the lowest every browser must take.
  const rate = 8000
  const out = new Float32Array(rate * WANDER_SECONDS)
  for (const [first, last, step, share, tilt] of WANDER_BANDS) {
    let power = 0
    for (let k = first; k <= last; k += step) power += k ** (-2 * tilt) / 2
    for (let k = first; k <= last; k += step) {
      const size = (share * k ** -tilt) / Math.sqrt(power)
      const phase = rand() * Math.PI * 2
      const turn = (Math.PI * 2 * k) / out.length
      for (let i = 0; i < out.length; i++) out[i]! += size * Math.sin(turn * i + phase)
    }
  }
  const buffer = ctx.createBuffer(1, out.length, rate)
  buffer.copyToChannel(out, 0)
  return buffer
}

/** A tanh soft clip as a wave shaper's curve, scaled so full scale in is full scale out. */
function softClip(amount: number) {
  const curve = new Float32Array(1024)
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(amount * ((i / (curve.length - 1)) * 2 - 1)) / Math.tanh(amount)
  return curve
}

/**
 * A tonewheel organ's drawbars as one wave, so a chord costs an oscillator a note: played an octave
 * under the note, its harmonics 1, 2, 3, 4, 6 and 8 are the 16', 8', 5 1/3', 4', 2 2/3' and 2' bars.
 */
function drawbars(ctx: BaseAudioContext): PeriodicWave {
  const imag = new Float32Array(9)
  for (const [harmonic, pull] of [[1, 0.7], [2, 1], [3, 0.55], [4, 0.6], [6, 0.3], [8, 0.2]] as const) imag[harmonic] = pull
  return ctx.createPeriodicWave(new Float32Array(9), imag)
}

/** A pulse wave of the given duty, band-limited by construction (the Fourier series of a pulse train), as Baker's effects use. */
function pulseWave(ctx: BaseAudioContext, duty: number): PeriodicWave {
  const n = 40
  const real = new Float32Array(n)
  const imag = new Float32Array(n)
  for (let k = 1; k < n; k++) real[k] = (2 * Math.sin(Math.PI * k * duty)) / (Math.PI * k)
  return ctx.createPeriodicWave(real, imag)
}
