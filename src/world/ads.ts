import { CanvasTexture, SRGBColorSpace, Vector3, type Camera } from 'three'
import { prof } from '../runtime'

/**
 * In-world ad surfaces: billboards, a plane's banner, shirt prints, meal boxes. Every surface draws
 * from one canvas atlas, so swapping a creative is a 2D draw into a cell and a texture upload, and all
 * surfaces that show ads cost one texture.
 *
 * What fills a cell is a chain of sources, tried in order; the last should always fill (house ads).
 * There is deliberately no ad-blocker detection: a blocked network and an unfilled one take the same
 * path to the next source, which is kinder, works the same under every blocker, and avoids reading
 * the player's browser for it (docs/research/in-world-ads.md in Churn, sections 6 and 7).
 */

/** A creative ready to draw: who it's for, how to paint it into a cell, and where a click goes. */
export interface Creative {
  readonly id: string
  /** Shown to players on or beside the surface: paid and house ads are labelled. */
  readonly label: 'Ad' | 'Sponsored' | null
  readonly paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
  /** Opened in a new tab on click; same-origin or vetted URLs only, never from untrusted data. */
  readonly href?: string
  /**
   * For a creative that changes after it's painted (an ad network's canvas that loads, then rotates):
   * a number that moves whenever it should be painted again. `AdAtlas.refresh` repaints on a change.
   */
  readonly revision?: () => number
}

/** Where creatives come from: a direct-sold manifest, house ads, fictional in-world brands. */
export interface AdSource {
  readonly name: string
  /** A creative for a surface of this kind, or null when this source has nothing (unfilled or blocked). */
  fill(slot: string, index: number): Promise<Creative | null> | Creative | null
}

/** Tries each source in turn and returns the first creative; null only if every source came up empty. */
export async function fillFrom(sources: readonly AdSource[], slot: string, index: number): Promise<Creative | null> {
  for (const source of sources) {
    try {
      const creative = await source.fill(slot, index)
      if (creative) return creative
    } catch {
      // A failed source (blocked request, bad manifest) is the same as an empty one.
    }
  }
  return null
}

/** One canvas, a grid of 2:1 cells, one texture. Cell `i` is column `i % cols`, row `floor(i / cols)` from the top. */
export class AdAtlas {
  readonly canvas: HTMLCanvasElement
  readonly texture: CanvasTexture
  readonly creatives: (Creative | null)[]
  private readonly ctx: CanvasRenderingContext2D
  /** Each cell's creative revision when it was last painted. */
  private readonly painted: number[]

  constructor(
    readonly cols = 4,
    readonly rows = 4,
    readonly cellWidth = 512,
  ) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = cols * cellWidth
    this.canvas.height = rows * (cellWidth / 2)
    this.ctx = this.canvas.getContext('2d')!
    this.texture = new CanvasTexture(this.canvas)
    this.texture.colorSpace = SRGBColorSpace
    this.texture.anisotropy = 4
    this.creatives = Array.from({ length: cols * rows }, () => null)
    this.painted = this.creatives.map(() => 0)
  }

  get grid(): [number, number] {
    return [this.cols, this.rows]
  }

  /** UV rectangle of a cell: [u0, v0, u1, v1], v up as three samples it. */
  rect(cell: number): [number, number, number, number] {
    const c = cell % this.cols
    const r = Math.floor(cell / this.cols)
    return [c / this.cols, 1 - (r + 1) / this.rows, (c + 1) / this.cols, 1 - r / this.rows]
  }

  put(cell: number, creative: Creative | null): void {
    const w = this.cellWidth
    const h = w / 2
    const x = (cell % this.cols) * w
    const y = Math.floor(cell / this.cols) * h
    const { ctx } = this
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, w, h)
    ctx.clip()
    ctx.translate(x, y)
    ctx.clearRect(0, 0, w, h)
    creative?.paint(ctx, w, h)
    if (creative?.label) {
      ctx.font = '600 18px system-ui, sans-serif'
      const tw = ctx.measureText(creative.label).width
      ctx.fillStyle = 'rgba(20, 24, 40, 0.72)'
      ctx.fillRect(w - tw - 22, 10, tw + 14, 26)
      ctx.fillStyle = '#ffffff'
      ctx.fillText(creative.label, w - tw - 15, 29)
    }
    ctx.restore()
    this.creatives[cell] = creative
    this.painted[cell] = creative?.revision?.() ?? 0
    // The whole atlas goes up again on the next frame, mipmaps and all: worth seeing beside a spike.
    this.texture.needsUpdate = true
    prof.mark('ads.upload')
  }

  /** Repaint every cell whose creative has moved on since it was painted. True if any did: the scene needs a frame. */
  refresh(): boolean {
    let changed = false
    this.creatives.forEach((creative, cell) => {
      if (creative?.revision && creative.revision() !== this.painted[cell]) {
        this.put(cell, creative)
        changed = true
      }
    })
    return changed
  }
}

/**
 * IAB / MRC Intrinsic In-Game Measurement Guidelines 2.0 (2022): an ad is viewable when at least half
 * its area is on screen, covering at least 1.5% of the screen, seen within 55 degrees of head-on, for a
 * continuous second, sampled every 200 ms. Backward-facing surfaces are never viewable.
 */
export const IAB = { visibleShare: 0.5, screenShare: 0.015, maxAngle: (55 * Math.PI) / 180, seconds: 1, sampleEvery: 0.2 } as const

/** A flat rectangle in the world to measure: its four corners (counter-clockwise seen from the front). */
export interface Measured {
  readonly id: string
  corners(): readonly [Vector3, Vector3, Vector3, Vector3]
}

/**
 * A part of the screen something covers (a HUD panel, a menu), as fractions of the canvas from its
 * top-left corner, the way the DOM measures it: x0 left, x1 right, y0 top, y1 bottom.
 */
export interface ScreenRect {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}

/**
 * Something solid that can stand between the eye and a surface, as a ball in world space: a tree's
 * crown, a stretch of trunk, a passer-by. Balls are coarse on purpose; a few hundred are cheap to test.
 */
export interface Blocker {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly r: number
}

export interface Viewed {
  readonly id: string
  /** Fraction of the screen the visible part covers, 0 to 1. */
  readonly screenShare: number
  /** Fraction of the surface on screen, 0 to 1. */
  readonly visibleShare: number
  readonly angle: number
}

/**
 * Measures surfaces against the IAB thresholds on the CPU, at 5 Hz, with no extra rendering: project the
 * corners, clip to the screen, take away what the UI covers (`occluders`, read at each sample), compare
 * areas, then take away the share of the surface that scenery hides (`blockers`, read at each sample):
 * a 5 by 3 grid of points over the part on screen, each tested along its line to the eye. Occluders are
 * assumed not to overlap each other (an overlap is taken away twice, so the measure errs low, never
 * high). `onViewable` fires once per surface per creative, when it first stays viewable for a full second.
 * `onSample` gets every surface's measure at every sample, viewable or not: for an ad network's SDK
 * that counts its own impressions from what the game reports.
 */
export class Viewability {
  private readonly streak = new Map<string, number>()
  private readonly counted = new Set<string>()
  private last = -Infinity
  private readonly ndc = [new Vector3(), new Vector3(), new Vector3(), new Vector3()]
  private readonly toCamera = new Vector3()
  private readonly normal = new Vector3()
  private readonly e1 = new Vector3()
  private readonly e2 = new Vector3()
  private readonly eye = new Vector3()
  private readonly p = new Vector3()
  private readonly q = new Vector3()

  constructor(
    private readonly surfaces: readonly Measured[],
    private readonly onViewable: (v: Viewed) => void,
    private readonly occluders: () => readonly ScreenRect[] = () => [],
    private readonly blockers: () => readonly Blocker[] = () => [],
    private readonly onSample: (v: Viewed) => void = () => {},
  ) {}

  /** Forget what was counted for a surface: call when its creative changes. */
  reset(id: string): void {
    this.counted.delete(id)
    this.streak.delete(id)
  }

  update(camera: Camera, now: number, aspect: number): void {
    // A hair of slack, so a sampler stepping exactly every 200 ms isn't skipped by rounding.
    if (now - this.last < IAB.sampleEvery - 1e-6) return
    // The first sample starts a streak; time is only credited between samples, at most two samples' worth.
    const dt = Number.isFinite(this.last) ? Math.min(IAB.sampleEvery * 2, now - this.last) : 0
    this.last = now
    const covered = this.occluders()
    const blocked = this.blockers()
    for (const s of this.surfaces) {
      const v = this.measure(s, camera, aspect, covered, blocked)
      this.onSample(v)
      const ok = v.visibleShare >= IAB.visibleShare && v.screenShare >= IAB.screenShare && v.angle <= IAB.maxAngle
      // Time counts only between two viewable samples in a row; a surface with no entry wasn't viewable last time.
      const prev = this.streak.get(s.id)
      if (!ok) {
        this.streak.delete(s.id)
        continue
      }
      const streak = prev === undefined ? 0 : prev + dt
      this.streak.set(s.id, streak)
      if (streak >= IAB.seconds && !this.counted.has(s.id)) {
        this.counted.add(s.id)
        this.onViewable(v)
      }
    }
  }

  measure(s: Measured, camera: Camera, aspect: number, covered: readonly ScreenRect[] = [], blocked: readonly Blocker[] = []): Viewed {
    const c = s.corners()
    this.normal.crossVectors(this.e1.subVectors(c[1], c[0]), this.e2.subVectors(c[3], c[0])).normalize()
    const center = this.e1.copy(c[0]).add(c[2]).multiplyScalar(0.5)
    // Orthographic cameras look along a direction, perspective ones from a point.
    if ('isOrthographicCamera' in camera) camera.getWorldDirection(this.toCamera).negate()
    else this.toCamera.copy(camera.position).sub(center).normalize()
    const angle = Math.acos(Math.min(1, Math.max(-1, this.normal.dot(this.toCamera))))
    if (angle >= Math.PI / 2) return { id: s.id, screenShare: 0, visibleShare: 0, angle }
    const pts = c.map((p, i) => this.ndc[i]!.copy(p).project(camera))
    // A corner behind a perspective camera projects through the eye; treat the surface as off screen.
    if (pts.some((p) => p.z > 1 || p.z < -1)) return { id: s.id, screenShare: 0, visibleShare: 0, angle }
    const full = polygonArea(pts.map((p) => [p.x * aspect, p.y] as const))
    const onScreen = clipToRect(pts.map((p) => [p.x, p.y] as const), -1, 1, -1, 1)
    const area = (poly: readonly P[]) => polygonArea(poly.map(([x, y]) => [x * aspect, y] as const))
    // NDC has y up; a ScreenRect has y down from the top.
    const hidden = covered.reduce((sum, r) => sum + area(clipToRect(onScreen, r.x0 * 2 - 1, r.x1 * 2 - 1, 1 - r.y1 * 2, 1 - r.y0 * 2)), 0)
    const visible = Math.max(0, area(onScreen) - hidden) * (blocked.length ? this.unblocked(c, camera, covered, blocked) : 1)
    const screen = 4 * aspect
    return { id: s.id, screenShare: visible / screen, visibleShare: full > 0 ? visible / full : 0, angle }
  }

  /** The share of a surface's points on screen and clear of the UI that no blocker stands in front of. */
  private unblocked(c: readonly [Vector3, Vector3, Vector3, Vector3], camera: Camera, covered: readonly ScreenRect[], blocked: readonly Blocker[]): number {
    const ortho = 'isOrthographicCamera' in camera
    const camAt = camera.getWorldPosition(this.eye.clone())
    /** Where the line from a point to the eye ends: the camera, or for an orthographic one, level with it along the view. */
    const eyeOf = (p: Vector3) => (ortho ? this.eye.copy(p).addScaledVector(this.toCamera, this.e2.subVectors(camAt, p).dot(this.toCamera)) : this.eye.copy(camAt))
    // Only balls near the line from the eye to the surface can hide any of it.
    const center = this.q.copy(c[0]).add(c[2]).multiplyScalar(0.5)
    const reach = c[0].distanceTo(c[2]) / 2
    const toEye = eyeOf(center).clone()
    // A box round the line from the surface to the eye rules most balls out with a few comparisons, before
    // the exact distance (a call per ball against every surface, every sample, was the park's top allocation).
    const [x0, x1] = [Math.min(center.x, toEye.x), Math.max(center.x, toEye.x)]
    const [y0, y1] = [Math.min(center.y, toEye.y), Math.max(center.y, toEye.y)]
    const [z0, z1] = [Math.min(center.z, toEye.z), Math.max(center.z, toEye.z)]
    const near: Blocker[] = []
    for (const b of blocked) {
      const pad = b.r + reach
      if (b.x < x0 - pad || b.x > x1 + pad || b.y < y0 - pad || b.y > y1 + pad || b.z < z0 - pad || b.z > z1 + pad) continue
      if (toSegmentSq(b, center, toEye) < pad * pad) near.push(b)
    }
    if (!near.length) return 1
    let seen = 0
    let hidden = 0
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 3; j++) {
        const u = (i + 0.5) / 5
        const v = (j + 0.5) / 3
        // Across the bottom edge (corner 0 to 1) and the top (3 to 2), then up between them.
        const p = this.p.copy(c[0]).lerp(c[1], u).lerp(this.e1.copy(c[3]).lerp(c[2], u), v)
        const n = this.e1.copy(p).project(camera)
        if (Math.abs(n.x) > 1 || Math.abs(n.y) > 1) continue
        const x = (n.x + 1) / 2
        const y = (1 - n.y) / 2
        if (covered.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1)) continue
        seen++
        const eye = eyeOf(p)
        if (near.some((b) => toSegmentSq(b, p, eye) < b.r * b.r)) hidden++
      }
    }
    return seen ? 1 - hidden / seen : 1
  }
}

/**
 * Squared distance from a ball's center to the segment a to b. Plain locals, no destructured array: it runs
 * for every blocker against every board and sample point, and was the park's biggest allocation.
 */
function toSegmentSq(b: Blocker, a: Vector3, e: Vector3): number {
  const dx = e.x - a.x
  const dy = e.y - a.y
  const dz = e.z - a.z
  const length = dx * dx + dy * dy + dz * dz
  const t = length > 0 ? Math.min(1, Math.max(0, ((b.x - a.x) * dx + (b.y - a.y) * dy + (b.z - a.z) * dz) / length)) : 0
  const ox = a.x + dx * t - b.x
  const oy = a.y + dy * t - b.y
  const oz = a.z + dz * t - b.z
  return ox * ox + oy * oy + oz * oz
}

type P = readonly [number, number]

function polygonArea(pts: readonly P[]): number {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i]!
    const [x1, y1] = pts[(i + 1) % pts.length]!
    a += x0 * y1 - x1 * y0
  }
  return Math.abs(a) / 2
}

/** Sutherland-Hodgman against an axis-aligned rectangle. */
function clipToRect(poly: readonly P[], x0: number, x1: number, y0: number, y1: number): P[] {
  const edges: ((p: P) => number)[] = [(p) => x1 - p[0], (p) => p[0] - x0, (p) => y1 - p[1], (p) => p[1] - y0]
  let out = poly.slice()
  for (const inside of edges) {
    const input = out
    out = []
    input.forEach((p, i) => {
      const q = input[(i + 1) % input.length]!
      const [dp, dq] = [inside(p), inside(q)]
      if (dp >= 0) out.push(p)
      if (dp >= 0 !== dq >= 0) {
        const k = dp / (dp - dq)
        out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k])
      }
    })
    if (!out.length) break
  }
  return out
}
