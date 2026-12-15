/**
 * Simulated capes: the few a game wants to move as cloth (a hero, the people nearest the camera)
 * stepped as lattices (`physics/cloth.ts`) and handed to the cast's cape hook (`CAPE_VERTEX`) as a
 * texture, a row a cape. Every other cape keeps the closed form, which needs nothing from here
 * (`docs/modules/world.md`, "Capes").
 *
 * The game calls `advance` once a frame, after placing its figures, with the stage clock and the wind
 * it gives `uCapeWind`, and passes `uniforms` to its cast. Each figure's velocity is read from where
 * it was the frame before; the lattices then run whole fixed steps (`CAPE_STEP`) up to the clock, as
 * a `FixedStep` loop does, so a faster screen steps them no faster. A cape taken on starts where the
 * closed form has it, so it does not jump; one let go writes -1 to its actor's `cloth[0]` and goes
 * back to the closed form.
 */

import { DataTexture, FloatType, NearestFilter, RGBAFormat } from 'three'
import {
  CAPE_STILL,
  capeBodyOf,
  capeFrameOf,
  capeGait,
  capeLattice,
  capeMotion,
  capePush,
  capeSeeds,
  frameOf,
  limbsOf,
  pushCape,
  type Actor,
  type Build,
  type CapeFrame,
  type CapeSpec,
  type CapeSwing,
  type CapeWind,
  type Frame3,
  type Vec3,
} from '../art'
import { Lattice, LATTICE_ACROSS, LATTICE_DOWN, LATTICE_POINTS, type ClothForces } from '../physics'

/**
 * Metres a second of air a unit of the wind's push (`capePush`): a lattice in it hangs about as far
 * downwind as the closed form's 0.7 radians (`CAPE_MOTION.wind`; tested). The wearer's own stiffness
 * and gust lag (`capeSeeds`) scale and shift it as they do the closed form's.
 */
export const CAPE_AIR = 4.2

/** The lattices' fixed step, seconds. */
export const CAPE_STEP = 1 / 30

/** Most steps one `advance` runs: past them (a slow frame, a stall) the rest of the time is let go, not replayed. */
const MOST_STEPS = 4

/** Fastest a figure is taken to move or turn between frames: past it, it was placed, not moved. */
const PLACED_SPEED = 15
const PLACED_SPIN = 20
/** Most acceleration a cape feels, metres a second squared: a sudden stop throws it, a placing does not. */
const MOST_PUSH = 30

interface Wearer {
  readonly slot: number
  readonly frame: Frame3
  readonly cape: CapeFrame
  readonly rest: Float32Array
  /** Its own stiffness and gust lag (`capeSeeds`). */
  readonly stiff: number
  readonly lag: number
  /** Its points before the last step: a frame between steps draws between the two. */
  readonly before: Float32Array
  /** Its last step was skipped (asleep, so `before` is where it is), and that has been drawn. */
  quiet: boolean
  drawn: boolean
  /** Where it was last frame, and when (the stage clock). */
  x: number
  z: number
  heading: number
  seen: number
  /** Its velocity and turn this frame, in its own frame (reference-body metres a second, radians a second). */
  vx: number
  vz: number
  spin: number
  /** Its velocity at the last step: the change since is the acceleration its cape lags. */
  steppedX: number
  steppedZ: number
  /** No velocity read yet: the first is taken as it is, not as a start from standing. */
  fresh: boolean
}

export class Capes {
  readonly texture: DataTexture
  /** For the cast (`CastOptions.uniforms`), beside `uCapeWind`: the lattices, and the world units a metre the gusts are read in. */
  readonly uniforms: { readonly uCapeLattice: { value: DataTexture }; readonly uWindMetre: { value: number } }
  /** World units a metre (a game's scale): the gust field is in metres (`gustOf`). */
  readonly metre: number
  private readonly lattice: Lattice
  private readonly data: Float32Array
  private readonly wearers = new Map<Actor, Wearer>()
  /** The legs a step's cape keeps off, reused cape to cape (`capeBodyOf`). */
  private readonly legs = new Float32Array(4 * 7)
  /** The stage clock at the last step, or null before the first `advance`. */
  private stepped: number | null = null
  /** Rows let go but kept still until a fading copy that may draw them is gone (`remove`). */
  private held: { readonly slot: number; readonly until: number }[] = []

  constructor(
    readonly capacity: number,
    { metre = 1 }: { readonly metre?: number } = {},
  ) {
    this.metre = metre
    this.lattice = new Lattice(capacity)
    this.data = new Float32Array(capacity * LATTICE_POINTS * 4)
    this.texture = new DataTexture(this.data, LATTICE_POINTS, capacity, RGBAFormat, FloatType)
    this.texture.minFilter = this.texture.magFilter = NearestFilter
    this.texture.needsUpdate = true
    this.uniforms = { uCapeLattice: { value: this.texture }, uWindMetre: { value: metre } }
  }

  get count(): number {
    return this.wearers.size
  }

  has(a: Actor): boolean {
    return this.wearers.has(a)
  }

  /**
   * Simulates `a`'s cape, made from `spec` on `build`, from now (`time`, the stage clock) in `wind`.
   * False if every slot is taken: it keeps the closed form.
   */
  add(a: Actor, build: Build, spec: Pick<CapeSpec, 'rings' | 'arc'>, time: number, wind: CapeWind): boolean {
    if (this.wearers.has(a)) return true
    const frame = frameOf(build)
    const cape = capeFrameOf(build)
    const rest = capeLattice(spec, build)
    // Where the closed form swings it now, less the gait's sway the shader adds to both, and before
    // the limbs push it: the shader pushes it off them after the lattice has moved it.
    const motion = capeMotion(a, time, wind, this.metre)
    const gait = capeGait(a)
    const swing: CapeSwing = { ...CAPE_STILL, gait: [motion.gait[0] - gait[0], motion.gait[1] - gait[1]], wind: motion.wind, yaw: motion.yaw, weight: motion.weight }
    const limbs = { torso: limbsOf(a, frame, time).torso, capsules: [] }
    const from = new Float32Array(rest.length)
    for (let k = 0; k < LATTICE_POINTS; k++) {
      const q: Vec3 = [rest[k * 3]!, rest[k * 3 + 1]!, rest[k * 3 + 2]!]
      const out = Math.hypot(q[0], q[2]) || 1
      const at = [(k % LATTICE_ACROSS) / (LATTICE_ACROSS - 1), Math.floor(k / LATTICE_ACROSS) / (LATTICE_DOWN - 1)] as const
      from.set(pushCape(q, [q[0] / out, 0, q[2] / out], at, limbs, cape, a.hip, swing), k * 3)
    }
    const slot = this.lattice.add(rest, from)
    if (slot === null) return false
    const { stiff, lag } = capeSeeds(a.beat)
    const w: Wearer = {
      slot,
      frame,
      cape,
      rest,
      stiff,
      lag,
      before: from.slice(),
      quiet: false,
      drawn: false,
      x: a.x,
      z: a.z,
      heading: a.heading,
      seen: time,
      vx: 0,
      vz: 0,
      spin: 0,
      steppedX: 0,
      steppedZ: 0,
      fresh: true,
    }
    this.wearers.set(a, w)
    a.cloth[0] = slot
    this.write(w)
    return true
  }

  /**
   * Lets `a`'s cape go back to the closed form. Its row is kept as it was, still and unused, for
   * `hold` seconds more: a cast's copy of a figure fading out (`Cast.remove`) keeps the row it had,
   * so remove the figure from the cast first, and give a `hold` as long as the cast's fade.
   */
  remove(a: Actor, hold = 1): void {
    const w = this.wearers.get(a)
    if (!w) return
    this.wearers.delete(a)
    this.held.push({ slot: w.slot, until: (this.stepped ?? 0) + hold })
    a.cloth[0] = -1
  }

  /**
   * Once a frame, after the figures are placed: reads how each moved since the last frame, and steps
   * every simulated cape on the fixed step up to `time` (the stage clock) in `wind`. A clock held, or
   * gone back, steps nothing; one jumped on (a slow frame, a stall, a break from the map) runs the
   * most steps and lets the rest go.
   */
  advance(time: number, wind: CapeWind): void {
    for (const [a, w] of this.wearers) this.read(a, w, time)
    if (this.held.length) {
      // A clock gone back (a replay, a new stage) frees them all: no copy fades across it.
      const back = this.stepped !== null && time < this.stepped
      const done = (h: { readonly until: number }) => back || time >= h.until
      for (const h of this.held) if (done(h)) this.lattice.remove(h.slot)
      this.held = this.held.filter((h) => !done(h))
    }
    if (this.stepped === null || time < this.stepped) {
      this.stepped = time
      return
    }
    // A long gap (a slow device, a stall) runs the most steps and lets the rest of the time go, as
    // `FixedStep` does: at 7 frames a second every frame is such a gap, and the capes must still move.
    if (time - this.stepped > MOST_STEPS * CAPE_STEP) this.stepped = time - MOST_STEPS * CAPE_STEP
    const steps = Math.floor((time - this.stepped) / CAPE_STEP + 1e-9)
    for (let k = 1; k <= steps; k++) this.stepAll(this.stepped + k * CAPE_STEP, steps, wind)
    this.stepped += steps * CAPE_STEP
    if (steps) for (const w of this.wearers.values()) (w.steppedX = w.vx), (w.steppedZ = w.vz)
    // Drawn between the last two steps by how far the clock is past the last ("Fix Your Timestep!"),
    // a step behind: on a screen faster than the steps no frame repeats the last and the next jumps.
    const between = (time - this.stepped) / CAPE_STEP
    for (const w of this.wearers.values()) this.write(w, between)
  }

  /** Whether any simulated cape is still moving: a still stage draws while one is (render on demand). */
  get restless(): boolean {
    for (const w of this.wearers.values()) if (!this.lattice.asleep(w.slot)) return true
    return false
  }

  dispose(): void {
    this.texture.dispose()
  }

  /** How `a` moved since it was last seen: its velocity and turn in its own frame. */
  private read(a: Actor, w: Wearer, time: number): void {
    const dt = time - w.seen
    if (dt <= 0) return
    const spin = wrap(a.heading - w.heading) / dt
    const placed = Math.hypot(a.x - w.x, a.z - w.z) / dt > PLACED_SPEED * a.scale || Math.abs(spin) > PLACED_SPIN
    const [vx, vz] = placed ? [0, 0] : local(a, (a.x - w.x) / dt, (a.z - w.z) / dt)
    w.vx = vx
    w.vz = vz
    w.spin = placed ? 0 : spin
    if (placed || w.fresh) (w.steppedX = vx), (w.steppedZ = vz)
    w.fresh = false
    w.x = a.x
    w.z = a.z
    w.heading = a.heading
    w.seen = time
  }

  /** One fixed step of every cape at `time`, one of `steps` this frame: the change of velocity since the last frame's steps shared among them. */
  private stepAll(time: number, steps: number, wind: CapeWind): void {
    const push = (v: number) => Math.max(-MOST_PUSH, Math.min(MOST_PUSH, v))
    const pos = this.lattice.pos
    for (const [a, w] of this.wearers) {
      const air = w.stiff * capePush(a, time, wind, this.metre, w.lag)
      // Already in metres a second: turned into the figure's frame, not scaled as its own velocity is.
      const [wx, wz] = turned(a.heading, wind[0] * air * CAPE_AIR, wind[1] * air * CAPE_AIR)
      const forces: ClothForces = {
        ax: push((w.vx - w.steppedX) / (steps * CAPE_STEP)),
        az: push((w.vz - w.steppedZ) / (steps * CAPE_STEP)),
        spin: w.spin,
        airX: wx - w.vx,
        airZ: wz - w.vz,
      }
      const points = pos.subarray(w.slot * LATTICE_POINTS * 3, (w.slot + 1) * LATTICE_POINTS * 3)
      w.before.set(points)
      // A sleeping cape whose figure does nothing new is left as it is, its body not even rebuilt.
      if (this.lattice.asleep(w.slot) && !this.lattice.stirred(w.slot, forces)) {
        w.quiet = true
        continue
      }
      w.quiet = w.drawn = false
      const limbs = limbsOf(a, w.frame, time)
      this.lattice.step(w.slot, CAPE_STEP, forces, capeBodyOf(limbs, w.cape, a.hip, this.legs))
    }
  }

  /**
   * Where a cape's points are drawn, less where they hang (what the shader adds): `between` of the
   * way from before its last step to after it. A still cape, once drawn, is not written again.
   */
  private write(w: Wearer, between = 1): void {
    if (w.quiet && w.drawn) return
    const pos = this.lattice.pos
    const o = w.slot * LATTICE_POINTS
    const k1 = Math.min(1, Math.max(0, between))
    for (let k = 0; k < LATTICE_POINTS; k++) {
      for (let c = 0; c < 3; c++) {
        const before = w.before[k * 3 + c]!
        this.data[(o + k) * 4 + c] = before + (pos[(o + k) * 3 + c]! - before) * k1 - w.rest[k * 3 + c]!
      }
    }
    w.drawn = w.quiet
    this.texture.needsUpdate = true
  }
}

/** A vector on the ground turned into the frame of a figure facing `heading` (x its left, z ahead). */
function turned(heading: number, x: number, z: number): [number, number] {
  const c = Math.cos(heading)
  const s = Math.sin(heading)
  return [c * x - s * z, s * x + c * z]
}

/** A world velocity (world units a second) in a figure's own frame, in its reference body's metres. */
function local(a: Actor, x: number, z: number): [number, number] {
  const [lx, lz] = turned(a.heading, x, z)
  return [lx / a.scale, lz / a.scale]
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
