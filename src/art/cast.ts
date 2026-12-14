import { BatchedMesh, Color, DataTexture, FloatType, RGBAFormat, type BufferGeometry, type IUniform, type ShaderMaterial, type Texture } from 'three'
import { DETAILS, type Detail } from './figure'
import { toon, type Hook, type ToonLook } from './toon'

/**
 * A cast: every figure in view, of every kind and at every level of detail, with everything they
 * wear and carry, drawn in one call. Each figure is baked into a range of one `BatchedMesh`
 * (`figure.ts` `bake`), so a goblin, an ogre and a dragon share a draw; the batch's multi-draw draws
 * each figure's own triangles and no more. What moves (where a figure stands, its gait, arms, head,
 * what it is doing) is a row of four texels per figure, written each frame; the vertex shader poses
 * every vertex from its bone, its joint and its figure's row.
 *
 * Ranges are reserved by level and reused: a figure coming into view takes a free range of its
 * level, and changing level (walking toward the camera) moves it to a range of the other.
 */

/** A figure's state for a frame: where it stands, which way it faces, how it moves. */
export interface Actor {
  x: number
  y: number
  z: number
  heading: number
  /** Its size: 1 is the reference body, 1.7 tall. */
  scale: number
  /** Gait phase, radians; advance it by stride length so feet don't skate. */
  phase: number
  /** 0 standing to about 0.6 striding. */
  stride: number
  /** Arms raised forward, radians. */
  armR: number
  armL: number
  /** The head turned from the body's heading, radians (left positive). */
  turn: number
  /** What it is doing: an `ACTS` index the shader moves it by (0 nothing but the gait and arms). */
  act: number
  /**
   * A figure's own offset to the stage clock, seconds, so a crowd doesn't move in step: the shader
   * runs an act on `uTime + beat`, so nothing need be set frame to frame.
   */
  beat: number
  /** Optional pieces shown: a bit mask (`FigurePiece.shown`). */
  show: number
  /** The crest printed on its chest: a cell of the print atlas, or -1. */
  crest: number
  /** Its hips' height before scale, metres (`heightsOf`): the gait lowers the body by its arc. */
  hip: number
}

export const actor = (over: Partial<Actor> = {}): Actor => ({
  x: 0, y: 0, z: 0, heading: 0, scale: 1, phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: 0, beat: 0, show: 0, crest: -1, hip: 0.86, ...over,
})

/** The frame a figure is posed on: a person's, or a four-legged winged creature's. */
export type Frame = 'biped' | 'dragon'

/**
 * Motions by what a figure does, posed in the vertex shader on the stage clock plus `beat`
 * (`docs/modules/art.md`): the same numbers as `Actor.act`. A game picks one per figure per moment; `none` poses the arms and
 * head from `armR`, `armL` and `turn` alone.
 * - `idle`: breathing, the weight shifting, a slow look about.
 * - `hammer`: the right arm raised slowly and brought down fast, about a blow a second, bent to it.
 * - `carry`: both arms forward under a load.
 * - `pray`: hands together before the chest, head bowed; now and then raised to the sky.
 * - `read`: a book held before the chest, head down, a page turned every six seconds or so.
 * - `hoe`: both arms raised slowly and brought down fast, bending at the chop.
 * - `look`: turning from side to side, a hand out now and then (a market).
 * - `sit`: on the ground, legs out before, hands in the lap.
 * - `lean`: at ease, hands behind the back, leaning back a little, looking about.
 * - `talk`: a nod and a hand out as they speak, to whoever they face.
 */
export const ACTS = ['none', 'idle', 'hammer', 'carry', 'pray', 'read', 'hoe', 'look', 'sit', 'lean', 'talk'] as const
export type Act = (typeof ACTS)[number]

const ROWS = 4

const HEAD = /* glsl */ `
  #include <batching_pars_vertex>
  attribute float aBone;
  attribute vec3 aPivot;
  attribute float aShow;
  attribute vec2 aPrint;
  uniform highp sampler2D uRows;
  varying vec2 vPrint;
  varying float vCrest;
  mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
  mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
  mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }`

/**
 * The pose. Rows: 0 place (x, y, z, heading), 1 gait (scale, phase, stride, frame), 2 arms (right,
 * left, head turn, crest), 3 act (act, beat, show, hip height). An act (`ACTS`) sets the arms' raise
 * and their turn in toward the middle, the head's turn and nod, the upper body's bend and lean about
 * the hips, and for sitting the legs forward and the hips down, on the clock `uTime + beat`. Each vertex
 * turns about its joint (`aPivot`: an arm's about its shoulder), the upper body then about the hips, and the
 * figure is set in the world. A vertex whose `aShow` bit is off collapses to the feet.
 */
const POSE = /* glsl */ `
  int id = 0;
  #ifdef USE_BATCHING
    id = int(getIndirectIndex(gl_DrawID));
  #endif
  vec4 place = texelFetch(uRows, ivec2(0, id), 0);
  vec4 gait = texelFetch(uRows, ivec2(1, id), 0);
  vec4 arms = texelFetch(uRows, ivec2(2, id), 0);
  vec4 act = texelFetch(uRows, ivec2(3, id), 0);
  vec3 pivot = aPivot;
  float swing = sin(gait.y) * gait.z;
  float lift = 0.0;
  mat3 R = mat3(1.0);
  mat3 T = mat3(1.0);
  int bone = int(aBone + 0.5);
  float sink = 0.0;
  if (gait.w < 0.5) {
    float raiseR = arms.x, raiseL = arms.y, inR = 0.0, inL = 0.0;
    float yaw = arms.z, nod = 0.0, bend = 0.0, lean = 0.0, legs = 0.0;
    int what = int(act.x + 0.5);
    float b = uTime + act.y;
    // A slow look about, two waves out of step so it never quite repeats.
    float about = 0.5 * sin(b * 0.23) + 0.25 * sin(b * 0.61 + 1.3);
    if (what == 1) {
      yaw += about; bend = 0.02 * sin(b * 1.4); lean = 0.025 * sin(b * 0.31);
      raiseR += 0.05 * sin(b * 0.9); raiseL += 0.05 * sin(b * 0.9 + 1.0);
    } else if (what == 2) {
      float k = fract(b * 0.9);
      float up = k < 0.7 ? smoothstep(0.0, 0.7, k) : 1.0 - smoothstep(0.7, 0.8, k);
      raiseR = 0.5 + 1.9 * up; raiseL = 0.75; inL = 0.3;
      bend = 0.1 + 0.12 * (1.0 - up); nod = 0.35;
    } else if (what == 3) {
      raiseR = 1.15; raiseL = 1.15; inR = 0.12; inL = 0.12; bend = -0.04; nod = 0.1;
    } else if (what == 4) {
      // Hands meet before the chest (the hand about 0.47 out from the shoulder, turned in by as much
      // as the shoulder is wide); now and then raised to the sky.
      float sky = smoothstep(0.2, 0.9, sin(b * 0.21));
      raiseR = mix(1.0, 2.6, sky); raiseL = raiseR; inR = mix(0.42, 0.08, sky); inL = inR;
      nod = mix(0.35, -0.4, sky);
    } else if (what == 5) {
      float page = fract(b * 0.16);
      float turnPage = smoothstep(0.0, 0.08, page) * (1.0 - smoothstep(0.08, 0.18, page));
      raiseR = 1.0; raiseL = 0.95 + 0.4 * turnPage; inR = 0.25; inL = 0.25 - 0.2 * turnPage; nod = 0.42; yaw += 0.1 * about;
    } else if (what == 6) {
      float k = fract(b * 0.9);
      float up = k < 0.75 ? k / 0.75 : 1.0 - (k - 0.75) / 0.25;
      raiseR = 0.3 + 1.6 * up; raiseL = raiseR; bend = 0.08 + 0.25 * (1.0 - up); nod = 0.3;
    } else if (what == 7) {
      yaw += 1.1 * about; raiseR = max(0.0, sin(b * 0.6) - 0.6) * 2.0;
    } else if (what == 8) {
      legs = 1.45; sink = act.w - 0.13; bend = -0.12;
      raiseR = 0.6; raiseL = 0.6; inR = 0.3; inL = 0.3; yaw += 0.6 * about; nod = 0.15;
    } else if (what == 9) {
      // Hands behind the back: an arm pointing back turns in the other way.
      raiseR = -0.35; raiseL = -0.35; inR = -0.35; inL = -0.35; bend = -0.04; lean = 0.035; yaw += about;
    } else if (what == 10) {
      float speak = smoothstep(0.2, 0.9, sin(b * 0.7));
      raiseR = 0.65 * speak * (0.7 + 0.3 * sin(b * 3.1)); inR = 0.25 * speak;
      nod = 0.06 + 0.07 * sin(b * 2.3); yaw += 0.12 * sin(b * 0.4);
    }
    if (bone == 1 || bone == 2) {
      R = rotX((bone == 1 ? swing : -swing) - legs);
      // The leg swinging forward clears the ground as it passes under the body.
      lift = max(0.0, bone == 1 ? -cos(gait.y) : cos(gait.y)) * 0.09 * gait.z;
    } else if (bone == 3 || bone == 4) {
      float raise = bone == 3 ? raiseR : raiseL;
      // Turned in toward the middle about the shoulder's upright: the right arm (at -x) toward +x.
      float turnIn = bone == 3 ? inR : -inL;
      R = rotY(turnIn) * rotX((bone == 3 ? -swing : swing) * 0.9 * (1.0 - min(1.0, abs(raise))) - raise);
    } else if (bone == 5) {
      R = rotY(yaw) * rotX(nod);
    } else if (bone == 6) {
      R = rotY(0.25 * sin(uTime * 1.7 + gait.y));
    } else if (bone == 7 || bone == 8) {
      R = rotY((bone == 7 ? -1.0 : 1.0) * 0.06 * sin(uTime * 1.1 + act.y));
    }
    // The upper body bends and leans about the hips, carrying the arms and head with it.
    if (bone != 1 && bone != 2) T = rotX(bend) * rotZ(lean);
  } else {
    // A four-legged creature: diagonal pairs move together (the trot), the neck sways and nods, the
    // tail swings slowly, the wings breathe at the shoulder.
    if (bone >= 1 && bone <= 4) R = rotX((bone == 1 || bone == 4) ? swing : -swing);
    else if (bone == 5) R = rotY(arms.z + 0.12 * sin(uTime * 0.6 + act.y)) * rotX(0.06 * sin(uTime * 0.9 + act.y));
    else if (bone == 6) R = rotY(0.3 * sin(uTime * 0.8 + act.y + gait.y * 0.5));
    else if (bone == 7 || bone == 8) R = rotZ((bone == 7 ? 1.0 : -1.0) * 0.08 * sin(uTime * 0.7 + act.y));
  }
  p = R * (p - pivot) + pivot;
  n = R * n;
  vec3 hips = vec3(0.0, act.w, 0.0);
  p = T * (p - hips) + hips;
  n = T * n;
  p.y += lift - sink;
  // Legs spread lift the feet by the hip's arc, so the body sinks by as much: the planted foot stays down.
  p.y -= act.w * (1.0 - cos(swing));
  if (aShow > 0.5 && (int(act.z + 0.5) & int(aShow + 0.5)) == 0) p = vec3(0.0);
  float c = cos(place.w), s = sin(place.w);
  mat3 H = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  p = place.xyz + H * (p * gait.x);
  n = H * n;
  vPrint = aPrint;
  vCrest = arms.w;`

const PRINT_HEAD = /* glsl */ `
  uniform sampler2D uAds;
  uniform vec2 uAdGrid;
  varying vec2 vPrint;
  varying float vCrest;`

/** A crest on the chest: the figure's cell of the print atlas, its middle square (cells are 2:1). */
const PRINT = /* glsl */ `
  if (vCrest > -0.5 && vPrint.x > 0.0 && vPrint.x < 1.0 && vPrint.y > 0.0 && vPrint.y < 1.0) {
    vec2 cell = vec2(mod(vCrest, uAdGrid.x), floor(vCrest / uAdGrid.x));
    vec2 at = vec2((cell.x + 0.25 + vPrint.x * 0.5) / uAdGrid.x, 1.0 - (cell.y + 1.0 - vPrint.y) / uAdGrid.y);
    vec4 print = texture2D(uAds, at);
    base = mix(base, print.rgb, print.a);
  }`

export interface CastOptions {
  /** How many figures of each level at once, and the most vertices a figure of that level may have. */
  readonly slots: Partial<Readonly<Record<Detail, { readonly count: number; readonly vertices: number }>>>
  /** The print atlas crests come from, and its grid. */
  readonly prints?: Texture | null
  readonly grid?: readonly [number, number]
  /** More to splice into the fragment stage (a game's lighting), and its uniforms. */
  readonly fragment?: Hook
  readonly uniforms?: Readonly<Record<string, IUniform>>
}

/**
 * Index slots reserved a vertex. A smooth closed mesh has about two triangles a vertex (six indices),
 * but a figure is many small pieces, flat-shaded up close, whose vertices are split at every seam
 * and hard edge: measured 1.3 (a portrait) to 2.6 (a far figure) indices a vertex. The index buffer
 * is a quarter of a cast's memory, so it is reserved near that; `fits` refuses a figure over it.
 */
const INDICES_PER_VERTEX = 3

/** A figure in the cast: its actor, its frame, its level, and its instance and range in the batch. */
interface Entry {
  readonly actor: Actor
  readonly frame: Frame
  detail: Detail
  readonly instance: number
  range: number
}

export class Cast {
  readonly mesh: BatchedMesh
  readonly material: ShaderMaterial
  private readonly rows: DataTexture
  private readonly free = new Map<Detail, number[]>()
  private readonly made = new Map<Detail, number>()
  private readonly entries = new Map<Actor, Entry>()
  private readonly slots: CastOptions['slots']

  constructor(look: ToonLook, options: CastOptions) {
    this.slots = options.slots
    const capacity = DETAILS.reduce((sum, d) => sum + (options.slots[d]?.count ?? 0), 0)
    const vertices = DETAILS.reduce((sum, d) => sum + (options.slots[d]?.count ?? 0) * (options.slots[d]?.vertices ?? 0), 0)
    this.rows = new DataTexture(new Float32Array(capacity * ROWS * 4), ROWS, capacity, RGBAFormat, FloatType)
    this.rows.needsUpdate = true
    this.material = toon({
      look,
      vertexColors: true,
      ink: 0,
      vertex: { head: HEAD, body: POSE },
      fragment: { head: `${PRINT_HEAD}\n${options.fragment?.head ?? ''}`, body: `${PRINT}\n${options.fragment?.body ?? ''}`, after: options.fragment?.after ?? '' },
      uniforms: { uRows: { value: this.rows }, uAds: { value: options.prints ?? null }, uAdGrid: { value: options.grid ?? [4, 4] }, ...options.uniforms },
    }).surface
    this.mesh = new BatchedMesh(capacity, vertices, vertices * INDICES_PER_VERTEX, this.material)
    // Figures roam the whole world and are posed in the shader: bounds from their rest poses would cull them wrongly.
    this.mesh.frustumCulled = false
    this.mesh.perObjectFrustumCulled = false
    this.mesh.sortObjects = false
    for (const d of DETAILS) {
      this.free.set(d, [])
      this.made.set(d, 0)
    }
  }

  /** How many figures are in the cast, of every level. */
  get count(): number {
    return this.entries.size
  }

  /** Whether a level has a range free for one more figure: asked before baking one for it. */
  room(detail: Detail): boolean {
    const slot = this.slots[detail]
    return !!slot && (this.free.get(detail)!.length > 0 || this.made.get(detail)! < slot.count)
  }

  /** Whether a figure of `detail` has room: a free range, and its geometry within the level's vertices. */
  fits(geometry: BufferGeometry, detail: Detail): boolean {
    const slot = this.slots[detail]
    if (!slot || !this.room(detail)) return false
    return geometry.attributes.position!.count <= slot.vertices && (geometry.index?.count ?? 0) <= slot.vertices * INDICES_PER_VERTEX
  }

  /** Adds a figure baked at `detail` (`figure.ts` `bake`); false, and nothing added, if it doesn't fit. */
  add(a: Actor, geometry: BufferGeometry, detail: Detail, frame: Frame = 'biped'): boolean {
    if (this.entries.has(a) || !this.fits(geometry, detail)) return false
    const range = this.range(detail, geometry)
    const instance = this.mesh.addInstance(range)
    this.entries.set(a, { actor: a, frame, detail, instance, range })
    return true
  }

  /** A figure rebaked (another level, other gear): false, and the old kept, if the new doesn't fit. */
  replace(a: Actor, geometry: BufferGeometry, detail: Detail): boolean {
    const e = this.entries.get(a)
    if (!e) return false
    if (detail === e.detail) {
      const slot = this.slots[detail]!
      if (geometry.attributes.position!.count > slot.vertices || (geometry.index?.count ?? 0) > slot.vertices * INDICES_PER_VERTEX) return false
      this.mesh.setGeometryAt(e.range, geometry)
      return true
    }
    if (!this.fits(geometry, detail)) return false
    this.free.get(e.detail)!.push(e.range)
    e.range = this.range(detail, geometry)
    e.detail = detail
    this.mesh.setGeometryIdAt(e.instance, e.range)
    return true
  }

  detailOf(a: Actor): Detail | null {
    return this.entries.get(a)?.detail ?? null
  }

  remove(a: Actor): void {
    const e = this.entries.get(a)
    if (!e) return
    this.mesh.deleteInstance(e.instance)
    this.free.get(e.detail)!.push(e.range)
    this.entries.delete(a)
  }

  /** Writes every figure's row for this frame: a few dozen floats each, one upload. */
  sync(): void {
    const data = this.rows.image.data as Float32Array
    for (const e of this.entries.values()) {
      const a = e.actor
      data.set([a.x, a.y, a.z, a.heading, a.scale, a.phase, a.stride, e.frame === 'dragon' ? 1 : 0, a.armR, a.armL, a.turn, a.crest, a.act, a.beat, a.show, a.hip], e.instance * ROWS * 4)
    }
    this.rows.needsUpdate = true
    this.mesh.visible = this.entries.size > 0
  }

  /** The triangles drawn now, every figure's own. */
  get triangles(): number {
    let n = 0
    for (const e of this.entries.values()) n += (this.mesh.getGeometryRangeAt(e.range)?.count ?? 0) / 3
    return n
  }

  dispose(): void {
    this.mesh.dispose()
    this.material.dispose()
    this.rows.dispose()
  }

  /** A free range of the level, rewritten with the geometry, or a new one reserved. */
  private range(detail: Detail, geometry: BufferGeometry): number {
    const reused = this.free.get(detail)!.pop()
    if (reused !== undefined) {
      this.mesh.setGeometryAt(reused, geometry)
      return reused
    }
    const vertices = this.slots[detail]!.vertices
    this.made.set(detail, this.made.get(detail)! + 1)
    return this.mesh.addGeometry(geometry, vertices, vertices * INDICES_PER_VERTEX)
  }
}

/** Linear RGB from a CSS colour, for figure colours. */
export const rgbOf = (css: string): readonly [number, number, number] => {
  const c = new Color(css)
  return [c.r, c.g, c.b]
}
