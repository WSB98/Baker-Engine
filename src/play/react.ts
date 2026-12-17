import { dcos, dsin, smoothstep, stream, type Ease } from '../math'

/**
 * How a body shows a hit and how well it is controlled after one: the part of an impact the physics
 * leaves out. A cart rattles, hops and its driver lurches; a soldier staggers; a bumped villager sways
 * and steps back. The shove and the spin are impulses (`physics` `contact.ts`); this is everything
 * else, as plain numbers a renderer, an animation system and a driver read each step:
 *
 * - `roll` and `pitch` (radians) and `hop` (units up): the body's shake, two damped springs kicked
 *   by the hit and a hop that falls back under gravity;
 * - `sway` (radians): a rider's or driver's lurch, a slower spring;
 * - `control` (0 to 1): how much of its steering and pace the body has, taken by `stagger` and given
 *   back along a recovery curve; `wobble`, a seeded swerve on the steering while it lasts;
 * - `flinch` (0 to 1): a short pulse for a creature's start (a horse's stumble and toss of the head).
 *
 * Each kind of body is a `ReactionProfile`, a data row; a hit's strength is the game's own measure (a
 * closing speed over a top speed, say), 1 being a hard hit. Signs as `nav` has them: + side is the
 * body's left, + along its front; + roll leans to the left, + pitch lifts the nose. Pure and
 * deterministic: the wobble comes from a seeded stream.
 */

export interface ReactionProfile {
  /** Hits weaker than this do nothing: a brush. */
  readonly threshold: number
  /** Roll and pitch a hit of strength 1 throws, radians, and the spring that brings them back (hertz, damping ratio). */
  readonly shake: number
  readonly shakeHz: number
  readonly shakeDamping: number
  /** Upward speed a hit of strength 1 gives, units a second, against `gravity`, units a second squared. */
  readonly hop: number
  readonly gravity: number
  /** A rider's lurch a hit of strength 1 throws, radians, on its own spring. */
  readonly sway: number
  readonly swayHz: number
  readonly swayDamping: number
  /** Seconds of lost control a hit of strength 1 costs, at most `staggerMost`; the control left at the worst; the share of control lost as the stagger runs out (1 just hit, 0 over). */
  readonly stagger: number
  readonly staggerMost: number
  readonly control: number
  readonly recover?: Ease
  /** A swerve on the steering while staggered, at its worst, and how fast it swings, hertz. */
  readonly wobble: number
  readonly wobbleHz: number
  /** Seconds of flinch a hit of strength 1 gives, at most `flinchMost`. */
  readonly flinch: number
  readonly flinchMost: number
}

export class Reaction {
  roll = 0
  pitch = 0
  hop = 0
  sway = 0
  /** Seconds of stagger and flinch left. */
  stagger = 0
  flinchLeft = 0
  private rollV = 0
  private pitchV = 0
  private hopV = 0
  private swayV = 0
  private staggerTotal = 0
  private flinchTotal = 0
  private phase = 0
  private swerve = 1
  /** Each body's own wobble, 0.8 to 1.2 times the profile's: a field of them doesn't swerve in step. */
  private readonly rate: number

  constructor(
    readonly profile: ReactionProfile,
    seed = 1,
  ) {
    this.rate = 0.8 + 0.4 * stream(seed)()
  }

  /** A hit of `strength` pushing the body `side` (to its left) and `along` (forward), a unit direction in its own frame. */
  hit(strength: number, side: number, along: number): boolean {
    const p = this.profile
    if (strength < p.threshold) return false
    // The springs are kicked, not moved: their speed jumps so that they swing out to about the throw.
    const shakeW = 2 * Math.PI * p.shakeHz
    const swayW = 2 * Math.PI * p.swayHz
    // The body lags the push: shoved to its left, it leans right.
    this.rollV -= side * p.shake * strength * shakeW
    this.pitchV += along * p.shake * strength * shakeW
    this.swayV -= side * p.sway * strength * swayW
    if (this.hop <= 0) this.hopV = Math.max(this.hopV, p.hop * strength)
    const stagger = Math.min(p.staggerMost, p.stagger * strength)
    if (stagger > this.stagger) {
      this.stagger = stagger
      this.staggerTotal = stagger
      // The swerve starts the way the hit pushed (+ steer is left, as + side is), then swings back.
      this.swerve = side === 0 ? this.swerve : Math.sign(side)
      this.phase = 0
    }
    const flinch = Math.min(p.flinchMost, p.flinch * strength)
    if (flinch > this.flinchLeft) {
      this.flinchLeft = flinch
      this.flinchTotal = flinch
    }
    return true
  }

  /** A hit pushing along the world direction (dx, dz) on a body facing `heading`. */
  hitWorld(strength: number, dx: number, dz: number, heading: number): boolean {
    const length = Math.hypot(dx, dz) || 1
    const sh = dsin(heading)
    const ch = dcos(heading)
    return this.hit(strength, (dx * ch - dz * sh) / length, (dx * sh + dz * ch) / length)
  }

  step(dt: number): void {
    const p = this.profile
    const shakeW = 2 * Math.PI * p.shakeHz
    const swayW = 2 * Math.PI * p.swayHz
    // Semi-implicit Euler: stable for these stiffnesses at a game's fixed step.
    this.rollV += (-shakeW * shakeW * this.roll - 2 * p.shakeDamping * shakeW * this.rollV) * dt
    this.roll += this.rollV * dt
    this.pitchV += (-shakeW * shakeW * this.pitch - 2 * p.shakeDamping * shakeW * this.pitchV) * dt
    this.pitch += this.pitchV * dt
    this.swayV += (-swayW * swayW * this.sway - 2 * p.swayDamping * swayW * this.swayV) * dt
    this.sway += this.swayV * dt
    if (this.hop > 0 || this.hopV > 0) {
      this.hopV -= p.gravity * dt
      this.hop += this.hopV * dt
      if (this.hop <= 0) {
        this.hop = 0
        this.hopV = 0
      }
    }
    if (this.stagger > 0) {
      this.stagger = Math.max(0, this.stagger - dt)
      this.phase += 2 * Math.PI * p.wobbleHz * this.rate * dt
    }
    if (this.flinchLeft > 0) this.flinchLeft = Math.max(0, this.flinchLeft - dt)
  }

  /** How staggered, 1 just hit to 0 recovered, through the recovery curve. */
  get shaken(): number {
    if (this.stagger <= 0 || this.staggerTotal <= 0) return 0
    return (this.profile.recover ?? smoothstep)(this.stagger / this.staggerTotal)
  }

  /** The share of steering and pace the body has: 1 in full control. */
  get control(): number {
    return 1 - (1 - this.profile.control) * this.shaken
  }

  /** A swerve to add to the steering (steer units, + left) while staggered: the way the hit pushed first. */
  get wobble(): number {
    return this.swerve * this.profile.wobble * this.shaken * dsin(this.phase)
  }

  /** The flinch, 1 at its start to 0 over. */
  get flinch(): number {
    return this.flinchTotal > 0 ? this.flinchLeft / this.flinchTotal : 0
  }

  /** At rest: nothing to show and nothing to step. */
  get still(): boolean {
    const small = 1e-4
    return (
      this.stagger === 0 &&
      this.flinchLeft === 0 &&
      this.hop === 0 &&
      Math.abs(this.roll) + Math.abs(this.pitch) + Math.abs(this.sway) < small &&
      Math.abs(this.rollV) + Math.abs(this.pitchV) + Math.abs(this.swayV) < small
    )
  }
}
