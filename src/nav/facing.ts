import { nearestAngle } from '../math'
import type { Point2 } from './graph'

/**
 * Which way things face: the heading toward a point, and bodies that turn to look at one. A heading
 * is radians about +y, turning a body authored facing +z: 0 looks toward +z, pi toward -z. The same
 * convention as `Route.at`'s heading, so a mover can face along its path with the same call it uses
 * to face a target.
 */

/** The heading from `from` toward `to`, on the ground. */
export const headingTo = (from: Point2, to: Point2): number => Math.atan2(to.x - from.x, to.z - from.z)

export interface FacingOptions {
  /** How fast a body turns, radians a second. */
  readonly rate: number
  /** How long it holds a heading it was told to look at before it turns back to rest, seconds. */
  readonly hold: number
}

/**
 * A body told to look somewhere: from what heading, turning how fast (radians a second) at that
 * moment, toward what, starting when, over how long a turn, and until when it holds.
 */
interface Look {
  readonly from: number
  readonly spin: number
  readonly to: number
  readonly at: number
  readonly turn: number
  readonly until: number
}

/** A heading and how fast it is changing. */
interface Turning {
  angle: number
  rate: number
}

const smooth = (k: number) => k * k * (3 - 2 * k)
const smoothRate = (k: number) => 6 * k * (1 - k)
/** Hermite's start-velocity basis: zero at both ends, slope 1 at the start, flat at the end. */
const carry = (k: number) => k * (1 - k) * (1 - k)
const carryRate = (k: number) => (1 - k) * (1 - 3 * k)
/** The shortest turn that soaks up a body's spin, seconds: a look at where it already faces still eases its spin out. */
const SETTLE = 0.15
const SCRATCH: Turning = { angle: 0, rate: 0 }

/**
 * Bodies turning to face things (a target, the way they're going). Each body has a rest heading the
 * caller owns and passes in (a chess piece's is toward the far side); `look` turns it the short way
 * to a heading from a moment on, holds it, and lets it turn back to rest when the hold runs out. A
 * second `look` turns it on from wherever it has got to, at the speed it was turning (a Hermite
 * curve from that heading and spin), so a retarget bends the turn instead of stopping it dead. Closed form from the last look, so a frozen
 * clock, a dropped frame or a frame-rate cap never changes which way anything faces. Bodies never
 * told to look anywhere cost nothing.
 */
export class Facings {
  private readonly looks = new Map<number, Look>()

  constructor(private readonly o: FacingOptions) {}

  /** Turn body `id` toward `heading` from `at` (stage clock), and hold it there; `rest` is its heading at rest. */
  look(id: number, rest: number, heading: number, at: number): void {
    const { angle: from, rate: spin } = this.turning(id, rest, at)
    const to = nearestAngle(from, heading)
    const turn = Math.max(this.turnTime(from, to), spin ? SETTLE : 0)
    this.looks.set(id, { from, spin, to, at, turn, until: at + turn + this.o.hold })
  }

  /** The heading body `id` is turning toward or holding, or null when it's at rest or on its way back. */
  aim(id: number, now: number): number | null {
    const l = this.looks.get(id)
    return l && now < l.until ? l.to : null
  }

  /** Which way body `id` faces at `now`, given its rest heading. */
  heading(id: number, rest: number, now: number): number {
    return this.turning(id, rest, now, SCRATCH).angle
  }

  /** Whether any body is turning or holding at `now`, so a render-on-demand loop keeps drawing. */
  busy(now: number): boolean {
    for (const l of this.looks.values()) if (now < l.until + Math.PI / this.o.rate) return true
    return false
  }

  forget(id: number): void {
    this.looks.delete(id)
  }

  clear(): void {
    this.looks.clear()
  }

  private turning(id: number, rest: number, now: number, out: Turning = { angle: 0, rate: 0 }): Turning {
    out.rate = 0
    const l = this.looks.get(id)
    if (!l || now <= l.at) {
      out.angle = l ? l.from : rest
      out.rate = l ? l.spin : 0
      return out
    }
    if (now < l.until) {
      if (l.turn <= 0) out.angle = l.to
      else {
        const k = Math.min(1, (now - l.at) / l.turn)
        out.angle = l.from + (l.to - l.from) * smooth(k) + l.spin * l.turn * carry(k)
        if (k < 1) out.rate = ((l.to - l.from) * smoothRate(k)) / l.turn + l.spin * carryRate(k)
      }
      return out
    }
    // The hold is over: back to rest, the short way.
    const home = nearestAngle(l.to, rest)
    const back = this.turnTime(l.to, home)
    if (back <= 0 || now >= l.until + back) {
      this.looks.delete(id)
      out.angle = rest
      return out
    }
    const k = (now - l.until) / back
    out.angle = l.to + (home - l.to) * smooth(k)
    out.rate = ((home - l.to) * smoothRate(k)) / back
    return out
  }

  private turnTime(from: number, to: number): number {
    return Math.abs(nearestAngle(from, to) - from) / this.o.rate
  }
}
