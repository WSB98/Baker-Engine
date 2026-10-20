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

/** A body told to look somewhere: from what heading, toward what, starting when, and until when it holds. */
interface Look {
  readonly from: number
  readonly to: number
  readonly at: number
  readonly until: number
}

const smooth = (k: number) => k * k * (3 - 2 * k)

/**
 * Bodies turning to face things (a target, the way they're going). Each body has a rest heading the
 * caller owns and passes in (a chess piece's is toward the far side); `look` turns it the short way
 * to a heading from a moment on, holds it, and lets it turn back to rest when the hold runs out. A
 * second `look` turns it on from wherever it has got to. Closed form from the last look, so a frozen
 * clock, a dropped frame or a frame-rate cap never changes which way anything faces. Bodies never
 * told to look anywhere cost nothing.
 */
export class Facings {
  private readonly looks = new Map<number, Look>()

  constructor(private readonly o: FacingOptions) {}

  /** Turn body `id` toward `heading` from `at` (stage clock), and hold it there; `rest` is its heading at rest. */
  look(id: number, rest: number, heading: number, at: number): void {
    const from = this.heading(id, rest, at)
    this.looks.set(id, { from, to: nearestAngle(from, heading), at, until: at + this.turnTime(from, heading) + this.o.hold })
  }

  /** The heading body `id` is turning toward or holding, or null when it's at rest or on its way back. */
  aim(id: number, now: number): number | null {
    const l = this.looks.get(id)
    return l && now < l.until ? l.to : null
  }

  /** Which way body `id` faces at `now`, given its rest heading. */
  heading(id: number, rest: number, now: number): number {
    const l = this.looks.get(id)
    if (!l || now <= l.at) return l ? l.from : rest
    if (now < l.until) {
      const turn = this.turnTime(l.from, l.to)
      return turn > 0 ? l.from + (l.to - l.from) * smooth(Math.min(1, (now - l.at) / turn)) : l.to
    }
    // The hold is over: back to rest, the short way.
    const home = nearestAngle(l.to, rest)
    const back = this.turnTime(l.to, home)
    if (back <= 0 || now >= l.until + back) {
      this.looks.delete(id)
      return rest
    }
    return l.to + (home - l.to) * smooth((now - l.until) / back)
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

  private turnTime(from: number, to: number): number {
    return Math.abs(nearestAngle(from, to) - from) / this.o.rate
  }
}
