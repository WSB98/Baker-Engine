import { renderStrike } from './modal'
import type { Layer, Rand, Recipe, Wave } from './recipe'

/** Concurrent voices before the oldest is faded out to make room. */
const MAX_VOICES = 24
/** Fade for a stolen voice, seconds: fast, but not a click. */
const STEAL_FADE = 0.015
const NOISE_SECONDS = 2
const SILENT = 0.0001

/** Where a sound plays: the interface's bus (menus, the HUD) or the game's. Each has its own level. */
export type Bus = 'ui' | 'game'

interface Voice {
  readonly out: GainNode
  readonly end: number
  readonly free: () => void
}

/**
 * The Web Audio side: one lazily created context, a bus with a gentle high-pass and a limiter (so
 * a burst of hits never clips), one shared room reverb that recipes send to, and a voice cap.
 * Noise reads from one buffer made at unlock at a random offset, and strikes render to small
 * buffers, so a sound allocates only the handful of nodes it plays through.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null
  private master!: GainNode
  private bus!: GainNode
  private buses!: Record<Bus, GainNode>
  /** Bus levels set before the context exists, applied when it does. */
  private readonly levels: Record<Bus, number> = { ui: 1, game: 1 }
  private room!: GainNode
  private noise!: AudioBuffer
  private pulse!: Record<'pulse25' | 'pulse12', PeriodicWave>
  private readonly voices: Voice[] = []
  private hidden = false

  constructor(private readonly rand: Rand = Math.random) {}

  /** Create or resume the context; true when this call created it. Browsers allow this only inside a user gesture. */
  unlock(): boolean {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
      return false
    }
    try {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
    } catch {
      return false
    }
    const ctx = this.ctx
    this.master = ctx.createGain()
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -12
    limiter.knee.value = 6
    limiter.ratio.value = 10
    limiter.attack.value = 0.002
    limiter.release.value = 0.14
    const floor = ctx.createBiquadFilter()
    floor.type = 'highpass'
    floor.frequency.value = 35
    this.bus = ctx.createGain()
    this.bus.connect(floor).connect(limiter).connect(this.master).connect(ctx.destination)
    const busGain = (bus: Bus) => {
      const gain = ctx.createGain()
      gain.gain.value = this.levels[bus]
      gain.connect(this.bus)
      return gain
    }
    this.buses = { ui: busGain('ui'), game: busGain('game') }

    const reverb = ctx.createConvolver()
    reverb.buffer = impulse(ctx, 1.5, this.rand)
    const dull = ctx.createBiquadFilter()
    dull.type = 'lowpass'
    dull.frequency.value = 5200
    const wet = ctx.createGain()
    wet.gain.value = 0.5
    this.room = ctx.createGain()
    this.room.connect(reverb).connect(dull).connect(wet).connect(floor)

    this.noise = ctx.createBuffer(1, ctx.sampleRate * NOISE_SECONDS, ctx.sampleRate)
    const samples = this.noise.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = this.rand() * 2 - 1
    this.pulse = { pulse25: pulseWave(ctx, 0.25), pulse12: pulseWave(ctx, 0.125) }
    return true
  }

  /** Suspend while the tab is hidden, so nothing plays or costs CPU in the background. */
  suspend(hidden: boolean): void {
    this.hidden = hidden
    if (!this.ctx) return
    void (hidden ? this.ctx.suspend() : this.ctx.resume()).catch(() => {})
  }

  /** Close the context for good (a page may hold only a few); a later `unlock` makes a fresh one. */
  close(): void {
    const ctx = this.ctx
    this.ctx = null
    this.voices.length = 0
    if (ctx) void ctx.close().catch(() => {})
  }

  /** Ramp the master level, starting `after` seconds from now. */
  level(to: number, after = 0, ramp = 0.06): void {
    if (!this.ctx) return
    const t = this.ctx.currentTime + after
    const gain = this.master.gain
    gain.cancelScheduledValues(t)
    gain.setValueAtTime(gain.value, t)
    gain.linearRampToValueAtTime(to, t + ramp)
  }

  /** Set one bus's level, 0..1. */
  mix(bus: Bus, level: number): void {
    this.levels[bus] = level
    if (!this.ctx) return
    const gain = this.buses[bus].gain
    gain.cancelScheduledValues(this.ctx.currentTime)
    gain.setTargetAtTime(level, this.ctx.currentTime, 0.02)
  }

  /**
   * Play a recipe `delay` seconds from now. Does nothing before unlock or in a hidden tab. A context
   * created by this very gesture can still be starting up; its first sounds wait for it, not drop.
   */
  play(recipe: Recipe, delay = 0, bus: Bus = 'game'): void {
    const ctx = this.ctx
    if (!ctx || this.hidden) return
    const go = () => {
      try {
        this.render(ctx, recipe, ctx.currentTime + 0.005 + delay, bus)
      } catch {
        // A sound is never worth breaking the click that triggered it.
      }
    }
    if (ctx.state === 'running') go()
    else void ctx.resume().then(() => ctx.state === 'running' && go(), () => {})
  }

  private render(ctx: AudioContext, recipe: Recipe, t: number, bus: Bus): void {
    const out = ctx.createGain()
    const pan = ctx.createStereoPanner()
    pan.pan.value = Math.max(-1, Math.min(1, recipe.pan ?? 0))
    out.connect(pan).connect(this.buses[bus])
    let send: GainNode | null = null
    if (recipe.send) {
      send = ctx.createGain()
      // The room is shared, so a send follows the level of the bus its voice started under.
      send.gain.value = recipe.send * this.levels[bus]
      out.connect(send).connect(this.room)
    }
    let last: AudioScheduledSourceNode | null = null
    let end = 0
    for (const layer of recipe.layers) {
      const [source, stop] = this.layer(ctx, layer, t + (layer.at ?? 0), out)
      if (stop >= end) [last, end] = [source, stop]
    }
    const voice: Voice = {
      out,
      end,
      free: () => {
        out.disconnect()
        pan.disconnect()
        send?.disconnect()
      },
    }
    if (last) last.onended = () => this.retire(voice)
    this.voices.push(voice)
    if (this.voices.length > MAX_VOICES) this.steal(ctx)
  }

  private retire(voice: Voice): void {
    const i = this.voices.indexOf(voice)
    if (i >= 0) this.voices.splice(i, 1)
    voice.free()
  }

  /** The voice that started first gives way: fade it fast; its own `ended` still cleans it up. */
  private steal(ctx: AudioContext): void {
    const oldest = this.voices.shift()
    if (!oldest) return
    const g = oldest.out.gain
    g.cancelScheduledValues(ctx.currentTime)
    g.setValueAtTime(g.value, ctx.currentTime)
    g.linearRampToValueAtTime(0, ctx.currentTime + STEAL_FADE)
  }

  /** Wires one layer into `out` and starts it; returns its source and when it stops. */
  private layer(ctx: AudioContext, layer: Layer, t: number, out: AudioNode): [AudioScheduledSourceNode, number] {
    if (layer.kind === 'strike') {
      const samples = renderStrike(layer.strike, ctx.sampleRate, this.rand)
      const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate)
      buffer.copyToChannel(samples, 0)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(out)
      source.start(t)
      return [source, t + buffer.duration]
    }
    const a = layer.a ?? 0.002
    const stop = t + a + layer.d + 0.03
    const env = ctx.createGain()
    env.gain.setValueAtTime(SILENT, t)
    env.gain.exponentialRampToValueAtTime(Math.max(layer.peak, SILENT), t + a)
    env.gain.exponentialRampToValueAtTime(SILENT, t + a + layer.d)
    env.connect(out)

    if (layer.kind === 'noise') {
      const source = ctx.createBufferSource()
      source.buffer = this.noise
      const filter = ctx.createBiquadFilter()
      filter.type = layer.filter ?? 'bandpass'
      filter.frequency.setValueAtTime(layer.f, t)
      filter.Q.value = layer.q ?? 1
      if (layer.sweep) filter.frequency.exponentialRampToValueAtTime(Math.max(1, layer.sweep), t + (layer.sweepT ?? a + layer.d))
      source.connect(filter).connect(env)
      const length = stop - t
      source.start(t, this.rand() * Math.max(0, NOISE_SECONDS - length - 0.01), length)
      return [source, stop]
    }

    const osc = this.oscillator(ctx, layer.kind === 'tone' ? (layer.wave ?? 'sine') : 'sine')
    osc.frequency.setValueAtTime(layer.f, t)
    if (layer.kind === 'tone' && layer.glide) osc.frequency.exponentialRampToValueAtTime(Math.max(1, layer.glide), t + (layer.glideT ?? a + layer.d))
    if (layer.kind === 'fm') {
      // The index decays, so the strike is bright and the tail is pure: a bell.
      const mod = ctx.createOscillator()
      mod.frequency.value = layer.f * layer.ratio
      const depth = ctx.createGain()
      depth.gain.setValueAtTime(layer.index * layer.f, t)
      depth.gain.exponentialRampToValueAtTime(Math.max(1, layer.index * layer.f * 0.05), t + (layer.idxT ?? layer.d * 0.5))
      mod.connect(depth).connect(osc.frequency)
      mod.start(t)
      mod.stop(stop)
    }
    osc.connect(env)
    osc.start(t)
    osc.stop(stop)
    return [osc, stop]
  }

  private oscillator(ctx: AudioContext, wave: Wave): OscillatorNode {
    const osc = ctx.createOscillator()
    if (wave === 'pulse25' || wave === 'pulse12') osc.setPeriodicWave(this.pulse[wave])
    else osc.type = wave
    return osc
  }
}

/** A short generated room: decaying noise after a 12 ms pre-delay. */
function impulse(ctx: AudioContext, seconds: number, rand: Rand): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds)
  const pre = Math.floor(ctx.sampleRate * 0.012)
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c)
    for (let i = pre; i < length; i++) data[i] = (rand() * 2 - 1) * Math.exp(-(i - pre) / (ctx.sampleRate * 0.32))
  }
  return buffer
}

/** NES-style duty cycles, band-limited by construction: the Fourier series of a pulse train. */
function pulseWave(ctx: AudioContext, duty: number): PeriodicWave {
  const n = 40
  const real = new Float32Array(n)
  const imag = new Float32Array(n)
  for (let k = 1; k < n; k++) real[k] = (2 * Math.sin(Math.PI * k * duty)) / (Math.PI * k)
  return ctx.createPeriodicWave(real, imag)
}
