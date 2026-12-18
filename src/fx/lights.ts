import { AdditiveBlending, BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, Points, ShaderMaterial, Vector2, Vector4, type IUniform } from 'three'
import { fadeGlsl, SEEDS, switchGlsl, type Fading, type Switching } from './switching'

/**
 * Distant lights: every light in a world drawn as a point sized in screen pixels, so a lit window or a
 * lantern stays a visible glow from any distance, at the cost of one vertex each and one draw call for
 * all of them (WebGL points: no triangles). The far stand-in for lights, as a card is for a tree.
 *
 * - **Sized on screen.** A point is its light's own size projected, spread by a halo, but never under
 *   `sizes.min` CSS pixels nor over `sizes.max`: a window across a valley is a dot, a lantern beside
 *   the camera a glow.
 * - **Merged by a grid.** A light keeps its own point while its neighbours stand `apart` pixels or more
 *   from it; past that the screen can't separate them, so lights are binned at load into cells of each
 *   size in `cells`, a cell's lights of one kind becoming one point at their weighted middle with their
 *   summed light (`mergeLights`). Every level sits in the same buffer; the vertex shader shows each
 *   point by its level's spacing on screen, cross-fading so the light seen adds up to the same through
 *   every blend (`levelShare`). Chosen by pixels, so a bigger screen keeps lights apart further out.
 * - **Handed over.** A light the game also draws in its own geometry up close (a lit window in a wall)
 *   is a `standIn`: its point fades in over `handover`, where the game's detail stops drawing it. With
 *   `close` set, every light inside `handover` is drawn as a glow instead: a core its own size in a
 *   soft halo, over the game's own lit glass.
 * - **Switched by kind.** Each light has a kind, 0 to 7, and the game sets how lit each kind is and
 *   what share of it is lit at once (`setKinds`): lamps by the hour, about half the windows. Which are
 *   lit is each light's own, from its seed (`switching.ts`), so the game's geometry can follow the same
 *   lights. A merged point is lit by the share of its lights lit, varying as that many lights would.
 *   All kinds at 0 hides the points: no draw call. With `fading`, each light fades in and out over its
 *   own length instead (`lightLevel`), and a share that moves (`setKinds`' rates) fades the lights it
 *   passes; `sleeping` kinds go dark house by house as the share of houses up falls (`setAwake`).
 * - **Moving lights** (a ship's lantern) are a tail of the same buffer, written whole each `setMoving`.
 *
 * Depth tested (a hill hides a valley's lights) but not written; drawn a little nearer the camera than
 * it is, so the wall a window is on doesn't hide it. Added to what is behind it.
 */

export interface LightPoint {
  /** Where it is, world units. */
  readonly x: number
  readonly y: number
  readonly z: number
  /** Linear RGB, 0 to 1. */
  readonly color: readonly [number, number, number]
  /** How much light it gives, in lights (default 1): a merged point holds its lights' sum. */
  readonly weight?: number
  /** Its own size, world units across: what it is drawn at up close, before the halo. */
  readonly size: number
  /** Which kind it is, 0 to `KINDS - 1`, switched as a kind by `setKinds`. */
  readonly kind: number
  /** The way it shines, a unit vector; it fades as that turns from the camera. Omitted, every way. */
  readonly facing?: readonly [number, number, number]
  /** Drawn by the game's own geometry up close: the point only takes over past `handover`. */
  readonly standIn?: boolean
  /** Its own dice, a whole number below `SEEDS` (default 0): when it is lit and how it crackles. */
  readonly seed?: number
}

/** Kinds of light a list can switch apart. */
export const KINDS = 8

export interface DistantLightsOptions {
  /** The stage's clock uniform, seconds: what flicker runs on. */
  readonly time: IUniform<number>
  /** The most moving lights at once (default 0). */
  readonly moving?: number
  /**
   * Cells the lights merge into with distance, world units across, finest first (default 0.25, 1, 4).
   * Each must be at least `1 / (1 - fade)` times the last, so no more than two levels blend at once.
   */
  readonly cells?: readonly number[]
  /** How far apart lights stand among themselves, world units, before any merge (default a third of the first cell). */
  readonly spacing?: number
  /** A level shows while its points stand this many CSS pixels apart (default 2)... */
  readonly apart?: number
  /** ...fading out over this share below it (default 1/3). */
  readonly fade?: number
  /**
   * CSS pixels: the smallest a point is drawn, the largest, and how it grows with the light it holds
   * (size = min times light ^ growth). Default 2, 16, 0.3.
   */
  readonly sizes?: { readonly min: number; readonly max: number; readonly growth: number }
  /** How far a light's glow spreads past its own size, as a multiple of it (default 4). */
  readonly halo?: number
  /** How bright one light is, 0 to 1, and how its brightness grows with the light a point holds (brightness = gain times light ^ boost, at most 1). Default 0.8, 0.3. */
  readonly gain?: number
  readonly boost?: number
  /** How much of a point's glow is the soft halo round its core, 0 to 1 (default 0.3). */
  readonly glow?: number
  /** Distances from the camera, world units, over which a stand-in fades in (default 0 to 0: always shown). */
  readonly handover?: readonly [number, number]
  /** Share of its distance a point is drawn nearer the camera (default 0.004). */
  readonly pull?: number
  /**
   * How much each kind crackles, 0 to 1 (default none), on `time`: fully up close, a third of it from
   * afar, and less in a merged point, whose lights waver apart.
   */
  readonly flicker?: readonly number[]
  /** How lights of a kind lit at less than all switch: the game's geometry must pass the same to `switchGlsl`. */
  readonly switching?: Switching
  /**
   * Lights fade as they change, each over its own length, in place of a sputter (`switching.ts`
   * `lightLevel`): the game's geometry must pass the same to `fadeGlsl`. Unset, they switch.
   */
  readonly fading?: Fading
  /**
   * Kinds whose lights go to bed with their house (`lightAwake`), by the share of houses up that
   * `setAwake` sets: their seeds should carry their house's first die (`houseSeedAt`). Needs `fading`.
   */
  readonly sleeping?: readonly number[]
  /**
   * Up close (inside `handover`), each light drawn as a glow round its own lit glass, which the game
   * draws: brightest at the glass's edge and spreading `reach` world units past it, faint over the
   * glass itself (`glow`, 0 to 1, of the glow's peak), at most `max` CSS pixels across, `gain` bright.
   * Unset, stand-ins are hidden up close instead.
   */
  readonly close?: { readonly reach: number; readonly max: number; readonly gain: number; readonly glow: number }
  /**
   * The game's own dimming, GLSL in the vertex shader: declarations (`head`) and an expression (`amount`,
   * 0 to 1) over `world` (vec3, the light's place) and `dist` (its distance from the camera), with any
   * uniforms it reads. A game's fog, for one.
   */
  readonly dim?: { readonly head?: string; readonly amount: string; readonly uniforms?: Readonly<Record<string, IUniform>> }
  /** Draw order among transparent things (default 2). */
  readonly renderOrder?: number
}

/**
 * The lights merged into cells `cell` world units across: a cell's lights of one kind (stand-ins apart
 * from the rest) become one point at their middle weighted by their light, with their summed light and
 * their colour and size mixed by light. Its size stays a light's: what it holds shows in how bright and
 * a little larger it is drawn (`gain`, `sizes.growth`), since a point as big as all its lights' areas
 * would swell into its neighbours. Shining every way: a merged point stands for lights on every side of
 * a house. It takes its first light's seed: which of its lights are lit is drawn as a share, not each.
 */
export function mergeLights(lights: readonly LightPoint[], cell: number): LightPoint[] {
  interface Sum { w: number; x: number; y: number; z: number; r: number; g: number; b: number; size: number; kind: number; standIn: boolean; seed: number }
  const cells = new Map<string, Sum>()
  for (const l of lights) {
    const w = l.weight ?? 1
    const key = `${Math.floor(l.x / cell)},${Math.floor(l.y / cell)},${Math.floor(l.z / cell)},${l.kind},${l.standIn ? 1 : 0}`
    let s = cells.get(key)
    if (!s) cells.set(key, (s = { w: 0, x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, size: 0, kind: l.kind, standIn: l.standIn ?? false, seed: l.seed ?? 0 }))
    s.w += w
    s.x += l.x * w
    s.y += l.y * w
    s.z += l.z * w
    s.r += l.color[0] * w
    s.g += l.color[1] * w
    s.b += l.color[2] * w
    s.size += l.size * w
  }
  return [...cells.values()].map((s) => ({
    x: s.x / s.w,
    y: s.y / s.w,
    z: s.z / s.w,
    color: [s.r / s.w, s.g / s.w, s.b / s.w] as const,
    weight: s.w,
    size: s.size / s.w,
    kind: s.kind,
    seed: s.seed,
    ...(s.standIn ? { standIn: true } : {}),
  }))
}

/** A point in a level: the light, the spacing of its level's points and of the next finer level's (0 at the finest). */
export interface Leveled {
  readonly light: LightPoint
  readonly spacing: number
  readonly finer: number
}

/** The coarsest level's spacing: it is shown however far off. */
const EVERYWHERE = 1e9

/** Every level of a light list, finest (the lights themselves) to coarsest, as the buffer holds them. */
export function lightLevels(lights: readonly LightPoint[], cells: readonly number[], spacing: number): Leveled[] {
  const out: Leveled[] = lights.map((light) => ({ light, spacing: cells.length ? spacing : EVERYWHERE, finer: 0 }))
  cells.forEach((cell, k) => {
    const own = k === cells.length - 1 ? EVERYWHERE : cell
    const finer = k === 0 ? spacing : cells[k - 1]!
    for (const light of mergeLights(lights, cell)) out.push({ light, spacing: own, finer })
  })
  return out
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * How much of a level shows, 0 to 1, the same sum the vertex shader does: its points are far enough
 * apart on screen and the next finer level's are not. `pixels` is CSS pixels per world unit where the
 * point is.
 */
export function levelShare(spacing: number, finer: number, pixels: number, apart = 2, fade = 1 / 3): number {
  const separable = (s: number) => smoothstep(apart * (1 - fade), apart, s * pixels)
  return separable(spacing) * (1 - separable(finer))
}

/** Lights of a merged point whose switching is drawn one by one: more would cost more and look no different. */
const SAMPLED = 6

/**
 * One light's level in `switched`, GLSL, at seed `s`: on or off as it switches, or with `fading` faded,
 * and for a sleeping kind its house up or not.
 */
const oneLight = (s: string, fading: boolean) =>
  fading ? `lightLevel(${s}, share, rate, uTime) * (sleeps ? lightAwake(${s}, uAwake.x, uAwake.y) : 1.0)` : `lightOn(${s}, share, uTime)`

/** The share of a merged point's lights lit on the whole, GLSL: with sleeping, only the houses up. */
const meanLit = (fading: boolean) => (fading ? '(sleeps ? share * uAwake.x : share)' : 'share')

// With neither fading nor sleeping, every `${fading ? ... : ''}` below is empty and the shader is the
// one it was before they came (the hash test in `fx.test.ts`).
const VERTEX = (dim: string, amount: string, switching: string, fading: boolean) => /* glsl */ `
  attribute vec4 aColor;
  attribute vec4 aShape;
  attribute vec2 aLevel;
  attribute vec3 aFacing;
  uniform float uKinds[${KINDS}];
  uniform float uShares[${KINDS}];
  uniform float uFlicker[${KINDS}];
  uniform float uTime;
  uniform vec2 uScreen;
  uniform float uMaxPoint;
  uniform vec4 uSizes;
  uniform vec4 uRule;
  uniform vec4 uLook;
  uniform vec2 uHandover;
  uniform vec4 uClose;${fading ? `\n  uniform float uRates[${KINDS}];\n  uniform float uSleeps[${KINDS}];\n  uniform vec2 uAwake;` : ''}
  varying vec3 vColor;
  varying vec4 vShape;
  ${switching}
  ${dim}
  float separable(float spacing, float pixels) {
    return smoothstep(uRule.x * (1.0 - uRule.y), uRule.x, spacing * pixels);
  }
  // How much of a point is lit by its lights' switching: one light's own state; for a merged point, the
  // share lit among up to ${SAMPLED} of its lights, its swing narrowed to what its whole count would give.
  float switched(float seed, float share, float weight, bool merged${fading ? ', float rate, bool sleeps' : ''}) {
    if (share >= 1.0${fading ? ' && !sleeps' : ''}) return 1.0;
    if (!merged) return ${oneLight('seed', fading)};
    float m = clamp(floor(weight + 0.5), 1.0, ${SAMPLED}.0);
    float sum = 0.0;
    for (int j = 0; j < ${SAMPLED}; j++) {
      if (float(j) >= m) break;
      sum += ${oneLight(`lightMod(seed + float(j) * 4001.0, ${SEEDS}.0)`, fading)};
    }
    return max(0.0, ${meanLit(fading)} + (sum / m - ${meanLit(fading)}) * sqrt(m / max(weight, m)));
  }
  void main() {
    int kind = int(aShape.y + 0.5);
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vec3 world = (modelMatrix * vec4(position, 1.0)).xyz;
    float dist = length(view.xyz);
    // CSS pixels per world unit where the point is: by its depth under a perspective lens, the same
    // everywhere under an orthographic one.
    float depth = projectionMatrix[2][3] < -0.5 ? max(-view.z, 1e-4) : 1.0;
    float pixels = uScreen.x / depth;
    // The same sum as levelShare (lights.ts).
    float share = separable(aLevel.x, pixels) * (1.0 - separable(aLevel.y, pixels));
    // 1 inside the hand-over, 0 past it.
    float near = uHandover.y > uHandover.x ? 1.0 - smoothstep(uHandover.x, uHandover.y, dist) : 0.0;
    if (uClose.x <= 0.0) {
      if (aShape.z > 0.5) share *= 1.0 - near;
      near = 0.0;
    }
    if (dot(aFacing, aFacing) > 0.5) share *= smoothstep(0.0, 0.3, dot(aFacing, normalize(cameraPosition - world)));
    share *= ${amount};
    bool merged = aLevel.y > 0.0;
    float crackle = uFlicker[kind] * mix(0.35, 1.0, near) / (merged ? sqrt(max(aColor.w, 1.0)) : 1.0);
    // How lit it is now, and the light it holds: up close a glow is as bright as one light's whatever
    // its size (a big pane glows wider, not whiter); from afar a point holds its lights' sum.
    float lit = uKinds[kind] * switched(aShape.w, uShares[kind], aColor.w, merged${fading ? ', uRates[kind], uSleeps[kind] > 0.5' : ''}) * (1.0 + crackle * lightCrackle(aShape.w, uTime));
    float light = aColor.w * lit;
    if (share * light < 1e-3) {
      // Outside the clip box: no fragment, the cheapest way a point drops out.
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
    float own = aShape.x * pixels;
    float far = clamp(max(own * uLook.x, uSizes.x * pow(light, uSizes.z)), uSizes.x, uSizes.y);
    // Up close: its glass and a glow reaching past it on every side, in world units.
    float across = aShape.x + 2.0 * uClose.x;
    float glow = near > 0.0 ? clamp(across * pixels, uSizes.x, max(uClose.y, uSizes.x)) : far;
    float size = mix(far, glow, near);
    // Drawn nearer the camera by a share of its distance, and up close by its glow's own radius, so the
    // wall a window is on cuts neither its point nor its glow.
    float pull = uRule.z + near * across * 0.5 / max(dist, 1e-3);
    view.xyz *= 1.0 - min(pull, 0.5);
    gl_Position = projectionMatrix * view;
    float device = min(size * uScreen.y, uMaxPoint);
    gl_PointSize = device;
    // Glass wider than its glow's reach lights the wall round it itself: its glow is fainter by the
    // square root of how much wider.
    float closeGain = uClose.z * min(1.0, sqrt(uClose.x / max(aShape.x, 1e-4)));
    vColor = aColor.rgb * mix(min(1.0, uLook.y * pow(light, uLook.z)), min(1.0, closeGain * lit), near) * share;
    // From afar a core that tightens as the point grows: a two-pixel point is all core, or its pixel
    // centres would miss a narrow one; a wide glow is a bright middle in a soft halo. Up close the
    // glass's share of the point (its radius squared, of 1), where the glow rings it.
    vec2 afar = vec2(mix(0.6, 10.0, smoothstep(2.0, 16.0, device)), uLook.w * smoothstep(3.0, 10.0, device));
    float glass = near > 0.0 ? pow(aShape.x / across, 2.0) : 1.0;
    vShape = vec4(mix(afar, vec2(1.0 / glass, 0.0), near), near, glass);
  }`

const FRAGMENT = /* glsl */ `
  uniform vec4 uClose;
  varying vec3 vColor;
  varying vec4 vShape;
  void main() {
    vec2 q = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(q, q);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * vShape.x);
    float halo = (1.0 - r2) * (1.0 - r2);
    float afar = mix(core, halo, vShape.y);
    // Up close the game draws the lit glass itself: the glow rises to the glass's edge, falls away past
    // it, and lies faintly over the glass, so a bright pane is not washed to white.
    float edge = smoothstep(0.2 * vShape.w, vShape.w, r2);
    float ring = (1.0 - (r2 - vShape.w) / max(1.0 - vShape.w, 1e-3));
    float close = mix(uClose.w, 1.0, edge) * clamp(ring, 0.0, 1.0) * clamp(ring, 0.0, 1.0);
    gl_FragColor = vec4(vColor * mix(afar, close, vShape.z), 1.0);
    #include <colorspace_fragment>
  }`

const FLOATS = { aColor: 4, aShape: 4, aLevel: 2, aFacing: 3 } as const

export class DistantLights {
  readonly mesh: Points<BufferGeometry, ShaderMaterial>
  private readonly kinds = new Float32Array(KINDS)
  private readonly shares = new Float32Array(KINDS).fill(1)
  private readonly rates = new Float32Array(KINDS)
  /** The share of houses up and how fast it moves, a second (`setAwake`). */
  private readonly awake = new Vector2(1, 0)
  private readonly cells: readonly number[]
  private readonly spacing: number
  private readonly movingCapacity: number
  private fixed = 0
  private lit = 0
  private moving = 0
  private any = false

  constructor(options: DistantLightsOptions) {
    const cells = options.cells ?? [0.25, 1, 4]
    const fade = options.fade ?? 1 / 3
    for (let k = 1; k < cells.length; k++) {
      if (cells[k]! * (1 - fade) < cells[k - 1]! - 1e-9) throw new Error(`light cells ${cells[k - 1]} and ${cells[k]} are too close for a fade of ${fade}: three levels would blend at once`)
    }
    this.cells = cells
    this.spacing = options.spacing ?? (cells[0] ?? 1) / 3
    this.movingCapacity = options.moving ?? 0
    const sizes = options.sizes ?? { min: 2, max: 16, growth: 0.3 }
    const flicker = new Float32Array(KINDS)
    ;(options.flicker ?? []).forEach((f, k) => (flicker[k] = f))
    const screen: IUniform<Vector2> = { value: new Vector2(1, 1) }
    const maxPoint: IUniform<number> = { value: 64 }
    const close = options.close
    const fading = options.fading
    if (options.sleeping?.length && !fading) throw new Error('sleeping lights fade as they go to bed: set `fading` too')
    const sleeps = new Float32Array(KINDS)
    for (const k of options.sleeping ?? []) sleeps[k] = 1
    const material = new ShaderMaterial({
      uniforms: {
        ...(options.dim?.uniforms ?? {}),
        uKinds: { value: this.kinds },
        uShares: { value: this.shares },
        uFlicker: { value: flicker },
        uClose: { value: close ? new Vector4(close.reach, close.max, close.gain, close.glow) : new Vector4(0, 0, 0, 0) },
        uTime: options.time,
        uScreen: screen,
        uMaxPoint: maxPoint,
        uSizes: { value: [sizes.min, sizes.max, sizes.growth, 0] },
        uRule: { value: [options.apart ?? 2, fade, options.pull ?? 0.004, 0] },
        uLook: { value: [options.halo ?? 4, options.gain ?? 0.8, options.boost ?? 0.3, options.glow ?? 0.3] },
        uHandover: { value: new Vector2(...(options.handover ?? [0, 0])) },
        ...(fading ? { uRates: { value: this.rates }, uSleeps: { value: sleeps }, uAwake: { value: this.awake } } : {}),
      },
      vertexShader: VERTEX(
        options.dim?.head ?? '',
        options.dim ? `(${options.dim.amount})` : '1.0',
        switchGlsl(options.switching) + (fading ? fadeGlsl(options.switching, fading) : ''),
        !!fading,
      ),
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    this.mesh = new Points(new BufferGeometry(), material)
    this.mesh.name = 'distant-lights'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = options.renderOrder ?? 2
    this.mesh.visible = false
    const size = new Vector2()
    let pointCap: number | null = null
    this.mesh.onBeforeRender = (renderer, _scene, camera) => {
      renderer.getSize(size)
      // CSS pixels per world unit at depth 1 (the projection's vertical scale over half the height), and
      // device pixels per CSS pixel.
      screen.value.set((camera.projectionMatrix.elements[5]! * size.y) / 2, renderer.getPixelRatio())
      if (pointCap === null) {
        const gl = renderer.getContext()
        const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null
        pointCap = range ? range[1]! : 64
      }
      maxPoint.value = pointCap
    }
    this.allocate(0)
  }

  /** Lights placed, points in the buffer for them (every level), and moving lights now. */
  get counts(): { readonly lights: number; readonly points: number; readonly moving: number } {
    return { lights: this.lit, points: this.fixed, moving: this.moving }
  }

  /** The world's lights: replaces any before, building every level of merge. */
  setLights(lights: readonly LightPoint[]): void {
    const levels = lightLevels(lights, this.cells, this.spacing)
    this.lit = lights.length
    this.allocate(levels.length)
    levels.forEach((l, i) => this.write(i, l.light, l.spacing, l.finer))
    this.moving = 0
    this.range()
  }

  /** The moving lights now, at most `moving` of them (the rest are dropped): written whole each call. */
  setMoving(lights: readonly LightPoint[]): void {
    const n = Math.min(lights.length, this.movingCapacity)
    for (let k = 0; k < n; k++) this.write(this.fixed + k, lights[k]!, EVERYWHERE, 0)
    const g = this.mesh.geometry
    for (const name of ['position', ...Object.keys(FLOATS)]) {
      const a = g.getAttribute(name) as Float32BufferAttribute
      a.clearUpdateRanges()
      a.addUpdateRange(this.fixed * a.itemSize, Math.max(1, n) * a.itemSize)
      a.needsUpdate = true
    }
    this.moving = n
    this.range()
  }

  /**
   * How lit each kind is now, 0 up (1 is fully), and what share of each is lit at once, 0 to 1 (1, the
   * default, is every one; less switches each light by its seed): set before each frame. All levels at
   * 0 hides the points. With `fading`, `rates` say how fast each share moves, a second (default 0,
   * held), so the lights a moving share passes fade rather than snap.
   */
  setKinds(levels: readonly number[], shares: readonly number[] = [], rates: readonly number[] = []): void {
    this.any = false
    for (let k = 0; k < KINDS; k++) {
      this.kinds[k] = levels[k] ?? 0
      this.shares[k] = shares[k] ?? 1
      this.rates[k] = rates[k] ?? 0
      // A share fallen to nothing still shows the lights fading out as it fell.
      if (this.kinds[k]! > 0 && (this.shares[k]! > 0 || this.rates[k]! < 0)) this.any = true
    }
    this.range()
  }

  /**
   * The share of houses up, 0 to 1, and how fast it moves, a second, for the `sleeping` kinds: a house is
   * up while the share is above its own die, so as it falls they go dark one by one (`lightAwake`).
   */
  setAwake(share: number, rate = 0): void {
    this.awake.set(share, rate)
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }

  private range(): void {
    const n = this.fixed + this.moving
    this.mesh.geometry.setDrawRange(0, n)
    this.mesh.visible = this.any && n > 0
  }

  private allocate(fixed: number): void {
    this.fixed = fixed
    const total = fixed + this.movingCapacity
    const g = new BufferGeometry()
    for (const [name, size] of Object.entries({ position: 3, ...FLOATS })) {
      const a = new Float32BufferAttribute(new Float32Array(total * size), size)
      // The moving tail is written every frame; the rest once.
      if (this.movingCapacity) a.setUsage(DynamicDrawUsage)
      g.setAttribute(name, a)
    }
    this.mesh.geometry.dispose()
    this.mesh.geometry = g
  }

  private write(i: number, l: LightPoint, spacing: number, finer: number): void {
    const g = this.mesh.geometry
    g.getAttribute('position').setXYZ(i, l.x, l.y, l.z)
    g.getAttribute('aColor').setXYZW(i, l.color[0], l.color[1], l.color[2], l.weight ?? 1)
    g.getAttribute('aShape').setXYZW(i, l.size, l.kind, l.standIn ? 1 : 0, l.seed ?? 0)
    g.getAttribute('aLevel').setXY(i, spacing, finer)
    const f = l.facing ?? [0, 0, 0]
    g.getAttribute('aFacing').setXYZ(i, f[0], f[1], f[2])
  }
}
