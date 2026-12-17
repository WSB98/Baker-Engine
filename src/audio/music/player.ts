import { stream } from '../../math'
import type { Deck } from '../radio'
import { createKit, type Kit } from './kit'
import type { Arrangement, Drum, Song } from './notation'

/**
 * Plays an arranged song through Web Audio: the mix every song shares (`createMix`: a hall, a
 * limiter, the level), the desk that owns it (`liveDesk`, which waits for the browser to allow
 * sound), and one deck a song being played (`createDeck`), which is what the `Radio` drives.
 * Notes are scheduled on the audio clock a little ahead of time from a timer, the usual way (Chris
 * Wilson's "A Tale of Two Clocks"), so the page's frame rate never moves a note and the music never
 * wakes the stage.
 */

/**
 * How far ahead notes are handed to the audio clock, and how often the timer looks, seconds. Longer
 * than the usual 0.1 s and 25 ms: a game builds its world on the main thread, and a stall longer
 * than the window is a hole in the music. The cost is that a pause takes effect through a fade,
 * not by unscheduling.
 */
const AHEAD = 0.4
const LOOK_MS = 60
/** From `play` to the first note, seconds: room for the first notes' buffers to be made. */
const LEAD = 0.08
/** What a song rings on for after its last bar, seconds: the hall's tail. */
const TAIL = 2.5
/** The hall's length, seconds. */
const HALL_SECONDS = 2.6
/**
 * A peak limiter, not a compressor: it leaves the mix alone below about -3 dBFS and holds a loud
 * bar under full scale (Churn's lesson: a low threshold pumps on every drum and lifts everything
 * quiet with its makeup gain).
 */
const LIMITER = { threshold: -3, knee: 2, ratio: 20, attack: 0.003, release: 0.25 } as const
/**
 * After the limiter, which lets a drum's first 3 ms through: the loudest song peaked at -0.6 dBFS
 * without this, and sits near -2 with it. The limiter makes up 1.4 dB by itself at these settings,
 * so the two together pass a quiet sound unchanged: a 1 kHz sine put on the bus came out 0.03 dB
 * down (Ensonya RTS's music lab, 2026-12-16).
 */
const HEADROOM = 0.85
/** How far a ducking part dips under a kick, and how long it takes to come back, seconds: a song's `pump` may ask for more. */
const DUCK = { to: 0.5, back: 0.11 } as const
/** The drums a ducking part dips under: the ones whose weight is where the bass is. */
const LOW_DRUMS: readonly Drum[] = ['kick', 'taiko', 'stomp', 'impact', 'blip']
/**
 * The drum kit's place in the mix. Its hits are made near full scale; at that level the kit alone
 * measured a mean of -13.5 dBFS against a lead's -29, and clipped (Ensonya RTS's music lab, 2026-12-15).
 */
const DRUMS = 0.36
/** How much of the kit rings in the hall, unless the song says (`Song.room`). */
const ROOM = 0.12
/** How far a note may fall off the grid, seconds, and its loudness off the page: a player, not a machine. */
const LOOSE = { time: 0.004, vel: 0.07 } as const
/** With nothing playing for this long, the audio thread is put to rest, ms. Past the hall's tail. */
const REST_MS = 4000
/** How long the browser is given to start the audio clock before a start counts as refused, ms. */
const WAKE_MS = 300
/**
 * The watch on the audio thread. When it cannot render as fast as it must play, the output runs
 * dry (crackle) and the audio clock loses time against the wall clock: in the run that found this,
 * 0.23 s within 4 s of the first dropout (Ensonya RTS, 2026-12-16). A deck that sees `lost`
 * seconds go missing inside `window` seconds moves to fresh wiring at the next bar line, at most
 * once every `again` seconds. The clock's own steps (20 ms) and a stalled page do not reach it:
 * a stall holds both clocks' readings back together.
 */
const WATCH = { window: 2, lost: 0.1, again: 8 } as const
/** How long wiring that has been left rings on after its last note's written end, seconds: a harp's string, a cymbal, the echo's repeats. */
const RING_OUT = 4

export interface Mix {
  readonly ctx: BaseAudioContext
  readonly kit: Kit
  /** Where decks send their dry sound. */
  readonly bus: AudioNode
  /** Where decks send what should ring in the hall. */
  readonly hall: AudioNode
  /**
   * The whole mix after the limiter and its trim and before the level: what an offline render
   * measures, whatever the player has the volume at. Where a meter listens.
   */
  readonly meter: AudioNode
  /** The music's level, 0..1. */
  setVolume(volume: number): void
}

/** The shared end of the chain on any context, live or offline. */
export function createMix(ctx: BaseAudioContext, seed = 7): Mix {
  const master = ctx.createGain()
  const limiter = ctx.createDynamicsCompressor()
  for (const [key, value] of Object.entries(LIMITER)) limiter[key as keyof typeof LIMITER].value = value
  const floor = ctx.createBiquadFilter()
  floor.type = 'highpass'
  floor.frequency.value = 30
  const bus = ctx.createGain()
  const trim = ctx.createGain()
  trim.gain.value = HEADROOM
  bus.connect(floor).connect(limiter).connect(trim).connect(master).connect(ctx.destination)

  const hall = ctx.createGain()
  const reverb = ctx.createConvolver()
  reverb.buffer = impulse(ctx, HALL_SECONDS, seed)
  const dull = ctx.createBiquadFilter()
  dull.type = 'lowpass'
  dull.frequency.value = 4800
  // The hall keeps out of the bass: low notes in a long tail are mud.
  const thin = ctx.createBiquadFilter()
  thin.type = 'highpass'
  thin.frequency.value = 220
  hall.connect(thin).connect(reverb).connect(dull).connect(bus)

  return {
    ctx,
    kit: createKit(ctx, seed),
    bus,
    hall,
    meter: trim,
    setVolume(volume) {
      master.gain.setTargetAtTime(volume, ctx.currentTime, 0.03)
    },
  }
}

/** A generated hall: noise dying away after a 20 ms gap, each side its own, so it is wide. */
function impulse(ctx: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
  const rand = stream(seed + 101)
  const length = Math.floor(ctx.sampleRate * seconds)
  const gap = Math.floor(ctx.sampleRate * 0.02)
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c)
    for (let i = gap; i < length; i++) data[i] = (rand() * 2 - 1) * Math.exp(-(i - gap) / (ctx.sampleRate * seconds * 0.16)) * 0.5
  }
  return buffer
}

/** Who owns the mix: the page's one live desk, or a fixed one over an offline context. */
export interface Desk {
  /** The mix, once there can be one: null until the browser allows sound. */
  mix(): Mix | null
  /** Make the audio clock run. Rejects while the browser refuses (no click or key yet). */
  wake(): Promise<void>
  setVolume(volume: number): void
  /** A deck started or stopped sounding. */
  busy(playing: boolean): void
}

/**
 * The page's desk. Its audio context is made on the first click or key, not before: one made
 * earlier starts suspended and the browser logs a warning for it. It rests when nothing plays, so
 * a paused radio costs no audio thread.
 */
export function liveDesk(): Desk {
  let ctx: AudioContext | null = null
  let mix: Mix | null = null
  let volume = 1
  let playing = 0
  let rest: ReturnType<typeof setTimeout> | null = null
  const get = (): Mix | null => {
    // A browser too old to say is taken at its word: its refusal then shows as a start that fails.
    if (!mix && (navigator.userActivation?.hasBeenActive ?? true)) {
      // `playback`: a larger buffer, as nothing here must sound the instant it is asked for.
      ctx = new AudioContext({ latencyHint: 'playback' })
      mix = createMix(ctx)
      mix.setVolume(volume)
    }
    return mix
  }
  const awake = (): void => {
    if (rest !== null) clearTimeout(rest)
    rest = null
  }
  return {
    mix: get,
    async wake() {
      get()
      if (!ctx) throw new Error('The browser has not allowed sound yet.')
      awake()
      if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((done) => setTimeout(done, WAKE_MS))])
      if (ctx.state !== 'running') throw new Error('The browser has not allowed sound yet.')
    },
    setVolume(v) {
      volume = v
      mix?.setVolume(v)
    },
    busy(on) {
      playing = Math.max(0, playing + (on ? 1 : -1))
      awake()
      if (playing === 0) rest = setTimeout(() => void ctx?.suspend(), REST_MS)
    },
  }
}

/** A desk over a mix that already exists: an offline render. */
export const fixedDesk = (mix: Mix): Desk => ({ mix: () => mix, wake: () => Promise.resolve(), setVolume: (v) => mix.setVolume(v), busy: () => {} })

/** A deck the radio drives, with what a renderer needs as well. */
export interface SongDeck extends Deck {
  /**
   * Hand the audio clock every note that starts before `until`, seconds on its clock, with no timer:
   * an offline render calls this a stretch at a time. All at once, a song is tens of thousands of
   * nodes in the graph from its first sample, and the render takes minutes.
   */
  schedule(until: number): void
}

export interface DeckOptions {
  /** Go round from the song's loop point for ever. */
  readonly loop?: boolean
  /** Play only these parts; `drums` is the kit. For measuring one part by itself. */
  readonly only?: readonly string[]
  /**
   * Handed each run's stems, by part name and `drums` for the kit: the dry sound as it leaves its
   * strip, with its level and pan, before the ducking, its hall and echo, and the mix's limiter.
   * For a meter. A run ends at a pause or a seek and its nodes with it, so this is called again
   * for the next; what was scheduled ahead still sounds into the old nodes for a moment, so a
   * meter lets go of them when it is handed the new ones.
   */
  readonly tap?: (stems: ReadonlyMap<string, AudioNode>) => void
}

/** A deck's own end of the chain: its crossfade gains, which outlive a pause (the radio sets a fade and then plays). */
interface Chain {
  readonly mix: Mix
  readonly fader: GainNode
  readonly wetFader: GainNode
}

/** The wiring of one run of a deck: thrown away whole on pause, so a note already handed to the audio clock cannot sound after it. */
interface Rig {
  readonly out: GainNode
  readonly wet: GainNode
  readonly parts: ReadonlyMap<string, AudioNode>
  readonly drums: AudioNode
  readonly duck: GainNode
  /** The written end of the last note handed to it, on the audio clock. */
  ends: number
}

export function createDeck(desk: Desk, song: Song, arrangement: Arrangement, options: DeckOptions = {}): SongDeck {
  const { duration, loopAt, bars } = arrangement
  const loop = options.loop === true
  /** Where this run goes round: a loop leaves the song's ending out, and its notes with it. */
  const end = loop ? arrangement.loopEnd : duration
  const notes = loop ? arrangement.notes.filter((n) => n.t < end - 1e-9) : arrangement.notes
  const hits = loop ? arrangement.hits.filter((h) => h.t < end - 1e-9) : arrangement.hits
  const lap = end - loopAt
  const rand = stream(song.title.length * 31 + arrangement.notes.length)
  const plays = (name: string): boolean => !options.only || options.only.includes(name)
  const duck = song.pump ?? DUCK

  let chain: Chain | null = null
  /** The crossfade level: where it was going from and to, and when, on the audio clock. */
  let fade = { from: 1, to: 1, at: 0, seconds: 0 }
  let rig: Rig | null = null
  /** Wiring that was left at a bar line and is ringing out, oldest first. */
  const retiring: Rig[] = []
  /** The audio clock's time of the bar line where the next notes move to fresh wiring, when the watch has asked. */
  let swapAt: number | null = null
  /** Where the watch last compared the two clocks, and when it may next ask for fresh wiring. */
  let watch = { wall: 0, audio: 0, rested: 0 }
  let timer: ReturnType<typeof setInterval> | null = null
  /** The context time of the song's second 0 for the pass being scheduled. */
  let origin = 0
  /** The context time of second 0 when this run began: where position is counted from. */
  let began = 0
  let nextNote = 0
  let nextHit = 0
  /** Seconds into the song where a paused deck will carry on. */
  let offset = 0
  let closed = false
  /** Counts `play` calls, so one overtaken while waiting for the audio clock gives way. */
  let asked = 0

  const ensure = (): Chain | null => {
    if (chain || closed) return chain
    const mix = desk.mix()
    if (!mix) return null
    const fader = mix.ctx.createGain()
    const wetFader = mix.ctx.createGain()
    // A fade asked for before there was anything to fade has already arrived.
    fader.gain.value = wetFader.gain.value = fade.to
    fader.connect(mix.bus)
    wetFader.connect(mix.hall)
    chain = { mix, fader, wetFader }
    return chain
  }

  const build = ({ mix, fader, wetFader }: Chain): Rig => {
    const { ctx } = mix
    const out = ctx.createGain()
    const wet = ctx.createGain()
    out.connect(fader)
    wet.connect(wetFader)
    const echo = ctx.createDelay(2)
    echo.delayTime.value = arrangement.echo
    const darker = ctx.createBiquadFilter()
    darker.type = 'lowpass'
    darker.frequency.value = 2600
    const again = ctx.createGain()
    again.gain.value = 0.36
    // Each repeat is quieter and duller: the echo the sound chips faked with a delayed second voice.
    echo.connect(darker).connect(again).connect(echo)
    darker.connect(out)
    const duck = ctx.createGain()
    duck.connect(out)
    const parts = new Map<string, AudioNode>()
    const stems = new Map<string, AudioNode>()
    for (const [name, part] of Object.entries(song.parts)) {
      const strip = ctx.createGain()
      strip.gain.value = part.level
      const pan = ctx.createStereoPanner()
      pan.pan.value = part.pan ?? 0
      strip.connect(pan).connect(part.ducks ? duck : out)
      for (const [amount, to] of [[part.hall ?? 0, wet], [part.echo ?? 0, echo]] as const) {
        if (amount <= 0) continue
        const send = ctx.createGain()
        send.gain.value = amount
        pan.connect(send).connect(to)
      }
      parts.set(name, strip)
      stems.set(name, pan)
    }
    // The kit: its hits arrive near full scale, are overdriven together if the song asks, and then take their place in the mix.
    const drums = ctx.createGain()
    const kitLevel = ctx.createGain()
    kitLevel.gain.value = DRUMS * (song.kit ?? 1)
    if (song.grit) drums.connect(mix.kit.drive(song.grit)).connect(kitLevel)
    else drums.connect(kitLevel)
    kitLevel.connect(out)
    const room = ctx.createGain()
    room.gain.value = song.room ?? ROOM
    kitLevel.connect(room).connect(wet)
    stems.set('drums', kitLevel)
    options.tap?.(stems)
    return { out, wet, parts, drums, duck, ends: ctx.currentTime }
  }

  /** A quick fade, then unplugged: what was scheduled ahead dies with the wiring. */
  const unplug = (old: Rig, ctx: BaseAudioContext): void => {
    for (const g of [old.out, old.wet]) g.gain.setTargetAtTime(0, ctx.currentTime, 0.012)
    setTimeout(() => {
      old.out.disconnect()
      old.wet.disconnect()
    }, 120)
  }

  /**
   * The fail-safe: has the audio clock lost time against the wall clock? If so, ask for fresh
   * wiring from the next bar line, where `pump` makes the move. Whatever has built up in a run's
   * wiring goes with it, and nothing is cut: the old wiring rings out first.
   */
  const check = (ctx: BaseAudioContext): void => {
    const wall = performance.now() / 1000
    const audio = ctx.currentTime
    const span = wall - watch.wall
    const lost = span - (audio - watch.audio)
    const slipped = ctx.state === 'running' && lost > WATCH.lost
    if (slipped && wall >= watch.rested && swapAt === null) {
      const horizon = audio + AHEAD
      const bar = bars.find((start) => origin + start >= horizon)
      // Past the last bar, a deck going round moves as it comes round; one playing out has no notes left to move.
      swapAt = bar !== undefined && bar < end - 1e-6 ? origin + bar : loop ? origin + end : null
      if (swapAt !== null) watch.rested = wall + WATCH.again
    }
    if (slipped || span > WATCH.window || ctx.state !== 'running') watch = { wall, audio, rested: watch.rested }
  }

  /** Song time at a context time, for this run. */
  const songTime = (now: number): number => {
    const t = now - began
    return loop && t > end ? loopAt + ((t - loopAt) % lap) : t
  }

  const from = <T extends { readonly t: number }>(list: readonly T[], t: number): number => {
    const index = list.findIndex((item) => item.t >= t - 1e-9)
    return index < 0 ? list.length : index
  }

  /** Hand the audio clock everything that starts before `horizon`. */
  const pump = (horizon: number): void => {
    if (!rig || !chain) return
    const { ctx, kit } = chain.mix
    while (retiring[0] && ctx.currentTime > retiring[0].ends + RING_OUT) unplug(retiring.shift()!, ctx)
    for (;;) {
      const note = notes[nextNote]
      const hit = hits[nextHit]
      const noteAt = note ? origin + note.t : Infinity
      const hitAt = hit ? origin + hit.t : Infinity
      if (swapAt !== null && Math.min(noteAt, hitAt) >= swapAt - 1e-6) {
        // The bar line the watch asked for: from here the notes go to fresh wiring.
        swapAt = null
        retiring.push(rig)
        rig = build(chain)
      }
      if (Math.min(noteAt, hitAt) >= horizon) {
        // Both lists done and the song's end in reach: go round.
        if (note || hit || !loop || origin + end >= horizon) return
        origin += lap
        nextNote = from(notes, loopAt)
        nextHit = from(hits, loopAt)
        if (nextNote === notes.length && nextHit === hits.length) return
        continue
      }
      const least = ctx.currentTime + 0.005
      if (hitAt <= noteAt && hit) {
        nextHit++
        if (!plays('drums')) continue
        const at = Math.max(least, hitAt)
        kit.hit(hit.drum, rig.drums, at, hit.vel * (1 + (rand() * 2 - 1) * LOOSE.vel))
        rig.ends = Math.max(rig.ends, at)
        if (LOW_DRUMS.includes(hit.drum)) {
          // Wiring that is ringing out dips too: a held bass there is still under this kick.
          for (const { duck: dip } of [rig, ...retiring]) {
            dip.gain.setTargetAtTime(duck.to, at, 0.004)
            dip.gain.setTargetAtTime(1, at + 0.03, duck.back / 3)
          }
        }
      } else if (note) {
        nextNote++
        const dest = rig.parts.get(note.part)
        if (!dest || !plays(note.part)) continue
        const at = Math.max(least, noteAt + (rand() * 2 - 1) * LOOSE.time)
        const vel = Math.min(1, note.vel * (1 + (rand() * 2 - 1) * LOOSE.vel))
        kit.voice(song.parts[note.part]!, dest, at, { pitches: note.pitches, d: note.d, vel, arp: note.arp, ...(note.open ? { open: note.open } : {}) })
        rig.ends = Math.max(rig.ends, at + note.d)
      }
    }
  }

  /** Start scheduling from `offset`, the first note `LEAD` seconds from now. */
  const run = (c: Chain): void => {
    rig = build(c)
    began = c.mix.ctx.currentTime + LEAD - offset
    origin = began
    nextNote = from(notes, offset)
    nextHit = from(hits, offset)
  }

  const go = (c: Chain): void => {
    run(c)
    desk.busy(true)
    const { ctx } = c.mix
    pump(ctx.currentTime + AHEAD)
    watch = { wall: performance.now() / 1000, audio: ctx.currentTime, rested: 0 }
    timer = setInterval(() => {
      check(ctx)
      pump(ctx.currentTime + AHEAD)
    }, LOOK_MS)
  }

  const halt = (): void => {
    if (timer !== null) clearInterval(timer)
    timer = null
    swapAt = null
    const old = rig
    rig = null
    if (!old || !chain) return
    desk.busy(false)
    for (const wiring of [old, ...retiring.splice(0)]) unplug(wiring, chain.mix.ctx)
  }

  /** The start of the bar holding `seconds`: a deck picks up on a bar line, so phrases come back in whole. */
  const barAt = (seconds: number): number => {
    let at = 0
    for (const bar of bars) {
      if (bar > seconds + 1e-6) break
      at = bar
    }
    return at
  }

  const now = (): number => chain?.mix.ctx.currentTime ?? 0

  return {
    async play() {
      if (closed || rig) return
      const mine = ++asked
      await desk.wake()
      if (closed || rig || mine !== asked) return
      const c = ensure()
      if (!c) throw new Error('The browser has not allowed sound yet.')
      go(c)
    },
    pause() {
      asked++
      if (!rig) return
      const at = songTime(now())
      // A song stopped past its last bar starts again from the top.
      offset = !loop && at >= duration ? 0 : barAt(Math.max(0, at))
      halt()
    },
    fade(to, seconds) {
      const c = ensure()
      const t = now()
      const k = fade.seconds > 0 ? Math.max(0, Math.min(1, (t - fade.at) / fade.seconds)) : 1
      const level = fade.from + (fade.to - fade.from) * k
      const ramps = c !== null && seconds > 0
      fade = { from: ramps ? level : to, to, at: t, seconds: ramps ? seconds : 0 }
      if (!c) return
      for (const g of [c.fader.gain, c.wetFader.gain]) {
        g.cancelScheduledValues(t)
        g.setValueAtTime(fade.from, t)
        if (ramps) g.linearRampToValueAtTime(to, t + seconds)
      }
    },
    setVolume: (volume) => desk.setVolume(volume),
    seek(seconds) {
      offset = barAt(Math.max(0, Math.min(seconds, end - 1e-3)))
      if (!rig || !chain) return
      halt()
      go(chain)
    },
    get position() {
      return rig ? Math.max(0, songTime(now())) : offset
    },
    get duration() {
      return loop ? 0 : duration + TAIL
    },
    close() {
      if (closed) return
      closed = true
      asked++
      halt()
      const old = chain
      if (old)
        setTimeout(() => {
          old.fader.disconnect()
          old.wetFader.disconnect()
        }, 150)
    },
    schedule(until) {
      const c = ensure()
      if (!c) return
      if (!rig) run(c)
      pump(until)
    },
  }
}

/** A song's length when played once through, seconds, with its tail. */
export const lengthOf = (arrangement: Arrangement): number => arrangement.duration + TAIL
