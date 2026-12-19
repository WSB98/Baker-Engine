import { BufferGeometry, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Vector4, type IUniform, type Material } from 'three'
import { mod, smoothstep, stream } from '../math'
import type { Hook } from './toon'
import { GUST_GLSL } from './wind'

/**
 * Ground cover: grass tufts, flowers, pebbles and stones scattered round the camera, for a game's
 * closest views. At most two draw calls (plants, then stones) over a fixed number of slots, drawing
 * only the pieces that grow: a slot where nothing grows costs nothing.
 *
 * - The ground is cut into square tiles; each ring of tiles is a window that follows the camera,
 *   centred a little ahead of it. A tile's pieces come from the seed and the tile alone, so they are
 *   the same every time it comes back into view, and a tile is written once on arrival, never per frame.
 * - Each window keeps its tiles in slots by their position modulo its size, so a tile leaving at one
 *   edge frees exactly the slot the tile arriving at the other needs, with no search.
 * - What grows is the game's: its `CoverSite` says, for a point, whether anything may grow there (not
 *   water, a floor or a wall) and how likely grass, flowers, pebbles and stones are, and the ground's
 *   colour, so the tufts grow out of the land's own green and the stones take its tone.
 * - The vertex shader does the rest: it thins the pieces from the window's far edge in (each piece
 *   has a rank and goes when the share kept falls below it, shrinking as it goes), sways the plants
 *   with the wind, and buries them under snow.
 *
 * A game draws the cover with its own lit material: `GroundCover` hands it a toon `Hook` and the
 * uniforms the hook reads (`uCoverWind`, `uCoverSnow`), and the material must also carry `uTime`
 * (toon's own does).
 */

export type CoverRgb = readonly [number, number, number]

/** What grows at a point, as a game's `CoverSite` fills it in. Chances are 0 to 1. */
export interface CoverSpot {
  /** The ground's height. */
  y: number
  /** The chance a plant grows here. */
  grass: number
  /** Of the plants that grow, the share in flower. */
  flowers: number
  /** The chance a stone's spot holds a pebble, and that it holds a stone. */
  pebbles: number
  stones: number
  /** The ground's colour here, linear RGB: tufts grow out of it, stones take it into their grey. */
  r: number
  g: number
  b: number
  /** How dry the grass is, 0 green to 1 straw: its tips pale. */
  dry: number
}

export interface CoverSite {
  /** Fill in `spot` for (x, z); false where nothing may grow (water, a floor, a wall). */
  at(x: number, z: number, spot: CoverSpot): boolean
}

/** A window of tiles round the camera. */
export interface CoverRing {
  /** A tile's side, world units. */
  readonly tile: number
  /** Tiles across the window, odd. */
  readonly across: number
  /** How far ahead of the camera, along its view on the ground, the window's middle sits, world units. */
  readonly ahead: number
  /** How far from the camera its pieces are all gone, world units; they thin from 0.55 of it. */
  readonly reach: number
  /** Plant and stone spots a tile. */
  readonly plants: number
  readonly stones: number
  /** Its pieces' size, times the metre's (default 1): a far ring grows bigger clumps. */
  readonly scale?: number
}

export interface GroundCoverOptions {
  /** Finest first. Every ring's pieces draw in the same two calls. */
  readonly rings: readonly CoverRing[]
  readonly seed: number
  /** World units in a metre (default 1): pieces are sized in metres. */
  readonly metre?: number
  /** The most tiles written in one update (default 24): turning on the spot spreads its work. */
  readonly budget?: number
  /** Flowers' colours, linear RGB; one is picked a flower. */
  readonly flowers?: readonly CoverRgb[]
  /** Blades in a tuft, 3 to 9 (default 6). */
  readonly blades?: number
  /** How patchy plants grow: 0 even, 1 in clumps with bare ground between (default 0.6). */
  readonly clumping?: number
  /** The wind the plants sway in, shared with a game's weather: x, z where it blows, strength 0 to 1. */
  readonly wind?: IUniform<Vector4>
}

/** Plants are kind 0 (grass) or 1 (in flower); stones and pebbles 2. */
const FLOWER = 1
const STONE = 2

/** Muted wildflowers: white, pale yellow, lavender, rose, linear RGB. */
const FLOWERS: readonly CoverRgb[] = [
  [0.85, 0.85, 0.8],
  [0.85, 0.72, 0.25],
  [0.45, 0.38, 0.7],
  [0.75, 0.38, 0.45],
]

/**
 * The vertex hook. The base pieces are unit-sized (a tuft 1 tall, a stone 0.8), placed and sized per
 * instance: iA the root and turn, iB the width, height, kind and rank, iC the colour and dryness (a
 * plant's) and iD a flower's colour and the distance the piece is gone by.
 */
const HOOK: Hook = {
  head: /* glsl */ `
    attribute vec4 iA;
    attribute vec4 iB;
    attribute vec4 iC;
    attribute vec4 iD;
    attribute float aPart;
    uniform vec4 uCoverWind;
    uniform float uCoverSnow;
    uniform float uCoverMetre;
    ${GUST_GLSL}`,
  body: /* glsl */ `
    {
      vec3 root = iA.xyz;
      float plant = 1.0 - step(${STONE - 0.5}, iB.z);
      // Thinned from the far edge in: a piece shows while the share kept is above its rank, growing in
      // over the next 0.15 of it, so pieces come and go one by one, not tile by tile.
      // An empty slot's reach is 0, and smoothstep with equal edges is undefined in GLSL.
      float kept = 1.0 - smoothstep(iD.w * 0.55, max(iD.w, 1e-4), distance(cameraPosition, root));
      float grow = clamp((kept - iB.w) / 0.15, 0.0, 1.0);
      // Snow buries a plant by its depth; a flower's head is gone under any.
      float bury = plant * clamp(uCoverSnow / max(iB.y, 1e-6), 0.0, 1.0);
      if (aPart > 0.5 && (iB.z < ${FLOWER - 0.5} || bury > 0.2)) grow = 0.0;
      float up = clamp(p.y, 0.0, 1.0);
      vec3 q = vec3(p.x * iB.x, p.y * iB.y * (1.0 - bury), p.z * iB.x) * grow;
      float c = cos(iA.w);
      float s = sin(iA.w);
      q.xz = vec2(c * q.x + s * q.z, -s * q.x + c * q.z);
      // Sway: tips lean downwind and gust, roots stay put. The gusts are the field every swaying thing
      // reads (wind.ts), so one is seen to cross a meadow and reach the trees and capes beside it; 1.5
      // its peak, about the half its own waves averaged before (2026-12-15).
      float gust = 1.5 * gustOf(root.xz / uCoverMetre, uTime, uCoverWind.xy);
      q.xz += uCoverWind.xy * (0.1 + 0.35 * uCoverWind.z) * (gust + uCoverWind.z) * up * up * plant * iB.y * grow;
      p = root + q;
      vec3 turned = vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z);
      // A tuft is lit as the ground it grows from, near enough; a stone by its faces.
      n = plant > 0.5 ? normalize(mix(vec3(0.0, 1.0, 0.0), turned, 0.25)) : turned;
      // Darker and greener than the ground at the root, back to about its tone at the tip: a lawn's
      // shade, not a paler weed. Dry grass tips go to straw.
      vec3 tip = mix(iC.rgb * vec3(0.95, 1.08, 0.8), vec3(0.55, 0.46, 0.2), iC.w * 0.7);
      vColor = plant > 0.5 ? (aPart > 0.5 ? iD.rgb : mix(iC.rgb * vec3(0.62, 0.72, 0.55), tip, up)) : iC.rgb * (0.8 + 0.3 * up);
    }`,
}

/** Four whole numbers to one, well mixed. */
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
 * A tuft: blades fanned out from a small ring, each one triangle, the first upright (a flower's stem),
 * and a flower's head on that one's tip (`aPart` 1), drawn only for a flower.
 */
export function tuftGeometry(blades = 6): BufferGeometry {
  const rand = stream(blades * 7919)
  const pos: number[] = []
  const part: number[] = []
  const tri = (a: number[], b: number[], c: number[], k: number) => {
    pos.push(...a, ...b, ...c)
    part.push(k, k, k)
  }
  for (let k = 0; k < blades; k++) {
    const a = (k / blades) * Math.PI * 2 + rand() * 0.6
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const root = k === 0 ? 0 : 0.15 + rand() * 0.2
    const out = k === 0 ? 0.05 : 0.5 + rand() * 0.45
    const h = k === 0 ? 1.05 : 0.45 + rand() * 0.45
    const w = 0.1
    tri([ca * root - sa * w, 0, sa * root + ca * w], [ca * root + sa * w, 0, sa * root - ca * w], [ca * out, h, sa * out], 0)
  }
  // The head: a low four-sided point on the stem's tip.
  const top = [0.05, 1.05, 0]
  const r = 0.16
  const ring = [0, 1, 2, 3].map((k) => [top[0]! + Math.cos((k * Math.PI) / 2) * r, top[1]! - 0.04, top[2]! + Math.sin((k * Math.PI) / 2) * r])
  const apex = [top[0]!, top[1]! + 0.16, top[2]!]
  for (let k = 0; k < 4; k++) tri(ring[k]!, apex, ring[(k + 1) % 4]!, 1)
  return finish(pos, part)
}

/** A stone: five sides narrowing to a crooked top, set a fifth of its height into the ground. */
export function stoneGeometry(): BufferGeometry {
  const pos: number[] = []
  const part: number[] = []
  const low = [0, 1, 2, 3, 4].map((k) => [Math.cos((k / 5) * Math.PI * 2), -0.2, Math.sin((k / 5) * Math.PI * 2)])
  const mid = [0, 1, 2, 3, 4].map((k) => {
    const a = ((k + 0.5) / 5) * Math.PI * 2
    const r = 0.62 + 0.12 * ((k * 3) % 5) * 0.25
    return [Math.cos(a) * r, 0.42 + 0.06 * (k % 2), Math.sin(a) * r]
  })
  const top = [0.12, 0.8, -0.08]
  const tri = (a: number[], b: number[], c: number[]) => {
    pos.push(...a, ...b, ...c)
    part.push(0, 0, 0)
  }
  for (let k = 0; k < 5; k++) {
    const k1 = (k + 1) % 5
    tri(low[k]!, mid[k]!, low[k1]!)
    tri(low[k1]!, mid[k]!, mid[k1]!)
    tri(mid[k]!, top, mid[k1]!)
  }
  return finish(pos, part)
}

/** Flat faces: each triangle's own normal, wound to face out (or up, for a blade). */
function finish(pos: number[], part: number[]): BufferGeometry {
  const normal: number[] = []
  for (let t = 0; t < pos.length; t += 9) {
    const ax = pos[t + 3]! - pos[t]!
    const ay = pos[t + 4]! - pos[t + 1]!
    const az = pos[t + 5]! - pos[t + 2]!
    const bx = pos[t + 6]! - pos[t]!
    const by = pos[t + 7]! - pos[t + 1]!
    const bz = pos[t + 8]! - pos[t + 2]!
    let nx = ay * bz - az * by
    let ny = az * bx - ax * bz
    let nz = ax * by - ay * bx
    // Out from the middle, or up: the faces are drawn from both sides, the light should not flip.
    const cx = (pos[t]! + pos[t + 3]! + pos[t + 6]!) / 3
    const cz = (pos[t + 2]! + pos[t + 5]! + pos[t + 8]!) / 3
    if (nx * cx + nz * cz + ny * 0.5 < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    const l = Math.hypot(nx, ny, nz) || 1
    for (let v = 0; v < 3; v++) normal.push(nx / l, ny / l, nz / l)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new Float32BufferAttribute(normal, 3))
  g.setAttribute('aPart', new Float32BufferAttribute(part, 1))
  return g
}

interface RingState {
  readonly ring: CoverRing
  readonly index: number
  readonly half: number
  /** The first plant and stone slot of its tiles. */
  readonly plantBase: number
  readonly stoneBase: number
  /** Each slot's tile, i then j; unset slots hold `EMPTY`. */
  readonly owner: Int32Array
}

const EMPTY = 0x7fffffff

type Attrs = Record<'iA' | 'iB' | 'iC' | 'iD', InstancedBufferAttribute>

const ATTRS = ['iA', 'iB', 'iC', 'iD'] as const

/**
 * One draw: a piece's geometry instanced over its live pieces. Every slot's piece is kept in `slots`
 * (16 floats each, `iA` to `iD`), and the live ones packed in slot order to the front of the
 * attributes, whose `instanceCount` is the live count. Slot order keeps the pieces drawn and their
 * order exactly as when every slot was drawn and an empty one had no size, so a frame is unchanged;
 * a draw with nothing live is skipped by three (its program is still made, so priming it compiles).
 */
interface Draw {
  readonly mesh: Mesh
  readonly geometry: InstancedBufferGeometry
  readonly attrs: Attrs
  readonly slots: Float32Array
  readonly live: Uint8Array
  /** Triangles a piece. */
  readonly piece: number
  /** Live pieces packed at the last update. */
  drawn: number
  /** A slot was written since the last pack. */
  dirty: boolean
}

/** The cover's two draws, filled tile by tile round the camera. */
export class GroundCover {
  /** Add to the scene; hide it where no ring could show (its live pieces are drawn whatever the view). */
  readonly object = new Group()
  /** `uCoverMetre` is the options' `metre`: the gust field is in metres (`wind.ts`). */
  readonly uniforms: { readonly uCoverWind: IUniform<Vector4>; readonly uCoverSnow: IUniform<number>; readonly uCoverMetre: IUniform<number> }
  private readonly plants: Draw
  private readonly stones: Draw
  private readonly rings: RingState[]
  private readonly metre: number
  private readonly seed: number
  private readonly budget: number
  private readonly flowers: readonly CoverRgb[]
  private readonly clumping: number
  private readonly spot: CoverSpot = { y: 0, grass: 0, flowers: 0, pebbles: 0, stones: 0, r: 0, g: 0, b: 0, dry: 0 }
  private readonly queue: { ring: RingState; slot: number; i: number; j: number; d: number }[] = []
  private written = 0
  private pending = 0

  constructor(
    private readonly site: CoverSite,
    material: (hook: Hook, uniforms: GroundCover['uniforms']) => Material,
    options: GroundCoverOptions,
  ) {
    this.metre = options.metre ?? 1
    this.seed = options.seed
    this.budget = options.budget ?? 24
    this.flowers = options.flowers ?? FLOWERS
    this.clumping = options.clumping ?? 0.6
    this.uniforms = { uCoverWind: options.wind ?? { value: new Vector4(1, 0, 0.3, 0) }, uCoverSnow: { value: 0 }, uCoverMetre: { value: this.metre } }
    let plantCount = 0
    let stoneCount = 0
    if (!Number.isInteger(this.budget) || this.budget < 1) throw new RangeError(`ground cover: budget must be a whole number from 1, not ${this.budget}`)
    this.rings = options.rings.map((ring, index) => {
      if (ring.across % 2 !== 1) throw new Error('a cover ring is an odd number of tiles across')
      // Unchecked, these made empty or NaN-sized instance buffers that failed far from their cause.
      for (const [name, n] of [['plants', ring.plants], ['stones', ring.stones]] as const) {
        if (!Number.isInteger(n) || n < 0) throw new RangeError(`ground cover: a ring's ${name} must be a whole number from 0, not ${n}`)
      }
      if (!(ring.tile > 0)) throw new RangeError(`ground cover: a ring's tile must be above 0, not ${ring.tile}`)
      const slots = ring.across * ring.across
      const state: RingState = { ring, index, half: (ring.across - 1) / 2, plantBase: plantCount, stoneBase: stoneCount, owner: new Int32Array(slots * 2).fill(EMPTY) }
      plantCount += slots * ring.plants
      stoneCount += slots * ring.stones
      return state
    })
    const mat = material(HOOK, this.uniforms)
    this.plants = instanced(tuftGeometry(options.blades ?? 6), plantCount, mat, 'cover:plants')
    this.stones = instanced(stoneGeometry(), stoneCount, mat, 'cover:stones')
    this.object.add(this.plants.mesh, this.stones.mesh)
    this.object.name = 'ground-cover'
  }

  /**
   * Pieces drawn (the live ones; `slots` counts every slot, live or not), their triangles, and tiles
   * written by the last update and still waiting.
   */
  get stats(): {
    readonly plants: number
    readonly stones: number
    readonly triangles: number
    readonly slots: { readonly plants: number; readonly stones: number }
    readonly written: number
    readonly pending: number
  } {
    const { plants: p, stones: s } = this
    return {
      plants: p.drawn,
      stones: s.drawn,
      triangles: p.drawn * p.piece + s.drawn * s.piece,
      slots: { plants: p.live.length, stones: s.live.length },
      written: this.written,
      pending: this.pending,
    }
  }

  /**
   * Follow a camera at `eye` looking along `forward` (on the ground; any length): write the tiles
   * the windows newly need, nearest first, at most `budget`. Cheap when nothing moved.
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
    for (const d of [this.plants, this.stones]) if (d.dirty) pack(d)
  }

  dispose(): void {
    for (const d of [this.plants, this.stones]) d.geometry.dispose()
    ;(this.plants.mesh.material as Material).dispose()
  }

  private write(r: RingState, slot: number, i: number, j: number): void {
    const { ring } = r
    const rand = stream(mix4(this.seed, r.index, i, j))
    const m = this.metre
    const scale = ring.scale ?? 1
    const spot = this.spot
    const P = this.plants
    const first = r.plantBase + slot * ring.plants
    for (let k = 0; k < ring.plants; k++) {
      // Every spot takes the same draws whatever grows there, so a tile is the same whatever its neighbours.
      const x = (i + rand()) * ring.tile
      const z = (j + rand()) * ring.tile
      const roll = rand()
      const bloom = rand()
      // A clump half a metre across and a hand or two high: lawn, not weeds.
      const width = between(rand, 0.3, 0.55) * m * scale
      const height = between(rand, 0.14, 0.3) * m * Math.sqrt(scale)
      const yaw = rand() * Math.PI * 2
      const rank = rand()
      const tone = between(rand, 0.88, 1.12)
      const pick = rand()
      const at = first + k
      const grows = this.site.at(x, z, spot) && roll < spot.grass * this.clump(x, z)
      P.live[at] = grows ? 1 : 0
      if (!grows) continue
      const flower = bloom < spot.flowers
      const head = this.flowers[Math.floor(pick * this.flowers.length)] ?? FLOWERS[0]!
      P.slots.set([x, spot.y, z, yaw, width, height * (flower ? 1.6 : 1), flower ? FLOWER : 0, rank, spot.r * tone, spot.g * tone, spot.b * tone, spot.dry, head[0], head[1], head[2], ring.reach], at * 16)
    }
    const S = this.stones
    const firstStone = r.stoneBase + slot * ring.stones
    for (let k = 0; k < ring.stones; k++) {
      const x = (i + rand()) * ring.tile
      const z = (j + rand()) * ring.tile
      const roll = rand()
      const size = rand()
      const squash = between(rand, 0.45, 0.8)
      const yaw = rand() * Math.PI * 2
      const rank = rand()
      const tone = between(rand, 0.85, 1.15)
      const at = firstStone + k
      const grows = this.site.at(x, z, spot) && roll < spot.pebbles + spot.stones
      S.live[at] = grows ? 1 : 0
      if (!grows) continue
      const pebble = roll < spot.pebbles
      const width = (pebble ? 0.05 + 0.07 * size : 0.18 + 0.27 * size) * m * scale
      // Stones take the ground's tone into a grey, a little warm.
      const l = 0.2126 * spot.r + 0.7152 * spot.g + 0.0722 * spot.b
      const grey = l * 1.1 + 0.05
      const stone = [(grey * 0.7 + spot.r * 0.3) * tone * 1.04, (grey * 0.7 + spot.g * 0.3) * tone, (grey * 0.7 + spot.b * 0.3) * tone * 0.94]
      S.slots.set([x, spot.y, z, yaw, width, width * squash, STONE, rank, stone[0]!, stone[1]!, stone[2]!, 0, 0, 0, 0, ring.reach], at * 16)
    }
    r.owner[slot * 2] = i
    r.owner[slot * 2 + 1] = j
    if (ring.plants > 0) P.dirty = true
    if (ring.stones > 0) S.dirty = true
  }

  /** How much plants grow here, 0 to 1: a value noise about 4 metres across, sharpened into clumps. */
  private clump(x: number, z: number): number {
    if (this.clumping <= 0) return 1
    const cell = 4 * this.metre
    const gx = x / cell
    const gz = z / cell
    const ix = Math.floor(gx)
    const iz = Math.floor(gz)
    const tx = smoothstep(gx - ix)
    const tz = smoothstep(gz - iz)
    const v = (a: number, b: number) => mix4(this.seed ^ 0x5bd1e995, ix + a, iz + b, 7) / 4294967296
    const n = (v(0, 0) * (1 - tx) + v(1, 0) * tx) * (1 - tz) + (v(0, 1) * (1 - tx) + v(1, 1) * tx) * tz
    const patchy = Math.min(1, Math.max(0, (n - 0.25) / 0.5))
    return 1 - this.clumping + this.clumping * patchy
  }
}

const between = (rand: () => number, a: number, b: number) => a + (b - a) * rand()

function instanced(base: BufferGeometry, count: number, material: Material, name: string): Draw {
  const geometry = new InstancedBufferGeometry()
  for (const name of ['position', 'normal', 'aPart'] as const) geometry.setAttribute(name, base.getAttribute(name))
  const attr = () => new InstancedBufferAttribute(new Float32Array(Math.max(1, count) * 4), 4)
  const attrs: Attrs = { iA: attr(), iB: attr(), iC: attr(), iD: attr() }
  for (const [n, a] of Object.entries(attrs)) geometry.setAttribute(n, a)
  // Every slot starts empty: nothing is drawn until a tile is written.
  geometry.instanceCount = 0
  const mesh = new Mesh(geometry, material)
  mesh.name = name
  // Placed by attributes the CPU bounds never see.
  mesh.frustumCulled = false
  const piece = base.getAttribute('position').count / 3
  return { mesh, geometry, attrs, slots: new Float32Array(count * 16), live: new Uint8Array(count), piece, drawn: 0, dirty: false }
}

/** Copy a draw's live pieces, in slot order, to the front of its attributes, and draw that many. */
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
