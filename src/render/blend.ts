import { Object3D, Vector3, Vector4, type BatchedMesh, type Box3, type Camera, type Material, type ShaderMaterial, type WebGLProgramParametersWithUniforms } from 'three'

/**
 * Level blending: detail levels that hand over without a visible swap (`docs/modules/render.md`,
 * "Level blending").
 *
 * - **Fade.** Two levels in flight draw at once, each discarding the pixels the other keeps: a 4 by 4
 *   ordered dither on screen, the incoming level showing where the dither is under its share, the
 *   outgoing where it is not. Opaque all the way through, so no sorting, depth stays true, and nothing
 *   costs an extra pass; outside a fade each thing draws as it always did.
 * - **One value a thing.** A fade is one number: 1 (or -1) shown, 0 hidden, `t` in (0, 1) fading in
 *   with share `t`, `-(1 - t)` fading out against a partner at `t`. Per object, a material written by
 *   `fadeByObject` takes it from `setFade`; per instance of a `BatchedMesh`, `setInstanceFade` keeps
 *   it in the batch colour's alpha for `LEVEL_INSTANCE_GLSL`; a game's own instance data can carry it
 *   too. Each ends in the same `levelHidden`.
 * - **By size on screen.** `LevelFade` picks a level from a share of the screen's height, with
 *   hysteresis, and eases the hand-over over a short time; a frozen clock (`dt` Infinity) snaps.
 *   `BlendLOD` drives it from the nearest point of an area, so a chunk of scenery changes level the
 *   same whichever way the camera faces.
 * - **Morph.** Where a game's levels correspond vertex for vertex, `LEVEL_MORPH_GLSL` gives the share
 *   of the way a vertex has gone to its next level, so the finer level is already the coarser one's
 *   shape when the fade starts.
 */

/**
 * GLSL for any stage: `levelDither(frag)`, a 4 by 4 Bayer threshold in (0, 1) for a pixel, and
 * `levelHidden(fade, frag)`, whether a pixel of a thing at `fade` is left out. Complementary by
 * construction: at any `t`, a pixel is kept by exactly one of `t` and `-(1 - t)`.
 */
export const LEVEL_FADE_GLSL = /* glsl */ `
  #ifndef LEVEL_FADE
  #define LEVEL_FADE
  float levelBayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
  float levelDither(vec2 frag) { return levelBayer2(0.5 * frag) * 0.25 + levelBayer2(frag) + 0.03125; }
  bool levelHidden(float fade, vec2 frag) {
    float d = levelDither(frag);
    return fade >= 0.0 ? d >= fade : d < 1.0 + fade;
  }
  #endif`

/**
 * GLSL for the vertex stage of a material written by `fadeByObject(material, { instances: true })`,
 * after three's `batching_pars_vertex`: `levelPassInstance()`, called once in `main`, passes the
 * instance's own fade, kept in its batch colour's alpha (`setInstanceFade`, which three's own colour
 * code leaves alone), to the fragment stage; 1 where the mesh is no batch or has no colours.
 */
export const LEVEL_INSTANCE_GLSL = /* glsl */ `
  flat varying float vLevelInstance;
  void levelPassInstance() {
    #if defined(USE_BATCHING) && defined(USE_BATCHING_COLOR)
      vLevelInstance = getBatchingColor(getIndirectIndex(gl_DrawID)).a;
    #else
      vLevelInstance = 1.0;
    #endif
  }`

/** Scratch for `setInstanceFade`: a batch colour with its alpha. */
const rgba = new Vector4()

/**
 * Writes an instance's fade (`LEVEL_FADE_GLSL`) into its batch colour's alpha, keeping its colour,
 * for a material that reads `levelInstanceFade`. Hidden at 0, so a faded-out instance costs nothing.
 */
export function setInstanceFade(mesh: BatchedMesh, instance: number, fade: number): void {
  mesh.setVisibleAt(instance, fade !== 0)
  if (fade === 0) return
  const color = mesh.getColorAt(instance, rgba)
  if (color.w === fade) return
  color.w = fade
  mesh.setColorAt(instance, color)
}

/**
 * Fades for many things that each come and go on their own, such as the parts a building shows only
 * up close: each instance's share shown eases toward 1 while it should show and toward 0 while not,
 * over `seconds`, and `step` gives its fade. A frozen clock (`dt` Infinity) snaps.
 */
export class InstanceFades {
  private share: Float32Array
  private readonly seconds: number

  constructor(count: number, seconds = 0.4) {
    this.share = new Float32Array(count)
    this.seconds = seconds
  }

  /** Moves an instance toward shown or hidden by `dt` seconds; its fade now (0 hidden, 1 shown). */
  step(instance: number, shown: boolean, dt: number): number {
    if (instance >= this.share.length) {
      const grown = new Float32Array(Math.max(instance + 1, this.share.length * 2))
      grown.set(this.share)
      this.share = grown
    }
    const to = shown ? 1 : 0
    const s = this.share[instance]!
    // Toward `to` by the time passed, never past it; a frozen clock (Infinity) arrives at once.
    const step = Number.isFinite(dt) ? Math.max(0, dt) / this.seconds : Infinity
    const next = s + Math.sign(to - s) * Math.min(Math.abs(to - s), step)
    this.share[instance] = next
    return next === 0 || next === 1 ? next : Math.max(1e-3, ease(next))
  }

  /** Whether an instance is between shown and hidden. */
  fading(instance: number): boolean {
    const s = this.share[instance] ?? 0
    return s > 0 && s < 1
  }
}

/**
 * GLSL for the vertex stage, after `LEVEL_FADE_GLSL` or alone: `levelShareAt(world)`, the share of
 * the screen's height a world unit at a point covers through the current perspective camera, and
 * `levelMorph(share, span)`, how far a level has morphed into its next: 0 at shares of `span.x` and
 * over, 1 at `span.y` and under, eased between.
 */
export const LEVEL_MORPH_GLSL = /* glsl */ `
  float levelShareAt(vec3 world) { return projectionMatrix[1][1] / (2.0 * max(distance(world, cameraPosition), 1e-4)); }
  float levelMorph(float share, vec2 span) { return 1.0 - smoothstep(span.y, span.x, share); }`

/** The share of the screen's height `size` world units cover `distance` away, through a camera's lens. */
export function screenShare(size: number, distance: number, camera: Camera): number {
  const focal = camera.projectionMatrix.elements[5]!
  // An orthographic lens shows a thing the same size at any distance.
  return 'isPerspectiveCamera' in camera && camera.isPerspectiveCamera ? (size * focal) / (2 * Math.max(distance, 1e-6)) : (size * focal) / 2
}

/** Each object's fade, read by its materials as it draws (`fadeByObject`). */
const fades = new WeakMap<Object3D, number>()

/** An object's fade: 1 when it has none. */
export const fadeOf = (object: Object3D): number => fades.get(object) ?? 1

/**
 * Sets the fade of an object and everything under it, and hides it at 0 (a hidden level costs no
 * draw call). Its materials must be written by `fadeByObject` for the fade to show.
 */
export function setFade(object: Object3D, fade: number): void {
  object.visible = fade !== 0
  if (fade === 0) return
  object.traverse((o) => {
    if (fade === 1 || fade === -1) fades.delete(o)
    else fades.set(o, fade)
  })
}

/** Materials written to fade each instance too. */
const byInstance = new WeakSet<Material>()

/**
 * Whether a material fades each instance by its own fade (`fadeByObject` with `instances`): where it
 * does, an instance's batch colour alpha is its fade, for readouts that ask how much of it shows.
 */
export const fadesByInstance = (material: Material | readonly Material[]): boolean =>
  Array.isArray(material) ? material.some((m: Material) => byInstance.has(m)) : byInstance.has(material as Material)

export interface FadeByObjectOptions {
  /**
   * Also fade each instance of a `BatchedMesh` by its own fade (`setInstanceFade`); the material's
   * vertex stage must then call `levelPassInstance` (`LEVEL_INSTANCE_GLSL`). A pixel shows only
   * where both its object's fade and its instance's keep it.
   */
  readonly instances?: boolean
}

/**
 * Writes a material to fade by the object it draws: a `uLevelFade` uniform, set before each draw
 * from that object's fade (three re-uploads the material's uniforms only when it changed), and the
 * fragment stage's `main` run whole before the discard, so derivatives inside it never meet a
 * discarded neighbour. Writing a material twice changes nothing. Returns the material.
 */
export function fadeByObject<M extends ShaderMaterial>(material: M, options: FadeByObjectOptions = {}): M {
  if (material.uniforms['uLevelFade']) return material
  const uniform = { value: 1 }
  material.uniforms['uLevelFade'] = uniform
  if (options.instances) byInstance.add(material)
  const before = material.onBeforeCompile
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
    before.call(material, shader, renderer)
    shader.fragmentShader = levelFaded(shader.fragmentShader, options.instances)
  }
  material.onBeforeRender = (_renderer, _scene, _camera, _geometry, object) => {
    const fade = fadeOf(object)
    if (uniform.value === fade) return
    uniform.value = fade
    material.uniformsNeedUpdate = true
  }
  return material
}

/**
 * A fragment shader with its `main` renamed and called from one that then discards by `uLevelFade`,
 * and with `instances` by the instance's fade from `levelPassInstance` too.
 */
export function levelFaded(fragment: string, instances = false): string {
  const at = fragment.lastIndexOf('void main()')
  if (at < 0) throw new Error('a level fade needs a fragment shader with `void main()`')
  const head = `uniform float uLevelFade;\n${instances ? 'flat varying float vLevelInstance;\n' : ''}${LEVEL_FADE_GLSL}`
  const instance = instances ? '\n  if (levelHidden(vLevelInstance, gl_FragCoord.xy)) discard;' : ''
  return `${fragment.slice(0, at)}${head}\nvoid levelMain()${fragment.slice(at + 'void main()'.length)}
void main() {
  levelMain();
  if (levelHidden(uLevelFade, gl_FragCoord.xy)) discard;${instance}
}`
}

export interface LevelFadeOptions {
  /**
   * Shares of the screen's height (`screenShare`) at which each level gives way to the next coarser,
   * finest first and falling: `[0.1, 0.04]` draws level 0 down to a share of 0.1, level 1 down to
   * 0.04, level 2 below.
   */
  readonly edges: readonly number[]
  /**
   * Going finer, the share must pass an edge by this fraction of the distance, as three's `LOD`
   * measures it: a level steps finer at `edge / (1 - hysteresis)`. Default 0.1.
   */
  readonly hysteresis?: number
  /** Seconds a hand-over takes. Default 0.4. */
  readonly seconds?: number
}

/** The share a hand-over shows of the incoming level at progress `t`: eased at both ends. */
const ease = (t: number): number => t * t * (3 - 2 * t)

/**
 * Which level a thing draws at, and how far through a hand-over it is: by its share of the screen,
 * with hysteresis, eased over time. At most two levels are drawn at once; a level wanted mid-fade
 * waits for it to finish, and turning back mid-fade runs the same fade backwards, so nothing jumps.
 */
export class LevelFade {
  /** The level shown, or coming in. */
  level = 0
  /** The level going out, or -1 when none is. */
  from = -1
  /** Progress of the hand-over, 0 to 1. */
  t = 1
  private readonly edges: readonly number[]
  private readonly hysteresis: number
  private readonly seconds: number
  private placed = false

  constructor({ edges, hysteresis = 0.1, seconds = 0.4 }: LevelFadeOptions) {
    this.edges = edges
    this.hysteresis = hysteresis
    this.seconds = seconds
  }

  /** How many levels there are. */
  get levels(): number {
    return this.edges.length + 1
  }

  get fading(): boolean {
    return this.from >= 0
  }

  /** The level a share wants, from the level shown now. */
  want(share: number): number {
    let level = 0
    for (let i = 0; i < this.edges.length; i++) {
      const edge = this.edges[i]!
      // Coarser than this edge now: stepping back finer takes the hysteresis.
      const finer = this.level > i ? edge / (1 - this.hysteresis) : edge
      if (share <= finer) level = i + 1
    }
    return level
  }

  /**
   * Moves on by `dt` seconds (Infinity, a frozen clock, snaps) toward the level a share wants. The
   * first step places it without a fade. Returns whether a hand-over is still in flight.
   */
  step(share: number, dt: number): boolean {
    const want = this.want(share)
    if (!this.placed) {
      this.placed = true
      this.level = want
      return false
    }
    if (this.from < 0 && want !== this.level) {
      this.from = this.level
      this.level = want
      this.t = 0
    } else if (this.from >= 0 && want === this.from) {
      this.from = this.level
      this.level = want
      this.t = 1 - this.t
    }
    if (this.from >= 0) {
      this.t = Number.isFinite(dt) ? Math.min(1, this.t + Math.max(0, dt) / this.seconds) : 1
      if (this.t >= 1) {
        this.from = -1
        this.t = 1
      }
    }
    return this.from >= 0
  }

  /** A level's fade now (`LEVEL_FADE_GLSL`): 1 shown, 0 hidden, between while handing over. */
  fadeOf(level: number): number {
    if (this.from < 0) return level === this.level ? 1 : 0
    const share = ease(this.t)
    if (level === this.level) return Math.max(share, 1e-3)
    return level === this.from ? -(1 - share) : 0
  }
}

/**
 * Levels of detail for an area of scenery (a chunk: its props, its buildings), chosen by the share
 * of the screen a `size` at the area's nearest point covers and faded into each other (`LevelFade`).
 * Measured to the nearest point, not the middle, everything in it changes level when the nearest of
 * it does, whichever way the camera faces. Its levels' materials must fade by object
 * (`fadeByObject`). Call `update` once a frame after the camera moves; it is not three's `LOD`, so
 * the renderer never updates it on its own.
 */
export class BlendLOD extends Object3D {
  /** The area, in this object's own frame (never scaled). */
  readonly area: Box3
  readonly fade: LevelFade
  private readonly size: number
  private readonly levels: Object3D[] = []
  /** Each level's fade as last set. */
  private readonly shown: number[] = []
  private readonly eye = new Vector3()

  constructor(area: Box3, size: number, options: LevelFadeOptions) {
    super()
    this.area = area
    this.size = size
    this.fade = new LevelFade(options)
  }

  /** Adds the next coarser level. Levels past the edges' count are never shown. */
  addLevel(object: Object3D): this {
    this.levels.push(object)
    this.shown.push(this.levels.length === 1 ? 1 : 0)
    this.add(object)
    setFade(object, this.shown[this.shown.length - 1]!)
    return this
  }

  /** The camera's distance to the nearest point of the area, world units. */
  distanceTo(camera: Camera): number {
    this.eye.setFromMatrixPosition(camera.matrixWorld)
    this.worldToLocal(this.eye)
    return this.area.distanceToPoint(this.eye)
  }

  /** The level shown, or coming in. */
  get level(): number {
    return this.fade.level
  }

  /** Chooses and fades levels for this camera, `dt` seconds on. Returns whether a hand-over is in flight. */
  update(camera: Camera, dt: number): boolean {
    const fading = this.fade.step(screenShare(this.size, this.distanceTo(camera), camera), dt)
    this.levels.forEach((object, i) => {
      const fade = this.fade.fadeOf(i)
      // Settled levels keep their fade: no walk down the tree each frame.
      if (this.shown[i] !== fade) setFade(object, (this.shown[i] = fade))
    })
    return fading
  }
}
