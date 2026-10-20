import { PerspectiveCamera, Vector3 } from 'three'
import type { CameraRig, Point3 } from './stage'

const deg = (d: number) => (d * Math.PI) / 180
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
/** The least share of the screen's width and height the UI may leave for framing. */
const MIN_FREE = 0.2

/** Screen insets, CSS pixels, that UI covers: what a seat frames its subject inside. */
export interface Insets {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 }

export interface SeatOptions {
  /** What the seat faces and orbits: a board's center. */
  readonly pivot: Point3
  /** Points that must fit inside the framed area at the seat's home: a board's corners, its tallest pieces. */
  readonly frame: readonly Point3[]
  /** What the circling showcase fits instead, when it should show more than play needs: a whole table, not just its board. */
  readonly showcase?: readonly Point3[]
  /** How far above the pivot's level the eye sits, radians. Default 26 degrees: low enough to see the horizon, high enough to read the ranks. */
  readonly elevation?: number
  /** Vertical field of view, degrees. Default 60. */
  readonly fov?: number
  /** Orbit limit either side of home, radians. Default 75 degrees: you sit at your side of the board, you don't walk round it. */
  readonly yaw?: number
  /** Head tilt limits as absolute pitch, radians, positive looking down. Default 10 degrees above level to 60 below. */
  readonly pitch?: readonly [up: number, down: number]
  /** Lean limits, as fractions of the framed distance: in, out. Default 0.55 to 1.2. */
  readonly lean?: readonly [near: number, far: number]
  /** Time constant of the follow, seconds: each input eases in over about three of these. Default 0.09. */
  readonly smoothing?: number
  /** Clip planes, world units. Default 0.1 and 600; a world much bigger than the board wants a larger near plane too, for depth precision. */
  readonly near?: number
  readonly far?: number
}

/**
 * A perspective seat at a board: the camera sits back from and above the pivot, looking at it, and
 * every input moves a target the camera eases toward, so drags, wheel steps, resets and reframing all
 * land on one continuous curve. A horizontal drag orbits the seat round the pivot (the board never
 * leaves the view; the world sweeps past behind it), a vertical drag tilts the head (up to the skyline,
 * down to the near ranks), the wheel leans in and out along the line to the pivot.
 *
 * `frame(width, height, insets)` solves the distance so `frame` points fit the area the UI leaves
 * free, and lens-shifts the image so their outline sits at that area's center: the board fills the gap
 * between a HUD's bars at any aspect ratio, without tilting the view to get there. `circle(rate)` is a
 * showcase: the seat goes round and round, framed so the points fit at every angle of the turn.
 */
export class SeatRig implements CameraRig {
  readonly camera: PerspectiveCamera
  private readonly o: Required<Omit<SeatOptions, 'pivot' | 'frame' | 'showcase'>> & Pick<SeatOptions, 'pivot' | 'frame' | 'showcase'>
  private width = 1
  private height = 1
  private insets: Insets = NO_INSETS
  private framed = false
  /** Radians a second while circling; 0 sits still. */
  private spin = 0
  /** `distance` is the framed distance from the pivot at lean 1; `cx`, `cy` the lens center, CSS pixels. */
  private readonly target = { yaw: 0, pitch: 0, lean: 1, distance: 10, cx: 0.5, cy: 0.5 }
  private readonly at = { ...this.target }
  private readonly v = new Vector3()

  constructor(options: SeatOptions) {
    this.o = {
      elevation: deg(26),
      fov: 60,
      yaw: deg(75),
      pitch: [deg(-10), deg(60)],
      lean: [0.55, 1.2],
      smoothing: 0.09,
      near: 0.1,
      far: 600,
      ...options,
    }
    this.camera = new PerspectiveCamera(this.o.fov, 1, this.o.near, this.o.far)
    this.home(false)
  }

  /** Where the camera looks right now: pitch (positive down) and yaw (0 looks toward -z), radians. */
  get angles(): { pitch: number; yaw: number } {
    return { pitch: this.at.pitch, yaw: this.at.yaw }
  }

  /** Where the eye sits at home for the current framing: for putting things in its view. */
  get homeEye(): Vector3 {
    const { pivot, elevation } = this.o
    const d = this.target.distance
    return new Vector3(pivot.x, pivot.y + Math.sin(elevation) * d, pivot.z + Math.cos(elevation) * d)
  }

  /** Whether the camera is moving: easing toward its target, or circling. */
  get settling(): boolean {
    const { at, target } = this
    return this.spin !== 0 || (Object.keys(target) as (keyof typeof target)[]).some((k) => Math.abs(at[k] - target[k]) > 1e-4 * (k === 'cx' || k === 'cy' ? 100 : 1))
  }

  /** Orbit by `dYaw` and tilt the head by `dPitch`, radians; both clamped. */
  turn(dYaw: number, dPitch: number): void {
    const [up, down] = this.o.pitch
    this.target.yaw = clamp(this.target.yaw + dYaw, -this.o.yaw, this.o.yaw)
    this.target.pitch = clamp(this.target.pitch + dPitch, up, down)
  }

  /** A drag orbits the seat and tilts its head. */
  orbit(dYaw: number, dPitch: number): void {
    this.turn(dYaw, dPitch)
  }

  /** Lean in (factor above 1) or out, like a zoom. */
  zoomBy(factor: number): void {
    const [near, far] = this.o.lean
    this.target.lean = clamp(this.target.lean / factor, near, far)
  }

  /**
   * Go round the pivot at `rate` radians a second, ignoring the orbit limits, framed so the points fit
   * at every angle (call `frame` after changing it); 0 stops where it is.
   */
  circle(rate: number): void {
    this.spin = rate
  }

  /** Back to the seat, the short way round: facing the pivot, sat back. Snaps when `animate` is false. */
  home(animate = true): void {
    // Whole turns from circling are dropped from both ends, so the way home is never more than half a turn.
    const turns = Math.round(this.at.yaw / (2 * Math.PI)) * 2 * Math.PI
    this.at.yaw -= turns
    Object.assign(this.target, { yaw: 0, pitch: this.o.elevation, lean: 1 })
    if (!animate) Object.assign(this.at, this.target)
  }

  /** The canvas size, CSS pixels, and what its UI covers: re-solves the framed distance and the lens center. */
  frame(width: number, height: number, insets: Insets = this.insets): void {
    if (!width || !height) return
    Object.assign(this, { width, height, insets })
    const { camera, o, target } = this
    const asked = { x0: insets.left, x1: width - insets.right, y0: insets.top, y1: height - insets.bottom }
    // A free area too small to frame anything in (the UI over most of the screen) is ignored rather
    // than fitted at any cost: the seat would back off to its farthest, out past the scenery.
    const usable = asked.x1 - asked.x0 >= width * MIN_FREE && asked.y1 - asked.y0 >= height * MIN_FREE
    const free = usable ? asked : { x0: 0, x1: width, y0: 0, y1: height }
    // Circling, the points must fit wherever the turn has got to: eighths of a turn stand in for every angle.
    const yaws = this.spin ? Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4) : [0]
    const points = (this.spin && o.showcase) || o.frame
    /** Where the points land on screen, as a bounding box, from distance `d` with the lens centered at (cx, cy). */
    const bounds = (d: number, cx: number, cy: number) => {
      const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, behind: false }
      for (const yaw of yaws) {
        this.place(d, yaw, o.elevation, cx, cy)
        for (const p of points) {
          this.v.set(p.x, p.y, p.z).project(camera)
          const [x, y] = [((this.v.x + 1) / 2) * width, ((1 - this.v.y) / 2) * height]
          Object.assign(box, { x0: Math.min(box.x0, x), x1: Math.max(box.x1, x), y0: Math.min(box.y0, y), y1: Math.max(box.y1, y), behind: box.behind || this.v.z >= 1 })
        }
      }
      return box
    }
    let [cx, cy] = [(free.x0 + free.x1) / 2, (free.y0 + free.y1) / 2]
    let d = o.far / 4
    // The near side of a board projects larger than the far side, so centering the pivot leaves room
    // unused at the top: alternately find the nearest distance that fits (by bisection; fitting only gets
    // easier further away) and slide the lens so the points' outline is centered in the free area.
    for (let pass = 0; pass < 4; pass++) {
      let [lo, hi] = [o.near * 2, o.far / 4]
      for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2
        const b = bounds(mid, cx, cy)
        if (!b.behind && b.x0 >= free.x0 && b.x1 <= free.x1 && b.y0 >= free.y0 && b.y1 <= free.y1) hi = mid
        else lo = mid
      }
      d = hi
      const b = bounds(d, cx, cy)
      cx += (free.x0 + free.x1 - b.x0 - b.x1) / 2
      cy += (free.y0 + free.y1 - b.y0 - b.y1) / 2
    }
    Object.assign(target, { distance: d, cx, cy })
    // The first framing is where the seat starts, not somewhere it glides to.
    if (!this.framed) Object.assign(this.at, { distance: d, cx, cy })
    this.framed = true
  }

  /**
   * Ease toward the target over `dt` seconds (Infinity snaps) and place the camera. Returns whether it
   * is still moving, so a render-on-demand loop knows to keep drawing.
   */
  update(dt: number): boolean {
    const finite = Number.isFinite(dt)
    const k = finite ? 1 - Math.exp(-Math.max(0, dt) / this.o.smoothing) : 1
    const { at, target } = this
    if (this.spin && finite) target.yaw += this.spin * Math.max(0, dt)
    for (const key of Object.keys(target) as (keyof typeof target)[]) at[key] += (target[key] - at[key]) * k
    if (!this.settling) Object.assign(at, target)
    this.place(at.distance * at.lean, at.yaw, at.pitch, at.cx, at.cy)
    return this.settling
  }

  private place(distance: number, yaw: number, pitch: number, cx: number, cy: number): void {
    const { camera, o, width, height } = this
    const { pivot, elevation } = o
    const c = Math.cos(elevation)
    camera.position.set(pivot.x + Math.sin(yaw) * c * distance, pivot.y + Math.sin(elevation) * distance, pivot.z + Math.cos(yaw) * c * distance)
    const h = Math.cos(pitch)
    camera.lookAt(camera.position.x - Math.sin(yaw) * h, camera.position.y - Math.sin(pitch), camera.position.z - Math.cos(yaw) * h)
    camera.aspect = width / height
    // A lens shift, not a tilt: the image slides so the view's center lands on the free area's center.
    camera.setViewOffset(width, height, width / 2 - cx, height / 2 - cy, width, height)
    camera.updateMatrixWorld()
  }
}
