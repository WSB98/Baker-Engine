import { datan2, dcos, dsin, stream, wrapAngle } from '../math'
import { emptyPlace, emptyPoint, type RaceTrack } from './track'

/**
 * Computer racers for a `RaceTrack`: each follows the racing line at a speed the line's bends allow,
 * looks ahead in proportion to its speed, goes round a racer in its way, and spends its boost on the
 * straights. A field differs by `RacerStyle`, dealt from a seed: how near the line's limit it drives,
 * where on the road it likes to be, how far it looks, how hard it keeps its stamina in hand, and how
 * much it weaves. It reads only the track and where every racer is, and presses the controls a player
 * would (`physics` `VehicleControls`, which `RacerInput` matches field for field), so a race with
 * computer racers replays exactly and a server can run them as they are.
 *
 * - **The racing line** (`racingLine`) is the centre line pulled straight across each bend, within
 *   the road less a margin: each point moved toward the middle of its neighbours, many passes over.
 * - **The speed** (`speedProfile`) at each point is what the line's bend allows at a given sideways
 *   grip, capped at top speed, then brought down ahead of every bend by what braking can shed.
 *
 * A field has temperament too (`RacerStyle` `nerve`, `temper`, `guard`): racers give way or hold
 * their ground alongside, go after whoever bumped them (`bumped`), and cover a racer closing from
 * behind. A game shows a hit's loss of control by easing and swerving the controls a racer returns
 * (`play` `Reaction`), as it would a player's.
 *
 * Pure and deterministic (`dtrig`, `stream`). Wave Dash's bots follow a line the same way (pursuit of
 * a point ahead by speed, a skill spread by seat): they could take `RacerStyle`'s spread and this
 * pursuit when it moves onto `nav`.
 */

/** What a racer presses: the same fields as `physics` `VehicleControls`. */
export interface RacerInput {
  throttle: number
  steer: number
  boost: boolean
  drift: boolean
}

/** What a racer sees of itself and the others. A `physics` `Vehicle` is one. */
export interface RacerView {
  readonly x: number
  readonly z: number
  readonly heading: number
  readonly speed: number
  readonly stamina: number
  readonly winded: boolean
}

export interface RacerStyle {
  /** Share of the line's speed it drives at: 1 at the limit. */
  readonly pace: number
  /** Where on the road it likes to be, as a share of the half width off the line: + left. */
  readonly bias: number
  /** Seconds of travel it looks ahead to steer. */
  readonly look: number
  /** Stamina it keeps in hand before it boosts, 0 to 1 (spent freely on the last lap). */
  readonly keep: number
  /** How far it weaves off its line, as a share of the half width. */
  readonly weave: number
  /**
   * Its temperament, each 0 to 1. `nerve`: alongside another, how firmly it holds its ground (0 gives
   * way, easing off and edging over). `temper`: after a hard bump, how long it goes after whoever
   * bumped it, steering into them while they are near. `guard`: how hard it covers a racer closing
   * from behind, moving across onto their line.
   */
  readonly nerve: number
  readonly temper: number
  readonly guard: number
}

/** The racer's vehicle, as far as driving it goes: `physics` `VehicleTuning` has these. */
export interface RacerCar {
  readonly topSpeed: number
  readonly boostSpeed: number
  readonly boostCost: number
  readonly radius: number
  /** Half its length past the radius, for a long body (a capsule): when another is alongside. */
  readonly half?: number
}

export interface RacerContext {
  /** On the last lap: stamina is spent, not kept. */
  readonly final: boolean
  /** A nudge to its pace from the game, -1 to 1 (a share of `RACER_PUSH`): catching up from behind, easing off in front. */
  readonly push?: number
}

/** The most a game's `push` changes a racer's pace, as a share. */
export const RACER_PUSH = 0.06

/**
 * A field's styles from a seed: `count` racers spread from the slower to the faster end of `paces`,
 * in an order the seed shuffles, so a field has leaders and stragglers and they aren't the same seats
 * every race.
 */
export function racerStyles(seed: number, count: number, paces: readonly [low: number, high: number] = [0.86, 0.97]): RacerStyle[] {
  const rand = stream((seed * 0x2c1b3c6d + 0x297a2d39) >>> 0)
  const order = Array.from({ length: count }, (_, i) => i)
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  return order.map((rank) => {
    const share = count > 1 ? rank / (count - 1) : 0.5
    return {
      pace: paces[0] + (paces[1] - paces[0]) * share,
      bias: (rand() * 2 - 1) * 0.35,
      look: 0.45 + rand() * 0.35,
      keep: 0.15 + rand() * 0.45,
      weave: rand() * 0.18,
      nerve: rand(),
      temper: rand(),
      guard: rand(),
    }
  })
}

/** Seconds of grudge a bump of strength 1 gives a racer of full temper; and how near behind a racer is guarded against, metres in the track's units as widths. */
const GRUDGE = 4
const GUARD_REACH = 1.5

/**
 * The racing line: an offset to the left of the centre line at every sample, within `margin` of
 * either edge. Each pass moves every point a share of the way toward the middle of its neighbours,
 * which straightens the line across bends: the inside at the apex, the outside before and after.
 */
export function racingLine(track: RaceTrack, margin: number, passes = 160): Float64Array {
  const n = track.count
  const room = Math.max(0, track.half - margin)
  const off = new Float64Array(n)
  const lx = new Float64Array(n)
  const lz = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    lx[i] = dcos(track.headings[i]!)
    lz[i] = -dsin(track.headings[i]!)
  }
  const x = (i: number): number => track.xs[i]! + lx[i]! * off[i]!
  const z = (i: number): number => track.zs[i]! + lz[i]! * off[i]!
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n
      const b = (i + 1) % n
      const mx = (x(a) + x(b)) / 2
      const mz = (z(a) + z(b)) / 2
      const want = (mx - track.xs[i]!) * lx[i]! + (mz - track.zs[i]!) * lz[i]!
      off[i] = clamp(off[i]! + (want - off[i]!) * 0.8, -room, room)
    }
  }
  return off
}

/**
 * The fastest speed at each sample of a line: what its bend allows at `lateral` sideways grip
 * (v squared over r), at most `top`, and slow enough before every bend to brake down to it at `brake`.
 */
export function speedProfile(track: RaceTrack, line: Float64Array, o: { readonly lateral: number; readonly brake: number; readonly top: number }): Float64Array {
  const n = track.count
  const px = new Float64Array(n)
  const pz = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const h = track.headings[i]!
    px[i] = track.xs[i]! + dcos(h) * line[i]!
    pz[i] = track.zs[i]! + -dsin(h) * line[i]!
  }
  const v = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const a = (i - 2 + n) % n
    const b = (i + 2) % n
    const h0 = datan2(px[i]! - px[a]!, pz[i]! - pz[a]!)
    const h1 = datan2(px[b]! - px[i]!, pz[b]! - pz[i]!)
    const ds = Math.sqrt((px[b]! - px[a]!) ** 2 + (pz[b]! - pz[a]!) ** 2) / 2 || track.step
    const bend = Math.abs(wrapAngle(h1 - h0)) / ds
    v[i] = bend > 1e-9 ? Math.min(o.top, Math.sqrt(o.lateral / bend)) : o.top
  }
  // Braking: backward round the loop, twice so the wrap at the line settles.
  for (let pass = 0; pass < 2; pass++) {
    for (let k = n - 1; k >= 0; k--) {
      const next = v[(k + 1) % n]!
      v[k] = Math.min(v[k]!, Math.sqrt(next * next + 2 * o.brake * track.step))
    }
  }
  return v
}

/** Seconds a racer barely moving counts as stuck, then backs off for. */
const STUCK_AFTER = 1.5
const BACK_OFF = 0.9
/** Below this share of top speed it is barely moving. */
const CRAWL = 0.08

export class Racer {
  private readonly place = emptyPlace()
  private readonly other = emptyPlace()
  private readonly point = emptyPoint()
  private readonly rand: () => number
  /** The weave's own slow wave: its phase and how fast it turns, a second. */
  private readonly phase: number
  private readonly rate: number
  private stuck = 0
  private reversing = 0
  private time = 0
  /** Who it is after, by their place in the field, and for how many more seconds. */
  private grudgeOn = -1
  private grudge = 0

  constructor(
    private readonly track: RaceTrack,
    private readonly line: Float64Array,
    private readonly speeds: Float64Array,
    readonly style: RacerStyle,
    private readonly car: RacerCar,
    seed: number,
  ) {
    this.rand = stream((seed * 0x632be5ab + 0x1b873593) >>> 0)
    this.phase = this.rand() * 6.283185307179586
    this.rate = 0.2 + this.rand() * 0.3
  }

  /** Where it is on the track now: the last answer, for whoever needs it (standings, a respawn). */
  get at(): { readonly s: number; readonly lateral: number } {
    return this.place
  }

  /** The racer `by` (its place in the field `drive` is given) bumped this one, `strength` 1 being hard: a racer with temper remembers. */
  bumped(by: number, strength: number): void {
    const seconds = GRUDGE * this.style.temper * Math.min(1, strength)
    if (seconds > this.grudge) {
      this.grudge = seconds
      this.grudgeOn = by
    }
  }

  /** Who it is after now, by their place in the field, or -1. */
  get after(): number {
    return this.grudge > 0 ? this.grudgeOn : -1
  }

  /** Its controls for one step of `dt` seconds. `me` is in `field` too and is skipped there. */
  drive(me: RacerView, field: readonly RacerView[], context: RacerContext, dt: number, out: RacerInput = { throttle: 0, steer: 0, boost: false, drift: false }): RacerInput {
    const t = this.track
    this.time += dt
    if (this.grudge > 0) this.grudge = Math.max(0, this.grudge - dt)
    t.nearest(me.x, me.z, this.place, this.place.index)
    const s = this.place.s
    const top = this.car.topSpeed
    const speed = Math.max(0, me.speed)

    // Stuck against a wall or a racer: back off, wheel the other way, then go again.
    if (this.reversing > 0) {
      this.reversing -= dt
      out.throttle = -1
      out.steer = this.place.lateral > 0 ? 1 : -1
      out.boost = false
      out.drift = false
      return out
    }
    this.stuck = speed < top * CRAWL ? this.stuck + dt : 0
    if (this.stuck > STUCK_AFTER) {
      this.stuck = 0
      this.reversing = BACK_OFF
    }

    // The point it steers for: its line, its own side of it, its weave, out of others' way.
    const ahead = Math.max(t.width, speed * this.style.look)
    const target = t.wrap(s + ahead)
    const k = Math.floor(target / t.step) % t.count
    const room = t.half - this.car.radius * 1.5
    let lateral = this.line[k]! + (this.style.bias + this.style.weave * dsin(this.phase + this.time * this.rate * 6.283185307179586)) * t.half
    let ease = 1
    let chasing = false
    for (let i = 0; i < field.length; i++) {
      const o = field[i]!
      if (o === me || (o.x - me.x) ** 2 + (o.z - me.z) ** 2 > (ahead * 1.4) ** 2) continue
      t.nearest(o.x, o.z, this.other, this.place.index)
      const gap = t.ahead(s, this.other.s)
      const across = lateral - this.other.lateral
      // A grudge: steer into them while they are near, ahead or alongside.
      if (i === this.after && gap > -this.car.radius * 2 && gap < ahead * 1.4) {
        lateral = this.other.lateral
        chasing = true
        continue
      }
      // Alongside: hold the ground, or give way by how little nerve it has.
      if (Math.abs(gap) < 2 * (this.car.radius + (this.car.half ?? 0)) && Math.abs(across) < this.car.radius * 2.6) {
        const away = across === 0 ? 1 : Math.sign(across)
        lateral += away * (1 - this.style.nerve) * this.car.radius
        ease = Math.min(ease, 1 - 0.3 * (1 - this.style.nerve))
        continue
      }
      // Closing from behind: cover them, by how much it guards.
      if (gap < 0 && gap > -t.width * GUARD_REACH && o.speed > me.speed) {
        lateral += (this.other.lateral - lateral) * this.style.guard * 0.6
        continue
      }
      if (gap <= 0 || gap > ahead * 1.4 || Math.abs(across) > this.car.radius * 2.6) continue
      // Pass on the side with more road, by enough to clear it.
      const left = t.half - this.other.lateral
      const right = t.half + this.other.lateral
      lateral = this.other.lateral + (left >= right ? 1 : -1) * this.car.radius * 2.8
    }
    t.offset(target, clamp(lateral, -room, room), this.point)
    const want = datan2(this.point.x - me.x, this.point.z - me.z)
    const off = wrapAngle(want - me.heading)
    out.steer = clamp(off * 2.2, -1, 1)
    out.drift = Math.abs(off) > 0.5 && speed > top * 0.55

    // How fast: the slowest the line allows from here to where braking would get it.
    const pace = this.style.pace * (1 + RACER_PUSH * clamp(context.push ?? 0, -1, 1))
    const brakeReach = Math.ceil((speed * 1.2) / t.step) + 1
    let limit = Infinity
    for (let j = 0; j <= brakeReach; j++) limit = Math.min(limit, this.speeds[(Math.floor(s / t.step) + j) % t.count]!)
    // On a straight at top speed there is nothing to hold back for: a burst runs on past it.
    const goal = limit >= top * 0.999 ? Infinity : limit * pace
    const throttle = speed < goal ? 1 : speed > goal * 1.08 ? -1 : 0.2
    out.throttle = throttle > 0 ? throttle * ease : throttle

    // Boost on a straight that runs on, with stamina above what it keeps (none kept on the last lap);
    // and to catch whoever it is after.
    const keep = context.final || chasing ? 0 : this.style.keep
    const straight = (limit >= top * 0.97 && Math.abs(off) < 0.15) || chasing
    out.boost = straight && !me.winded && me.stamina - this.car.boostCost >= keep && speed > top * 0.5
    return out
  }
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)
