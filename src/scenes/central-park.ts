import { BoxGeometry, CircleGeometry, Color, ConeGeometry, DoubleSide, Euler, Group, InstancedMesh, Matrix4, Mesh, PlaneGeometry, Quaternion, Vector2, Vector3, type BufferGeometry, type Camera, type IUniform } from 'three'
import { crowdArt, hinge, Rabbit, Rig, toon, toonLook, type Coat, type ToonLook } from '../art'
import { seedRng, type Rolls } from '../kernel'
import { prof } from '../runtime'
import { ellipseLoop, flight, Route, type PathGraph, type Point2 } from '../nav'
import {
  aim,
  AdAtlas,
  BackdropClock,
  Billboards,
  frameBack,
  brandedBoxes,
  BRANDS,
  between,
  Crowd,
  fillFrom,
  houseAds,
  Hopper,
  member,
  parkBrands,
  pedestrians,
  pick,
  screenMaterial,
  Viewability,
  walk,
  withRects,
  type AdSource,
  type Blocker,
  type Board,
  type Liveliness,
  type Measured,
  type Member,
  type ScreenRect,
  type Viewed,
  type Walker,
} from '../world'
import {
  benchGeometry,
  blobShadows,
  dappleMaterial,
  frisbeeGeometry,
  GRASS,
  greatTreeGeometry,
  lampGeometry,
  leafGeometry,
  pathsGeometry,
  placeAll,
  planeGeometry,
  toonMesh,
  TREE_BALLS,
  treeGeometry,
  WATER,
  WINDOWS,
  type Placed,
} from './props'

/**
 * A stylized Central Park around a play area at the origin: lawns and paths, a pond with ducks, trees,
 * lamps and benches, a ring of Manhattan towers in the haze, passers-by, dog walkers, a game of frisbee,
 * a plane towing a banner, billboards, and Bun the Dutch rabbit hopping about near the board.
 *
 * World scale: one unit is about a meter and a board square, so a board sits in the park like a giant
 * lawn chess set. Every moving thing is a loop or a closed-form path on the backdrop's own clock: the
 * CPU writes a few dozen instance transforms a frame, and a still backdrop costs nothing.
 */

export type ParkQuality = 'low' | 'mid' | 'high'

export interface ParkOptions {
  readonly seed?: number
  readonly quality?: ParkQuality
  /** Radius around the origin kept clear for the play area. Default 6.5. */
  readonly clearing?: number
  /** Ad sources for the billboards, kiosk and banner, tried in order. Default: house ads, then park brands. */
  readonly sources?: readonly AdSource[]
  /** Sky and fog color: match the stage's background so the world's edge melts into it. */
  readonly sky?: string
  readonly coat?: Coat
  /** Called once per screen per creative when it first meets the IAB viewability bar. */
  readonly onViewable?: (v: Viewed) => void
  /** Every screen's measure at every viewability sample (5 Hz while drawing): `cells` maps its id to a cell. */
  readonly onSample?: (v: Viewed) => void
  /**
   * Where the player's eye sits, relative to the play area (the ground is y = 0, the seat looking toward
   * -z). Every board is aimed at it, the near pair is placed in its view either side of the board, and
   * trees are kept out of its sightlines. Default: a person standing 6.2 m back on +z.
   */
  readonly seat?: { readonly x: number; readonly y: number; readonly z: number }
  /** What covers the screen right now (a HUD), read at each viewability sample. */
  readonly occluders?: () => readonly ScreenRect[]
  /**
   * World units per meter. Default 1. A game whose units aren't meters sets it (Churn's are board
   * squares of 7 cm) and the park scales itself and its fog to match; every other option stays in meters.
   */
  readonly scale?: number
  /**
   * Where the play area stands in the park, meters, and which way its seat looks (radians about y; 0
   * looks toward -z, as `LookRig` and `SeatRig` do). The park is laid out round its own center; the
   * site is put at `object`'s origin, turned so the seat looks down -z, and everything given relative
   * to the play area (`seat`, `tree`, the clearing) is placed from it. Default: the park's center,
   * looking toward -z.
   */
  readonly site?: { readonly x: number; readonly z: number; readonly facing: number }
  /**
   * A great tree beside the play area, its trunk here (meters, relative to the play area as the seat
   * sees it) and its canopy spread over the play area, from `under` meters up: what a game drops things
   * from. `shakeTree` shakes it. The canopy hangs above a seated eye, so `bough` brings one low limb
   * down to hang its leaves in the seat's view (meters, `y` above the ground), and the leaf shade falls
   * on the lawn and on anything the game lays under it (`dapple`). A shake's leaves come to rest on
   * the `table`, if there is one, and on the lawn round it.
   */
  readonly tree?: {
    readonly x: number
    readonly z: number
    readonly under?: number
    readonly bough?: { readonly x: number; readonly y: number; readonly z: number }
  }
  /**
   * A table the play area stands on, centered on it, meters: half its width `x` and depth `z` (as the
   * seat sees it), and its height. Falling leaves rest on it, and Bun hops round it rather than keeping
   * to the whole clearing, and never behind it from where the camera looks.
   */
  readonly table?: { readonly x: number; readonly z: number; readonly y: number }
}

const deg = (d: number) => (d * Math.PI) / 180
const polar = (r: number, a: number): Point2 => ({ x: Math.cos(deg(a)) * r, z: Math.sin(deg(a)) * r })
const facing = (p: Point2, to: Point2 = { x: 0, z: 0 }) => Math.atan2(to.x - p.x, to.z - p.z)

/** The plane's banner, meters, and its cell. The cell is 2:1 like every other, stretched along the banner. */
const BANNER = { width: 14, height: 3, cell: 10 } as const
/**
 * The shape each kind of ad slot is seen at, width over height: a source that can ask for a creative's
 * shape (an ad network) asks for this, and its 2:1 cell is stretched back to it on the surface.
 */
export const SLOT_ASPECT = { board: 2, banner: BANNER.width / BANNER.height } as const

const POND = { center: { x: 17, z: -17 }, radii: { x: 9, z: 6 } } as const
const insidePond = (p: Point2, pad = 0) =>
  ((p.x - POND.center.x) / (POND.radii.x + pad)) ** 2 + ((p.z - POND.center.z) / (POND.radii.z + pad)) ** 2 < 1
const FRISBEE = polar(18, 197)
const PICNIC = polar(17, 165)
const CART = polar(37.5, 62)
/** The edge boards: up high either side of the view's center column, where a game's HUD usually sits. */
const EDGE = [-68, -112]
/**
 * The near pair, as seen from the seat: this far round either side of straight ahead, this far below
 * eye level, this wide. Low boards on the lawn beyond the play area's far corners, like a pitch's
 * perimeter boards: they sit in the band between its far edge and the top of the screen, beside a HUD's
 * center column and above its side panels. Placed by angle, so they read the same from a raised stand
 * or a stool: a lower eye brings them nearer and makes them smaller. 17 degrees down keeps their tops
 * under the top of a view looking down at a board (Churn's seat: 11 degrees down at the screen's top).
 */
const NEAR = { azimuth: deg(27), depression: deg(17), span: deg(15) } as const

/** Distance from a point to a segment, on the ground. */
function toSegment(p: Point2, a: Point2, b: Point2): number {
  const [dx, dz] = [b.x - a.x, b.z - a.z]
  const k = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)))
  return Math.hypot(p.x - a.x - dx * k, p.z - a.z - dz * k)
}

/** People: shirts 0-9, pants 10-13, skin 14-18, hair 19-23. */
const PEOPLE = [
  '#e2574c', '#4c7be2', '#f2b84b', '#5fb38a', '#f6f3ea', '#9b6fd6', '#f08fb0', '#2b3047', '#6fc3c9', '#ff9152',
  '#3d4a6b', '#6b5a4a', '#cfc6b4', '#2f3340',
  '#f6d7bd', '#e4b48e', '#c48a5e', '#8d5a3b', '#5c3a26',
  '#2a211c', '#5b3a22', '#c9a26a', '#e7e0d0', '#b5462e',
]
const DOGS = ['#e8c48a', '#3b3632', '#f4efe6', '#a0663c', '#7d5a3c', '#2b2624', '#d8c3a0', '#5a4a40', '#e2574c', '#4c7be2']
const DUCKS = ['#f6f3ea', '#a87b4f', '#2f7d4f', '#f6f3ea']

const QUALITY: Record<ParkQuality, { trees: number; walkers: number; ink: boolean }> = {
  low: { trees: 45, walkers: 10, ink: false },
  mid: { trees: 80, walkers: 18, ink: true },
  high: { trees: 120, walkers: 28, ink: true },
}

/** The park's path network: a ring around the play area, a loop around everything, spokes, and gates out. */
function paths(): { graph: PathGraph; inner: number[]; outer: number[]; gates: number[] } {
  const nodes: Point2[] = []
  const edges: [number, number][] = []
  const ring = (r: number, n: number) => {
    const ids = Array.from({ length: n }, (_, i) => nodes.push(polar(r, (i / n) * 360)) - 1)
    ids.forEach((id, i) => edges.push([id, ids[(i + 1) % n]!]))
    return ids
  }
  const nearest = (ids: readonly number[], a: number) => {
    const p = polar(1, a)
    return ids.reduce((best, id) => (nodes[id]!.x * p.x + nodes[id]!.z * p.z > nodes[best]!.x * p.x + nodes[best]!.z * p.z ? id : best))
  }
  const inner = ring(11, 20)
  const outer = ring(40, 28)
  for (const a of [0, 90, 180, 270]) edges.push([nearest(inner, a), nearest(outer, a)])
  const gates = [20, 80, 140, 200, 260, 320].map((a) => {
    const id = nodes.push(polar(64, a)) - 1
    edges.push([id, nearest(outer, a)])
    return id
  })
  return { graph: { nodes, edges }, inner, outer, gates }
}

/** Distance from a point to the nearest path segment. */
function toPath(graph: PathGraph, p: Point2): number {
  let best = Infinity
  for (const [a, b] of graph.edges) {
    const u = graph.nodes[a]!
    const v = graph.nodes[b]!
    const dx = v.x - u.x
    const dz = v.z - u.z
    const k = Math.min(1, Math.max(0, ((p.x - u.x) * dx + (p.z - u.z) * dz) / (dx * dx + dz * dz)))
    best = Math.min(best, Math.hypot(p.x - u.x - dx * k, p.z - u.z - dz * k))
  }
  return best
}

interface DogWalk {
  readonly owner: Member
  readonly dog: Member
  readonly route: Route
  readonly speed: number
  readonly offset: number
}

export class CentralPark {
  readonly object = new Group()
  readonly clock = new BackdropClock()
  readonly look: ToonLook
  /** Cells 0-10 and 16-17 are inventory from the ad sources; 11-15 are set dressing (shirts, meals, the cart). */
  readonly atlas = new AdAtlas(4, 5)
  readonly viewability: Viewability
  /** Each ad screen's id (as `Viewed.id` gives it) and the atlas cell it shows. */
  readonly cells: ReadonlyMap<string, number>
  readonly graph: PathGraph

  private readonly people: Crowd
  private readonly dogs: Crowd
  private readonly ducks: Crowd
  private readonly walkers: ReturnType<typeof pedestrians>
  private readonly dogWalks: DogWalk[] = []
  private readonly duckLoops: { body: Member; route: Route; speed: number; offset: number }[] = []
  private readonly throwers: [Member, Member]
  private readonly frisbee: Mesh
  private readonly plane = new Group()
  private readonly planeLoop = ellipseLoop(0, 0, 88, 62, 64)
  private readonly banner: Mesh
  private readonly hopper: Hopper
  private readonly shadows: InstancedMesh
  private readonly leashes: Mesh[] = []
  private readonly rolls: Rolls
  private readonly sources: readonly AdSource[]
  /**
   * The park as laid out, round its own center: `object` holds it moved and turned so the site sits at
   * the origin with the seat looking down -z.
   */
  private readonly world = new Group()
  /**
   * The great tree: its rig and the crown it shakes about, the leaves a shake brings down, its shade's
   * uniforms, how high its canopy starts, whether the canopy is cut away (a camera above it), and its
   * canopy as balls. When it was last shaken is on the stage clock.
   */
  private canopy: {
    rig: Rig
    crown: [number, number, number]
    leaves: InstancedMesh
    drops: readonly Drop[]
    shade: { uSway: IUniform<Vector2>; uCenter: IUniform<Vector2>; uReach: IUniform<number>; uStrength: IUniform<number> }
    under: number
    cut: IUniform<number>
    balls: readonly Blocker[]
  } | null = null
  /** What can hide a board and never moves, as balls in the park's own meters: trees and the great tree's trunk. */
  private readonly solid: Blocker[] = []
  /** `solid` and the canopy's balls in world space, for the park's world matrix they were taken under. */
  private still: { matrix: Matrix4; solid: Blocker[]; canopy: Blocker[] } | null = null
  /** The camera last drawn with, and what covers its screen: where Bun can be seen. */
  private camera: Camera | null = null
  private readonly occluders: () => readonly ScreenRect[]
  /** The ads Bun shouldn't sit in front of: the near pair and the kiosk. */
  private readonly nearAds: readonly Measured[]
  private readonly table: ParkOptions['table'] | null
  private shakeAt = -Infinity
  private posed = false
  /** Which way the frisbee went last frame, to mark each throw. */
  private fromA = true

  constructor(o: ParkOptions = {}) {
    const q = QUALITY[o.quality ?? 'mid']
    const sky = o.sky ?? '#e9eef6'
    const clearing = o.clearing ?? 6.5
    this.occluders = o.occluders ?? (() => [])
    this.rolls = { rng: seedRng(o.seed ?? 1) }
    this.sources = o.sources ?? [houseAds(), parkBrands()]
    const k = o.scale ?? 1
    this.object.scale.setScalar(k)
    // Fog is measured in world units, so it scales with the park.
    this.look = toonLook({ fog: sky, time: this.clock.uniform, fogRange: [60 * k, 170 * k] })
    const look = this.look
    const ink = (w: number) => (q.ink ? w : 0)
    const { graph, inner, outer, gates } = paths()
    this.graph = graph
    this.object.name = 'central-park'
    this.object.add(this.world)
    const site = o.site ?? { x: 0, z: 0, facing: 0 }
    const turn = (v: Vector3) => v.applyAxisAngle(UP, site.facing)
    /** From the play area's frame (the seat looking down -z) to the park's. */
    const fromSite = (x: number, y: number, z: number) => turn(new Vector3(x, y, z)).add(new Vector3(site.x, 0, site.z))
    this.world.rotation.y = -site.facing
    this.world.position.copy(new Vector3(site.x, 0, site.z).applyAxisAngle(UP, -site.facing).negate())

    // The seat looks across the play area. The near pair stands in that view either side of the board,
    // beyond its far corners; every board turns to face the eye; no tree stands between them.
    const seat = o.seat ?? { x: 0, y: 1.6, z: 6.2 }
    const eye = fromSite(seat.x, seat.y, seat.z)
    const ahead = new Vector3(site.x - eye.x, 0, site.z - eye.z).normalize()
    // Centered a little under eye height, at the distance that puts it NEAR.depression below the eye.
    const nearY = Math.min(1.25, Math.max(0.3, eye.y * 0.4))
    // Never on the play area itself: from a low eye the angle alone would put it there, so it steps out
    // along its line until it stands clear of the clearing.
    const sideDir = ahead.clone().applyAxisAngle(UP, NEAR.azimuth)
    const offPlay = (d: number) => Math.hypot(eye.x + sideDir.x * d - site.x, eye.z + sideDir.z * d - site.z) >= clearing + 0.6
    let nearD = Math.max(1.5, (eye.y - nearY) / Math.tan(NEAR.depression))
    while (!offPlay(nearD) && nearD < 60) nearD += 0.1
    const nearW = 2 * nearD * Math.tan(NEAR.span / 2)
    // Kept at its angle below the eye however far it stepped out, but raised if need be so its lower edge stays off the grass.
    const nearHeight = Math.max(eye.y - Math.tan(NEAR.depression) * nearD, nearW / 4 + 0.05)
    // Each near board, and its own frame on the ground: along its face, and out of it toward the eye.
    const nearFrame = [-1, 1].map((side) => {
      const dir = ahead.clone().applyAxisAngle(UP, -side * NEAR.azimuth)
      const at = new Vector3(eye.x, nearHeight, eye.z).addScaledVector(dir, nearD)
      const { yaw } = aim(at, eye)
      return { at, along: { x: Math.cos(yaw), z: -Math.sin(yaw) }, out: { x: Math.sin(yaw), z: Math.cos(yaw) } }
    })
    const near = nearFrame.map((f) => f.at)
    // The play area's own spots, set out as if its seat looked down -z, then turned to the site.
    const spot = (p: Point2): Point2 => {
      const v = fromSite(p.x, 0, p.z)
      return { x: v.x, z: v.z }
    }
    const kiosk = spot(polar(9.2, 30))
    const edges = EDGE.map((a) => spot(polar(44, a)))
    const seen: Point2[] = [kiosk, ...near, ...edges]
    const fromPlay = (p: Point2) => Math.hypot(p.x - site.x, p.z - site.z)

    // Ground, paths, pond.
    this.world.add(...toonMesh(new CircleGeometry(190, 72).rotateX(-Math.PI / 2), look, '#b9d6a0', { fragment: GRASS }))
    const walk = toonMesh(pathsGeometry(graph, 2.2), look, '#efe6cf')
    walk.forEach((m) => (m.position.y = 0.015))
    this.world.add(...walk)
    const rim = toonMesh(new CircleGeometry(1, 48).rotateX(-Math.PI / 2), look, '#ddd6c6')
    const water = toonMesh(new CircleGeometry(1, 48).rotateX(-Math.PI / 2), look, '#93cbe0', {
      fragment: WATER,
      uniforms: { uPondCenter: { value: [POND.center.x, POND.center.z] }, uPondRadii: { value: [POND.radii.x, POND.radii.z] } },
    })
    rim.forEach((m) => (m.position.set(POND.center.x, 0.02, POND.center.z), m.scale.set(POND.radii.x + 0.8, 1, POND.radii.z + 0.8)))
    water.forEach((m) => (m.position.set(POND.center.x, 0.03, POND.center.z), m.scale.set(POND.radii.x, 1, POND.radii.z)))
    this.world.add(...rim, ...water)

    // Trees: scattered off the paths, out of the pond and the play area, thickening into woods at the edge.
    const trees: Placed[] = []
    for (let tries = 0; trees.length < q.trees && tries < q.trees * 40; tries++) {
      const edge = trees.length > q.trees * 0.55
      const r = edge ? between(this.rolls, 52, 92) : between(this.rolls, 15, 58)
      const p = polar(r, between(this.rolls, 0, 360))
      if (seen.some((b) => toSegment(p, eye, b) < 3.2) || fromPlay(p) < clearing + 4) continue
      if (toPath(graph, p) < 3 || insidePond(p, 3) || Math.hypot(p.x - FRISBEE.x, p.z - FRISBEE.z) < 8 || Math.hypot(p.x - PICNIC.x, p.z - PICNIC.z) < 4) continue
      if (trees.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < 3.4)) continue
      trees.push({ ...p, yaw: between(this.rolls, 0, 6.28), scale: between(this.rolls, 0.8, 1.35) })
    }
    const leaves = toon({ look, vertexColors: true, ink: ink(0.06), smoothInk: true })
    const greens = ['#8fc07c', '#a3cc87', '#7fb37a', '#b3d38f'].map((c) => new Color(c))
    this.world.add(...placeAll(treeGeometry(), [leaves.surface, leaves.ink], trees, (i) => greens[i % greens.length]!.toArray() as [number, number, number]))
    // Turned and scaled as placeAll places them.
    for (const t of trees) {
      const [s, c, n] = [t.scale ?? 1, Math.cos(t.yaw ?? 0), Math.sin(t.yaw ?? 0)]
      for (const b of TREE_BALLS) this.solid.push({ x: t.x + (b.x * c + b.z * n) * s, y: b.y * s, z: t.z + (b.z * c - b.x * n) * s, r: b.r * s })
    }

    // The great tree over the play area: its own geometry and rig, so the canopy can be shaken.
    if (o.tree) {
      const base = fromSite(o.tree.x, 0, o.tree.z)
      const over = new Vector3(site.x, 0, site.z).sub(base)
      const under = o.tree.under ?? 2.1
      const low = o.tree.bough && fromSite(o.tree.bough.x, o.tree.bough.y, o.tree.bough.z).sub(base)
      const { geometry, crown, canopy, trunk } = greatTreeGeometry([over.x, over.z], under, low && [low.x, low.y, low.z])
      const rig = new Rig(2)
      const cut = { value: 0 }
      // From a camera above the canopy (a top-down view) the canopy folds away, so the play area under it shows.
      const great = toon({
        look,
        vertexColors: true,
        rig: 2,
        uniforms: { ...rig.uniforms, uCut: cut },
        vertex: { head: 'uniform float uCut;', body: 'if (uCut > 0.5 && aPart > 0.5) p = vec3(0.0);' },
        // Thin: it stands close to the seat, where a park tree's outline would read as a slab.
        ink: ink(0.008),
        smoothInk: true,
      })
      const meshes = [new Mesh(geometry, great.surface), ...(great.ink ? [new Mesh(geometry, great.ink)] : [])]
      for (const m of meshes) {
        m.position.copy(base)
        m.frustumCulled = false
      }
      this.world.add(...meshes)
      const from = (b: Blocker): Blocker => ({ x: b.x + base.x, y: b.y, z: b.z + base.z, r: b.r })
      this.solid.push(...trunk.map(from))
      // A shake brings down a flurry of leaves over and round the play area, in front of the seat: where
      // each starts in the canopy, how long it waits, and what it comes to rest on (the table top, or the lawn).
      const table = o.table
      const drops = Array.from({ length: LEAVES }, (): Drop => {
        const [x, z] = [between(this.rolls, -0.9, 0.9), between(this.rolls, -1.1, Math.min(0.15, seat.z - 0.3))]
        const on = table && Math.abs(x) < table.x && Math.abs(z) < table.z
        const at = fromSite(x, 0, z)
        return {
          x: at.x,
          z: at.z,
          y: under + between(this.rolls, -0.15, 0.25),
          rest: on ? table.y + 0.01 : 0.03,
          delay: between(this.rolls, 0, 0.6),
          spin: between(this.rolls, 2, 5),
          sway: between(this.rolls, 0, 6.28),
        }
      })
      // Lit softly on both faces: a leaf is thin enough for the light to come through, so its underside never goes dark.
      const leafMaterial = toon({ look, fragment: { after: 'col = mix(col, base, 0.55);' } }).surface
      leafMaterial.side = DoubleSide
      const leaves = new InstancedMesh(leafGeometry(), leafMaterial, LEAVES)
      leaves.setColorAt(0, LEAF_TINTS[0]!)
      leaves.frustumCulled = false
      leaves.count = 0
      // The canopy's shade on the lawn round the play area; `dapple` lays more of it on what stands there.
      const shade = { uSway: { value: new Vector2() }, uCenter: { value: new Vector2(site.x, site.z) }, uReach: { value: 2.4 }, uStrength: { value: 1 } }
      const dapples = new Mesh(new CircleGeometry(2.4, 40).rotateX(-Math.PI / 2), dappleMaterial(look, shade))
      dapples.position.set(site.x, 0.035, site.z)
      dapples.renderOrder = 1
      this.world.add(leaves, dapples)
      this.canopy = { rig, crown, leaves, drops, shade, under, cut, balls: canopy.map(from) }
    }

    // Lamps and benches along the ring around the play area, facing in.
    const lamps = inner.filter((_, i) => i % 2 === 0).map((id) => ({ ...polar(12.6, (inner.indexOf(id) / inner.length) * 360 + 9) }))
    const lamp = toon({ look, vertexColors: true, ink: ink(0.025), smoothInk: true })
    this.world.add(...placeAll(lampGeometry(), [lamp.surface, lamp.ink], lamps))
    const benches = [30, 120, 210, 300].map((a) => ({ ...polar(13, a), yaw: facing(polar(13, a)) }))
    const bench = toon({ look, vertexColors: true, ink: ink(0.02), smoothInk: true })
    this.world.add(...placeAll(benchGeometry(), [bench.surface, bench.ink], benches))

    // The skyline: Manhattan in the haze on every side, with rooftop boards facing the park.
    const towers: Placed[] = []
    for (let a = 0; a < 360; a += between(this.rolls, 4.5, 7.5)) {
      const r = between(this.rolls, 104, 132)
      towers.push({ ...polar(r, a), yaw: -deg(a), size: [between(this.rolls, 9, 16), between(this.rolls, 14, 62), between(this.rolls, 9, 15)] })
    }
    const towerTone = ['#f3ede0', '#e9dcb7', '#d9dfe9', '#efe2d2'].map((c) => new Color(c))
    const tower = toon({ look, color: '#ffffff', fragment: WINDOWS })
    this.world.add(...placeAll(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), [tower.surface], towers, (i) => towerTone[i % towerTone.length]!.toArray() as [number, number, number]))

    // Screens: a kiosk beside the seat, the near pair, two big boards at the park's edge, rooftop boards, all one atlas.
    const kioskAim = aim(new Vector3(kiosk.x, 1.3, kiosk.z), eye)
    // The kiosk's two faces sit either side of one frame, a little apart so neither hides the other.
    const kioskFace = (out: number) => new Vector3(Math.sin(kioskAim.yaw), 0, Math.cos(kioskAim.yaw)).multiplyScalar(out).add(new Vector3(kiosk.x, 1.3, kiosk.z))
    const rooftops = [-50, -12, 28, 150, 200, 248].map((a) => {
      const i = towers.reduce((best, t, j) => (Math.abs(Math.atan2(t.z, t.x) - deg(a)) < Math.abs(Math.atan2(towers[best]!.z, towers[best]!.x) - deg(a)) ? j : best), 0)
      const t = towers[i]!
      const [w, h, d] = t.size!
      // On the roof, a little toward the park from its middle, so the rig's legs stand on the roof, not in the air past its edge.
      const inward = 1 - (Math.min(w, d) * 0.25) / Math.hypot(t.x, t.z)
      return { at: new Vector3(t.x * inward, h + 5, t.z * inward), roof: h }
    })
    const boards: Board[] = [
      { id: 'kiosk-front', cell: 0, at: kioskFace(0.1), ...kioskAim, width: 2.2, height: 1.1 },
      { id: 'kiosk-back', cell: 1, at: kioskFace(-0.1), yaw: kioskAim.yaw + Math.PI, tilt: -kioskAim.tilt, width: 2.2, height: 1.1, frame: false },
      ...near.map((at, i): Board => ({ id: `near-${i}`, cell: 16 + i, at, ...aim(at, eye), width: nearW, height: nearW / 2 })),
      ...edges.map((p, i): Board => {
        // Sized to clear the IAB bar (1.5% of the screen) from the board in look-around; 10 x 5 at 47 managed 1%.
        const at = new Vector3(p.x, 6.4, p.z)
        return { id: `edge-${i}`, cell: 2 + i, at, ...aim(at, eye), width: 14, height: 7 }
      }),
      ...rooftops.map(({ at }, i): Board => ({ id: `roof-${i}`, cell: 4 + i, at, ...aim(at, eye), width: 16, height: 8 })),
    ]
    const frame = toon({ look, color: '#2b3047' }).surface
    // The boards' frames get their own material: Billboards pushes it back in depth, which the posts don't need.
    const screens = new Billboards(look, this.atlas, boards, toon({ look, color: '#2b3047' }).surface)
    this.world.add(screens.object)
    this.cells = new Map([...boards.map((b) => [b.id, b.cell] as const), ['banner', BANNER.cell]])
    /**
     * A board's rig: two legs set against the back of its frame, from `floor` to above the board's middle
     * (hidden behind it from the front), and for a rooftop board a catwalk along its foot. The legs lean
     * with the board: a board tilted to face an eye below has its lower half further back, and upright
     * legs crossed in front of it.
     */
    const rig = (b: Board, floor: number, thick: number, catwalk = false): Placed[] => {
      const q = new Quaternion().setFromEuler(new Euler(-(b.tilt ?? 0), b.yaw, 0, 'YXZ'))
      /** The board's own frame (x along it, y up its face, z out of it) to the park's. */
      const local = (x: number, y: number, z: number) => new Vector3(x, y, z).applyQuaternion(q).add(b.at)
      const back = -(frameBack(b) + thick / 2)
      const top = b.height * 0.3
      const legs = [-1, 1].map((s): Placed => {
        const x = s * b.width * 0.3
        // How far down the board's face the leg runs before it meets the floor.
        const [p0, p1] = [local(x, 0, back), local(x, 1, back)]
        const reach = (floor - p0.y) / (p1.y - p0.y)
        const base = local(x, reach, back)
        return { x: base.x, z: base.z, y: base.y, yaw: b.yaw, tilt: b.tilt ?? 0, size: [thick, top - reach, thick] }
      })
      const foot = local(0, -b.height / 2 - 0.2, 0.1)
      const walk: Placed[] = catwalk ? [{ x: foot.x, z: foot.z, y: foot.y, yaw: b.yaw, size: [b.width * 0.92, 0.18, 0.7] }] : []
      return [...legs, ...walk]
    }
    const byId = (prefix: string) => boards.filter((b) => b.id.startsWith(prefix))
    const posts: Placed[] = [
      { ...kiosk, size: [0.18, 0.75, 0.18] },
      ...byId('near-').flatMap((b) => rig(b, 0, Math.min(0.16, b.width * 0.04))),
      ...byId('edge-').flatMap((b) => rig(b, 0, 0.45)),
      ...byId('roof-').flatMap((b, i) => rig(b, rooftops[i]!.roof, 0.35, true)),
    ]
    this.world.add(...placeAll(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), [frame], posts))

    // Picnic: a blanket with Bun Box meals; a hot dog cart with its own brand.
    const blanket = toonMesh(new PlaneGeometry(2.6, 2).rotateX(-Math.PI / 2), look, '#ffffff', {
      fragment: { body: 'base = mix(vec3(0.95, 0.36, 0.32), vec3(0.98, 0.96, 0.92), step(0.5, fract(floor(vObj.x * 3.0) * 0.5 + floor(vObj.z * 3.0) * 0.5)));' },
    })
    blanket.forEach((m) => (m.position.set(PICNIC.x, 0.04, PICNIC.z), (m.rotation.y = 0.3)))
    this.world.add(...blanket)
    const meal = (dx: number, dz: number, yaw: number) => ({ at: new Vector3(PICNIC.x + dx, 0.2, PICNIC.z + dz), yaw, size: new Vector3(0.34, 0.3, 0.26), cell: 14 })
    this.world.add(
      brandedBoxes(look, this.atlas, [
        meal(-0.5, 0.2, 0.4), meal(0.3, -0.3, -0.5), meal(0.6, 0.45, 1.2),
        { at: new Vector3(CART.x, 0.85, CART.z), yaw: facing(CART), size: new Vector3(1.8, 1.2, 1), cell: 15 },
      ]),
    )
    const umbrella = toonMesh(new ConeGeometry(1.3, 0.6, 12).translate(0, 2.6, 0), look, '#ffffff', {
      fragment: { body: 'base = mix(vec3(1.0, 0.84, 0.36), vec3(0.98, 0.96, 0.92), step(0.5, fract(atan(vObj.z, vObj.x) * 0.955)));' },
      ink: ink(0.03),
    })
    umbrella.forEach((m) => m.position.set(CART.x, 0, CART.z))
    this.world.add(...umbrella, ...toonMesh(new BoxGeometry(0.06, 2.4, 0.06).translate(0, 1.2, 0), look, '#2b3047').map((m) => (m.position.set(CART.x, 0, CART.z), m)))

    // Folk.
    this.people = new Crowd(crowdArt('person', look, { palette: PEOPLE, ads: this.atlas.texture, grid: this.atlas.grid, ink: ink(0.012) }), q.walkers + 12)
    this.dogs = new Crowd(crowdArt('dog', look, { palette: DOGS, ink: ink(0.012) }), 4)
    this.ducks = new Crowd(crowdArt('duck', look, { palette: DUCKS, ink: ink(0.01) }), 8)
    this.world.add(this.people.object, this.dogs.object, this.ducks.object)
    const looks = (): Member['look'] => [between(this.rolls, 0, 9.99) | 0, 10 + (between(this.rolls, 0, 3.99) | 0), 14 + (between(this.rolls, 0, 4.99) | 0), 19 + (between(this.rolls, 0, 4.99) | 0)]
    this.walkers = pedestrians({
      crowd: this.people,
      graph,
      gates,
      looks,
      ads: { cells: [11, 12, 13], share: 0.35 },
      capacity: q.walkers,
      every: 2.2,
      rolls: this.rolls,
    })

    // Dog walkers loop the ring and the outer path, leash in hand.
    const loop = (ids: readonly number[], out: number) => new Route(ids.map((id) => ({ x: graph.nodes[id]!.x * out, z: graph.nodes[id]!.z * out })), true)
    const leash = toon({ look, color: '#2b3047' }).surface
    for (const [route, speed, offset] of [[loop(inner, 1.05), 1.15, 0], [loop(outer, 1.02), 1.3, 40], [loop(outer, 0.985), -1.2, 150]] as const) {
      const owner = this.people.add(member(looks(), { stride: 0.5, armR: 0.55 }))
      const dog = this.dogs.add(member([pick(this.rolls, [0, 1, 2, 3]), 4 + pick(this.rolls, [0, 1, 2, 3]), pick(this.rolls, [8, 9]), 0], { stride: 0.55 }))
      this.dogWalks.push({ owner, dog, route, speed, offset })
      const line = new Mesh(new BoxGeometry(0.025, 0.025, 1).translate(0, 0, 0.5), leash)
      line.frustumCulled = false
      this.leashes.push(line)
      this.world.add(line)
    }

    // A game of frisbee, and two friends at the picnic.
    const a = this.people.add(member(looks(), { x: FRISBEE.x - 4.5, z: FRISBEE.z, heading: Math.PI / 2 }))
    const b = this.people.add(member(looks(), { x: FRISBEE.x + 4.5, z: FRISBEE.z, heading: -Math.PI / 2 }))
    this.throwers = [a, b]
    this.frisbee = toonMesh(frisbeeGeometry(), look, '#ff7a5c')[0]!
    this.frisbee.frustumCulled = false
    this.world.add(this.frisbee)
    for (const s of [-1, 1]) this.people.add(member(looks(), { x: PICNIC.x + s * 1.6, z: PICNIC.z + 0.6 * s, heading: facing({ x: PICNIC.x + s * 1.6, z: PICNIC.z + 0.6 * s }, PICNIC) }))

    // Ducks paddling their own small loops on the pond.
    for (let i = 0; i < 6; i++) {
      const k = between(this.rolls, 0.3, 0.75)
      const route = ellipseLoop(POND.center.x + between(this.rolls, -1.5, 1.5), POND.center.z + between(this.rolls, -1, 1), POND.radii.x * k, POND.radii.z * k, 24)
      const body = this.ducks.add(member([i % 3 === 0 ? 0 : 1, i % 3 === 0 ? 3 : 2, 0, 0], { y: 0.03, phase: i * 1.7 }))
      this.duckLoops.push({ body, route, speed: between(this.rolls, 0.25, 0.45) * (i % 2 ? -1 : 1), offset: between(this.rolls, 0, 40) })
    }

    // The plane and its banner, flying a lap high above the park.
    const plane = toon({ look, vertexColors: true, ink: ink(0.05), smoothInk: true })
    const planeGeo = planeGeometry()
    this.plane.add(new Mesh(planeGeo, plane.surface), ...(plane.ink ? [new Mesh(planeGeo, plane.ink)] : []))
    const bannerGeo = new PlaneGeometry(BANNER.width, BANNER.height, 28, 1)
    withRects(bannerGeo, 1)
    this.banner = new Mesh(bannerGeo, screenMaterial(look, this.atlas.texture, { wave: 1 }))
    this.banner.rotation.y = -Math.PI / 2
    this.banner.position.set(0, -0.4, -2.4 - 3 - 7)
    this.plane.add(this.banner, ...toonMesh(new BoxGeometry(0.04, 0.04, 3).translate(0, 0, -3.9), look, '#2b3047'))
    this.plane.traverse((m) => (m.frustumCulled = false))
    this.world.add(this.plane)
    this.setBannerCell(BANNER.cell)

    // Bun: on the lawn round the play area (round its table, if it has one), off the paths, clear of the
    // near boards' feet and the great tree's trunk, and wherever it can, in sight of whoever is looking.
    const rabbit = new Rabbit(look, { coat: o.coat ?? 'blue', ink: q.ink ? 0.014 : 0 })
    const table = o.table
    const trunk = o.tree && fromSite(o.tree.x, 0, o.tree.z)
    const offPlayArea = (p: Point2) => {
      if (!table) return fromPlay(p) > clearing + 0.6
      const v = new Vector3(p.x - site.x, 0, p.z - site.z).applyAxisAngle(UP, -site.facing)
      return Math.abs(v.x) > table.x + 0.35 || Math.abs(v.z) > table.z + 0.35
    }
    const lawn = (p: Point2) => {
      const half = nearW / 2
      const clear = nearFrame.every(({ at, along }) => toSegment(p, { x: at.x - along.x * half, z: at.z - along.z * half }, { x: at.x + along.x * half, z: at.z + along.z * half }) > 0.35)
      const tree = !trunk || Math.hypot(p.x - trunk.x, p.z - trunk.z) > 0.7
      return offPlayArea(p) && fromPlay(p) < 10.1 && toPath(graph, p) > 1.2 && !insidePond(p, 1) && Math.hypot(p.x - kiosk.x, p.z - kiosk.z) > 1.6 && clear && tree
    }
    // It starts on the lawn ahead of the seat, so it's in view from the first frame.
    let start: Point2 | null = null
    for (let i = 0; i < 300 && !start; i++) {
      const dir = ahead.clone().applyAxisAngle(UP, between(this.rolls, -0.5, 0.5))
      const d = between(this.rolls, 1.2, 3.5)
      const p = { x: eye.x + dir.x * d, z: eye.z + dir.z * d }
      if (lawn(p)) start = p
    }
    this.nearAds = screens.measured.filter((m) => m.id.startsWith('near-') || m.id.startsWith('kiosk-'))
    this.table = table ?? null
    const home = start ?? spot(polar(clearing + 1.6, -90))
    this.hopper = new Hopper(rabbit, home, { allowed: lawn, seen: (p) => this.seen(p), home, rolls: this.rolls, scale: BUN })
    this.world.add(rabbit.object)

    this.shadows = blobShadows(this.people.capacity + 8, look)
    this.world.add(this.shadows)

    const bannerCorners = [new Vector3(-7, -1.5, 0), new Vector3(7, -1.5, 0), new Vector3(7, 1.5, 0), new Vector3(-7, 1.5, 0)]
    const bannerWorld = bannerCorners.map(() => new Vector3()) as [Vector3, Vector3, Vector3, Vector3]
    this.viewability = new Viewability(
      [...screens.measured, { id: 'banner', corners: () => (bannerWorld.forEach((w, i) => w.copy(bannerCorners[i]!).applyMatrix4(this.banner.matrixWorld)), bannerWorld) }],
      o.onViewable ?? (() => {}),
      o.occluders,
      () => this.blockers(),
      o.onSample,
    )
  }

  /** Paint every screen's cell from the ad sources, and the set dressing (shirts, meals, the cart) from park brands. */
  async fill(): Promise<void> {
    // All at once, each painted as it arrives: a network that is slow to say "no ad" holds up only its own screen.
    const cells = [...Array.from({ length: 11 }, (_, i) => i), 16, 17]
    await Promise.all(cells.map(async (cell) => this.atlas.put(cell, await fillFrom(this.sources, cell === BANNER.cell ? 'banner' : 'board', cell))))
    BRANDS.forEach((b, i) => i < 3 && this.atlas.put(11 + i, { ...b, label: null }))
    this.atlas.put(14, BRANDS.find((b) => b.id === 'brand:bun-box')!)
    this.atlas.put(15, BRANDS.find((b) => b.id === 'brand:quackers')!)
    for (const id of ['banner', 'kiosk-front', 'kiosk-back']) this.viewability.reset(id)
  }

  /** Free every geometry, material and the ad atlas's texture. Detach `object` from its scene first. */
  dispose(): void {
    const seen = new Set<{ dispose(): void }>()
    this.object.traverse((o) => {
      if (!(o instanceof Mesh)) return
      seen.add(o.geometry)
      for (const m of [o.material].flat()) seen.add(m)
    })
    for (const d of seen) d.dispose()
    this.atlas.texture.dispose()
  }

  /**
   * Shake the great tree from `at` on the stage clock: its canopy sways and settles over about two
   * seconds, and the leaves it knocks loose flutter down. Returns when the last of them is gone, for a
   * render-on-demand loop to keep drawing until then.
   */
  shakeTree(at: number): number {
    this.shakeAt = at
    prof.mark('park.shake')
    return at + Math.max(0, ...(this.canopy?.drops ?? []).map((d) => d.delay + landing(d) + LEAF_REST))
  }

  /**
   * The great tree's leaf shade over something that stands under it (a table top), as a mesh of the
   * given geometry, in world units; it lines up with the shade on the lawn and sways with the canopy.
   * Null without a tree. The caller adds it to its scene and disposes of it.
   */
  dapple(geometry: BufferGeometry): Mesh | null {
    if (!this.canopy) return null
    const mesh = new Mesh(geometry, dappleMaterial(this.look, this.canopy.shade))
    mesh.renderOrder = 1
    return mesh
  }

  /**
   * Living, or still. Going still, what's in motion finishes first (a throw reaches a hand, a run of hops
   * lands) and then the park holds: returns how many seconds that takes, so a render-on-demand host keeps
   * drawing until then. It used to freeze the frisbee in the air and Bun mid-hop.
   */
  setLiveliness(l: Liveliness): number {
    const was = this.clock.liveliness
    this.clock.liveliness = l
    this.hopper.sit(l === 'still')
    if (l !== 'still' || was === 'still') return 0
    const t = this.clock.now
    const inFlight = (((t % CATCH.cycle) + CATCH.cycle) % CATCH.cycle) % (CATCH.cycle / 2)
    const settle = Math.max(inFlight < CATCH.flight ? CATCH.flight - inFlight : 0, this.hopper.restsIn(t))
    this.clock.settle(settle)
    return settle
  }

  /** Step the backdrop. `stageNow` is the stage clock; `camera` is whichever one is rendering. */
  update(stageNow: number, camera: Camera, aspect: number): void {
    this.camera = camera
    this.world.updateWorldMatrix(true, false)
    this.look.uLocal.value.copy(this.world.matrixWorld).invert()
    if (this.canopy) {
      const cut = camera.getWorldPosition(W).applyMatrix4(this.look.uLocal.value).y > this.canopy.under
      this.canopy.cut.value = cut ? 1 : 0
      // A view from above is for reading the play area, so the shade under the folded-away canopy goes faint.
      this.canopy.shade.uStrength.value = cut ? 0.45 : 1
    }
    prof.begin('park.canopy')
    this.poseCanopy(stageNow)
    prof.end('park.canopy')
    const t = this.clock.advance(stageNow)
    if (this.clock.liveliness === 'living' || !this.posed || this.clock.settling) {
      this.pose(t)
      this.posed = true
    }
    prof.begin('park.viewability')
    this.viewability.update(camera, stageNow, aspect)
    prof.end('park.viewability')
  }

  /**
   * A shake: a jolt, then a sway that dies away, and the leaves it brings down fluttering to the table.
   * Closed form from the shake's start, on the stage clock, so a still park shakes too.
   */
  private poseCanopy(now: number): void {
    if (!this.canopy) return
    const { rig, crown, leaves, drops, shade } = this.canopy
    const u = now - this.shakeAt
    const [tipX, tipZ] = canopySway(u)
    hinge(rig.pose(1), crown, tipX, 0, tipZ)
    // The leaves are a meter or so above the crown, so the shade slides that far times the tip.
    shade.uSway.value.set(-tipZ * 1.3, tipX * 1.3)
    let n = 0
    for (let i = 0; i < drops.length; i++) {
      const d = drops[i]!
      const t = u - d.delay
      const down = landing(d)
      if (t < 0 || t > down + LEAF_REST) continue
      // Falling until it lands, then lying where it came down, settling flat as it touches, and
      // shrinking away at the end of its rest.
      const f = Math.min(t, down)
      const tilt = Math.min(1, (down - f) / 0.25)
      const size = Math.min(1, (down + LEAF_REST - t) / 0.4)
      const swing = Math.sin(f * 2.6 + d.sway) * 0.16
      M.makeRotationFromEuler(E.set(f * d.spin * tilt, d.sway + f, Math.sin(f * 3.1 + d.sway) * 0.9 * tilt))
        .scale(S.setScalar(size))
        .setPosition(d.x + swing, Math.max(d.rest, fallen(d, f)), d.z + Math.cos(f * 2.1 + d.sway) * 0.1)
      leaves.setColorAt(n, LEAF_TINTS[i % LEAF_TINTS.length]!)
      leaves.setMatrixAt(n++, M)
    }
    if (n !== leaves.count || n) {
      leaves.count = n
      leaves.instanceMatrix.needsUpdate = true
      leaves.instanceColor!.needsUpdate = true
    }
  }

  /**
   * Whether Bun at `p` (park meters) shows to the camera last drawn with: its feet and its ears on
   * screen, clear of what covers the screen and of the ads near the seat, not behind the table, and
   * not so near the camera that it fills the view.
   */
  private seen(p: Point2): boolean {
    const camera = this.camera
    if (!camera) return true
    const covered = this.occluders()
    const ads = this.nearAds.map((m) => {
      const ndc = m.corners().map((c) => c.clone().project(camera))
      return { x0: Math.min(...ndc.map((n) => n.x)), x1: Math.max(...ndc.map((n) => n.x)), y0: Math.min(...ndc.map((n) => n.y)), y1: Math.max(...ndc.map((n) => n.y)) }
    })
    // The table stands in the play area's frame: `object`'s own space.
    const eye = this.object.worldToLocal(camera.getWorldPosition(new Vector3()))
    for (const y of [0.03, BUN * 0.95]) {
      const world = this.world.localToWorld(new Vector3(p.x, y, p.z))
      const local = this.object.worldToLocal(world.clone())
      // Not right under the camera's nose, where it would fill the view.
      if (Math.hypot(local.x - eye.x, local.z - eye.z) < BUN_NEAREST) return false
      if (this.table && throughBox(eye, local, this.table)) return false
      const n = world.project(camera)
      if (Math.abs(n.x) > 0.9 || Math.abs(n.y) > 0.9 || n.z > 1) return false
      const [sx, sy] = [(n.x + 1) / 2, (1 - n.y) / 2]
      if (covered.some((r) => sx >= r.x0 && sx <= r.x1 && sy >= r.y0 && sy <= r.y1)) return false
      if (ads.some((a) => n.x >= a.x0 && n.x <= a.x1 && n.y >= a.y0 && n.y <= a.y1)) return false
    }
    return true
  }

  /** Everything solid that could hide a board, as world-space balls right now: trees, the great tree, passers-by. */
  private blockers(): Blocker[] {
    const m = this.world.matrixWorld
    const k = m.getMaxScaleOnAxis()
    const toWorld = (b: Blocker): Blocker => {
      W.set(b.x, b.y, b.z).applyMatrix4(m)
      return { x: W.x, y: W.y, z: W.z, r: b.r * k }
    }
    // Trees and the great tree stand still: in world space once, again only if the park itself moves.
    if (!this.still || !this.still.matrix.equals(m)) {
      this.still = { matrix: m.clone(), solid: this.solid.map(toWorld), canopy: (this.canopy?.balls ?? []).map(toWorld) }
    }
    const canopy = this.canopy && !this.canopy.cut.value ? this.still.canopy : []
    const moving: Blocker[] = this.people.members.flatMap((p) => [toWorld({ x: p.x, y: 0.55, z: p.z, r: 0.3 }), toWorld({ x: p.x, y: 1.3, z: p.z, r: 0.28 })])
    const bun = this.hopper.rabbit.object.position
    moving.push(toWorld({ x: bun.x, y: BUN * 0.45, z: bun.z, r: BUN * 0.4 }))
    return [...this.still.solid, ...canopy, ...moving]
  }

  private setBannerCell(cell: number): void {
    const rects = this.banner.geometry.getAttribute('aRect')
    // A plain mesh reads the first instance's value of an instanced attribute; write it once.
    ;(rects as unknown as { setXYZW: (i: number, ...v: number[]) => void }).setXYZW(0, ...this.atlas.rect(cell))
    rects.needsUpdate = true
  }

  private pose(t: number): void {
    prof.begin('park.walkers')
    this.walkers.update(t)
    for (const w of this.walkers.live as Walker[]) walk(w, t)
    prof.end('park.walkers')

    // Everything posed here every frame reuses scratch points and vectors: the park allocated megabytes a second.
    for (let i = 0; i < this.dogWalks.length; i++) {
      const d = this.dogWalks[i]!
      const s = d.offset + t * d.speed
      const p = d.route.at(s, AT)
      const heading = p.heading + (d.speed < 0 ? Math.PI : 0)
      const owner = d.owner
      owner.x = p.x
      owner.z = p.z
      owner.heading = heading
      owner.phase = (Math.abs(s) / 1.25) * Math.PI * 2
      const ahead = d.route.at(s + Math.sign(d.speed) * 1.7, AHEAD)
      const side = 0.75 * Math.sign(d.speed)
      // Facing along its own stretch of the path, a step ahead of its owner's: round a corner it leads, not crabs.
      const dog = d.dog
      dog.x = ahead.x + Math.cos(heading) * side
      dog.z = ahead.z - Math.sin(heading) * side
      dog.heading = ahead.heading + (d.speed < 0 ? Math.PI : 0)
      dog.phase = (Math.abs(s) / 0.7) * Math.PI * 2
      const hand = HAND.set(-0.3, 0.98, 0.42).applyAxisAngle(UP, heading)
      hand.x += p.x
      hand.z += p.z
      const collar = COLLAR.set(0, 0.56, 0.28).applyAxisAngle(UP, heading)
      collar.x += dog.x
      collar.z += dog.z
      const line = this.leashes[i]!
      line.position.copy(hand)
      // lookAt takes a world point; the park may be moved and scaled.
      line.lookAt(this.world.localToWorld(W.copy(collar)))
      line.scale.set(1, 1, hand.distanceTo(collar))
    }

    // Arms rise to throw and to catch.
    const [a, b] = this.throwers
    const pos = catchAt(t, a, b)
    const { fromA, k } = pos
    if (fromA !== this.fromA) prof.mark('park.throw')
    this.fromA = fromA
    const thrower = fromA ? a : b
    const catcher = fromA ? b : a
    this.frisbee.position.set(pos.x, pos.y, pos.z)
    this.frisbee.rotation.set(0.15, t * 18, 0.1)
    const bump = (x: number, at: number, w: number) => Math.max(0, 1 - Math.abs(x - at) / w)
    thrower.armR = 1.3 * bump(k, 0.02, 0.12)
    catcher.armR = 1.2 * bump(k, 0.97, 0.18)

    for (const d of this.duckLoops) {
      const p = d.route.at(d.offset + t * d.speed, AT)
      d.body.x = p.x
      d.body.z = p.z
      d.body.heading = p.heading + (d.speed < 0 ? Math.PI : 0)
    }

    // A light plane's pace, 22 m/s (a lap in about 20 s): at 9 it seemed to hang in the sky.
    const lap = this.planeLoop.at(t * 22, AT)
    this.plane.position.set(lap.x, 30, lap.z)
    this.plane.rotation.set(0, lap.heading, 0)
    // The lap turns right (the park's center is off the right wing), so the right wing dips: a roll
    // about the nose that lifts local +x, the left wing. It used to dip the outside wing.
    this.plane.rotateZ(0.3)

    prof.begin('park.hopper')
    this.hopper.update(t)
    prof.end('park.hopper')

    prof.begin('park.sync')
    this.people.sync()
    this.dogs.sync()
    this.ducks.sync()
    this.syncShadows()
    prof.end('park.sync')
  }

  private syncShadows(): void {
    let n = 0
    const people = this.people.members
    const dogs = this.dogs.members
    for (let i = 0; i < people.length; i++) n = this.shadowAt(n, people[i]!.x, people[i]!.z, 0.85 * people[i]!.scale)
    for (let i = 0; i < dogs.length; i++) n = this.shadowAt(n, dogs[i]!.x, dogs[i]!.z, 0.75 * dogs[i]!.scale)
    const r = this.hopper.position
    const lifted = this.hopper.rabbit.object.position
    n = this.shadowAt(n, lifted.x || r.x, lifted.z || r.z, (0.65 - Math.min(0.25, lifted.y)) * BUN)
    this.shadows.count = n
    this.shadows.instanceMatrix.needsUpdate = true
  }

  /** Lay shadow `n` at (x, z), `s` across; returns the next slot. */
  private shadowAt(n: number, x: number, z: number, s: number): number {
    M.makeScale(s, 1, s).setPosition(x, 0.017, z)
    this.shadows.setMatrixAt(n, M)
    return n + 1
  }
}

/** A game of catch: seconds per round trip, and per throw. */
const CATCH = { cycle: 2.6, flight: 1.1 } as const

/**
 * The game of catch, closed-form: A throws over 1.1 s, B holds it a beat, throws back, every 2.6 s.
 * Where the frisbee is at `t`, whether A threw it, and how far along the throw it is (0 to 1). It is
 * caught and thrown at one height, so the throw back leaves from where the catch held it.
 */
export function catchAt(t: number, a: Point2, b: Point2): { x: number; y: number; z: number; fromA: boolean; k: number } {
  const { cycle, flight: seconds } = CATCH
  const u = ((t % cycle) + cycle) % cycle
  const fromA = u < cycle / 2
  const k = Math.min(1, (fromA ? u : u - cycle / 2) / seconds)
  const [thrower, catcher] = fromA ? [a, b] : [b, a]
  const hand = 1.15
  const pos = flight({ x: thrower.x, y: hand, z: thrower.z + 0.3 }, { x: catcher.x, y: hand, z: catcher.z + 0.3 }, 1.6, fromA ? 1.4 : -1.4, k)
  return { ...pos, fromA, k }
}

/**
 * How far the great tree's crown tips (about x, about z, radians) `u` seconds after a shake: a jolt that
 * rings down over 2.4 s, and still at any other time. Never shaken, `u` is infinite, and the sway must
 * be zero there rather than 0 * sin(infinity): that NaN once emptied the crown's pose, and the canopy,
 * its boughs and the upper trunk vanished, leaving a stump.
 */
export function canopySway(u: number): [number, number] {
  if (!(u >= 0 && u < 2.4)) return [0, 0]
  const k = Math.exp(-2.2 * u)
  return [0.07 * k * Math.sin(u * 17), 0.09 * k * Math.sin(u * 13 + 1.1)]
}

/** Bun's size: a big storybook rabbit, 45 cm sitting (the rabbit is built 1 m sitting). */
const BUN = 0.45
/** The nearest Bun comes to whoever is looking, meters. */
const BUN_NEAREST = 1.1

/** Whether the segment from `a` to `b` passes through a box centered on the origin, standing on the ground: `x` and `z` half across, `y` tall. */
function throughBox(a: Vector3, b: Vector3, box: { readonly x: number; readonly z: number; readonly y: number }): boolean {
  let [t0, t1] = [0, 1]
  for (const [p, q, lo, hi] of [[a.x, b.x, -box.x, box.x], [a.y, b.y, 0, box.y], [a.z, b.z, -box.z, box.z]] as const) {
    const d = q - p
    if (Math.abs(d) < 1e-9) {
      if (p < lo || p > hi) return false
      continue
    }
    const [u, v] = [(lo - p) / d, (hi - p) / d]
    t0 = Math.max(t0, Math.min(u, v))
    t1 = Math.min(t1, Math.max(u, v))
    if (t0 > t1) return false
  }
  return true
}

/** One leaf a shake brings down: where it starts, how long it waits, how it tumbles. */
interface Drop {
  readonly x: number
  readonly y: number
  readonly z: number
  /** The height it comes to rest at: a table top, or the lawn. */
  readonly rest: number
  readonly delay: number
  readonly spin: number
  readonly sway: number
}
const LEAVES = 24
/**
 * How far a shaken leaf has fallen, meters, `t` seconds after it lets go: knocked out of the canopy at
 * 2.2 m/s, slowing smoothly to a flutter at a leaf's pace (0.3 m/s), so it's a meter down in the first
 * 0.6 s, at about a seated eye's height, and then drifts through the view long enough to watch. Its
 * speed eases from one to the other; it used to brake from 1.7 to 0.3 m/s in a single frame.
 */
export const LEAF_FALL = { start: 2.2, drift: 0.3, ease: 0.85 } as const
export function leafFall(t: number): number {
  const { start, drift, ease } = LEAF_FALL
  return drift * t + (start - drift) * ease * (1 - Math.exp(-t / ease))
}
const fallen = (d: Drop, t: number) => d.y - leafFall(t)
/** When a leaf lands, seconds after it lets go: where it has fallen to its rest, by Newton's method from the drift's estimate. */
const landing = (d: Drop) => {
  const { start, drift, ease } = LEAF_FALL
  const height = Math.max(0, d.y - d.rest)
  let t = 0.6 + Math.max(0, height - 1) / drift
  for (let i = 0; i < 6; i++) t -= (leafFall(t) - height) / (drift + (start - drift) * Math.exp(-t / ease))
  return Math.max(0, t)
}
/** How long a landed leaf lies there before it's gone. */
const LEAF_REST = 1.2
/** Mostly the canopy's greens, with a turned one here and there. */
const LEAF_TINTS = ['#8fc07c', '#a3cc87', '#b3d38f', '#7fb37a', '#9cc77f', '#d6c77a'].map((c) => new Color(c))

const UP = new Vector3(0, 1, 0)
const AT = { x: 0, z: 0, heading: 0 }
const AHEAD = { x: 0, z: 0, heading: 0 }
const HAND = new Vector3()
const COLLAR = new Vector3()
const E = new Euler()
const M = new Matrix4()
const S = new Vector3()
const W = new Vector3()
