import { Persisted, defined, pick } from '../runtime'
import { AudioEngine, type Bus } from './engine'
import type { Rand, Recipe } from './recipe'

/** Makes one sound's recipe from a random source plus that sound's own parameters. */
export type Maker = (rand: Rand, ...params: never) => Recipe
/** A game's sound palette: names to makers. */
export type SoundTable = Readonly<Record<string, Maker>>
/** The parameters a sound takes after its random source. */
export type ParamsOf<M> = M extends (rand: Rand, ...params: infer P) => Recipe ? P : never

/** A sound to play, with its parameters and a delay in seconds; made by `cue` so they always match the recipe. */
export interface Cue<S extends SoundTable> {
  readonly sound: keyof S & string
  readonly params: readonly unknown[]
  readonly delay: number
}

export interface MixerSettings {
  readonly muted: boolean
  /** Levels, 0..1: everything, then each bus under it. */
  readonly master: number
  readonly ui: number
  readonly game: number
}

const DEFAULTS: MixerSettings = { muted: false, master: 0.8, ui: 0.8, game: 1 }

export interface MixerOptions<S extends SoundTable> {
  readonly sounds: S
  /** localStorage key for the player's levels: one per game, so two games on one origin don't share them. */
  readonly storageKey: string
  /** Sounds that answer the player's hand in menus and the HUD play on the `ui` bus; the rest on `game`. */
  readonly ui?: readonly (keyof S & string)[]
  /**
   * The least time between two immediate plays of one sound, ms: a sweep across buttons ticks, it
   * never buzzes. Choreographed sounds (with a delay) are already spaced by their choreography.
   */
  readonly gaps?: Readonly<Partial<Record<keyof S & string, number>>>
  readonly muteCues?: { readonly on: keyof S & string; readonly off: keyof S & string }
}

/**
 * Choreographed sounds are made this many seconds before they play, not all at once when they are
 * scheduled: a whole intro's worth would otherwise fill the voice cap before any of it started.
 */
const LOOKAHEAD = 0.1

/**
 * The one way a game makes sound: `mixer.play('hover')`, `mixer.play('tile', x, y)`, or
 * `mixer.cues([...])` for a list worked out from the host's events. It owns the player's sound
 * settings, unlocks audio on the first gesture, and keeps quiet in a hidden tab.
 */
export class Mixer<S extends SoundTable> {
  private readonly engine = new AudioEngine()
  private readonly last = new Map<string, number>()
  private readonly ui: ReadonlySet<string>
  private readonly stored: Persisted<MixerSettings>

  constructor(private readonly options: MixerOptions<S>) {
    this.ui = new Set(options.ui ?? [])
    this.stored = new Persisted<MixerSettings>(options.storageKey, DEFAULTS, (s) =>
      defined<MixerSettings>({ muted: pick.boolean(s.muted), master: pick.level(s.master), ui: pick.level(s.ui), game: pick.level(s.game) }),
    )
  }

  get settings(): MixerSettings {
    return this.stored.get()
  }

  /** Listen for the first gesture (browsers allow audio only after one), tab visibility, and page exit. */
  install(): void {
    const unlock = () => {
      if (this.engine.unlock()) this.apply(0)
    }
    window.addEventListener('pointerdown', unlock, { capture: true })
    window.addEventListener('keydown', unlock, { capture: true })
    document.addEventListener('visibilitychange', () => this.engine.suspend(document.hidden))
    window.addEventListener('pagehide', () => this.stored.save())
  }

  /** A cue for `name`, its parameters checked against the recipe's. */
  cue<N extends keyof S & string>(name: N, ...params: ParamsOf<S[N]>): Cue<S> {
    return { sound: name, params, delay: 0 }
  }

  play<N extends keyof S & string>(name: N, ...params: ParamsOf<S[N]>): void {
    this.schedule(this.cue(name, ...params))
  }

  cues(list: readonly Cue<S>[]): void {
    for (const c of list) this.schedule(c)
  }

  /** Mute fades out (after the `off` cue, if any); unmute answers with the `on` cue. */
  setMuted(muted: boolean): void {
    if (muted === this.settings.muted) return
    const cues = this.options.muteCues
    if (muted) {
      if (cues) this.schedule({ sound: cues.off, params: [], delay: 0 })
      this.stored.set({ muted })
      this.engine.level(0, 0.09)
    } else {
      this.stored.set({ muted })
      this.apply(0.02)
      if (cues) this.schedule({ sound: cues.on, params: [], delay: 0 })
    }
  }

  setLevels(patch: Partial<Omit<MixerSettings, 'muted'>>): void {
    this.stored.set(patch)
    this.apply()
  }

  subscribe(listener: (settings: MixerSettings) => void): () => void {
    return this.stored.subscribe(listener)
  }

  private apply(ramp = 0.06): void {
    const s = this.settings
    this.engine.level(s.muted ? 0 : s.master, 0, ramp)
    this.engine.mix('ui', s.ui)
    this.engine.mix('game', s.game)
  }

  private schedule(c: Cue<S>, due = performance.now() / 1000 + c.delay): void {
    const ahead = due - performance.now() / 1000
    if (ahead > LOOKAHEAD) {
      setTimeout(() => this.schedule(c, due), (ahead - LOOKAHEAD) * 1000)
      return
    }
    if (this.settings.muted) return
    if (c.delay === 0) {
      const now = performance.now()
      const gap = this.options.gaps?.[c.sound]
      if (gap !== undefined && now - (this.last.get(c.sound) ?? -Infinity) < gap) return
      this.last.set(c.sound, now)
    }
    // `cue` checked the parameters against this recipe when the cue was made.
    const make = this.options.sounds[c.sound] as unknown as (rand: Rand, ...params: readonly unknown[]) => Recipe
    const bus: Bus = this.ui.has(c.sound) ? 'ui' : 'game'
    this.engine.play(make(Math.random, ...c.params), Math.max(0, ahead), bus)
  }
}

/** The same cue, `delay` seconds later. */
export const after = <S extends SoundTable>(delay: number, c: Cue<S>): Cue<S> => ({ ...c, delay })
