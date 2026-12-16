/**
 * Walkers who keep out of each other's way without physics: a small, bounded "give" laid over each
 * walker's own closed-form place. The game keeps placing its walkers in closed form (a route at a
 * pace, from the clock alone); a `Crowd` steps, on fixed times of the same clock, how far each one
 * has stepped aside (`side`) and how far behind its own timeline it is (`delay`), and the game draws
 * the closed form at `now - delay`, moved `side` to its right. Alone, the give eases back to exactly
 * zero, so the closed form is drawn exactly.
 *
 * Each step a walker looks at its few nearest neighbours through a grid of buckets, predicts their
 * closest approach from both velocities, and steps aside from it (half against another walker, who
 * takes the other half; all of it against someone who won't move), or, with no room aside, slows or
 * waits: of two who would wait for each other, the lower `rank` waits. From Ensonya RTS (2026-12-16,
 * its night stream D, `docs/research/2026-12-16-walkers.md` there).
 *
 * Deterministic: a step's time is a whole multiple of `step` on the clock the game passes, and its
 * inputs are the game's closed form at that time, so the same clock times give the same crowd at any
 * frame rate. Steps are kept a little ahead of now, and a frame reads the give between the two steps
 * either side of it (`giveAt`).
 */

/** The crowd's numbers, in the game's units (world units and seconds). Nothing defaults from one game. */
export interface SteerScale {
  /** The fixed step, seconds: steps fall at whole multiples of it. */
  readonly step: number
  /** A body's width at size 1: two closer than their mean width touch. */
  readonly body: number
  /** Room kept clear past touching, so a pass is not a brush. */
  readonly space: number
  /** How far a walker looks for neighbours; also the buckets' size. */
  readonly reach: number
  /** How far ahead an approach is foreseen, seconds. */
  readonly look: number
  /** The most a walker steps aside, either way. */
  readonly side: number
  /** How fast it steps aside, units a second, and how fast that may change, units a second each second. */
  readonly slide: number
  readonly swerve: number
  /** How soon a step aside settles on its aim, seconds. */
  readonly settle: number
  /** How long a walker keeps to the side it stepped to after the threat is past, seconds. */
  readonly hold: number
  /** A threat ahead within this many seconds, with no room aside, makes a walker slow or wait. */
  readonly yieldWithin: number
  /** The most a walker falls behind its timeline, seconds; past it, it goes on regardless. */
  readonly delay: number
  /** How much brisker a walker goes while behind, a share of its pace (0.15: 15%). */
  readonly catchUp: number
  /** How fast a walker standing still works off its delay, seconds a second. */
  readonly standCatchUp: number
  /** How fast its pace may change, a share of its pace each second. */
  readonly brake: number
  /** The most its body turns toward where it steps, radians. */
  readonly turn: number
}

/** How many steps of give each walker keeps: a frame reads two, and steps run up to two ahead. */
const RING = 4
/** Steps run ahead of now. */
const AHEAD = 2
/** More than this many steps behind (a stall, a hidden tab), the crowd skips to now, each walker keeping its give. */
const MOST_BEHIND = 8
/**
 * Under these a give is no give: snapped to zero, so the closed form is drawn exactly. Aside, a share
 * of one step's fastest move (a centimetre at a walker's 0.6 m/s); along, a millisecond.
 */
const NO_SIDE = 0.5
const NO_DELAY = 1e-3
/** A sideways closest approach under this share of the room asked is met head on: both go right. */
const HEAD_ON = 0.08
/** A walker held back keeps this many times touching behind the one ahead. */
const FOLLOW = 1.3
/** Slowing to let another by is spread over at least this long, seconds: nobody stops dead in a step. */
const MIN_REACT = 0.25
/** How soon a body's turn toward where it steps catches up, seconds. */
const TURN_EASE = 0.15

/** What a frame draws: the walker moved `side` to its right, at `now - delay`, turned `turn`, walking at `pace` of its own pace. */
export interface Give {
  side: number
  turn: number
  delay: number
  pace: number
}

/**
 * One walker of a crowd. The game writes where its closed form puts it when the crowd asks
 * (`Crowd.advance`'s `sample`): position, heading (0 faces +z, turning toward +x, as `Route.at`),
 * pace and whether it steers. The crowd keeps the rest.
 */
export class Steerer {
  x = 0
  z = 0
  heading = 0
  /** Pace along the heading, units a second: 0 standing. */
  pace = 0
  /**
   * Whether it steers at all. One that doesn't (someone standing at their work, or a walker who never
   * gives way) is a neighbour the others go wholly round.
   */
  steered = true
  /** Its size: the body's width is `body * size`. */
  size = 1
  /**
   * How freely it may step aside now, 0 to 1 (0 at a route's end or on a narrow deck): one meeting it
   * takes more of the step aside themselves.
   */
  freedom = 1

  /** The give now, stepped. */
  side = 0
  slide = 0
  /** The body's turn toward where it steps, radians, eased (`TURN_EASE`). */
  turn = 0
  delay = 0
  /** Its pace as a share of its own: under 1 held back, over 1 catching up. */
  paceShare = 1
  holding = 0
  /** Waited the most it will: goes on without waiting until it is back in time. */
  pressing = false
  /** The last step it was given, and the first it has a give for; -1 before its first. */
  last = -1
  first = -1
  readonly ring = new Float64Array(RING * 4)

  /** `rank` breaks a meeting where both would wait: the lower waits. Make it the walker's own (an id's hash). */
  constructor(readonly rank: number) {}

  private keep(k: number): void {
    const o = (k & (RING - 1)) * 4
    this.ring[o] = this.side
    this.ring[o + 1] = this.turn
    this.ring[o + 2] = this.delay
    this.ring[o + 3] = this.paceShare
    this.last = k
  }

  /** Starts afresh at step `k`, with no give. */
  reset(k: number): void {
    this.side = this.slide = this.turn = this.delay = this.holding = 0
    this.paceShare = 1
    this.pressing = false
    this.first = k
    this.keep(k)
  }

  /** Holds the give it had through steps up to `k` it missed (not in the crowd's list, or a stall). */
  catchUpTo(k: number): void {
    // Only the last `RING` are kept: hours away write four.
    for (let i = Math.max(this.last + 1, k - RING + 1); i <= k; i++) this.keep(i)
  }

  /** Records the give stepped at `k`. */
  record(k: number): void {
    this.keep(k)
  }

  /** Whether step `k`'s give is still kept. */
  has(k: number): boolean {
    return k >= this.first && k <= this.last && k > this.last - RING
  }
}

/** Where a walker is: the game's closed form at clock time `t`, written into the walker. */
export type Sample = (walker: Steerer, t: number) => void
/**
 * How far to its right (negative: left) a walker may step from where it is now, as close to `want`
 * as the ground allows and never past it, the same sign or 0: walls, a deck walked single file, the
 * ends of a route.
 */
export type Room = (walker: Steerer, want: number) => number

export class Crowd {
  /** The last step run, -1 before the first. */
  private last = -1
  private head = new Int32Array(0)
  private next = new Int32Array(0)
  private readonly px: number[] = []
  private readonly pz: number[] = []
  private readonly vx: number[] = []
  private readonly vz: number[] = []
  /** Pair tests run in the last `advance`, for a lab's readout. */
  tests = 0

  constructor(readonly scale: SteerScale) {}

  /**
   * Runs the steps due by clock time `now` (and `AHEAD` more) for `walkers`. A walker new to the
   * list starts with no give; one missing from it, or the whole crowd over a stall, keeps the give it
   * had, and the steps after work it off, so nobody jumps. Call it from the game's fixed step;
   * calling it again at the same `now` runs nothing.
   */
  advance(now: number, walkers: readonly Steerer[], sample: Sample, room: Room): void {
    const { step } = this.scale
    const target = Math.floor(now / step) + AHEAD
    this.tests = 0
    if (this.last < 0 || target - this.last > MOST_BEHIND || target < this.last - RING) this.last = target - AHEAD - 1
    for (const w of walkers) {
      // Given a step after the crowd's: the clock went back, and that give is for a time not yet come.
      if (w.last < 0 || w.last > this.last) w.reset(this.last)
      else w.catchUpTo(this.last)
    }
    while (this.last < target) this.stepOnce(++this.last, walkers, sample, room)
  }

  /**
   * The give a frame draws at clock time `now`: between the steps either side of it. Before the walker
   * has a give (new to the crowd this frame), none.
   */
  giveAt(w: Steerer, now: number, out: Give): Give {
    const at = now / this.scale.step
    const k = Math.floor(at)
    const a = at - k
    const read = (i: number, j: number) => w.ring[(i & (RING - 1)) * 4 + j]!
    if (w.has(k) && w.has(k + 1)) {
      out.side = read(k, 0) + (read(k + 1, 0) - read(k, 0)) * a
      out.turn = read(k, 1) + (read(k + 1, 1) - read(k, 1)) * a
      out.delay = read(k, 2) + (read(k + 1, 2) - read(k, 2)) * a
      out.pace = read(k, 3) + (read(k + 1, 3) - read(k, 3)) * a
      return out
    }
    const i = w.has(k) ? k : w.has(k + 1) ? k + 1 : -1
    if (i < 0) {
      out.side = out.turn = out.delay = 0
      out.pace = 1
      return out
    }
    out.side = read(i, 0)
    out.delay = read(i, 2)
    out.pace = read(i, 3)
    out.turn = read(i, 1)
    return out
  }

  /** The body turned toward where it steps: its sideways speed against its pace along the way. */
  private turnOf(w: Steerer, slide: number, pace: number): number {
    if (slide === 0 || w.pace === 0) return 0
    const along = Math.max(w.pace * Math.max(0, pace), this.scale.slide)
    const t = Math.atan2(slide, along)
    return Math.max(-this.scale.turn, Math.min(this.scale.turn, t))
  }

  private stepOnce(k: number, walkers: readonly Steerer[], sample: Sample, room: Room): void {
    const s = this.scale
    const dt = s.step
    const t = (k - 1) * dt
    const n = walkers.length
    const { px, pz, vx, vz } = this
    px.length = pz.length = vx.length = vz.length = n
    // Where each is and how it moves, as drawn: the closed form at its own time, moved aside.
    for (let i = 0; i < n; i++) {
      const w = walkers[i]!
      sample(w, t - w.delay)
      const fx = Math.sin(w.heading)
      const fz = Math.cos(w.heading)
      px[i] = w.x + fz * w.side
      pz[i] = w.z - fx * w.side
      const pace = w.pace * w.paceShare
      vx[i] = fx * pace + fz * w.slide
      vz[i] = fz * pace - fx * w.slide
    }
    this.bucket(n)
    const mask = this.head.length - 1
    // Most walkers are alone and stay on their line: no ground to test.
    const fit: Room = (w, want) => (want === 0 ? 0 : room(w, want))
    for (let i = 0; i < n; i++) {
      const w = walkers[i]!
      if (!w.steered) {
        this.settleStill(w, dt)
        w.record(k)
        continue
      }
      const fx = Math.sin(w.heading)
      const fz = Math.cos(w.heading)
      let push = 0
      let threat = false
      /** The pace share that lets what crosses ahead go by. */
      let slowTo = Infinity
      // The most urgent threat ahead: what may make this walker wait.
      let soonest = Infinity
      let aheadShift = 0
      let aheadPace = 0
      let aheadAlong = 0
      let aheadTouch = 0
      let aheadGoes = true
      const ix = Math.floor(px[i]! / s.reach)
      const iz = Math.floor(pz[i]! / s.reach)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          for (let j = this.head[cellHash(ix + dx, iz + dz) & mask]!; j >= 0; j = this.next[j]!) {
            if (j === i) continue
            this.tests++
            const rx = px[j]! - px[i]!
            const rz = pz[j]! - pz[i]!
            if (rx * rx + rz * rz > s.reach * s.reach) continue
            const other = walkers[j]!
            const touch = (s.body * (w.size + other.size)) / 2 + s.space
            const ux = vx[j]! - vx[i]!
            const uz = vz[j]! - vz[i]!
            const uu = ux * ux + uz * uz
            const tau = uu > 1e-12 ? Math.max(0, Math.min(s.look, -(rx * ux + rz * uz) / uu)) : 0
            const cx = rx + ux * tau
            const cz = rz + uz * tau
            const d = Math.hypot(cx, cz)
            if (d >= touch) continue
            threat = true
            // When they first touch, if nothing changes: 0 if they already do.
            const rr = rx * rx + rz * rz
            const ru = rx * ux + rz * uz
            const contact = rr <= touch * touch ? 0 : Math.min(tau, (-ru - Math.sqrt(Math.max(0, ru * ru - uu * (rr - touch * touch)))) / uu)
            // Away from where the other will be at the closest approach: its part across this walker's
            // way is a step aside, its part along it a slowing (one of two crossing passes behind).
            const need = touch - d
            // Half each, the other's half taken too where it has less room to step (by a door, on a deck).
            const share = other.steered && other.pace > 0 ? 1 - 0.5 * other.freedom : 1
            let nx: number
            let nz: number
            if (d > HEAD_ON * touch) {
              nx = -cx / d
              nz = -cz / d
            } else {
              // Dead on, the way is the meeting's. Met head on, both go right and so part; going the same
              // way, the lower rank right and the higher left (right together, they'd stay as one);
              // crossing, the lower rank holds back and the higher goes on.
              const meet = Math.cos(w.heading - other.heading)
              const lower = w.rank < other.rank
              if (meet < -0.7) [nx, nz] = [fz, -fx]
              else if (meet > 0.7) [nx, nz] = lower ? [fz, -fx] : [-fz, fx]
              else [nx, nz] = lower ? [-fx, -fz] : [fx, fz]
            }
            const shift = (nx * fz - nz * fx) * need * share
            push += shift * (1 - contact / s.look)
            const along = rx * fx + rz * fz
            // One behind always gives way. Of two each ahead of the other (met head on, or crossing),
            // who would wait for each other, the higher rank goes on: both slowing, they stood stock
            // still in a narrow street, a jam.
            const mutual = along > 0 && other.steered && other.pace > 0 && -(rx * Math.sin(other.heading) + rz * Math.cos(other.heading)) > 0
            const goes = mutual && w.rank > other.rank
            // Wholly this walker's: no one speeds up for another.
            const back = (nx * fx + nz * fz) * need
            // Held back by `back` by the closest approach: a pace to walk at till then.
            if (back < 0 && !goes) slowTo = Math.min(slowTo, 1 + back / Math.max(tau, MIN_REACT) / w.pace)
            w.holding = Math.max(w.holding, tau + s.hold)
            if (along > 0 && contact < s.yieldWithin && contact < soonest) {
              soonest = contact
              aheadShift = shift
              aheadAlong = along
              aheadTouch = touch
              // How fast the other goes along this walker's way: a walker follows at it, never back.
              aheadPace = vx[j]! * fx + vz[j]! * fz
              aheadGoes = goes
            }
          }
        }
      }
      // Where it aims to stand aside: further from what threatens, holding there a while once past, then back.
      const wanted = threat ? w.side + push : w.holding > 0 ? w.side : 0
      const aim = fit(w, Math.max(-s.side, Math.min(s.side, wanted)))
      // Can't step round what is close ahead (a wall, or as far aside as it goes and still short, as
      // where two ways meet at a slant): slow to its pace, or stop, unless this one goes on.
      let want = w.delay > 0 ? 1 + s.catchUp : 1
      if (!w.pressing && slowTo < want) want = Math.max(0, slowTo)
      if (soonest < Infinity && !aheadGoes && !w.pressing) {
        const free = fit(w, w.side + aheadShift)
        // Straight ahead on its line a step aside is no answer at all, nor one too far to make before
        // they touch (overtaking close behind).
        const short =
          Math.abs(aheadShift) < 0.1 * aheadTouch ||
          Math.abs(aheadShift) > s.slide * Math.max(soonest, s.step) + Math.abs(w.slide) * soonest ||
          Math.abs(wanted - aim) > Math.abs(aheadShift) / 3 ||
          Math.abs(free - w.side) < 0.7 * Math.abs(aheadShift)
        // Follow at its pace, closing on or opening to a gap a little over touching, over `settle`.
        const follow = aheadPace + (aheadAlong - FOLLOW * aheadTouch) / s.settle
        if (short) want = Math.min(want, Math.max(0, Math.min(1, follow / w.pace)))
      }
      this.integrate(w, aim, want, dt, fit)
      w.record(k)
    }
  }

  /** One who doesn't steer: no step aside, its delay worked off as it stands or walks. */
  private settleStill(w: Steerer, dt: number): void {
    const s = this.scale
    w.side = w.slide = w.turn = w.holding = 0
    w.pressing = false
    const rate = w.pace > 0 ? s.catchUp : s.standCatchUp
    w.delay = w.delay > NO_DELAY ? Math.max(0, w.delay - rate * dt) : 0
    w.paceShare = w.delay > 0 && w.pace > 0 ? 1 + s.catchUp : 1
  }

  private integrate(w: Steerer, aim: number, want: number, dt: number, room: Room): void {
    const s = this.scale
    // Aside: toward the aim at a capped speed, the speed itself eased, so a body drifts and never snaps.
    const wantSlide = Math.max(-s.slide, Math.min(s.slide, (aim - w.side) / s.settle))
    w.slide += Math.max(-s.swerve * dt, Math.min(s.swerve * dt, wantSlide - w.slide))
    let side = w.side + w.slide * dt
    // Past the aim, stop there rather than overshoot (the body's turn is eased apart, so this is no twitch).
    if ((w.slide > 0 && side > aim && w.side <= aim) || (w.slide < 0 && side < aim && w.side >= aim)) {
      side = aim
      w.slide = 0
    }
    const fits = room(w, side)
    // Against a wall: as far as it goes, and no further speed toward it.
    if (fits !== side) w.slide = 0
    w.side = fits
    // The body turns toward where it steps, eased, so a step's change in speed is never a twitch.
    w.turn += (this.turnOf(w, w.slide, w.paceShare) - w.turn) * (1 - Math.exp(-dt / TURN_EASE))
    w.holding = Math.max(0, w.holding - dt)
    // Along: the pace eased toward what is wanted; behind, a walker standing works its delay off.
    if (w.pace > 0) {
      w.paceShare += Math.max(-s.brake * dt, Math.min(s.brake * dt, want - w.paceShare))
      w.delay += (1 - w.paceShare) * dt
    } else {
      w.paceShare = 1
      w.delay -= s.standCatchUp * dt
    }
    if (w.delay >= s.delay) {
      // Waited as long as it will: it goes on, and waits for nothing until it is back in time.
      w.delay = s.delay
      w.paceShare = Math.max(1, w.paceShare)
      w.pressing = true
    }
    if (w.delay <= NO_DELAY) {
      w.delay = 0
      w.paceShare = Math.min(1, w.paceShare)
      w.pressing = false
    }
    // Nearly home on its line, easing ever slower: set down on it, a step's least move at most.
    if (aim === 0 && Math.abs(w.side) < s.slide * dt * NO_SIDE && Math.abs(w.slide) < s.swerve * dt) w.side = w.slide = 0
    // A thousandth of a radian is no turn: set straight, so a walker alone is the closed form exactly.
    if (w.slide === 0 && Math.abs(w.turn) < 1e-3) w.turn = 0
  }

  /** Each walker into its bucket: a table of chains, reused from step to step. */
  private bucket(n: number): void {
    let size = 16
    while (size < n * 2) size *= 2
    if (this.head.length !== size) this.head = new Int32Array(size)
    if (this.next.length < n) this.next = new Int32Array(Math.max(n, this.next.length * 2))
    this.head.fill(-1)
    const mask = size - 1
    const r = this.scale.reach
    for (let i = 0; i < n; i++) {
      const h = cellHash(Math.floor(this.px[i]! / r), Math.floor(this.pz[i]! / r)) & mask
      this.next[i] = this.head[h]!
      this.head[h] = i
    }
  }
}

/** A bucket's hash: two neighbours of a cell may share a chain, which costs a test, never a miss. */
const cellHash = (i: number, j: number): number => (Math.imul(i, 92837111) ^ Math.imul(j, 689287499)) >>> 0
