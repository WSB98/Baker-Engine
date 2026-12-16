import { Persisted, defined, pick } from '../runtime'

/** Attribution, for licences that require it (CC BY): shown beside the track. */
export interface Credit {
  readonly license: string
  readonly licenseUrl: string | null
  readonly sourceUrl: string | null
  /** What was changed, which CC BY asks to be said. */
  readonly changes: string | null
}

/**
 * What plays one track: an audio file's element (`fileDeck`), or a game's own synthesizer. The radio
 * never knows which. A new deck is at its track's start, at full level, not yet playing.
 */
export interface Deck {
  /** Start, or carry on from where `pause` left it. Rejects when the browser refuses (no gesture yet). */
  play(): Promise<void>
  pause(): void
  /** Ramp the deck's own level to `to` (0..1) over `seconds`: the radio's crossfades. */
  fade(to: number, seconds: number): void
  /** The player's level (0..1), multiplied with the fade. */
  setVolume(volume: number): void
  seek(seconds: number): void
  /** Seconds into the track. */
  readonly position: number
  /** The track's length, seconds; 0 while unknown and for a deck that never ends. */
  readonly duration: number
  /** Done with: stop and free everything. Calls after it do nothing. */
  close(): void
}

export interface Track {
  readonly key: string
  readonly title: string
  readonly artist: string
  readonly genre: string | null
  readonly credit: Credit | null
  /** A new deck for this track. `loop`: it goes round until closed and never ends by itself. */
  readonly open: (loop: boolean) => Deck
}

/**
 * What plays when no scene holds the radio. `auto`: the tracks the game says fit its state now
 * (`setPlaylist`). `own`: the tracks the player ticked. `scenes`: nothing, so the only music is a
 * scene's (`hold`): battle music with the radio otherwise quiet.
 */
export type RadioMode = 'auto' | 'own' | 'scenes'

export interface RadioState {
  /** Whether the player wants music: off after a pause, on after play. */
  readonly on: boolean
  readonly track: string | null
  readonly shuffle: boolean
  readonly mode: RadioMode
  /** Tracks the player took out of their own rotation. */
  readonly off: readonly string[]
  /**
   * Every track this save has known. A reserved track the game adds later is new to it, so it
   * starts out of rotation as it would for a new player, not in it because it was never ticked out.
   */
  readonly seen: readonly string[]
  /** Where the player's track was, seconds, so a reload carries on from there. */
  readonly at: number
  /** The music's level, 0..1. */
  readonly level: number
}

export interface RadioOptions {
  readonly tracks: readonly Track[]
  /** localStorage key for the player's radio: one per game, so two games on one origin don't share it. */
  readonly storageKey: string
  /** Out of rotation until the player puts them in: music kept for scripted moments (`hold`). */
  readonly reserved?: readonly string[]
  /** Default false: in order, for music written as parts that follow each other. */
  readonly shuffle?: boolean
  /** The mode before the player picks one. Default `own`; a game that calls `setPlaylist` wants `auto`. */
  readonly mode?: RadioMode
  /** The level before the player sets one. Default 0.5. */
  readonly level?: number
  /** Shuffle's random source. Default `Math.random`. */
  readonly random?: () => number
}

export interface RadioKeys {
  /** `KeyboardEvent.code` values, e.g. `'Backquote'`. A key held down, a key with Ctrl, Alt or Meta, and a key typed into a field are ignored. */
  readonly skip?: string
  readonly toggle?: string
}

/** Crossfades, seconds: into the next track as one ends, on a skip, and into and out of a hold. */
const END_FADE = 2
const SKIP_FADE = 0.6
const HOLD_FADE = 1.2
/** How often a playing track is asked how near its end is, ms. */
const POLL_MS = 250
/** A step back this far into a track restarts it; nearer its start, it goes to the track before. Seconds. */
const RESTART_AFTER = 3

interface Playing {
  readonly track: Track
  readonly deck: Deck
  /** Opened to go round for ever: nothing follows it. */
  readonly loops: boolean
}

interface Hold {
  readonly set: readonly Track[]
  /** The player's own deck, paused where it was, to come back to. Dropped if they turn their own music off meanwhile. */
  parked: Playing | null
}

const MODES: readonly RadioMode[] = ['auto', 'own', 'scenes']

/**
 * The radio: a game's music. One track crossfades into the next, at its natural end and on a skip.
 * It starts with the first gesture, as browsers require, keeps quiet in a hidden tab, and remembers
 * whether music is on, the track, the place in it, the level, shuffle and what is out of rotation.
 *
 * A sequence (a battle, a title screen) takes it over with `hold`: its tracks play in a loop,
 * whatever the rotation says, and the player's own track waits where it was until the release. A
 * hold changes what plays, never whether: a player who paused the music hears nothing.
 *
 * Between scenes, the mode says what plays: the game's playlist for its state now (`auto`), the
 * player's own ticks (`own`), or nothing (`scenes`), which leaves a scene's music as the only music.
 *
 * From Churn's radio, with Spellbox's scripted triggers made first-class (`hold`). Tracks and their
 * players are handed in, so a track can be a file or synthesized.
 */
export class Radio {
  readonly tracks: readonly Track[]
  private readonly stored: Persisted<RadioState>
  /**
   * Whether this tab plays, what, and where: its own while it runs. Two tabs of one game share the
   * saved settings and follow each other's (the level, the mode, the rotation), but each plays its
   * own music: one tab's pause or pick must not rewrite what the other says it is playing. Saved
   * all the same, so the next visit carries on from the tab that wrote last.
   */
  private mine: Pick<RadioState, 'on' | 'track' | 'at'>
  /** A change of this tab's own is being written: the saved state's listener need not answer it. */
  private putting = false
  private readonly random: () => number
  /** What is heard, or would be once music is on. */
  private live: Playing | null = null
  /** Decks fading out, each closed when its fade is over. */
  private readonly leaving = new Map<Deck, ReturnType<typeof setTimeout>>()
  private held: Hold | null = null
  /** The game's tracks for its state now: `auto`'s rotation. Not saved; the game says it again each run. */
  private playlist: readonly string[] | null = null
  private master = 1
  private hidden = false
  /** A deck is playing and heard. */
  private sounding = false
  /** A deck has played once: the browser allows sound, and gestures need start nothing more. */
  private unlocked = false
  private announced: Track | null = null
  private poll: ReturnType<typeof setInterval> | null = null
  private uninstall: (() => void) | null = null
  private readonly listeners = new Set<() => void>()
  private readonly trackListeners = new Set<(track: Track) => void>()

  constructor(options: RadioOptions) {
    this.tracks = options.tracks
    this.random = options.random ?? Math.random
    const known = (key: unknown): key is string => typeof key === 'string' && this.tracks.some((t) => t.key === key)
    const reserved = (options.reserved ?? []).filter(known)
    const keys = this.tracks.map((t) => t.key)
    const defaults: RadioState = {
      on: true,
      track: null,
      shuffle: options.shuffle ?? false,
      mode: options.mode ?? 'own',
      off: reserved,
      seen: keys,
      at: 0,
      level: options.level ?? 0.5,
    }
    this.stored = new Persisted<RadioState>(options.storageKey, defaults, (s) =>
      defined<RadioState>({
        on: pick.boolean(s.on),
        track: known(s.track) ? s.track : undefined,
        shuffle: pick.boolean(s.shuffle),
        mode: MODES.find((m) => m === s.mode),
        // Only tracks that still exist: a key left from an older track list once counted toward
        // "everything is off" and blocked taking a real track out (Churn).
        off: Array.isArray(s.off) ? s.off.filter(known) : undefined,
        // A save from before `seen` was kept: it knew its reserved tracks only if it still has them out.
        seen: Array.isArray(s.seen)
          ? s.seen.filter((k): k is string => typeof k === 'string')
          : Array.isArray(s.off)
            ? keys.filter((k) => !reserved.includes(k) || (s.off as unknown[]).includes(k))
            : undefined,
        at: typeof s.at === 'number' && s.at >= 0 ? s.at : undefined,
        level: pick.level(s.level),
      }),
    )
    const { on, track, at } = this.stored.get()
    this.mine = { on, track, at }
    // Another tab saved: its settings are this tab's too, so the level is applied and the menu redrawn.
    this.stored.subscribe(() => {
      if (this.putting) return
      this.volumes()
      this.changed()
    })
    const fresh = reserved.filter((k) => !this.state.seen.includes(k))
    if (fresh.length || keys.some((k) => !this.state.seen.includes(k))) this.put({ off: [...new Set([...this.state.off, ...fresh])], seen: keys })
  }

  /**
   * Start on the first gesture (if the player had music on), go quiet with the tab, remember the
   * place on the way out, and answer the keys given.
   */
  install(keys: RadioKeys = {}): void {
    if (this.uninstall) return
    // Kept until a deck has really played: a browser may refuse the first gesture (a bare modifier
    // key is not one), and giving up there left the music off until the player found the button.
    const gesture = () => {
      if (!this.unlocked && this.state.on && !this.sounding) this.play()
    }
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return
      if (e.code === keys.skip) this.skip()
      else if (e.code === keys.toggle) this.toggle()
    }
    const visibility = () => this.hide(document.hidden)
    const leave = () => {
      // A tab that never played has no place to remember, and must not write over one that did.
      if (!this.unlocked) return
      this.put({ at: this.place() })
      this.stored.save()
    }
    window.addEventListener('pointerdown', gesture, true)
    window.addEventListener('keydown', gesture, true)
    window.addEventListener('keydown', key)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', leave)
    this.uninstall = () => {
      window.removeEventListener('pointerdown', gesture, true)
      window.removeEventListener('keydown', gesture, true)
      window.removeEventListener('keydown', key)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', leave)
    }
  }

  /** Done with music: stop listening, save, and close every deck. */
  dispose(): void {
    this.uninstall?.()
    this.uninstall = null
    this.settle()
    this.unwatch()
    this.held?.parked?.deck.close()
    this.live?.deck.close()
    this.held = null
    this.live = null
    this.sounding = false
    this.stored.dispose()
    this.listeners.clear()
    this.trackListeners.clear()
  }

  get state(): RadioState {
    return { ...this.stored.get(), ...this.mine }
  }

  /** Change the state: saved, and for what is this tab's own, kept here too. */
  private put(patch: Partial<RadioState>): void {
    const { on = this.mine.on, track = this.mine.track, at = this.mine.at } = patch
    this.mine = { on, track, at }
    this.putting = true
    this.stored.set(patch)
    this.putting = false
  }

  /** The track that plays, or would: a sequence's while one holds the radio, else the player's; none in `scenes` mode between scenes. */
  get current(): Track | null {
    return this.live?.track ?? (this.state.mode === 'scenes' ? null : this.own())
  }

  get playing(): boolean {
    return this.state.on && this.sounding
  }

  /** A sequence holds the radio. */
  get holding(): boolean {
    return this.held !== null
  }

  get position(): number {
    return this.live?.deck.position ?? 0
  }

  get duration(): number {
    return this.live?.deck.duration ?? 0
  }

  /** In the rotation that plays now: the game's playlist in `auto`, the player's ticks otherwise. */
  inRotation(key: string): boolean {
    return this.rotation().some((t) => t.key === key)
  }

  play(): void {
    this.put({ on: true })
    if (!this.live) {
      this.live = this.fresh()
      // The saved place belongs to the saved track; `auto` may have begun on another.
      if (this.live && this.live.track.key === this.state.track && this.state.at > 0) this.live.deck.seek(this.state.at)
    }
    if (this.live) this.start(this.live)
    this.changed()
  }

  pause(): void {
    const at = this.place()
    this.settle()
    this.live?.deck.pause()
    this.sounding = false
    this.unwatch()
    this.put({ on: false, at })
    this.changed()
  }

  toggle(): void {
    // In `scenes` mode between scenes nothing sounds, so the switch is the wish itself.
    const on = this.state.mode === 'scenes' && !this.live ? this.state.on : this.playing
    if (on) this.pause()
    else this.play()
  }

  /** The next track (or the previous, `-1`), crossfading; a skip also starts the music. Under a hold, within the hold's tracks. */
  skip(dir: 1 | -1 = 1): void {
    if (dir < 0 && this.position > RESTART_AFTER) {
      this.seek(0)
      return
    }
    if (this.held && this.held.set.length < 2) return
    this.put({ on: true })
    this.advance(dir, SKIP_FADE)
  }

  /** The player picks a track. Their pick wins over a sequence: a hold ends here. */
  select(key: string): void {
    const track = this.tracks.find((t) => t.key === key)
    if (!track) return
    this.held?.parked?.deck.close()
    this.held = null
    // Asking for a track is asking for their own music back.
    this.put({ on: true, track: track.key, at: 0, mode: this.state.mode === 'scenes' ? 'own' : this.state.mode })
    this.swap(this.open(track, false), SKIP_FADE)
  }

  /** What plays between scenes. Into `scenes` the player's own track fades out; out of it, it comes back. */
  setMode(mode: RadioMode): void {
    const was = this.state.mode
    if (mode === was) return
    this.put({ mode })
    if (mode === 'scenes') {
      if (this.held) {
        this.held.parked?.deck.close()
        this.held.parked = null
      } else this.swap(null, SKIP_FADE)
    } else if (was === 'scenes' && !this.held) this.swap(this.fresh(), SKIP_FADE)
    this.changed()
  }

  /**
   * The tracks that fit the game's state now, for `auto`; null for no opinion (the player's ticks
   * then). A track playing is not cut short: the next one comes from the new list.
   */
  setPlaylist(keys: readonly string[] | null): void {
    const next = keys ? keys.filter((k) => this.tracks.some((t) => t.key === k)) : null
    if (next?.join('\n') === this.playlist?.join('\n')) return
    this.playlist = next
    this.changed()
  }

  seek(seconds: number): void {
    const deck = this.live?.deck
    if (!deck) return
    deck.seek(deck.duration ? Math.max(0, Math.min(deck.duration, seconds)) : Math.max(0, seconds))
    this.changed()
  }

  setShuffle(shuffle: boolean): void {
    this.put({ shuffle })
    this.changed()
  }

  /**
   * The player puts a track in or out of rotation; at least one always stays in. In `auto` that is
   * a change to the game's list, so the list as it stands becomes their own and the mode `own`.
   */
  setInRotation(key: string, on: boolean): void {
    if (!this.tracks.some((t) => t.key === key)) return
    const keep = new Set(this.rotation().map((t) => t.key))
    if (on) keep.add(key)
    else keep.delete(key)
    if (!keep.size) return
    const off = this.tracks.filter((t) => !keep.has(t.key)).map((t) => t.key)
    this.put({ off, mode: this.state.mode === 'auto' ? 'own' : this.state.mode })
    if (!on && !this.held && key === this.live?.track.key && this.playing) this.advance(1, SKIP_FADE)
    this.changed()
  }

  /** The music's level, 0..1, saved. */
  setLevel(level: number): void {
    this.put({ level: Math.max(0, Math.min(1, level)) })
    this.volumes()
    this.changed()
  }

  /** A level over the music's own, not saved: a game's master level, or 0 for its mute. */
  setMaster(master: number): void {
    this.master = Math.max(0, Math.min(1, master))
    this.volumes()
  }

  /**
   * A sequence takes the radio: `keys` play in order and go round until the release this returns
   * is called, whatever the rotation and shuffle say. The player's track waits where it was and
   * fades back in then. A second hold replaces the first, whose release then does nothing.
   */
  hold(keys: readonly string[], seconds = HOLD_FADE): () => void {
    const set = keys.flatMap((k) => this.tracks.find((t) => t.key === k) ?? [])
    if (!set.length) return () => {}
    const first = this.held === null
    const hold: Hold = { set, parked: first ? this.live : this.held!.parked }
    this.held = hold
    this.swap(this.open(set[0]!, set.length === 1), seconds, first)
    return () => {
      if (this.held !== hold) return
      this.held = null
      // Nothing was playing when the hold began: go back to nothing, unless music is on now.
      const own = hold.parked ?? (this.sounding ? this.fresh() : null)
      this.swap(own, seconds)
    }
  }

  /** Any change worth redrawing: track, playing, level, shuffle, rotation, a hold. Position is polled while shown. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** A track has started to be heard: the now-playing toast. */
  onTrack(listener: (track: Track) => void): () => void {
    this.trackListeners.add(listener)
    return () => this.trackListeners.delete(listener)
  }

  /** The player's own track: the saved one, else the first in rotation. */
  private own(): Track | null {
    const pool = this.rotation()
    const saved = this.tracks.find((t) => t.key === this.state.track)
    // In `auto` the game's list says where to begin: a pick from outside it was for that once.
    const kept = this.state.mode === 'auto' && saved && !pool.includes(saved) ? undefined : saved
    return kept ?? pool[0] ?? this.tracks[0] ?? null
  }

  /** A new deck on the player's own track; none in `scenes` mode, where only a scene plays. */
  private fresh(): Playing | null {
    const track = this.state.mode === 'scenes' ? null : this.own()
    return track ? this.open(track, false) : null
  }

  private rotation(): Track[] {
    const listed = this.state.mode === 'auto' ? this.playlist : null
    const fitting = listed ? this.tracks.filter((t) => listed.includes(t.key)) : []
    // A game with nothing to say, or nothing that fits, leaves the player's ticks.
    return fitting.length ? fitting : this.tracks.filter((t) => !this.state.off.includes(t.key))
  }

  private open(track: Track, loops: boolean): Playing {
    const deck = track.open(loops)
    deck.setVolume(this.volume())
    return { track, deck, loops }
  }

  private volume(): number {
    return this.state.level * this.master
  }

  private volumes(): void {
    const volume = this.volume()
    this.live?.deck.setVolume(volume)
    for (const deck of this.leaving.keys()) deck.setVolume(volume)
  }

  /** Where the player's own track is, seconds: the parked one's place under a hold. */
  private place(): number {
    const own = this.held ? this.held.parked : this.live
    return own?.deck.position ?? this.state.at
  }

  private advance(dir: 1 | -1, seconds: number): void {
    if (!this.held && this.state.mode === 'scenes') return
    const pool = this.held ? this.held.set : this.rotation()
    if (!pool.length) return
    const key = this.current?.key
    const at = pool.findIndex((t) => t.key === key)
    // From a track outside the pool (one picked while out of rotation), forward is the first and back the last.
    let next = at < 0 ? pool[dir > 0 ? 0 : pool.length - 1]! : pool[(at + dir + pool.length) % pool.length]!
    if (!this.held && this.state.shuffle && pool.length > 2) {
      const others = pool.filter((t) => t.key !== key)
      next = others[Math.floor(this.random() * others.length)] ?? next
    }
    if (!this.held) this.put({ track: next.key, at: 0 })
    this.swap(this.open(next, false), seconds)
  }

  /**
   * `to` becomes what is heard. With something sounding it fades in as the old deck fades out; the
   * old one is then closed, or with `park` paused and kept. Otherwise `to` just starts, if music is on.
   */
  private swap(to: Playing | null, seconds: number, park = false): void {
    const from = this.live
    const audible = from !== null && this.sounding && !this.hidden && seconds > 0
    this.live = to
    if (from && from !== to) {
      if (audible) {
        from.deck.fade(0, seconds)
        if (park) setTimeout(() => this.held?.parked === from && this.live !== from && from.deck.pause(), seconds * 1000)
        else this.leave(from.deck, seconds)
      } else if (park) from.deck.pause()
      else from.deck.close()
    }
    if (!to) {
      this.sounding = false
      this.unwatch()
    } else if (audible) {
      to.deck.fade(0, 0)
      this.start(to)
      to.deck.fade(1, seconds)
    } else {
      // From silence it fades in: a scene's music arriving with the radio otherwise quiet.
      to.deck.fade(0, 0)
      this.sounding = false
      if (this.state.on) this.start(to)
      to.deck.fade(1, seconds)
    }
    this.changed()
  }

  private start(playing: Playing): void {
    if (this.hidden) return
    playing.deck.setVolume(this.volume())
    playing.deck.play().then(
      () => {
        this.unlocked = true
        if (this.live !== playing) return
        // Paused or hidden while the deck was starting: that wins.
        if (!this.state.on || this.hidden) {
          playing.deck.pause()
          return
        }
        this.sounding = true
        this.watch()
        // Told when it is heard, and once: two quick picks used to announce both (Churn).
        if (this.announced !== playing.track) {
          this.announced = playing.track
          for (const listener of this.trackListeners) listener(playing.track)
        }
        this.changed()
      },
      () => {},
    )
  }

  private leave(deck: Deck, seconds: number): void {
    this.leaving.set(
      deck,
      setTimeout(() => {
        this.leaving.delete(deck)
        deck.close()
      }, seconds * 1000),
    )
  }

  /** End every fade now: the decks on their way out are closed, and what is live is at full level. */
  private settle(): void {
    for (const [deck, timer] of this.leaving) {
      clearTimeout(timer)
      deck.close()
    }
    this.leaving.clear()
    if (this.held?.parked && this.held.parked !== this.live) this.held.parked.deck.pause()
    this.live?.deck.fade(1, 0)
  }

  /**
   * A hidden tab is silent. Fades end first: Churn paused only the incoming track, so a tab hidden
   * mid-crossfade kept the outgoing one playing, stuck part-way down, until it was shown again.
   */
  private hide(hidden: boolean): void {
    if (hidden === this.hidden) return
    this.hidden = hidden
    if (hidden) {
      this.settle()
      this.live?.deck.pause()
      this.sounding = false
      this.unwatch()
    } else if (this.state.on && this.live && this.unlocked) this.start(this.live)
    this.changed()
  }

  private watch(): void {
    this.poll ??= setInterval(this.tick, POLL_MS)
  }

  private unwatch(): void {
    if (this.poll !== null) clearInterval(this.poll)
    this.poll = null
  }

  /** Into the next track as this one ends; a lone track crossfades into itself, so it loops smoothly. */
  private readonly tick = (): void => {
    const playing = this.live
    if (!playing || playing.loops || !this.sounding) return
    const { duration, position } = playing.deck
    if (duration <= 0) return
    // A very short track fades for a quarter of itself, or it would be all crossfade.
    const fade = Math.min(END_FADE, duration / 4)
    if (duration - position <= fade) this.advance(1, fade)
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }
}

/** Whether a key press is being typed into something: a shortcut must not fire there. Reads through shadow roots. */
function typing(e: KeyboardEvent): boolean {
  const target = e.composedPath()[0] as { readonly tagName?: string; readonly isContentEditable?: boolean } | undefined
  return target?.isContentEditable === true || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')
}

/** How often a file's fade steps its volume, ms: an element's volume cannot be ramped, only set. */
const FADE_STEP_MS = 30

/** A deck over an audio file: `open: (loop) => fileDeck(url, loop)` in a track. */
export function fileDeck(url: string, loop = false): Deck {
  const el = new Audio()
  el.preload = 'metadata'
  el.loop = loop
  el.src = url
  let fade = 1
  let volume = 1
  let timer: ReturnType<typeof setInterval> | null = null
  const apply = () => {
    el.volume = Math.max(0, Math.min(1, fade * volume))
  }
  const still = () => {
    if (timer !== null) clearInterval(timer)
    timer = null
  }
  return {
    play: () => el.play(),
    pause: () => el.pause(),
    fade(to, seconds) {
      still()
      if (seconds <= 0) {
        fade = to
        apply()
        return
      }
      const from = fade
      const began = performance.now()
      timer = setInterval(() => {
        const k = Math.min(1, (performance.now() - began) / (seconds * 1000))
        fade = from + (to - from) * k
        apply()
        if (k >= 1) still()
      }, FADE_STEP_MS)
    },
    setVolume(v) {
      volume = v
      apply()
    },
    seek(seconds) {
      // Before the metadata is in, the element has no length to seek within.
      if (el.readyState >= 1) el.currentTime = seconds
      else el.addEventListener('loadedmetadata', () => (el.currentTime = Math.min(seconds, el.duration || seconds)), { once: true })
    },
    get position() {
      return el.currentTime || 0
    },
    get duration() {
      return Number.isFinite(el.duration) ? el.duration : 0
    },
    close() {
      still()
      el.pause()
      el.removeAttribute('src')
      el.load()
    },
  }
}
