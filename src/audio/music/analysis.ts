import { mod } from '../../math'
import type { Arrangement, Song, Voice } from './notation'

/**
 * Numbers about a song's writing, for checking music nobody at the keyboard can hear: how much of
 * it rubs, how its tune moves, whether it has a hook and whether its end leads back to its start.
 * Pure, like the notation. None of these makes a tune good; each catches a way of being bad that
 * the owner's ear has caught before (Ensonya RTS's `docs/research/2026-12-15-code-music.md`,
 * section 10).
 */

/** Voices with no fixed pitch to rub against: a siren glides, a riser is mostly noise. */
const UNPITCHED: readonly Voice[] = ['siren', 'riser']
/** Two notes together for less than this are a passing brush, not a rub, seconds. */
const RUB_MIN = 0.06

/**
 * How much of the song two written notes a semitone apart (in any octaves) sound at once, as
 * seconds of rubbing a second of music. A tune's passing note against the harmony scores a little;
 * a part written against the chord, or in the wrong key, scores a lot. This is what "out of tune"
 * measures as when every instrument is in tune.
 */
export function rub(song: Song, arrangement: Arrangement): number {
  let total = 0
  for (const share of rubPairs(song, arrangement).values()) total += share
  return total
}

/** The same, by which two parts rub (`lead+pad`), worst first: where to look when a song scores badly. */
export function rubPairs(song: Song, arrangement: Arrangement): ReadonlyMap<string, number> {
  const live: { end: number; part: string; pitches: readonly number[] }[] = []
  const seconds = new Map<string, number>()
  for (const note of arrangement.notes) {
    const voice = song.parts[note.part]?.voice
    if (!voice || UNPITCHED.includes(voice)) continue
    for (let i = live.length - 1; i >= 0; i--) if (live[i]!.end <= note.t) live.splice(i, 1)
    const end = note.t + note.d
    for (const other of live) {
      const together = Math.min(end, other.end) - note.t
      if (together < RUB_MIN) continue
      const pair = [note.part, other.part].sort().join('+')
      for (const a of note.pitches) for (const b of other.pitches) if ([1, 11].includes(mod(a - b, 12))) seconds.set(pair, (seconds.get(pair) ?? 0) + together)
    }
    live.push({ end, part: note.part, pitches: note.pitches })
  }
  return new Map([...seconds].sort((a, b) => b[1] - a[1]).map(([pair, s]) => [pair, s / arrangement.duration]))
}

export interface TuneShape {
  readonly notes: number
  /** From its lowest note to its highest, semitones. */
  readonly range: number
  /** Of its moves from note to note, the share by step (two semitones or fewer) and by leap (a fourth or more). */
  readonly steps: number
  readonly leaps: number
  /** How many times its most repeated four-note cell comes, at any pitch: the hook, if it has one. */
  readonly hook: number
  /** Seconds to its first note. */
  readonly first: number
}

/** How a part's tune moves. Chords count by their first note; fast arpeggios are left out. */
export function tuneShape(arrangement: Arrangement, part: string): TuneShape {
  const notes = arrangement.notes.filter((n) => n.part === part && !n.arp)
  const pitches = notes.map((n) => n.pitches[0]!)
  const moves = pitches.slice(1).map((p, i) => p - pitches[i]!)
  const cells = new Map<string, number>()
  for (let i = 0; i + 3 <= moves.length; i++) {
    const cell = moves.slice(i, i + 3).join(' ')
    cells.set(cell, (cells.get(cell) ?? 0) + 1)
  }
  const share = (test: (move: number) => boolean): number => (moves.length ? moves.filter(test).length / moves.length : 0)
  return {
    notes: notes.length,
    range: pitches.length ? Math.max(...pitches) - Math.min(...pitches) : 0,
    steps: share((m) => Math.abs(m) <= 2),
    leaps: share((m) => Math.abs(m) >= 5),
    hook: Math.max(0, ...cells.values()),
    first: notes[0]?.t ?? Infinity,
  }
}

/**
 * Whether the loop's last chord is anything but its home chord. A loop that ends at home has
 * finished, and its restart is heard as a restart; one that ends away from home is pulled back
 * round, and the seam is not heard. The loop's last chord is the song's last, or the one before
 * its ending (`Song.endFrom`), which a loop leaves out and may close at home.
 */
export const endsOpen = (arrangement: Arrangement): boolean =>
  arrangement.chords.filter((chord) => chord.t < arrangement.loopEnd - 1e-9).at(-1)?.pcs[0] !== 0
