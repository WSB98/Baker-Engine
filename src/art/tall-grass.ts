import { BufferGeometry, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Vector4, type IUniform, type Material } from 'three'
import { mod, stream } from '../math'
import { gustOf } from './gust'
import type { Hook } from './toon'
import { GUST_GLSL } from './wind'

/**
 * Tall grass and reeds: stalks waist to head high in windows of tiles round the camera, bent along
 * their length by the travelling gusts (`wind.ts`) so a gust is seen to roll across a field of them
 * as each stalk is pushed over in turn and springs back. One draw call whatever the view, or two when
 * far windows draw a simpler clump (`TallRing.simple`), each of only the clumps that grow (none
 * where nothing does).
 *
 * - The tiles and windows are `GroundCover`'s method: a tile's stalks come from the seed and the tile
 *   alone, written once when it comes into view; each window keeps its tiles in slots by position
 *   modulo its size. What grows where is the game's (`TallSite`).
 * - A clump is a few blades fanned from one root, each a ribbon of `segments` pieces tapering to a
 *   point; a reed's tallest blade carries a plume (`TallSpot.plumes`).
 * - **The motion is a closed-form spring, with no state.** A stalk leans by the gust at its root a
 *   moment ago (`SPRING.lag`, longer for a stiffer, heavier stalk), plus `SPRING.overshoot` of how
 *   much that gust has grown over the last `SPRING.recover` seconds. As a gust's front arrives the
 *   stalk is pushed over past its mean lean; as it passes, the gust falls, the term turns negative and
 *   the stalk swings back beyond where it rests before settling. Each blade bends along an arc, its
 *   tip leaning most, and is lit by its own bent normal. Nothing else changes its tone: there is no
 *   sheen laid over the field, so a still field looks as it would at rest and only the stalks move.
 *   A little flutter at the tips, fast and small, keeps a lull alive.
 * - Thinned from each window's far edge as `GroundCover` is: each clump has a rank and goes when the
 *   share kept falls below it.
 *
 * A game draws it with its own lit material: `TallGrass` hands it a toon `Hook` and the uniforms the
 * hook reads (`uTallWind`, `uTallMetre`), and the material must also carry `uTime` (toon's does).
 * `leanOf` is the same lean on the CPU, for a game that wants to know where a stalk's tip is.
 */

/** What grows at a point, as a game's `TallSite` fills it in. Chances are 0 to 1; sizes in metres. */
export interface TallSpot {
  /** The ground's height (world units). */
  y: number
  /** The chance a clump grows here. */
  grass: number
  /** How tall the clumps grow here, metres, from the ground to the tallest blade's tip. */
  height: number
  /** Of the clumps that grow, the share with a plume on the tallest blade (a reed's). */
  plumes: number
  /** How stiff and heavy the stalks are, 0 to 1: a stiffer one leans less and later. */
  stiffness: number
  /** The stalks' colour at mid height, linear RGB. */
  r: number
  g: number
  b: number
  /** How dry, 0 green to 1 straw: the upper blades pale toward straw. */
  dry: number
}

export interface TallSite {
  /** Fill in `spot` for (x, z); false where nothing tall may grow. */
  at(x: number, z: number, spot: TallSpot): boolean
}

/** A window of tiles round the camera (as `CoverRing`, `ground-cover.ts`). */
export interface TallRing {
  /** A tile's side, world units. */
  readonly tile: number
  /** Tiles across the window, odd. */
  readonly across: number
  /** How far ahead of the camera, along its view on the ground, the window's middle sits, world units. */
  readonly ahead: number
  /** How far from the camera its clumps are all gone, world units; they thin from 0.55 of it. */
  readonly reach: number
  /** Clump spots a tile. */
  readonly clumps: number
  /** Its clumps' width, times the spot's (default 1): a far window grows broader clumps. */
  readonly scale?: number
  /**
   * Drawn with the simple clump (`TallGrassOptions.simple`), in a second draw: a far window's many
   * small clumps, a few pixels each, need not the near ones' bent ribbons.
   */
  readonly simple?: boolean
}

export interface TallGrassOptions {
  /** Finest first. Every ring's clumps draw in the one call. */
  readonly rings: readonly TallRing[]
  readonly seed: number
  /** World units in a metre (default 1). */
  readonly metre?: number
  /** Blades a clump, 1 to 8 (default 4), and pieces a blade, 1 to 6 (default 3). */
  readonly blades?: number
  readonly segments?: number
  /** Blades and pieces of the simple clump the `simple` rings draw (default 3 and 1). */
  readonly simple?: readonly [blades: number, segments: number]
  /** The most tiles written in one update (default 24). */
  readonly budget?: number
  /** The wind, shared with a game's weather: x, z where it blows, strength 0 to 1. */
  readonly wind?: IUniform<Vector4>
}

/**
 * The spring: seconds a gust takes to reach a stalk's lean (a soft stalk's to a stiff one's), the
 * span over which its growth is measured, and how much of that growth it overshoots by. Design: a
 * gust's front (6 m/s, `GUST`) crosses a 2 m clump in a third of a second, so a lean that lags it by a
 * fifth to half a second reads as the stalks following the wind, not leading it.
 */
export const SPRING = { lag: [0.18, 0.5], recover: 0.6, overshoot: 0.9 } as const

/**
 * How far a stalk's tip leans, radians: at rest (`calm`), with the steady wind of strength 0 to 1
 * (`steady` at full strength), and what a gust's push adds (`gust`, times `light` plus the rest of the
 * way to 1 by the wind's strength, so a gust bows a field visibly even in a light wind: about 0.4 rad at
 * a summer day's 0.16). Design: the waves rolling over a field are the look asked for (the owner,
 * 2026-12-18); the flutter is a few hundredths.
 */
export const LEAN = { calm: 0.06, steady: 0.3, gust: 0.9, light: 0.35, flutter: 0.035, most: 1.25 } as const

const f = (v: number) => v.toFixed(5)

/** The lean in GLSL, `float tallLean(vec2 at, float time, vec2 to, float strength, float stiff, float phase)`. */
const LEAN_GLSL = /* glsl */ `
  float tallLean(vec2 at, float time, vec2 to, float strength, float stiff, float phase) {
    float lag = mix(${f(SPRING.lag[0])}, ${f(SPRING.lag[1])}, stiff);
    float now = gustOf(at, time - lag, to);
    float before = gustOf(at, time - lag - ${f(SPRING.recover)}, to);
    float push = now + ${f(SPRING.overshoot)} * (now - before);
    float lean = (${f(LEAN.calm)} + ${f(LEAN.steady)} * strength + ${f(LEAN.gust)} * mix(${f(LEAN.light)}, 1.0, strength) * push) * (1.0 - 0.5 * stiff);
    lean += ${f(LEAN.flutter)} * (0.3 + strength) * sin(time * (5.0 + 3.0 * phase) + phase * 6.2832);
    return clamp(lean, -${f(LEAN.most)}, ${f(LEAN.most)});
  }`

/**
 * `tallLean` on the CPU: a stalk's tip lean in radians at a place (metres) and time (the stage
 * clock), for a wind toward (`toX`, `toZ`) at `strength`, a stalk of `stiffness` 0 to 1 and flutter
 * `phase` 0 to 1. Positive leans downwind.
 */
export function leanOf(x: number, z: number, time: number, toX: number, toZ: number, strength: number, stiffness: number, phase = 0): number {
  const lag = SPRING.lag[0] + (SPRING.lag[1] - SPRING.lag[0]) * stiffness
  const now = gustOf(x, z, time - lag, toX, toZ)
  const before = gustOf(x, z, time - lag - SPRING.recover, toX, toZ)
  const push = now + SPRING.overshoot * (now - before)
  let lean = (LEAN.calm + LEAN.steady * strength + LEAN.gust * (LEAN.light + (1 - LEAN.light) * strength) * push) * (1 - 0.5 * stiffness)
  lean += LEAN.flutter * (0.3 + strength) * Math.sin(time * (5 + 3 * phase) + phase * 2 * Math.PI)
  return Math.min(LEAN.most, Math.max(-LEAN.most, lean))
}

/** A clump has a plume when its `iB.z` is over a half; the plume's triangles are `aPart` 1. */
const PLUME = 1

/**
 * The vertex hook. A blade is unit-sized: `p.y` 0 to 1 up it, `p.x` across, `p.z` its own lean out
 * from the clump. Per instance: iA the root and turn, iB the width, height (both world units), plume
 * and rank, iC the colour and dryness, iD the stiffness, flutter phase and the distance the clump is
 * gone by (w). Per vertex, `aBlade` is the blade's own share of the clump's height and lag, 0 to 1.
 */
const HOOK: Hook = {
  head: /* glsl */ `
    attribute vec4 iA;
    attribute vec4 iB;
    attribute vec4 iC;
    attribute vec4 iD;
    attribute float aPart;
    attribute float aBlade;
    uniform vec4 uTallWind;
    uniform float uTallMetre;
    ${GUST_GLSL}
    ${LEAN_GLSL}`,
  body: /* glsl */ `
    {
      vec3 root = iA.xyz;
      // Thinned from the far edge in, one clump at a time (as ground cover's pieces).
      float kept = 1.0 - smoothstep(iD.w * 0.55, max(iD.w, 1e-4), distance(cameraPosition, root));
      float grow = clamp((kept - iB.w) / 0.15, 0.0, 1.0);
      if (aPart > 0.5 && iB.z < ${f(PLUME - 0.5)}) grow = 0.0;
      float u = clamp(p.y, 0.0, 1.0);
      vec2 to = uTallWind.xy;
      float size = length(to);
      vec2 dir = size > 1e-5 ? to / size : vec2(0.0, 1.0);
      // Each blade lags the clump a little, so a clump ripples rather than tipping as one.
      float lean = tallLean(root.xz / uTallMetre + aBlade * 0.7, uTime - aBlade * 0.08, to, uTallWind.z, iD.x, fract(iD.y + aBlade));
      // The blade in the clump's frame, turned by its yaw.
      float c = cos(iA.w);
      float s = sin(iA.w);
      vec2 side = vec2(p.x, p.z) * iB.x;
      side = vec2(c * side.x + s * side.y, -s * side.x + c * side.y);
      float h = iB.y * grow;
      // An arc of even curvature whose tip turns by the lean: down it, the angle grows with the
      // length, and the series keeps a blade its own length to within a few percent up to 1.25 rad.
      float a = lean * u;
      float along = h * lean * u * u * 0.5;
      float up = h * u * (1.0 - a * a / 6.0);
      vec3 q = vec3(side.x * grow, up, side.y * grow) + vec3(dir.x, 0.0, dir.y) * along;
      p = root + q;
      // The normal turns with the blade, about the line across the wind.
      vec3 d3 = vec3(dir.x, 0.0, dir.y);
      vec3 turned = vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z);
      float nd = dot(turned, d3);
      float nu = turned.y;
      float ca = cos(a);
      float sa = sin(a);
      n = turned - nd * d3 - nu * vec3(0.0, 1.0, 0.0) + nd * (d3 * ca - vec3(0.0, sa, 0.0)) + nu * (vec3(0.0, ca, 0.0) + d3 * sa);
      // Lit mostly as the ground it grows from, as ground cover's tufts are, so a clump shows no hard
      // facets; the bend still tilts it, so a gust is seen as the field's tone shifting where it bows.
      vec3 bowed = vec3(d3.x * sin(lean * 0.6), cos(lean * 0.6), d3.z * sin(lean * 0.6));
      n = normalize(mix(bowed, n, 0.3));
      // Darker at the root where the clump shades itself, toward straw up a dry blade; a plume is pale.
      vec3 tip = mix(iC.rgb * vec3(1.05, 1.08, 0.9), vec3(0.62, 0.52, 0.3), iC.w * 0.8);
      vColor = aPart > 0.5 ? mix(vec3(0.22, 0.16, 0.09), vec3(0.4, 0.31, 0.19), iC.w) : mix(iC.rgb * vec3(0.55, 0.62, 0.5), tip, u);
    }`,
}

/** Four whole numbers to one, well mixed (as ground cover's). */
function mix4(a: number, b: number, c: number, d: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b, 0x27d4eb2d) ^ Math.imul(c, 0x165667b1) ^ Math.imul(d, 0x2c1b3c6d)
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  h = Math.imul(h, 0x297a2d39)
  h ^= h >>> 15
  return h >>> 0
}

/**
 * A clump: `blades` ribbons from a small ring, each `segments` pieces tapering to a point and leaning
 * out a little, the first the tallest (`aBlade` 0); its tip carries a plume (`aPart` 1), drawn only
 * for a reed. Normals face across the blade, flipped to the clump's outside.
 */
export function clumpGeometry(blades = 4, segments = 3): BufferGeometry {
  const bladeCount = Math.min(8, Math.max(1, Math.round(blades)))
  const pieces = Math.min(6, Math.max(1, Math.round(segments)))
  const rand = stream(bladeCount * 7919 + pieces)
  const pos: number[] = []
  const nor: number[] = []
  const part: number[] = []
  const blade: number[] = []
  const vertex = (x: number, y: number, z: number, nx: number, nz: number, k: number, b: number) => {
    pos.push(x, y, z)
    const l = Math.hypot(nx, 0.25, nz) || 1
    nor.push(nx / l, 0.25 / l, nz / l)
    part.push(k)
    blade.push(b)
  }
  for (let k = 0; k < bladeCount; k++) {
    const a = (k / bladeCount) * Math.PI * 2 + rand() * 0.8
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const share = k === 0 ? 1 : 0.6 + rand() * 0.3
    const root = k === 0 ? 0 : 0.2 + rand() * 0.3
    const out = k === 0 ? 0.1 : 0.6 + rand() * 0.5
    // Narrow blades in a wide fan: a clump reads as a sheaf of stalks, not a tent.
    const half = 0.16
    const b = k === 0 ? 0 : k / bladeCount
    // The blade's face points out from the clump's middle: across it is (-sa, ca), out is (ca, sa).
    const at = (t: number): [number, number, number] => [ca * (root + (out - root) * t * t), share * t, sa * (root + (out - root) * t * t)]
    for (let s = 0; s < pieces; s++) {
      const t0 = s / pieces
      const t1 = (s + 1) / pieces
      const [x0, y0, z0] = at(t0)
      const [x1, y1, z1] = at(t1)
      const w0 = half * (1 - t0)
      const w1 = half * (1 - t1)
      const L0 = [x0 - sa * w0, y0, z0 + ca * w0]
      const R0 = [x0 + sa * w0, y0, z0 - ca * w0]
      const L1 = [x1 - sa * w1, y1, z1 + ca * w1]
      const R1 = [x1 + sa * w1, y1, z1 - ca * w1]
      const v = (q: number[]) => vertex(q[0]!, q[1]!, q[2]!, ca, sa, 0, b)
      if (s === pieces - 1) {
        v(L0), v(R0), v([x1, y1, z1])
      } else {
        v(L0), v(R0), v(L1)
        v(L1), v(R0), v(R1)
      }
    }
    if (k === 0) {
      // A plume: a narrow diamond of four triangles hanging from the tip.
      const [tx, ty, tz] = at(1)
      const r = 0.12
      const top = [tx, ty + 0.08, tz]
      const low = [tx, ty - 0.07, tz]
      const ring = [0, 1, 2, 3].map((q) => [tx + Math.cos((q * Math.PI) / 2) * r, ty + 0.02, tz + Math.sin((q * Math.PI) / 2) * r])
      for (let q = 0; q < 4; q++) {
        const p0 = ring[q]!
        const p1 = ring[(q + 1) % 4]!
        const end = q % 2 ? low : top
        const mx = (p0[0]! + p1[0]!) / 2 - tx
        const mz = (p0[2]! + p1[2]!) / 2 - tz
        for (const pt of [p0, end, p1]) vertex(pt[0]!, pt[1]!, pt[2]!, mx, mz, PLUME, 0)
      }
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3))
  g.setAttribute('aPart', new Float32BufferAttribute(part, 1))
  g.setAttribute('aBlade', new Float32BufferAttribute(blade, 1))
  return g
}

type Attrs = Record<'iA' | 'iB' | 'iC' | 'iD', InstancedBufferAttribute>

/**
 * One draw: a clump geometry instanced over its rings' live clumps. Every slot's clumps are kept in
 * `slots` (16 floats each, `iA` to `iD`), and the live ones packed in slot order to the front of the
 * attributes, whose `instanceCount` is the live count: a window where little grows draws little, and
 * one where nothing grows issues no draw (three skips an instance count of 0, its shader still made).
 */
interface Draw {
  readonly mesh: Mesh
  readonly geometry: InstancedBufferGeometry
  readonly attrs: Attrs
  readonly slots: Float32Array
  readonly live: Uint8Array
  /** Triangles a clump. */
  readonly clump: number
  /** Live clumps packed at the last update. */
  drawn: number
  /** A slot was written since the last pack. */
  dirty: boolean
}

const ATTRS = ['iA', 'iB', 'iC', 'iD'] as const

interface RingState {
  readonly ring: TallRing
  readonly index: number
  readonly half: number
  /** Its draw, and its first instance in it. */
  readonly draw: Draw
  readonly base: number
  /** Each slot's tile, i then j; unset slots hold `EMPTY`. */
  readonly owner: Int32Array
}

const EMPTY = 0x7fffffff

/** Tall grass round the camera: one draw call, two with `simple` rings. */
export class TallGrass {
  /** Add to the scene; hide it where no ring could show (its live clumps are drawn whatever the view). */
  readonly object = new Group()
  /** `uTallMetre` is the options' `metre`: the gust field is in metres. */
  readonly uniforms: { readonly uTallWind: IUniform<Vector4>; readonly uTallMetre: IUniform<number> }
  private readonly draws: Draw[] = []
  private readonly rings: RingState[]
  private readonly metre: number
  private readonly seed: number
  private readonly budget: number
  private readonly spot: TallSpot = { y: 0, grass: 0, height: 0, plumes: 0, stiffness: 0, r: 0, g: 0, b: 0, dry: 0 }
  private readonly queue: { ring: RingState; slot: number; i: number; j: number; d: number }[] = []
  private readonly count: number
  private written = 0
  private pending = 0

  constructor(
    private readonly site: TallSite,
    material: (hook: Hook, uniforms: TallGrass['uniforms']) => Material,
    options: TallGrassOptions,
  ) {
    this.metre = options.metre ?? 1
    this.seed = options.seed
    this.budget = options.budget ?? 24
    if (!Number.isInteger(this.budget) || this.budget < 1) throw new RangeError(`tall grass: budget must be a whole number from 1, not ${this.budget}`)
    this.uniforms = { uTallWind: options.wind ?? { value: new Vector4(1, 0, 0.3, 0) }, uTallMetre: { value: this.metre } }
    for (const ring of options.rings) {
      if (ring.across % 2 !== 1) throw new Error('a tall grass ring is an odd number of tiles across')
      if (!Number.isInteger(ring.clumps) || ring.clumps < 0) throw new RangeError(`tall grass: a ring's clumps must be a whole number from 0, not ${ring.clumps}`)
      if (!(ring.tile > 0)) throw new RangeError(`tall grass: a ring's tile must be above 0, not ${ring.tile}`)
    }
    const mat = material(HOOK, this.uniforms)
    const [blades, segments] = options.simple ?? [3, 1]
    const states: RingState[] = []
    // The detailed rings in the first draw, the simple ones in a second; a draw with no rings is not made.
    for (const simple of [false, true]) {
      const own = options.rings.map((ring, index) => ({ ring, index })).filter((r) => (r.ring.simple ?? false) === simple)
      if (!own.length) continue
      const count = own.reduce((n, r) => n + r.ring.across * r.ring.across * r.ring.clumps, 0)
      const clump = simple ? clumpGeometry(blades, segments) : clumpGeometry(options.blades ?? 4, options.segments ?? 3)
      const g = new InstancedBufferGeometry()
      for (const name of ['position', 'normal', 'aPart', 'aBlade'] as const) g.setAttribute(name, clump.getAttribute(name))
      const attr = () => new InstancedBufferAttribute(new Float32Array(Math.max(1, count) * 4), 4)
      const attrs: Attrs = { iA: attr(), iB: attr(), iC: attr(), iD: attr() }
      for (const [n, a] of Object.entries(attrs)) g.setAttribute(n, a)
      // Every slot starts empty: nothing is drawn until a tile is written.
      g.instanceCount = 0
      const mesh = new Mesh(g, mat)
      mesh.name = simple ? 'tall-grass:simple' : 'tall-grass'
      // Placed by attributes the CPU bounds never see.
      mesh.frustumCulled = false
      const draw: Draw = {
        mesh,
        geometry: g,
        attrs,
        slots: new Float32Array(count * 16),
        live: new Uint8Array(count),
        clump: clump.getAttribute('position').count / 3,
        drawn: 0,
        dirty: false,
      }
      this.draws.push(draw)
      this.object.add(mesh)
      let base = 0
      for (const { ring, index } of own) {
        states.push({ ring, index, half: (ring.across - 1) / 2, draw, base, owner: new Int32Array(ring.across * ring.across * 2).fill(EMPTY) })
        base += ring.across * ring.across * ring.clumps
      }
    }
    this.rings = states.sort((a, b) => a.index - b.index)
    this.count = this.rings.reduce((n, r) => n + r.ring.across * r.ring.across * r.ring.clumps, 0)
    this.object.name = 'tall-grass'
  }

  /**
   * Clumps drawn (the live ones; `slots` is every slot, live or not), their triangles, draw calls
   * (none for a draw with nothing live), and tiles written by the last update and still waiting.
   */
  get stats(): {
    readonly clumps: number
    readonly slots: number
    readonly triangles: number
    readonly draws: number
    readonly written: number
    readonly pending: number
  } {
    return {
      clumps: this.draws.reduce((n, d) => n + d.drawn, 0),
      slots: this.count,
      triangles: this.draws.reduce((n, d) => n + d.drawn * d.clump, 0),
      draws: this.draws.filter((d) => d.drawn > 0).length,
      written: this.written,
      pending: this.pending,
    }
  }

  /**
   * Follow a camera at `eye` looking along `forward` (on the ground; any length): write the tiles the
   * windows newly need, nearest first, at most `budget`. Cheap when nothing moved.
   */
  update(eye: { readonly x: number; readonly y: number; readonly z: number }, forward: { readonly x: number; readonly z: number }): void {
    const fl = Math.hypot(forward.x, forward.z) || 1
    const fx = forward.x / fl
    const fz = forward.z / fl
    const queue = this.queue
    queue.length = 0
    for (const r of this.rings) {
      const { tile, across, ahead } = r.ring
      const ci = Math.floor((eye.x + fx * ahead) / tile)
      const cj = Math.floor((eye.z + fz * ahead) / tile)
      for (let j = cj - r.half; j <= cj + r.half; j++) {
        for (let i = ci - r.half; i <= ci + r.half; i++) {
          const slot = mod(i, across) + across * mod(j, across)
          if (r.owner[slot * 2] === i && r.owner[slot * 2 + 1] === j) continue
          const dx = (i + 0.5) * tile - eye.x
          const dz = (j + 0.5) * tile - eye.z
          queue.push({ ring: r, slot, i, j, d: dx * dx + dz * dz })
        }
      }
    }
    this.pending = Math.max(0, queue.length - this.budget)
    this.written = 0
    if (!queue.length) return
    queue.sort((a, b) => a.d - b.d)
    for (const q of queue.slice(0, this.budget)) {
      this.write(q.ring, q.slot, q.i, q.j)
      this.written++
    }
    for (const d of this.draws) if (d.dirty) pack(d)
  }

  /** Forget every tile, so the next updates write them anew (the site changed: a season, an edit). */
  clear(): void {
    for (const r of this.rings) r.owner.fill(EMPTY)
  }

  dispose(): void {
    for (const d of this.draws) d.mesh.geometry.dispose()
    ;(this.draws[0]?.mesh.material as Material | undefined)?.dispose()
  }

  private write(r: RingState, slot: number, i: number, j: number): void {
    const { ring } = r
    const rand = stream(mix4(this.seed, r.index, i, j))
    const m = this.metre
    const scale = ring.scale ?? 1
    const spot = this.spot
    const { slots: S, live } = r.draw
    const first = r.base + slot * ring.clumps
    for (let k = 0; k < ring.clumps; k++) {
      // Every spot takes the same draws whatever grows there, so a tile is the same whatever its neighbours.
      const x = (i + rand()) * ring.tile
      const z = (j + rand()) * ring.tile
      const roll = rand()
      const plume = rand()
      const yaw = rand() * Math.PI * 2
      const rank = rand()
      const tall = 0.8 + 0.4 * rand()
      const wide = 0.8 + 0.4 * rand()
      const tone = 0.88 + 0.24 * rand()
      const phase = rand()
      const at = first + k
      const grows = this.site.at(x, z, spot) && roll < spot.grass
      live[at] = grows ? 1 : 0
      if (!grows) continue
      // A clump's blades fan about a third as wide as it is tall: each ribbon stands for a sheaf of
      // blades, so a field reads full with few triangles.
      const height = spot.height * m * tall
      const o = at * 16
      // iA: root and yaw; iB: width, height, plume, rank; iC: colour and dryness; iD: stiffness, phase, reach.
      S[o] = x
      S[o + 1] = spot.y
      S[o + 2] = z
      S[o + 3] = yaw
      S[o + 4] = height * 0.3 * wide * scale
      S[o + 5] = height
      S[o + 6] = plume < spot.plumes ? PLUME : 0
      S[o + 7] = rank
      S[o + 8] = spot.r * tone
      S[o + 9] = spot.g * tone
      S[o + 10] = spot.b * tone
      S[o + 11] = spot.dry
      S[o + 12] = spot.stiffness
      S[o + 13] = phase
      S[o + 14] = 0
      S[o + 15] = ring.reach
    }
    r.owner[slot * 2] = i
    r.owner[slot * 2 + 1] = j
    if (ring.clumps > 0) r.draw.dirty = true
  }
}

/**
 * Copy a draw's live clumps, in slot order, to the front of its attributes and draw that many. Slot
 * order keeps the clumps drawn and their order exactly as when every slot was drawn and an empty one
 * had no size, so a frame is unchanged; only the empty ones' work goes.
 */
function pack(d: Draw): void {
  const { slots, live, attrs } = d
  const out = ATTRS.map((n) => attrs[n].array as Float32Array)
  let n = 0
  for (let k = 0; k < live.length; k++) {
    if (!live[k]) continue
    for (let a = 0; a < 4; a++) out[a]!.set(slots.subarray(k * 16 + a * 4, k * 16 + a * 4 + 4), n * 4)
    n++
  }
  d.drawn = n
  d.geometry.instanceCount = n
  d.dirty = false
  if (!n) return
  for (const name of ATTRS) {
    attrs[name].clearUpdateRanges()
    attrs[name].addUpdateRange(0, n * 4)
    attrs[name].needsUpdate = true
  }
}
