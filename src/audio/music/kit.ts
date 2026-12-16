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

/**
 * A choir's vowel, between "oh" and "ah": the three bands of the mouth a sung vowel is heard by
 * (its formants), as centre Hz, sharpness and share.
 */
const VOWEL = [[520, 4, 1], [950, 5, 0.5], [2500, 6, 0.16]] as const
/** A shout's two vowels, as VOWEL: "ho" from a rounded mouth, and "ha" from an open one for the accents. */
const SHOUT = {
  ho: [[430, 5, 1], [800, 6, 0.45], [2600, 6, 0.12]],
  ha: [[740, 5, 0.7], [1150, 6, 0.42], [2700, 6, 0.14]],
} as const
/** A crowd is nobody quite in tune: cents each voice of a shout sits off the note. */
const CROWD = [-31, -12, 0, 9, 24] as const
/** A marimba's bar is cut so its second mode is two octaves up, which is why it sings where an anvil clanks: [ratio, share, life in seconds]. */
const MARIMBA_MODES = [[1, 1, 0.45], [4, 0.28, 0.12], [10, 0.07, 0.04]] as const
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
    // Shut before it is unplugged, so when `tidy` gets to it changes no sample: a render is the same however it is fed.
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
     * Voices on a vowel: two saws a little apart for each note, as a throat's buzz, through the
     * three bands a mouth shapes it with, a breath of air, and a slow shared vibrato. Slow to come
     * in as a pad; with a short `attack` and one note, a lone voice far off.
     */
    choir(part, dest, t, note) {
      const attack = part.attack ?? 0.3
      const out = quiet()
      // The mouth's bands pass little of the buzz, so its level is well over what an open voice takes.
      const stop = shape(out.gain, t, attack, (note.vel * 2) / Math.sqrt(note.pitches.length), 0.9, 0.5, t + note.d, 0.5)
      out.connect(dest)
      const throat = level(1 / note.pitches.length)
      for (const [f, q, share] of VOWEL) throat.connect(filter('bandpass', f, q)).connect(level(share)).connect(out)
      const detunes: AudioParam[] = []
      for (const midi of note.pitches) {
        for (const cents of [-8, 7]) {
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          osc.frequency.setValueAtTime(hz(midi), t)
          osc.detune.value = cents
          osc.connect(throat)
          osc.start(t)
          osc.stop(until(stop))
          detunes.push(osc.detune)
        }
      }
      vibrato(detunes, t, stop, 9, 4.8, 0.4)
      const air = quiet()
      shape(air.gain, t, attack, note.vel * 0.015, 0.8, 0.4, t + note.d, 0.4)
      noise(t, stop - t)
        .connect(filter('highpass', 3200))
        .connect(air)
        .connect(dest)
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
     * A crowd shouting on a note: five voices a note, none quite in tune, each scooping up to the
     * pitch and falling off it at the end as a shout does, pressed hard (a clip on the throat's
     * buzz) and shaped by a mouth: "ho", or on an accent (`!`) an open "ha". Short notes are a war
     * chant; a fifth (`1+5`) or an octave is a bigger crowd. Sits best an octave or two under a tune.
     */
    chant(part, dest, t, note) {
      const end = t + note.d
      const out = quiet()
      const stop = shape(out.gain, t, part.attack ?? 0.03, (note.vel * 1.3) / Math.sqrt(note.pitches.length), 0.8, 0.2, end, 0.1)
      out.connect(dest)
      const throat = drive(3)
      for (const [f, q, share] of note.vel >= 0.95 ? SHOUT.ha : SHOUT.ho) throat.connect(filter('bandpass', f, q)).connect(level(share)).connect(out)
      const into = level(0.5 / note.pitches.length)
      into.connect(throat)
      for (const midi of note.pitches) {
        const f = hz(midi)
        for (const cents of CROWD) {
          const at = t + rand() * 0.012
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          osc.detune.value = cents
          osc.frequency.setValueAtTime(f * 0.93, at)
          osc.frequency.linearRampToValueAtTime(f, at + 0.04)
          osc.frequency.setTargetAtTime(f * 0.89, Math.max(at + 0.08, t + note.d * 0.6), 0.12)
          osc.connect(into)
          osc.start(at)
          osc.stop(until(stop))
        }
      }
      // The breath in front of the vowel.
      burst(out, t, 'bandpass', 1800, 0.8, note.vel * 0.05, 0.03)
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
  }

  return {
    voice: (part, dest, t, note) => gated(dest, (gate) => VOICES[part.voice](part, gate, t, note)),
    hit: (drum, dest, t, vel) => gated(dest, (gate) => HITS[drum](gate, t, vel)),
    drive,
  }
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
