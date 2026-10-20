/**
 * The sound model: every effect is a recipe, layers of short tones, filtered noise, two-operator
 * FM, and modal strikes, each with an attack/decay envelope, synthesized live with no audio files.
 * A game's palette is a table of functions that turn a few parameters (and a random source, for
 * per-play variation) into recipes; it is pure, so every recipe is checked in Node.
 * The layer model is cuelume's (MIT); pulse waves, FM and modal strikes were added in Churn.
 */

export type Rand = () => number
export type Wave = 'sine' | 'triangle' | 'square' | 'pulse25' | 'pulse12'

/** An attack/decay envelope: no sustain, so every sound ends on its own. Times are seconds. */
export interface Envelope {
  /** Seconds after the trigger. */
  readonly at?: number
  readonly a?: number
  readonly d: number
  readonly peak: number
}

/**
 * A struck resonator (a ceramic tile, a wooden plank): decaying partials at `ratios` of `f`,
 * rendered to a buffer in JS (modal.ts) instead of one oscillator per partial.
 */
export interface Strike {
  readonly f: number
  readonly ratios: readonly number[]
  /** Decay of the fundamental to silence, seconds; higher partials die sooner. */
  readonly life: number
  /** 0..1: loudness, and how many high partials ring. */
  readonly force: number
  /** 0..1 across the surface: where it was struck shapes which partials sound. */
  readonly pos: number
  readonly peak: number
  /** Center of the contact click, Hz. Harder strikes get a shorter, brighter click. */
  readonly contact: number
  /** Adds a low thock under the ring: a damped, glazed surface. */
  readonly thock?: boolean
}

export type Layer =
  | (Envelope & { readonly kind: 'tone'; readonly f: number; readonly wave?: Wave; readonly glide?: number; readonly glideT?: number })
  | (Envelope & {
      readonly kind: 'noise'
      readonly f: number
      readonly filter?: 'lowpass' | 'highpass' | 'bandpass' | 'notch'
      readonly q?: number
      readonly sweep?: number
      readonly sweepT?: number
    })
  | (Envelope & { readonly kind: 'fm'; readonly f: number; readonly ratio: number; readonly index: number; readonly idxT?: number })
  | { readonly kind: 'strike'; readonly at?: number; readonly strike: Strike }

export interface Recipe {
  readonly layers: readonly Layer[]
  /** -1 (left) .. 1 (right). */
  readonly pan?: number
  /** Level sent to the shared room reverb. Dry sounds feel immediate; a tail feels resolved. */
  readonly send?: number
}

/** Partial ratios in the range a thin struck plate produces; tuned by ear, not measured. */
export const PLATE = [1, 1.594, 2.136, 2.653, 3.156, 3.652, 4.154] as const
/** A struck wooden bar (Csound's modal table). */
export const WOOD = [1, 2.572, 4.644, 6.984] as const

/**
 * A scale as a degree function: degree 0 is `root` (Hz), and degrees beyond the steps climb
 * octaves. Every tonal sound in a game picking its notes from one scale keeps overlapping sounds
 * consonant. Churn's is `scale(293.66, [0, 2, 4, 7, 9])`, D major pentatonic.
 */
export function scale(root: number, steps: readonly number[]): (degree: number) => number {
  return (degree) => {
    const octave = Math.floor(degree / steps.length)
    const step = steps[((degree % steps.length) + steps.length) % steps.length]!
    return root * 2 ** ((step + 12 * octave) / 12)
  }
}

/** `semitones` above `root`, Hz. */
export const semitone = (root: number, semitones: number): number => root * 2 ** (semitones / 12)

/** A symmetric random offset in [-amount, amount]. */
export const jitter = (rand: Rand, amount: number): number => (rand() * 2 - 1) * amount
/** `f` detuned by up to `cents` either way: the same sound never plays twice exactly alike. */
export const detune = (rand: Rand, f: number, cents: number): number => f * 2 ** (jitter(rand, cents) / 1200)
