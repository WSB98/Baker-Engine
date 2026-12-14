import {
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Float32BufferAttribute,
  Vector2,
  type BufferAttribute,
  type IUniform,
} from 'three'
import { stream } from '../math'
import type { LayerHost, Point3 } from '../render'
import { MOTE_VERTEX, moteFragment, ORIENT, PATTERN, SHEET_FLAG, SHEET_VERTEX, sheetFragment, STYLE, type Orient, type Pattern, type Style } from './spells-glsl'

/**
 * Spell effects: every damage type the SRD names that is not a blow (fire, cold, lightning, thunder,
 * acid, poison, necrotic, radiant, force, psychic), healing and wards, crossed with every shape a
 * spell takes (bolt, burst, cone, line, beam, aura, wall). Each element has its own colours and its
 * own way of moving, so a fireball reads as fire at a glance: a red-orange bolt, a burst with a
 * shockwave, embers that fall, smoke, a scorch, and a flash for the game to light the ground and walls
 * with (`flashes`).
 *
 * Cost: two draw calls for every live effect together, none when nothing is live. A cast writes its
 * pieces once into two pools (sheets and motes) and uploads only what it wrote; the GPU moves them
 * from their birth time, so nothing runs per frame on the CPU. A cast is a pure function of its spell,
 * its time and its seed: the same seed draws the same effect.
 */

export const ELEMENTS = ['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic', 'healing', 'ward'] as const
export type Element = (typeof ELEMENTS)[number]
export const SHAPES = ['bolt', 'burst', 'cone', 'line', 'beam', 'aura', 'wall'] as const
export type Shape = (typeof SHAPES)[number]

/**
 * One cast. Points are on the ground (a caster's feet, a target's, a burst's centre); the kit lifts
 * what flies to `lift`. What `from` and `to` mean by shape:
 * - bolt: from the caster to the target; with `impact` it bursts there (a fireball).
 * - burst, aura: centred on `to`, radius `size`.
 * - cone, line: from the caster toward `to`, `size` long (default: as far as `to`).
 * - beam: from the caster to the target, for `duration`.
 * - wall: from `from` to `to`, `size` high, for `duration`.
 */
export interface Spell {
  readonly element: Element
  readonly shape: Shape
  readonly from: Point3
  readonly to: Point3
  /** World units: a radius, a length or a wall's height, as above. */
  readonly size?: number
  /** World units: a line's width (default 1.5 metres, the SRD's 5 feet). */
  readonly width?: number
  /** Seconds, for a beam, an aura or a wall (defaults 2, 4 and 5). */
  readonly duration?: number
  /** A bolt that bursts where it lands, this radius in world units. */
  readonly impact?: number
  readonly seed: number
}

/** A light a live effect throws, for a game to light its ground and walls with. */
export interface Flash {
  readonly x: number
  readonly y: number
  readonly z: number
  /** Linear RGB times its strength now. */
  readonly r: number
  readonly g: number
  readonly b: number
  /** World units it reaches. */
  readonly reach: number
}

type Stain = 'glow' | 'stain' | 'frost' | null
type Body = 'core' | 'shards' | 'arcs' | 'ripple' | 'puff' | 'rays' | 'shell'
type Wall = 'flame' | 'ice' | 'arcs' | 'ripple' | 'drip' | 'puff' | 'curtain' | 'lattice'

/**
 * How an element looks and moves. Colours are sRGB: core (hottest), mid, edge (coolest), smoke (what
 * it leaves in the air, or on the ground for a stain).
 */
export interface ElementLook {
  readonly core: string
  readonly mid: string
  readonly edge: string
  readonly smoke: string
  /** The light it throws, linear RGB, and how strong (a fireball 1). */
  readonly light: readonly [number, number, number]
  readonly flash: number
  /** How the light wavers: lightning strobes (1), fire flickers (0.5). */
  readonly flicker: number
  /** A burst's body, a line's or beam's or bolt's trail, a wall. */
  readonly body: Body
  readonly trail: 'beam' | 'arc'
  readonly wall: Wall
  /** What it throws: embers, sparks, flakes, droplets. */
  readonly mote: Style
  /** Metres a second squared its motes fall (negative: they rise). */
  readonly gravity: number
  /** Sparks thrown fast as well. */
  readonly sparks: boolean
  /** How much smoke, mist or dust it leaves, 0 to 1. */
  readonly smoky: number
  /** Shockwave rings on the ground. */
  readonly shock: number
  readonly stain: Stain
  /** Fire's moving noise. */
  readonly noisy: boolean
  /** Healing and wards: no shockwave, a glyph and a column, motes that rise. */
  readonly gentle: boolean
}

/** The elements' looks: design, each chosen to read as its element at a glance. */
export const LOOKS: Readonly<Record<Element, ElementLook>> = {
  fire: { core: '#fff3c4', mid: '#ff9a2e', edge: '#c2300e', smoke: '#3a3430', light: [1, 0.45, 0.12], flash: 1, flicker: 0.5, body: 'core', trail: 'beam', wall: 'flame', mote: 'ember', gravity: 2.5, sparks: true, smoky: 0.6, shock: 1, stain: 'glow', noisy: true, gentle: false },
  cold: { core: '#ffffff', mid: '#9fe3ff', edge: '#2f7fd8', smoke: '#e4f6ff', light: [0.55, 0.8, 1], flash: 0.7, flicker: 0.1, body: 'shards', trail: 'beam', wall: 'ice', mote: 'flake', gravity: 0.6, sparks: false, smoky: 0.5, shock: 1, stain: 'frost', noisy: false, gentle: false },
  lightning: { core: '#ffffff', mid: '#a9c8ff', edge: '#5b5bff', smoke: '#000000', light: [0.7, 0.8, 1], flash: 1.3, flicker: 1, body: 'arcs', trail: 'arc', wall: 'arcs', mote: 'spark', gravity: 4, sparks: true, smoky: 0, shock: 1, stain: 'glow', noisy: false, gentle: false },
  thunder: { core: '#f4f1ff', mid: '#b9b4d6', edge: '#6c6a8a', smoke: '#8a7f6e', light: [0.8, 0.8, 0.9], flash: 0.5, flicker: 0, body: 'ripple', trail: 'beam', wall: 'ripple', mote: 'dust', gravity: 3, sparks: false, smoky: 0.7, shock: 3, stain: null, noisy: false, gentle: false },
  acid: { core: '#f4ffb0', mid: '#9be22d', edge: '#3f8f12', smoke: '#4a5a1a', light: [0.5, 0.9, 0.15], flash: 0.5, flicker: 0.2, body: 'core', trail: 'beam', wall: 'drip', mote: 'drop', gravity: 6, sparks: false, smoky: 0.4, shock: 0, stain: 'stain', noisy: true, gentle: false },
  poison: { core: '#d8f29a', mid: '#7fae3a', edge: '#4b2f5e', smoke: '#4f6b2c', light: [0.4, 0.7, 0.2], flash: 0.25, flicker: 0, body: 'puff', trail: 'beam', wall: 'puff', mote: 'bubble', gravity: -0.4, sparks: false, smoky: 1, shock: 0, stain: null, noisy: true, gentle: false },
  necrotic: { core: '#e8d6ff', mid: '#8a4dff', edge: '#2a0f3d', smoke: '#120a18', light: [0.45, 0.2, 0.8], flash: 0.3, flicker: 0.2, body: 'puff', trail: 'beam', wall: 'puff', mote: 'ash', gravity: -0.5, sparks: false, smoky: 1, shock: 0, stain: 'stain', noisy: true, gentle: false },
  radiant: { core: '#fffef0', mid: '#ffe07a', edge: '#e0a020', smoke: '#000000', light: [1, 0.9, 0.6], flash: 1.2, flicker: 0.05, body: 'rays', trail: 'beam', wall: 'curtain', mote: 'glint', gravity: -0.8, sparks: false, smoky: 0, shock: 1, stain: 'glow', noisy: false, gentle: false },
  force: { core: '#ffffff', mid: '#c7a8ff', edge: '#6a4cff', smoke: '#000000', light: [0.7, 0.55, 1], flash: 0.7, flicker: 0, body: 'shell', trail: 'beam', wall: 'lattice', mote: 'glint', gravity: 0, sparks: true, smoky: 0, shock: 1, stain: null, noisy: false, gentle: false },
  psychic: { core: '#ffe6fb', mid: '#ff6fd8', edge: '#8a2be2', smoke: '#000000', light: [1, 0.45, 0.9], flash: 0.5, flicker: 0.1, body: 'ripple', trail: 'beam', wall: 'ripple', mote: 'mote', gravity: -0.4, sparks: false, smoky: 0, shock: 2, stain: null, noisy: false, gentle: false },
  healing: { core: '#fbfff0', mid: '#9dffb0', edge: '#e8d46a', smoke: '#000000', light: [0.7, 1, 0.6], flash: 0.4, flicker: 0, body: 'core', trail: 'beam', wall: 'curtain', mote: 'mote', gravity: -1.2, sparks: false, smoky: 0, shock: 0, stain: null, noisy: false, gentle: true },
  ward: { core: '#ffffff', mid: '#9cc8ff', edge: '#f0c850', smoke: '#000000', light: [0.7, 0.8, 1], flash: 0.35, flicker: 0, body: 'core', trail: 'beam', wall: 'lattice', mote: 'glint', gravity: -1, sparks: false, smoky: 0, shock: 0, stain: null, noisy: false, gentle: true },
}

export interface SpellEffectsOptions {
  /** Sheets alive at once (default 2,048). */
  readonly sheets?: number
  /** Motes alive at once (default 16,384). */
  readonly motes?: number
  /** World units in a metre (default 1): motes, flights and default sizes scale by it. */
  readonly metre?: number
  /** World units above the ground that bolts and beams fly at (default 1.2 metres: a person's chest). */
  readonly lift?: number
  /** CSS pixels a burst's flash never shrinks below, so it shows from far off (default 10). */
  readonly floor?: number
  /** Draw order among transparent things; higher draws later. */
  readonly renderOrder?: number
}

const ELEMENT_INDEX: Readonly<Record<Element, number>> = Object.fromEntries(ELEMENTS.map((e, i) => [e, i])) as Record<Element, number>

interface SheetSpec {
  readonly at: Point3
  readonly to?: Point3
  readonly start: number
  readonly life: number
  readonly size: number
  readonly height?: number
  readonly grow?: number
  readonly pattern: Pattern
  readonly orient: Orient
  readonly flags?: number
  readonly bright?: number
  readonly alpha?: number
  readonly rise?: number
  /** With the `floor` flag: the least size on screen, in multiples of the kit's `floor` (default 1). */
  readonly least?: number
  readonly attack?: number
  readonly tail?: number
  readonly spin?: number
}

interface MoteSpec {
  readonly at: Point3
  readonly vel: Point3
  readonly start: number
  readonly life: number
  readonly size: number
  readonly gravity: number
  readonly drag: number
  readonly style: Style
  readonly floor: number
  readonly bright?: number
}

interface FlashSpec {
  readonly at: Point3
  readonly light: readonly [number, number, number]
  readonly strength: number
  readonly reach: number
  readonly start: number
  readonly rise: number
  readonly hold: number
  readonly fall: number
  readonly flicker: number
  readonly seed: number
}

/** A ring of slots: each claim takes the next run, overwriting the oldest when full. */
class Ring {
  next = 0
  constructor(readonly capacity: number) {}
  /** Claim `n` slots in a row (wrapping), returning their first. */
  claim(n: number): number {
    const first = this.next
    this.next = (this.next + n) % this.capacity
    return first
  }
}

const add = (p: Point3, x: number, y: number, z: number): Point3 => ({ x: p.x + x, y: p.y + y, z: p.z + z })
const lerp = (a: Point3, b: Point3, k: number): Point3 => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k })
const flat = (a: Point3, b: Point3) => {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const len = Math.hypot(dx, dz)
  return len > 1e-6 ? { x: dx / len, z: dz / len, len } : { x: 0, z: 1, len: 0 }
}

/** The kit: two draws, a cast at a time. */
export class SpellEffects {
  /** Add this to the scene: the sheets and the motes. */
  readonly object = new Group()
  private readonly sheets: Mesh
  private readonly motes: Points
  private readonly sheetAttrs: Record<'aA' | 'aB' | 'aC' | 'aD' | 'aE' | 'aF', InstancedBufferAttribute>
  private readonly moteAttrs: Record<'pA' | 'pB' | 'pC' | 'pD', BufferAttribute>
  private readonly sheetRing: Ring
  private readonly moteRing: Ring
  private readonly metre: number
  private readonly lift: number
  private readonly screen: IUniform<number> = { value: 1000 }
  private readonly floorPx: IUniform<number>
  private readonly lights: FlashSpec[] = []
  private readonly casts: { end: number; sheets: number; motes: number }[] = []
  private liveUntil = -Infinity

  constructor(
    private readonly host: LayerHost,
    options: SpellEffectsOptions = {},
  ) {
    this.metre = options.metre ?? 1
    this.lift = options.lift ?? 1.2 * this.metre
    const sheetCount = options.sheets ?? 2048
    const moteCount = options.motes ?? 16384
    // An empty pool made every slot index NaN (a remainder by 0).
    for (const [name, n] of [['sheets', sheetCount], ['motes', moteCount]] as const) {
      if (!Number.isInteger(n) || n < 1) throw new RangeError(`SpellEffects: ${name} must be a whole number from 1, not ${n}`)
    }
    this.sheetRing = new Ring(sheetCount)
    this.moteRing = new Ring(moteCount)
    this.floorPx = { value: options.floor ?? 10 }

    const palette = (pick: (l: ElementLook) => string) => ({ value: ELEMENTS.map((e) => new Color(pick(LOOKS[e]))) })
    const uniforms = {
      uTime: host.uniforms.uTime,
      uScreen: this.screen,
      uFloor: this.floorPx,
      uMaxPoint: { value: 64 },
      uCore: palette((l) => l.core),
      uMid: palette((l) => l.mid),
      uEdge: palette((l) => l.edge),
      uSmoke: palette((l) => l.smoke),
    }
    // Premultiplied: a glow writes alpha 0 and adds, smoke writes its opacity and covers.
    // Both faces: a ribbon, a ground ring or a wall faces whichever way its two points put it.
    const blend = { transparent: true, depthWrite: false, blending: NormalBlending, premultipliedAlpha: true, side: DoubleSide }

    const quad = new PlaneGeometry(2, 2)
    const sg = new InstancedBufferGeometry()
    sg.index = quad.index
    sg.setAttribute('position', quad.getAttribute('position'))
    const instanced = (fill: number) => new InstancedBufferAttribute(new Float32Array(sheetCount * 4).fill(fill), 4)
    // A slot never written starts long ago and lasts no time: never drawn.
    this.sheetAttrs = { aA: instanced(-1e6), aB: instanced(0), aC: instanced(0), aD: instanced(0), aE: instanced(0), aF: instanced(0) }
    for (const [name, attr] of Object.entries(this.sheetAttrs)) sg.setAttribute(name, attr)
    sg.instanceCount = sheetCount
    this.sheets = new Mesh(sg, new ShaderMaterial({ ...blend, uniforms, vertexShader: SHEET_VERTEX, fragmentShader: sheetFragment(ELEMENTS.length) }))

    const mg = new BufferGeometry()
    const vertex = (fill: number) => new Float32BufferAttribute(new Float32Array(moteCount * 4).fill(fill), 4)
    this.moteAttrs = { pA: vertex(-1e6), pB: vertex(1), pC: vertex(0), pD: vertex(0) }
    for (const [name, attr] of Object.entries(this.moteAttrs)) mg.setAttribute(name, attr)
    // Three needs a position to count vertices by; the motes' own places are in pA.
    mg.setAttribute('position', new Float32BufferAttribute(new Float32Array(moteCount * 3), 3))
    this.motes = new Points(mg, new ShaderMaterial({ ...blend, uniforms, vertexShader: MOTE_VERTEX, fragmentShader: moteFragment(ELEMENTS.length) }))

    for (const m of [this.sheets, this.motes]) {
      // Placed by attributes the CPU bounds never see, so culling would hide live ones.
      m.frustumCulled = false
      m.renderOrder = options.renderOrder ?? 2
      m.visible = false
      this.object.add(m)
    }
    const size = new Vector2()
    let maxPoint = 0
    this.sheets.onBeforeRender = (renderer, _scene, camera) => {
      renderer.getDrawingBufferSize(size)
      this.screen.value = 0.5 * size.y * camera.projectionMatrix.elements[5]!
      this.floorPx.value = (options.floor ?? 10) * renderer.getPixelRatio()
      if (!maxPoint) {
        const gl = renderer.getContext()
        const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array
        maxPoint = Math.min(range[1] ?? 64, 64 * renderer.getPixelRatio())
        uniforms.uMaxPoint.value = maxPoint
      }
      this.idle(this.host.now())
    }
    this.motes.onBeforeRender = this.sheets.onBeforeRender
  }

  /** Every element's look, for a game's own uses (a card's colour, a light). */
  static look(element: Element): ElementLook {
    return LOOKS[element]
  }

  /**
   * Live casts, and the sheets and motes they hold, at most a pool's size: past it, the newest casts
   * have overwritten the oldest's pieces.
   */
  get counts(): { readonly casts: number; readonly sheets: number; readonly motes: number } {
    const now = this.host.now()
    let casts = 0
    let sheets = 0
    let motes = 0
    for (const c of this.casts) {
      if (c.end < now) continue
      casts++
      sheets += c.sheets
      motes += c.motes
    }
    return { casts, sheets: Math.min(sheets, this.sheetRing.capacity), motes: Math.min(motes, this.moteRing.capacity) }
  }

  get capacity(): { readonly sheets: number; readonly motes: number } {
    return { sheets: this.sheetRing.capacity, motes: this.moteRing.capacity }
  }

  /** Play a spell from `at` (stage seconds, default now). Returns when its last piece ends. */
  cast(spell: Spell, at = this.host.now()): number {
    const rand = stream(spell.seed)
    const e = ELEMENT_INDEX[spell.element]
    const look = LOOKS[spell.element]
    const sheets: SheetSpec[] = []
    const motes: MoteSpec[] = []
    const lights: FlashSpec[] = []
    const ctx: Recipe = { spell, look, at, rand, metre: this.metre, lift: this.lift, sheets, motes, lights }
    RECIPES[spell.shape](ctx)

    let end = at
    const firstSheet = this.sheetRing.claim(sheets.length)
    sheets.forEach((s, k) => {
      this.writeSheet((firstSheet + k) % this.sheetRing.capacity, s, e, Math.floor(rand() * 1000))
      end = Math.max(end, s.start + s.life)
    })
    const firstMote = this.moteRing.claim(motes.length)
    motes.forEach((m, k) => {
      this.writeMote((firstMote + k) % this.moteRing.capacity, m, e, Math.floor(rand() * 1000))
      end = Math.max(end, m.start + m.life)
    })
    this.touch(this.sheetAttrs, firstSheet, sheets.length, this.sheetRing.capacity)
    this.touch(this.moteAttrs, firstMote, motes.length, this.moteRing.capacity)
    for (const l of lights) {
      this.lights.push(l)
      end = Math.max(end, l.start + l.rise + l.hold + l.fall)
    }
    // A scene that is never idle (a long battle) would otherwise keep every cast it ever made, and
    // every light: those were pruned only in `flashes()`, which a game asks for up close only, so
    // from afar they piled up (found 2026-12-14).
    const now = this.host.now()
    for (let i = this.casts.length - 1; i >= 0; i--) if (this.casts[i]!.end < now) this.casts.splice(i, 1)
    for (let i = this.lights.length - 1; i >= 0; i--) {
      const l = this.lights[i]!
      if (now - l.start > l.rise + l.hold + l.fall) this.lights.splice(i, 1)
    }
    this.casts.push({ end, sheets: sheets.length, motes: motes.length })
    this.liveUntil = Math.max(this.liveUntil, end)
    this.sheets.visible = this.motes.visible = true
    this.host.wake(end)
    return end
  }

  /**
   * The lights live effects throw at `now`, strongest first, at most `most`: for a game's near lights,
   * so a fireball lights the street round it.
   */
  flashes(now = this.host.now(), most = 4): Flash[] {
    const out: { f: Flash; s: number }[] = []
    for (let i = this.lights.length - 1; i >= 0; i--) {
      const l = this.lights[i]!
      const age = now - l.start
      if (age > l.rise + l.hold + l.fall) {
        this.lights.splice(i, 1)
        continue
      }
      const s = flashStrength(l, now)
      if (s < 0.01) continue
      const k = s * l.strength
      out.push({ f: { x: l.at.x, y: l.at.y, z: l.at.z, r: l.light[0] * k, g: l.light[1] * k, b: l.light[2] * k, reach: l.reach }, s: k })
    }
    out.sort((a, b) => b.s - a.s)
    return out.slice(0, most).map((o) => o.f)
  }

  /** End every live effect now. */
  clear(): void {
    ;(this.sheetAttrs.aA.array as Float32Array).fill(-1e6)
    ;(this.moteAttrs.pA.array as Float32Array).fill(-1e6)
    // The whole array: ranges a cast left waiting would limit the upload to themselves.
    for (const attr of [this.sheetAttrs.aA, this.moteAttrs.pA]) {
      attr.clearUpdateRanges()
      attr.needsUpdate = true
    }
    this.lights.length = 0
    this.casts.length = 0
    this.liveUntil = -Infinity
    this.host.wake()
  }

  dispose(): void {
    for (const m of [this.sheets, this.motes]) {
      m.geometry.dispose()
      ;(m.material as ShaderMaterial).dispose()
    }
  }

  /** Nothing live: hide both draws, so an idle scene spends no draw call on spells. */
  private idle(now: number): void {
    if (now <= this.liveUntil) return
    this.sheets.visible = this.motes.visible = false
    this.casts.length = 0
    this.lights.length = 0
  }

  private writeSheet(i: number, s: SheetSpec, e: number, seed: number): void {
    const a = this.sheetAttrs
    const to = s.to ?? s.at
    a.aA.setXYZW(i, s.at.x, s.at.y, s.at.z, s.start)
    a.aB.setXYZW(i, to.x, to.y, to.z, s.life)
    a.aC.setXYZW(i, s.size, s.height ?? 0, s.grow ?? 1, seed)
    a.aD.setXYZW(i, PATTERN[s.pattern], e, ORIENT[s.orient], s.flags ?? 0)
    a.aE.setXYZW(i, s.bright ?? 1, s.alpha ?? 0, s.rise ?? 0, s.least ?? 1)
    a.aF.setXYZW(i, s.attack ?? 0.08, s.tail ?? 0.4, s.spin ?? 0, 0)
  }

  private writeMote(i: number, m: MoteSpec, e: number, seed: number): void {
    const a = this.moteAttrs
    a.pA.setXYZW(i, m.at.x, m.at.y, m.at.z, m.start)
    a.pB.setXYZW(i, m.vel.x, m.vel.y, m.vel.z, m.life)
    a.pC.setXYZW(i, m.size, m.gravity, m.drag, seed)
    a.pD.setXYZW(i, e, STYLE[m.style], m.floor, m.bright ?? 1)
  }

  /** Upload only the run a cast wrote, in one or two ranges where it wraps. */
  private touch(attrs: Readonly<Record<string, BufferAttribute>>, first: number, n: number, capacity: number): void {
    if (n <= 0) return
    // A cast with more pieces than the pool wrote all of it.
    const runs: [number, number][] = n >= capacity ? [[0, capacity]] : first + n <= capacity ? [[first, n]] : [[first, capacity - first], [0, first + n - capacity]]
    for (const attr of Object.values(attrs)) {
      for (const [start, count] of runs) attr.addUpdateRange(start * attr.itemSize, count * attr.itemSize)
      attr.needsUpdate = true
    }
  }
}

/** How strong a flash is at `now`, 0 to 1: a quick rise, a hold, a fall; lightning strobes. */
function flashStrength(l: FlashSpec, now: number): number {
  const age = now - l.start
  if (age < 0) return 0
  let s: number
  if (age < l.rise) s = age / l.rise
  else if (age < l.rise + l.hold) s = 1
  else s = Math.max(0, 1 - (age - l.rise - l.hold) / l.fall) ** 2
  if (l.flicker > 0) s *= 1 - l.flicker * 0.5 * (1 + Math.sin(now * 37 + l.seed * 1.7)) * (0.5 + 0.5 * Math.sin(now * 23 + l.seed))
  return Math.max(0, s)
}

/** What a recipe works with, and where it puts what it makes. */
interface Recipe {
  readonly spell: Spell
  readonly look: ElementLook
  readonly at: number
  readonly rand: () => number
  readonly metre: number
  readonly lift: number
  readonly sheets: SheetSpec[]
  readonly motes: MoteSpec[]
  readonly lights: FlashSpec[]
}

const between = (r: () => number, a: number, b: number) => a + (b - a) * r()
const G = 9.8

/** Motes thrown out of a point: `n` of them, `speed` world units a second, up a little, spread `spread` radians round `dir` (or every way). */
function spray(c: Recipe, at: Point3, n: number, speed: number, life: [number, number], opts: { style?: Style; dir?: { x: number; z: number }; spread?: number; up?: number; start?: number; over?: number; size?: number; floor?: number } = {}): void {
  const { rand, look, metre } = c
  for (let k = 0; k < n; k++) {
    let vx: number
    let vz: number
    let vy: number
    if (opts.dir) {
      const a = Math.atan2(opts.dir.x, opts.dir.z) + between(rand, -1, 1) * (opts.spread ?? 0.4)
      const v = speed * between(rand, 0.6, 1.1)
      vx = Math.sin(a) * v
      vz = Math.cos(a) * v
      vy = speed * between(rand, -0.05, 0.25) * (opts.up ?? 1)
    } else {
      // Every way, mostly up and out: a hemisphere leaning up.
      const a = rand() * Math.PI * 2
      const up = between(rand, 0.1, 1) * (opts.up ?? 1)
      const out = Math.sqrt(Math.max(0, 1 - up * up))
      const v = speed * between(rand, 0.4, 1)
      vx = Math.sin(a) * out * v
      vz = Math.cos(a) * out * v
      vy = up * v
    }
    const style = opts.style ?? look.mote
    c.motes.push({
      at,
      vel: { x: vx, y: vy, z: vz },
      start: c.at + (opts.start ?? 0) + (opts.over ?? 0) * rand(),
      life: between(rand, life[0], life[1]),
      size: (opts.size ?? 0.22) * metre * between(rand, 0.7, 1.3),
      gravity: (style === 'spark' ? G : look.gravity) * metre,
      drag: style === 'spark' ? 1.5 : 3,
      style,
      floor: opts.floor ?? at.y,
    })
  }
}

/**
 * A flash's light at its height, as a share of what its element gives: a fireball's lights a plaster
 * wall orange, not white (full strength washed Ensonya's walls out at the street band).
 */
const FLASH_GAIN = 0.5

function flash(c: Recipe, at: Point3, strength: number, reach: number, start: number, hold: number, fall: number): void {
  // A hold below 0 (a short duration less its fall) ran the fall into the rise.
  c.lights.push({ at, light: c.look.light, strength: strength * c.look.flash * FLASH_GAIN, reach, start: c.at + start, rise: 0.04, hold: Math.max(0, hold), fall, flicker: c.look.flicker, seed: Math.floor(c.rand() * 1000) })
}

/** A burst at `centre` (on the ground), radius `R`, from `start` seconds into the cast. */
function burst(c: Recipe, centre: Point3, R: number, start: number): void {
  const { look, rand, metre } = c
  const t0 = c.at + start
  const up = add(centre, 0, R * 0.45, 0)
  if (look.gentle) {
    c.sheets.push({ at: centre, to: add(centre, 0, 0, 1), start: t0, life: 1.4, size: R, pattern: 'glyph', orient: 'ground', bright: 0.9, attack: 0.15, tail: 0.35, spin: 1.2 })
    c.sheets.push({ at: centre, to: add(centre, 0, R * 2.2, 0), start: t0, life: 1.2, size: R * 0.6, pattern: 'column', orient: 'ribbon', bright: 0.7, attack: 0.2, tail: 0.5 })
    c.sheets.push({ at: up, start: t0, life: 0.7, size: R * 0.6, pattern: 'core', orient: 'billboard', flags: SHEET_FLAG.floor, bright: 0.8, attack: 0.1, tail: 0.6 })
    for (let k = 0; k < 30; k++) {
      const a = rand() * Math.PI * 2
      const at = add(centre, Math.sin(a) * R * 0.8 * rand(), R * 0.1, Math.cos(a) * R * 0.8 * rand())
      c.motes.push({ at, vel: { x: 0, y: R * between(rand, 0.6, 1.4), z: 0 }, start: t0 + rand() * 0.5, life: between(rand, 1, 1.8), size: 0.25 * metre, gravity: look.gravity * metre, drag: 2, style: look.mote, floor: centre.y })
    }
    flash(c, up, 0.8, R * 2.5, start, 0.4, 0.8)
    return
  }
  // The pop: a white core wider than the burst for a sixth of a second, what makes it read as an
  // explosion. It, the body and the first shockwave keep a size on screen from any distance: a 20-foot
  // fireball is 13 pixels across from Ensonya's local band.
  c.sheets.push({ at: up, start: t0, life: 0.16, size: R * 0.9, grow: 1.5, pattern: 'core', orient: 'billboard', flags: SHEET_FLAG.floor, least: 4, bright: 3.5, attack: 0.01, tail: 0.85 })
  // The flash: white-hot, gone in half a second, never under the pixel floor.
  c.sheets.push({ at: up, start: t0, life: 0.5, size: R * 0.45, grow: 2.3, pattern: 'core', orient: 'billboard', flags: SHEET_FLAG.floor | (look.noisy ? SHEET_FLAG.noisy : 0), bright: 2.2, attack: 0.04, tail: 0.75 })
  switch (look.body) {
    case 'core':
      // Thrown out fast and slowing, to a little past the burst's radius.
      c.sheets.push({ at: up, start: t0, life: 1.1, size: R * 0.55, grow: 2, pattern: 'core', orient: 'billboard', flags: SHEET_FLAG.floor | (look.noisy ? SHEET_FLAG.noisy : 0), least: 2.5, bright: 1.3, attack: 0.05, tail: 0.6 })
      break
    case 'shards':
      c.sheets.push({ at: up, start: t0, life: 0.7, size: R * 1.1, grow: 1.2, pattern: 'shards', orient: 'billboard', bright: 1.4, attack: 0.05, tail: 0.5 })
      break
    case 'rays':
      c.sheets.push({ at: up, start: t0, life: 0.8, size: R * 1.4, grow: 1.15, pattern: 'rays', orient: 'billboard', bright: 1.3, attack: 0.05, tail: 0.5 })
      // Light from above, as a radiant strike comes down.
      c.sheets.push({ at: centre, to: add(centre, 0, R * 4, 0), start: t0, life: 0.9, size: R * 0.5, pattern: 'column', orient: 'ribbon', bright: 1.2, attack: 0.05, tail: 0.6 })
      break
    case 'shell':
      c.sheets.push({ at: up, start: t0, life: 0.6, size: R * 1.05, pattern: 'shell', orient: 'billboard', bright: 1.4, attack: 0.03, tail: 0.5 })
      break
    case 'ripple':
      c.sheets.push({ at: up, start: t0, life: 0.8, size: R * 1.2, pattern: 'ripple', orient: 'billboard', bright: 1.1, attack: 0.05, tail: 0.5 })
      break
    case 'arcs':
      for (let k = 0; k < 6; k++) {
        const a = rand() * Math.PI * 2
        const end = add(up, Math.sin(a) * R * 1.1, between(rand, -0.4, 0.5) * R, Math.cos(a) * R * 1.1)
        c.sheets.push({ at: up, to: end, start: t0 + rand() * 0.1, life: 0.35, size: R * 0.25, pattern: 'arc', orient: 'ribbon', bright: 1.5, attack: 0.02, tail: 0.3 })
      }
      break
    case 'puff':
      for (let k = 0; k < 7; k++) {
        const a = rand() * Math.PI * 2
        const at = add(centre, Math.sin(a) * R * 0.5 * rand(), R * between(rand, 0.2, 0.6), Math.cos(a) * R * 0.5 * rand())
        c.sheets.push({ at, start: t0 + rand() * 0.15, life: between(rand, 2.5, 3.5), size: R * 0.55, grow: 1.6, pattern: 'puff', orient: 'billboard', flags: SHEET_FLAG.noisy, bright: 1, alpha: 0.85, rise: R * 0.4, attack: 0.1, tail: 0.5 })
      }
      break
  }
  for (let k = 0; k < look.shock; k++) {
    c.sheets.push({ at: add(centre, 0, 0.02 * metre, 0), to: add(centre, 0, 0, 1), start: t0 + 0.07 * k, life: 0.6 + 0.1 * k, size: R * (1.8 + 0.25 * k), pattern: 'ring', orient: 'ground', flags: k === 0 ? SHEET_FLAG.floor : 0, least: 4, bright: k === 0 ? 2.2 : 1.2, attack: 0.02, tail: 0.45 })
  }
  if (look.shock > 0) {
    // The shockwave's edge on the ground: dust and the element's own motes skimming out with the ring.
    const low = add(centre, 0, 0.05 * metre, 0)
    for (let k = 0; k < 40; k++) {
      const a = ((k + rand()) / 40) * Math.PI * 2
      const v = R * between(rand, 3.4, 4.4)
      const dust = k % 3 !== 0
      c.motes.push({ at: low, vel: { x: Math.sin(a) * v, y: R * between(rand, 0.1, 0.6), z: Math.cos(a) * v }, start: t0 + rand() * 0.04, life: between(rand, 0.6, 1.1), size: (dust ? 0.45 : 0.25) * metre, gravity: G * 0.3 * metre, drag: 3, style: dust ? 'dust' : look.mote, floor: centre.y })
    }
  }
  if (look.stain) {
    const stain = look.stain !== 'glow'
    c.sheets.push({ at: add(centre, 0, 0.02 * metre, 0), to: add(centre, 0, 0, 1), start: t0, life: stain ? 4 : 2.6, size: R, pattern: 'scorch', orient: 'ground', flags: stain ? SHEET_FLAG.stain : 0, bright: 0.55, alpha: look.stain === 'frost' ? 0.45 : 0.55, attack: 0.05, tail: 0.5 })
  }
  spray(c, up, 46, R * 4.5, [0.7, 1.6], { start })
  if (look.sparks) spray(c, up, 18, R * 8, [0.3, 0.6], { style: 'spark', start, size: 0.12, floor: centre.y })
  for (let k = 0; k < Math.round(5 * look.smoky); k++) {
    const a = rand() * Math.PI * 2
    const at = add(centre, Math.sin(a) * R * 0.5 * rand(), R * 0.3, Math.cos(a) * R * 0.5 * rand())
    c.sheets.push({ at, start: t0 + 0.12, life: between(rand, 2.2, 3), size: R * 0.45, grow: 1.9, pattern: 'puff', orient: 'billboard', bright: 0, alpha: 0.45 * look.smoky, rise: R * 1.2, attack: 0.15, tail: 0.6 })
  }
  flash(c, up, Math.min(2, Math.max(0.5, R / (metre * 6))), R * 3.2, start, 0.08, 0.55)
}

/** Where a spell's line runs: from its caster toward `to`, `size` long (default as far as `to`). */
function reachOf(c: Recipe): { dir: { x: number; z: number }; len: number } {
  const d = flat(c.spell.from, c.spell.to)
  return { dir: d, len: c.spell.size ?? d.len }
}

const RECIPES: Readonly<Record<Shape, (c: Recipe) => void>> = {
  bolt(c) {
    const { spell, look, rand, metre, lift } = c
    const from = add(spell.from, 0, lift, 0)
    // A bolt that bursts aims at the ground under its point; one that hits a person, at their chest.
    const to = spell.impact ? add(spell.to, 0, spell.impact * 0.3, 0) : add(spell.to, 0, lift, 0)
    const dist = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z)
    if (look.trail === 'arc') {
      c.sheets.push({ at: from, to, start: c.at, life: 0.3, size: metre * 1.4, pattern: 'arc', orient: 'ribbon', bright: 1.6, attack: 0.02, tail: 0.4 })
      c.sheets.push({ at: from, to, start: c.at + 0.06, life: 0.25, size: metre * 1, pattern: 'arc', orient: 'ribbon', bright: 1.2, attack: 0.02, tail: 0.4 })
      if (spell.impact) burst(c, spell.to, spell.impact, 0.05)
      else {
        spray(c, to, 16, metre * 6, [0.3, 0.6], { style: 'spark', size: 0.12, floor: spell.to.y })
        flash(c, to, 0.7, metre * 4, 0, 0.15, 0.25)
      }
      return
    }
    const flight = Math.min(0.7, Math.max(0.18, dist / (metre * 45)))
    c.sheets.push({ at: from, to, start: c.at, life: flight, size: metre * 1.2, pattern: look.body === 'shell' ? 'shell' : 'core', orient: 'billboard', flags: SHEET_FLAG.move | SHEET_FLAG.floor | (look.noisy ? SHEET_FLAG.noisy : 0), bright: 1.8, attack: 0.05, tail: 0.05 })
    c.sheets.push({ at: from, to, start: c.at, life: flight * 1.15, size: metre * 0.55, pattern: 'beam', orient: 'ribbon', flags: SHEET_FLAG.travel, bright: 1.2, attack: 0.02, tail: 0.1 })
    for (let k = 0; k < 10; k++) {
      const at = lerp(from, to, k / 10)
      c.motes.push({ at, vel: { x: between(rand, -1, 1) * metre, y: between(rand, 0, 1) * metre, z: between(rand, -1, 1) * metre }, start: c.at + (flight * k) / 10, life: between(rand, 0.4, 0.8), size: 0.2 * metre, gravity: look.gravity * metre, drag: 3, style: look.mote, floor: spell.from.y })
    }
    flash(c, from, 0.4, metre * 3, 0, 0.05, 0.2)
    if (spell.impact) burst(c, spell.to, spell.impact, flight)
    else {
      c.sheets.push({ at: to, start: c.at + flight, life: 0.35, size: metre * 1, grow: 1.6, pattern: look.gentle ? 'core' : look.body === 'shell' ? 'shell' : 'core', orient: 'billboard', flags: SHEET_FLAG.floor, bright: 1.6, attack: 0.05, tail: 0.6 })
      spray(c, to, 14, metre * 5, [0.3, 0.7], { start: flight, floor: spell.to.y })
      flash(c, to, 0.6, metre * 4, flight, 0.05, 0.3)
    }
  },

  burst(c) {
    burst(c, c.spell.to, c.spell.size ?? c.metre * 6, 0)
  },

  cone(c) {
    const { spell, look, rand, metre, lift } = c
    const { dir, len } = reachOf(c)
    const tip = add(spell.from, dir.x, 0, dir.z)
    const from = add(spell.from, 0, lift * 0.7, 0)
    c.sheets.push({ at: add(spell.from, 0, 0.02 * metre, 0), to: tip, start: c.at, life: 0.75, size: len, pattern: 'wedge', orient: 'ground', bright: look.gentle ? 0.6 : 1, attack: 0.02, tail: 0.5 })
    c.sheets.push({ at: from, start: c.at, life: 0.4, size: metre * 0.8, pattern: 'core', orient: 'billboard', flags: SHEET_FLAG.floor, bright: 1.4, attack: 0.03, tail: 0.6 })
    spray(c, from, 56, len / 0.35, [0.5, 0.9], { dir, spread: 0.46, floor: spell.from.y })
    if (look.trail === 'arc') {
      for (let k = 0; k < 5; k++) {
        const a = Math.atan2(dir.x, dir.z) + between(rand, -0.42, 0.42)
        const reach = len * between(rand, 0.7, 1)
        c.sheets.push({ at: from, to: add(spell.from, Math.sin(a) * reach, lift * 0.3, Math.cos(a) * reach), start: c.at + rand() * 0.1, life: 0.3, size: metre * 1, pattern: 'arc', orient: 'ribbon', bright: 1.4, attack: 0.02, tail: 0.4 })
      }
    }
    if (look.smoky > 0) {
      for (let k = 0; k < 4; k++) {
        const at = add(spell.from, dir.x * len * between(rand, 0.3, 0.9), lift * 0.4, dir.z * len * between(rand, 0.3, 0.9))
        c.sheets.push({ at, start: c.at + 0.15, life: 1.6, size: len * 0.22, grow: 1.6, pattern: 'puff', orient: 'billboard', bright: 0, alpha: 0.4 * look.smoky, rise: len * 0.1, attack: 0.2, tail: 0.6 })
      }
    }
    flash(c, add(spell.from, dir.x * len * 0.4, lift * 0.5, dir.z * len * 0.4), 1, len * 0.9, 0, 0.15, 0.4)
  },

  line(c) {
    const { spell, look, rand, metre, lift } = c
    const { dir, len } = reachOf(c)
    const width = spell.width ?? metre * 1.5
    const end = add(spell.from, dir.x * len, 0, dir.z * len)
    const a = add(spell.from, 0, lift, 0)
    const b = add(end, 0, lift, 0)
    if (look.trail === 'arc') {
      c.sheets.push({ at: a, to: b, start: c.at, life: 0.4, size: width * 1.6, pattern: 'arc', orient: 'ribbon', bright: 1.7, attack: 0.02, tail: 0.4 })
      c.sheets.push({ at: a, to: b, start: c.at + 0.05, life: 0.3, size: width * 1.2, pattern: 'arc', orient: 'ribbon', bright: 1.2, attack: 0.02, tail: 0.4 })
      c.sheets.push({ at: a, to: b, start: c.at, life: 0.45, size: width * 0.6, pattern: 'beam', orient: 'ribbon', bright: 0.5, attack: 0.02, tail: 0.5 })
    } else {
      c.sheets.push({ at: a, to: b, start: c.at, life: 0.55, size: width * 0.8, pattern: 'beam', orient: 'ribbon', flags: SHEET_FLAG.travel, bright: 1.4, attack: 0.02, tail: 0.2 })
      c.sheets.push({ at: a, to: b, start: c.at + 0.1, life: 0.6, size: width * 1.1, pattern: 'beam', orient: 'ribbon', bright: 0.45, attack: 0.3, tail: 0.6 })
    }
    if (look.stain) {
      const stain = look.stain !== 'glow'
      c.sheets.push({ at: add(spell.from, 0, 0.02 * metre, 0), to: add(end, 0, 0.02 * metre, 0), start: c.at, life: stain ? 3.5 : 2.2, size: width * 0.6, pattern: 'scorch', orient: 'strip', flags: stain ? SHEET_FLAG.stain : 0, bright: 0.5, alpha: 0.5, attack: 0.05, tail: 0.5 })
    }
    for (let k = 0; k < 40; k++) {
      const at = lerp(a, b, rand())
      const side = between(rand, -1, 1) * width * 4
      c.motes.push({ at, vel: { x: dir.z * side, y: between(rand, 0, 1) * width * 3, z: -dir.x * side }, start: c.at + rand() * 0.25, life: between(rand, 0.4, 0.9), size: 0.2 * metre, gravity: look.gravity * metre, drag: 3, style: look.sparks ? 'spark' : look.mote, floor: spell.from.y })
    }
    flash(c, lerp(a, b, 0.3), 1, len * 0.35, 0, 0.12, 0.35)
    flash(c, lerp(a, b, 0.75), 1, len * 0.35, 0.05, 0.12, 0.35)
  },

  beam(c) {
    const { spell, look, metre, lift } = c
    const D = spell.duration ?? 2
    const from = add(spell.from, 0, lift, 0)
    const to = add(spell.to, 0, lift, 0)
    c.sheets.push({ at: from, to, start: c.at, life: D, size: metre * 0.45, pattern: look.trail === 'arc' ? 'arc' : 'beam', orient: 'ribbon', bright: 1, attack: 0.08, tail: 0.12 })
    c.sheets.push({ at: from, start: c.at, life: D, size: metre * 0.5, pattern: 'core', orient: 'billboard', bright: 1.1, attack: 0.08, tail: 0.12 })
    c.sheets.push({ at: to, start: c.at, life: D, size: metre * 1, pattern: look.body === 'shell' ? 'shell' : 'core', orient: 'billboard', flags: SHEET_FLAG.noisy | SHEET_FLAG.floor, bright: 1.2, attack: 0.08, tail: 0.12 })
    spray(c, to, Math.round(18 * D), metre * 4, [0.4, 0.8], { over: D, floor: spell.to.y })
    flash(c, to, 0.7, metre * 4, 0, D - 0.3, 0.25)
  },

  aura(c) {
    const { spell, look, rand, metre } = c
    const R = spell.size ?? metre * 4.5
    const D = spell.duration ?? 4
    const centre = spell.to
    c.sheets.push({ at: add(centre, 0, 0.02 * metre, 0), to: add(centre, 0, 0, 1), start: c.at, life: D, size: R, pattern: look.body === 'ripple' ? 'ripple' : 'glyph', orient: 'ground', bright: look.gentle ? 0.9 : 0.7, attack: Math.min(0.3, 0.4 / D), tail: 0.15, spin: 0.6 })
    c.sheets.push({ at: centre, to: add(centre, 0, R * 1.4, 0), start: c.at, life: D, size: R * 0.9, pattern: 'column', orient: 'ribbon', bright: 0.25, attack: 0.1, tail: 0.15 })
    if (look.body === 'puff') {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2
        c.sheets.push({ at: add(centre, Math.sin(a) * R * 0.6, R * 0.3, Math.cos(a) * R * 0.6), start: c.at + k * 0.1, life: D, size: R * 0.45, grow: 1.3, pattern: 'puff', orient: 'billboard', flags: SHEET_FLAG.noisy, bright: 1, alpha: 0.6, attack: 0.15, tail: 0.2 })
      }
    }
    const n = Math.round(14 * D)
    for (let k = 0; k < n; k++) {
      const a = rand() * Math.PI * 2
      const r = R * between(rand, 0.3, 1)
      const at = add(centre, Math.sin(a) * r, R * 0.1, Math.cos(a) * r)
      // Round the ring as they rise, so an aura reads as turning.
      const turn = R * 0.8
      c.motes.push({ at, vel: { x: Math.cos(a) * turn, y: R * between(rand, 0.3, 0.9), z: -Math.sin(a) * turn }, start: c.at + (D - 1) * (k / n), life: between(rand, 1, 1.6), size: 0.22 * metre, gravity: look.gravity * metre, drag: 2, style: look.mote, floor: centre.y })
    }
    flash(c, add(centre, 0, R * 0.5, 0), 0.4, R * 2, 0, D - 0.5, 0.5)
  },

  wall(c) {
    const { spell, look, rand, metre } = c
    const H = spell.size ?? metre * 6
    const D = spell.duration ?? 5
    const a = spell.from
    const b = spell.to
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    switch (look.wall) {
      case 'arcs':
        for (let k = 0; k < 4; k++) {
          const h = H * (0.2 + 0.22 * k)
          c.sheets.push({ at: add(a, 0, h, 0), to: add(b, 0, h, 0), start: c.at + k * 0.05, life: D, size: H * 0.25, pattern: 'arc', orient: 'ribbon', bright: 1.2, attack: 0.05, tail: 0.1 })
        }
        break
      case 'puff':
        // At most 256 puffs: a wall of size 0 asked for infinitely many and hung the page.
        for (let k = 0; k < Math.min(256, Math.max(3, Math.round(len / Math.max(H * 0.5, 1e-6)))); k++) {
          const at = add(lerp(a, b, rand()), 0, H * between(rand, 0.3, 0.6), 0)
          c.sheets.push({ at, start: c.at + rand() * 0.3, life: D, size: H * 0.55, grow: 1.3, pattern: 'puff', orient: 'billboard', flags: SHEET_FLAG.noisy, bright: 1, alpha: 0.75, attack: 0.1, tail: 0.2 })
        }
        break
      default: {
        const pattern: Pattern = look.wall === 'drip' ? 'flame' : look.wall
        c.sheets.push({ at: a, to: b, start: c.at, life: D, size: 1, height: H, pattern, orient: 'wall', flags: look.wall === 'drip' ? SHEET_FLAG.invert : 0, bright: 1.1, alpha: 0.6, attack: 0.08, tail: 0.15 })
      }
    }
    const n = Math.min(160, Math.round((len / metre) * D * 1.2))
    const falls = look.gravity > 0
    for (let k = 0; k < n; k++) {
      const at = add(lerp(a, b, rand()), 0, falls ? H * between(rand, 0.6, 1) : H * between(rand, 0, 0.4), 0)
      c.motes.push({ at, vel: { x: between(rand, -1, 1) * metre, y: (falls ? 0 : H * 0.8) * rand(), z: between(rand, -1, 1) * metre }, start: c.at + (D - 0.6) * rand(), life: between(rand, 0.6, 1.2), size: 0.22 * metre, gravity: look.gravity * metre, drag: 2, style: look.mote, floor: Math.min(a.y, b.y) })
    }
    const lights = Math.max(1, Math.min(3, Math.round(len / (H * 2))))
    for (let k = 0; k < lights; k++) flash(c, add(lerp(a, b, (k + 0.5) / lights), 0, H * 0.5, 0), 0.8, Math.max(H * 1.5, len / (lights * 1.5)), 0, D - 0.5, 0.5)
  },
}
