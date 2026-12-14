import { PerspectiveCamera } from 'three'
import type { CameraAngles, CameraRig } from './stage'

/**
 * A strategy camera (`docs/modules/render.md`, "Strategy camera"): a narrow-lens perspective camera
 * looking down at a target on the ground. Far out it reads almost isometric; coming in, it tilts
 * toward the horizon so the ground shows depth. Pitch follows zoom, so one wheel is the only control
 * a player needs; drags pan and turn (`attachStrategyControls`). How fast it pans, zooms and settles
 * follows the distance too (`Pace`), so a game can slow it near the ground.
 *
 * Pan, zoom to cursor, bounds, following someone and keeping to the land are what the `Stage`'s own
 * camera lacks for a strategy game; this plugs into `Stage.setLook`. Zoom bands are the game's: it
 * reads `distance` (Ensonya keeps its bands, with hysteresis, in a subclass).
 */

const deg = (d: number) => (d * Math.PI) / 180

/** How far above the ground under it the camera keeps, as a share of its distance: a hill never fills the lens. */
const CLEARANCE = 0.15
/** How far over the land between them the line from the camera to its target keeps, as a share of the distance. */
const SIGHT = 0.04
/** Points sampled along that line. */
const SIGHT_STEPS = 10

/** A pitch for a camera distance: radians above the ground at that many world units from the target. */
export type PitchStop = readonly [distance: number, pitch: number]

/** The pitch by distance, by default: 24 degrees at 2.6 units to 60 at 230 (Ensonya's far bands). */
export const STRATEGY_PITCH: readonly PitchStop[] = [
  [2.6, deg(24)],
  [230, deg(60)],
]

/**
 * The share of the view's distance a zoom may pull the target toward the point under the cursor: at
 * a flat pitch that point can be near the horizon, and zooming at it would throw the target there.
 */
const PULL = 2

/** How the camera moves at a distance from its target (`paceAt`). */
export interface Pace {
  /**
   * World units a drag across the whole width of the view moves the target (`slide`), and what a
   * held key's "view" is. A drag that grabs the ground instead (`attachStrategyControls`) moves
   * about as much at the screen's middle.
   */
  readonly drag: number
  /** Views a second a held key pans. */
  readonly keys: number
  /** A wheel notch's zoom, as a share of the full one (`WHEEL_ZOOM`: a notch of 100 pixels is 16%). */
  readonly wheel: number
  /** How fast the camera closes on where it is going, per second: lower glides longer. */
  readonly stiffness: number
}

export type PaceStop = readonly [distance: number, pace: Pace]

/**
 * The pace by distance, by default: one stop, so every distance has the same pace and a drag's
 * reach grows with the view (a view 0.9 of the distance, keys 0.9 views a second, a full notch,
 * stiffness 10: a zoom settles in about half a second).
 */
export const STRATEGY_PACE: readonly PaceStop[] = [[8, { drag: 0.9 * 8, keys: 0.9, wheel: 1, stiffness: 10 }]]

/** Seconds for a released slide's coast to lose two thirds of its speed. */
const GLIDE = 0.35

/**
 * Following someone (`follow`): the spring's natural rate, per second. Critically damped and led by
 * the walker's own speed, so it keeps them in the middle without trailing behind or overshooting a
 * turn; a new walker far off is reached in about a second.
 */
const FOLLOW_RATE = 5
/** How fast the walker's speed is read, per second: a step's sway is smoothed, a turn is not lost. */
const FOLLOW_READ = 6

export interface StrategyRigOptions {
  /** Vertical field of view, degrees. Narrow keeps distant ground the same size as near. Default 30. */
  readonly fov?: number
  /** Closest and farthest camera distance from the target, world units. Default 8 to 230. */
  readonly distance?: readonly [min: number, max: number]
  /** Pitch by distance, going out: interpolated on a log scale between stops and held past the ends. */
  readonly pitch?: readonly PitchStop[]
  /** The target stays inside this rectangle, centred on the origin, world units. */
  readonly bounds?: { readonly halfWidth: number; readonly halfDepth: number }
  /** How the camera moves by distance: drags, keys, the wheel and its easing (`paceAt`). */
  readonly pace?: readonly PaceStop[]
  /** The far plane's share of its usual distance: under 1 on a device that must see less. */
  readonly reach?: number
}

interface Pose {
  x: number
  z: number
  distance: number
  yaw: number
}

export class StrategyRig implements CameraRig {
  readonly camera: PerspectiveCamera
  /** Where the camera is going; `now` eases toward it every frame. */
  readonly goal: Pose
  private readonly now: Pose
  private readonly limits: readonly [number, number]
  private readonly pitches: readonly PitchStop[]
  private readonly bounds: { readonly halfWidth: number; readonly halfDepth: number }
  private readonly paces: readonly PaceStop[]
  private readonly reach: number
  /** A released slide still coasting, world units a second. */
  private readonly coasting = { x: 0, z: 0 }
  /**
   * Who the camera follows (`follow`): where they were last seen, how long ago, their speed as read,
   * and the camera target's own speed on its spring. Null when following no one.
   */
  private followed: { at: { x: number; z: number }; seen: number; vx: number; vz: number; cx: number; cz: number } | null = null
  /**
   * The land's height at a point, world units, when the map has one: the camera aims at the ground
   * under its target and never sinks below the ground under itself. Without it the ground is level
   * at 0. Set once the world is built.
   */
  ground: ((x: number, z: number) => number) | null = null
  /** The height the camera aims at, easing toward the ground under the target. */
  private aim = 0

  constructor({
    fov = 30,
    distance = [8, 230],
    pitch = STRATEGY_PITCH,
    bounds = { halfWidth: 60, halfDepth: 50 },
    pace = STRATEGY_PACE,
    reach = 1,
  }: StrategyRigOptions = {}) {
    this.camera = new PerspectiveCamera(fov, 1, 0.5, 2000)
    this.limits = distance
    this.pitches = pitch
    this.bounds = bounds
    this.paces = pace
    this.reach = reach
    this.goal = { x: 0, z: 0, distance: distance[1] * 0.75, yaw: deg(-30) }
    this.now = { ...this.goal }
  }

  /** Pitch for a distance: interpolated on a log scale, since zoom feels even in ratios, not steps. */
  pitchAt(distance: number): number {
    const stops = this.pitches
    const first = stops[0]!
    if (distance <= first[0]) return first[1]
    for (let i = 1; i < stops.length; i++) {
      const [d1, p1] = stops[i]!
      if (distance > d1) continue
      const [d0, p0] = stops[i - 1]!
      return p0 + ((p1 - p0) * Math.log(distance / d0)) / Math.log(d1 / d0)
    }
    return stops[stops.length - 1]![1]
  }

  /**
   * The pace at a distance: each number interpolated on a log scale between stops and held past
   * them, except that past the last stop `drag` grows with the distance, as the view's width does.
   */
  paceAt(distance: number): Pace {
    const stops = this.paces
    const first = stops[0]!
    const last = stops[stops.length - 1]!
    if (distance >= last[0]) return { ...last[1], drag: (last[1].drag * distance) / last[0] }
    if (distance <= first[0]) return first[1]
    let i = 1
    while (stops[i]![0] < distance) i++
    const [d0, a] = stops[i - 1]!
    const [d1, b] = stops[i]!
    const k = Math.log(distance / d0) / Math.log(d1 / d0)
    const mix = (x: number, y: number) => x * (y / x) ** k
    return { drag: mix(a.drag, b.drag), keys: mix(a.keys, b.keys), wheel: mix(a.wheel, b.wheel), stiffness: mix(a.stiffness, b.stiffness) }
  }

  /** The pace now, at the camera's own distance. */
  get pace(): Pace {
    return this.paceAt(this.now.distance)
  }

  get angles(): CameraAngles {
    return { pitch: this.pitchAt(this.now.distance), yaw: this.now.yaw }
  }

  get distance(): number {
    return this.now.distance
  }

  get target(): { readonly x: number; readonly z: number } {
    return { x: this.now.x, z: this.now.z }
  }

  /** The point the camera looks at: its target, at the height it aims (the ground there, eased). */
  get focus(): { readonly x: number; readonly y: number; readonly z: number } {
    return { x: this.now.x, y: this.aim, z: this.now.z }
  }

  /** A drag turns the view around its target. Pitch belongs to zoom, so a vertical drag does nothing. */
  orbit(dYaw: number): void {
    this.goal.yaw += dYaw
  }

  zoomBy(factor: number): void {
    this.goal.distance = this.clampDistance(this.goal.distance / factor)
  }

  /**
   * Zoom keeping the ground point under the cursor where it is: the target moves toward that point by
   * the share of distance the zoom removes. Exact for a top-down view, close enough at an angle.
   */
  zoomAt(factor: number, point: { readonly x: number; readonly z: number }): void {
    const before = this.goal.distance
    const after = this.clampDistance(before / factor)
    const dx = point.x - this.goal.x
    const dz = point.z - this.goal.z
    const reach = Math.hypot(dx, dz)
    const share = (1 - after / before) * Math.min(1, (before * PULL) / Math.max(reach, 1e-9))
    this.goal.distance = after
    this.goal.x += dx * share
    this.goal.z += dz * share
    this.clampTarget(this.goal)
  }

  /** Move the target by a world offset at once, no easing: a grab-pan keeps the ground under the pointer. */
  shift(dx: number, dz: number): void {
    for (const pose of [this.goal, this.now]) {
      pose.x += dx
      pose.z += dz
      this.clampTarget(pose)
    }
  }

  /** Pan by a screen-relative amount: right and away from the viewer, in views (`Pace.drag`). */
  pan(right: number, away: number): void {
    const { yaw, distance } = this.goal
    const scale = this.paceAt(distance).drag
    this.goal.x += (Math.cos(yaw) * right - Math.sin(yaw) * away) * scale
    this.goal.z += (-Math.sin(yaw) * right - Math.cos(yaw) * away) * scale
    this.clampTarget(this.goal)
  }

  /**
   * A drag that slides the view rather than grabbing the ground: the target's goal moves by shares
   * of the view's width (right, and away from the viewer), a whole width moving it `Pace.drag`, and
   * the camera eases after it. Grabbing the ground at a flat pitch threw the view a hundred metres
   * for a flick near the horizon. Returns the world offset, for the coast that follows (`coast`).
   */
  slide(right: number, away: number): { readonly x: number; readonly z: number } {
    const before = { x: this.goal.x, z: this.goal.z }
    this.pan(right, away)
    return { x: this.goal.x - before.x, z: this.goal.z - before.z }
  }

  /** Lets a released slide coast on at a world speed (units a second), slowing over `GLIDE`; 0 stops it. */
  coast(vx: number, vz: number): void {
    this.coasting.x = vx
    this.coasting.z = vz
  }

  /**
   * Follows someone on the move: call each frame with where they are, or null to stop (the camera
   * stays where it is). The target rides a critically damped spring led by their speed, so it keeps
   * them in the middle without trailing or overshooting a turn, however fast the frames come.
   */
  follow(at: { readonly x: number; readonly z: number } | null): void {
    if (!at) {
      if (this.followed) Object.assign(this.goal, { x: this.now.x, z: this.now.z })
      this.followed = null
      return
    }
    const f = this.followed
    if (!f) {
      this.followed = { at: { x: at.x, z: at.z }, seen: 0, vx: 0, vz: 0, cx: 0, cz: 0 }
      this.coast(0, 0)
      return
    }
    // Their speed, read from how far they went since last seen.
    if (f.seen > 1e-4) {
      const k = 1 - Math.exp(-FOLLOW_READ * f.seen)
      f.vx += ((at.x - f.at.x) / f.seen - f.vx) * k
      f.vz += ((at.z - f.at.z) / f.seen - f.vz) * k
    }
    f.at = { x: at.x, z: at.z }
    f.seen = 0
  }

  /** Whether the camera is following someone (`follow`). */
  get following(): boolean {
    return this.followed !== null
  }

  /** How far the camera's target trails where the walker it follows is now, world units; null when following no one. */
  get lag(): number | null {
    const f = this.followed
    return f ? Math.hypot(f.at.x + f.vx * f.seen - this.now.x, f.at.z + f.vz * f.seen - this.now.z) : null
  }

  /** Go somewhere, easing there, or snapping when `snap` is set. */
  look(at: { readonly x: number; readonly z: number }, distance = this.goal.distance, snap = false): void {
    this.coast(0, 0)
    this.goal.x = at.x
    this.goal.z = at.z
    this.goal.distance = this.clampDistance(distance)
    this.clampTarget(this.goal)
    if (snap) {
      Object.assign(this.now, this.goal)
      this.aim = this.ground?.(this.goal.x, this.goal.z) ?? 0
    }
  }

  update(dt: number, width: number, height: number): boolean {
    const now = this.now
    const goal = this.goal
    const k = Number.isFinite(dt) ? 1 - Math.exp(-this.paceAt(now.distance).stiffness * dt) : 1
    const coasting = this.coastOn(dt)
    const f = this.followed
    if (f) this.chase(f, dt)
    now.x += (goal.x - now.x) * k
    now.z += (goal.z - now.z) * k
    // Distance eases in log space, so a zoom from 200 to 20 takes as long as one from 20 to 2.
    now.distance = Math.exp(Math.log(now.distance) + (Math.log(goal.distance) - Math.log(now.distance)) * k)
    now.yaw += (goal.yaw - now.yaw) * k

    const pitch = this.pitchAt(now.distance)
    const c = Math.cos(pitch)
    const camera = this.camera
    camera.aspect = width / Math.max(1, height)
    // Aim at the ground under the target, easing so a pan over a ridge doesn't jolt.
    const under = this.ground?.(now.x, now.z) ?? 0
    this.aim += (under - this.aim) * k
    const at = { x: now.x + Math.sin(now.yaw) * c * now.distance, z: now.z + Math.cos(now.yaw) * c * now.distance }
    const above = this.ground ? this.ground(at.x, at.z) + CLEARANCE * now.distance : -Infinity
    camera.position.set(at.x, Math.max(this.aim + Math.sin(pitch) * now.distance, above, this.overRise(at, now.distance)), at.z)
    camera.lookAt(now.x, this.aim, now.z)
    const moving = Math.abs(under - this.aim) > 1e-3
    // Depth precision follows the zoom: the near plane close to the eye up close. The far plane
    // stops just past the map at the far zooms, and comes in with the zoom close in, where a view
    // from a peak would otherwise run out to the horizon.
    camera.near = Math.max(0.03, now.distance * 0.05)
    camera.far = Math.min(now.distance * 4 + 90, now.distance * 6 + 60) * this.reach
    camera.updateProjectionMatrix()

    const settled =
      Math.abs(goal.x - now.x) < 1e-3 &&
      Math.abs(goal.z - now.z) < 1e-3 &&
      Math.abs(goal.distance - now.distance) < now.distance * 1e-4 &&
      Math.abs(goal.yaw - now.yaw) < 1e-4
    if (settled) Object.assign(now, goal)
    return !settled || moving || coasting || f !== null
  }

  /** Moves a released slide's coast on by `dt`, slowing; whether it is still coasting. */
  private coastOn(dt: number): boolean {
    const c = this.coasting
    if (!c.x && !c.z) return false
    if (!Number.isFinite(dt) || Math.hypot(c.x, c.z) < 0.01) {
      this.coast(0, 0)
      return false
    }
    this.goal.x += c.x * dt
    this.goal.z += c.z * dt
    this.clampTarget(this.goal)
    const slow = Math.exp(-dt / GLIDE)
    c.x *= slow
    c.z *= slow
    return true
  }

  /**
   * One step of following: the target's goal rides a critically damped spring toward where the
   * walker will be by now (last seen, plus their speed for the time since), its own speed pulled
   * toward theirs, so a steady walk is matched with no lag. The goal is set and the pose eases to it
   * as usual; snapped when the clock is frozen.
   */
  private chase(f: NonNullable<StrategyRig['followed']>, dt: number): void {
    const goal = this.goal
    if (!Number.isFinite(dt)) {
      goal.x = this.now.x = f.at.x
      goal.z = this.now.z = f.at.z
      return
    }
    f.seen += dt
    const tx = f.at.x + f.vx * f.seen
    const tz = f.at.z + f.vz * f.seen
    const w = FOLLOW_RATE
    f.cx += (w * w * (tx - goal.x) + 2 * w * (f.vx - f.cx)) * dt
    f.cz += (w * w * (tz - goal.z) + 2 * w * (f.vz - f.cz)) * dt
    goal.x += f.cx * dt
    goal.z += f.cz * dt
    this.clampTarget(goal)
    // The pose follows the goal exactly while following: the spring is the easing.
    this.now.x = goal.x
    this.now.z = goal.z
  }

  /**
   * The lowest the camera at `at` may stand so the line down to the target clears the land between
   * them by `SIGHT` of the distance: at a low pitch a rise of ground between the two (a snow bank on
   * a slope) would otherwise fill the lens. Sampled at `SIGHT_STEPS` points from a fifth of the way
   * out, since the ground at the target is what the camera looks at.
   */
  private overRise(at: { readonly x: number; readonly z: number }, distance: number): number {
    if (!this.ground) return -Infinity
    const from = this.now
    let need = -Infinity
    for (let k = 1; k <= SIGHT_STEPS; k++) {
      const t = 0.2 + (0.8 * k) / SIGHT_STEPS
      const h = this.ground(from.x + (at.x - from.x) * t, from.z + (at.z - from.z) * t) + SIGHT * distance
      need = Math.max(need, this.aim + (h - this.aim) / t)
    }
    return need
  }

  private clampDistance(d: number): number {
    const [min, max] = this.limits
    return Math.min(max, Math.max(min, d))
  }

  private clampTarget(pose: Pose): void {
    const { halfWidth, halfDepth } = this.bounds
    pose.x = Math.min(halfWidth, Math.max(-halfWidth, pose.x))
    pose.z = Math.min(halfDepth, Math.max(-halfDepth, pose.z))
  }
}
