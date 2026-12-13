import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  BufferGeometry,
  type Camera,
  CineonToneMapping,
  CustomToneMapping,
  DepthTexture,
  Float32BufferAttribute,
  HalfFloatType,
  LinearToneMapping,
  Matrix4,
  Mesh,
  NearestFilter,
  NeutralToneMapping,
  type Object3D,
  OrthographicCamera,
  ReinhardToneMapping,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  type ToneMapping,
  UnsignedByteType,
  Vector2,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { oklchToLinear, type Oklch } from '../math'
import { defined } from '../runtime'
import type { Stage } from './stage'

/** World-space distance fog: none at `near`, all `color` at `far` (world units from the eye). */
export interface PostFog {
  readonly color: Oklch
  readonly near: number
  readonly far: number
}

export interface PostOptions {
  /**
   * About this many rows of pixels, upscaled crisp; 0 is native. The scale is the nearest whole number
   * of canvas pixels per pixel, so every pixel is the same square and the real row count is near, not
   * exactly, this (`PostPipeline.size`).
   */
  readonly height?: number
  /** Levels per color channel, quantized in display space; below 2 is off. */
  readonly posterize?: number
  /** 0..1: how much a 4x4 ordered (Bayer) dither spreads each band before quantizing. Needs `posterize`. */
  readonly dither?: number
  /** 0..1: the opacity of lines drawn at silhouettes and folds, found from depth alone. */
  readonly outline?: number
  readonly outlineColor?: Oklch
  readonly fog?: PostFog | null
  /** 0..1: how dark the corners get. */
  readonly vignette?: number
  /** 0..1: film grain, moving with the stage clock. */
  readonly grain?: number
}

/** Every option filled in. */
export type PostSettings = { readonly [K in keyof PostOptions]-?: Exclude<PostOptions[K], undefined> }

export const POST_DEFAULTS: PostSettings = {
  height: 0,
  posterize: 0,
  dither: 0,
  outline: 0,
  outlineColor: [0.18, 0.02, 260],
  fog: null,
  vignette: 0,
  grain: 0,
}

/** Settings with the options given laid over them; an option left out (or undefined) keeps its value. */
export function mergePost(settings: PostSettings, options: PostOptions): PostSettings {
  return { ...settings, ...defined<PostSettings>(options) }
}

export interface PostSize {
  readonly width: number
  readonly height: number
  /** Canvas pixels per pixel. */
  readonly scale: number
}

/**
 * The internal size for a screen of `width` by `height` device pixels at about `rows` rows. A whole
 * scale keeps every pixel square and the same size, where a fractional one would mix 2- and 3-pixel
 * columns that crawl as the camera moves. The page stretches the remainder: under one pixel of
 * stretch, which nobody sees.
 */
export function postSize(width: number, height: number, rows: number): PostSize {
  if (!(rows > 0) || rows >= height) return { width, height, scale: 1 }
  const scale = Math.max(1, Math.round(height / rows))
  return { width: Math.ceil(width / scale), height: Math.ceil(height / scale), scale }
}

const VERTEX = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`

/**
 * The composite runs once per internal pixel, straight onto a canvas whose drawing buffer is the
 * internal size (`Stage.setBufferScale`); the page upscales it crisp. Running it per screen pixel (as
 * it first did) repeated the same 13 depth reads scale x scale times over: 16 times at 1440p and 360
 * rows, which a software renderer (hardware acceleration off) feels as a frame rate in the teens. A
 * screen-sized buffer with a blit into it still cost a full-screen pass, and the browser reading the
 * whole frame back to composite it. It tone maps and encodes itself (the defines below), so its output
 * is the same whatever three would or wouldn't add for where it draws.
 *
 * Outlines come from depth alone. Depth turned into "nearness" (1/z under perspective, -z under
 * orthographic) is affine across any plane on screen, so its second difference is zero on every flat
 * face whatever its angle, and nonzero only where the surface folds or breaks. That's what a normal
 * buffer would find, without drawing the scene twice. Per neighbor pair (c, n), with b behind c and f
 * beyond n, the second differences at c and n give two measures:
 *   jump  how far n sits off the plane through b and c: a silhouette; c draws it when n is behind
 *   bend  how much the slope changes across the pair (their sum, in which a jump cancels): a fold
 * Both are divided by the step a pixel makes on a surface tilted 45 degrees, so the thresholds mean
 * the same at any resolution and distance: bend is a change in tan(tilt).
 */
const FRAGMENT = /* glsl */ `
  // On the canvas three declares these itself (TONE_MAPPING); in a target it leaves them out.
  #ifndef TONE_MAPPING
  #include <tonemapping_pars_fragment>
  #endif
  uniform sampler2D tColor;
  uniform highp sampler2D tDepth;
  uniform vec2 uSize;
  uniform mat4 uProjInv;
  uniform float uPerspective;
  uniform float uPixel;
  uniform float uPosterize;
  uniform float uDither;
  uniform float uOutline;
  uniform vec3 uOutlineColor;
  uniform float uFog;
  uniform vec3 uFogColor;
  uniform vec2 uFogRange;
  uniform float uVignette;
  uniform float uGrain;
  uniform float uTime;
  uniform vec3 uEdgeColor;
  uniform float uEdge;
  uniform float uStreaks;

  // Bayer's 4x4 ordered-dither matrix.
  const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  // Edge thresholds in slope units (see post.ts): a silhouette is a gap of several pixel-slopes, a
  // fold a change in tan(tilt) of about half (27 degrees, seen face on).
  const float JUMP = 6.0;
  const float BEND = 0.4;

  ivec2 last;

  // Nearness, bigger nearer, affine across any plane on screen under either projection.
  float nearness(ivec2 p) {
    float d = texelFetch(tDepth, p, 0).r;
    vec4 v = uProjInv * vec4(0.0, 0.0, d * 2.0 - 1.0, 1.0);
    float z = -v.z / v.w;
    return uPerspective > 0.5 ? 1.0 / z : -z;
  }

  float edge(ivec2 c, ivec2 o, float qc, float norm) {
    ivec2 b = c - o;
    ivec2 f = c + 2 * o;
    // Near the border the pair has no neighbors on one side; clamping would fake a fold there.
    if (any(lessThan(min(b, f), ivec2(0))) || any(greaterThan(max(b, f), last))) return 0.0;
    float qb = nearness(b);
    float qn = nearness(c + o);
    float qf = nearness(f);
    // How far n and c sit off the planes through their own far sides: lc < 0 is n behind c's plane.
    float lc = (qn - 2.0 * qc + qb) / norm;
    float ln = (qf - 2.0 * qn + qc) / norm;
    // Only c's own prediction decides a silhouette, so the line lands on the near pixel and nowhere
    // else: a pixel two out on the far side sees the jump only in ln.
    float line = smoothstep(JUMP, 2.0 * JUMP, -lc);
    // A fold's line goes on its crest: the nearer pixel of a ridge, the farther of a valley. Exact ties
    // go to one direction so a line is one pixel wide, not two.
    float bend = lc + ln;
    bool tie = qc == qn && o.x + o.y > 0;
    bool mine = bend < 0.0 ? (qc > qn || tie) : (qc < qn || tie);
    // Next to a gap the slopes on either side are different surfaces, not a fold.
    float gap = smoothstep(JUMP, 2.0 * JUMP, max(abs(lc), abs(ln)));
    float fold = mine ? smoothstep(BEND, 2.0 * BEND, abs(bend)) * (1.0 - gap) : 0.0;
    return max(line, fold);
  }

  // lowbias32, Chris Wellons' integer hash (public domain): even grain with no sin() precision trouble.
  uint lowbias32(uint x) {
    x ^= x >> 16;
    x *= 0x7feb352du;
    x ^= x >> 15;
    x *= 0x846ca68bu;
    x ^= x >> 16;
    return x;
  }

  void main() {
    last = ivec2(uSize) - 1;
    ivec2 c = min(ivec2(gl_FragCoord.xy), last);
    vec2 uv = (vec2(c) + 0.5) / uSize;
    vec4 color = texelFetch(tColor, c, 0);
    float d = texelFetch(tDepth, c, 0).r;

    if (uOutline > 0.0) {
      float qc = nearness(c);
      float norm = uPixel * (uPerspective > 0.5 ? qc : 1.0);
      float e = max(
        max(edge(c, ivec2(1, 0), qc, norm), edge(c, ivec2(-1, 0), qc, norm)),
        max(edge(c, ivec2(0, 1), qc, norm), edge(c, ivec2(0, -1), qc, norm)));
      color.rgb = mix(color.rgb, uOutlineColor, e * uOutline);
    }

    if (uFog > 0.0) {
      vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
      v.xyz /= v.w;
      // Distance from the eye, so the fog doesn't slide as a wide perspective view turns (three's own
      // fog is planar). An orthographic camera's eye is parked arbitrarily far back: depth from its plane.
      float dist = uPerspective > 0.5 ? length(v.xyz) : -v.z;
      // The cleared background is infinitely far: the fog swallows the sky.
      float f = d >= 1.0 ? 1.0 : clamp((dist - uFogRange.x) / max(uFogRange.y - uFogRange.x, 1e-4), 0.0, 1.0);
      color = mix(color, vec4(uFogColor, 1.0), f);
    }

    // The scene was rendered linear and untone-mapped into the target: finish it as three would have
    // on the canvas (the defines follow the renderer's tone mapping and output color space).
    gl_FragColor = color;
    #ifdef POST_TONE_MAPPING
    gl_FragColor.rgb = POST_TONE_MAPPING(gl_FragColor.rgb);
    #endif
    #ifdef POST_SRGB
    gl_FragColor = sRGBTransferOETF(gl_FragColor);
    #endif
    // Display space from here, where equal steps look equal: the vignette, grain and bands.
    vec3 col = gl_FragColor.rgb;

    vec2 p = (uv - 0.5) * vec2(uSize.x / uSize.y, 1.0);
    float r = length(p) / length(vec2(0.5 * uSize.x / uSize.y, 0.5));
    if (uVignette > 0.0) col *= 1.0 - uVignette * smoothstep(0.35, 1.0, r);
    if (uEdge > 0.0) col = mix(col, uEdgeColor, uEdge * smoothstep(0.5, 1.05, r));

    if (uStreaks > 0.0) {
      // Speed lines down the screen's sides, clear in the middle: thin bands every 18 pixels sliding
      // down, each column band offset by a hash so they don't march in step.
      float side = smoothstep(0.64, 0.98, abs(uv.x - 0.5) * 2.0);
      uint lane = lowbias32(uint(c.x / 3));
      float band = fract((float(c.y) + uTime * 420.0 + float(lane & 255u)) / 18.0);
      col = mix(col, vec3(0.92, 0.97, 1.0), uStreaks * side * step(band, 0.07) * 0.55);
    }

    if (uGrain > 0.0) {
      // Changes 24 times a second of stage time, like film, rather than with however fast frames come.
      uint h = lowbias32(uint(c.x) + lowbias32(uint(c.y) + lowbias32(uint(uTime * 24.0))));
      col += (float(h) / 4294967295.0 - 0.5) * 0.25 * uGrain;
    }

    if (uPosterize >= 2.0) {
      float n = uPosterize - 1.0;
      float t = (BAYER[(c.y & 3) * 4 + (c.x & 3)] + 0.5) / 16.0 - 0.5;
      col = floor(clamp(col, 0.0, 1.0) * n + 0.5 + t * uDither) / n;
    }

    gl_FragColor.rgb = col;
  }`

/** Three's name for each tone mapping's shader function (tonemapping_pars_fragment). */
const TONE_FUNCTION: Partial<Record<ToneMapping, string>> = {
  [LinearToneMapping]: 'LinearToneMapping',
  [ReinhardToneMapping]: 'ReinhardToneMapping',
  [CineonToneMapping]: 'CineonToneMapping',
  [ACESFilmicToneMapping]: 'ACESFilmicToneMapping',
  [AgXToneMapping]: 'AgXToneMapping',
  [NeutralToneMapping]: 'NeutralToneMapping',
  [CustomToneMapping]: 'CustomToneMapping',
}

/** The composite's defines for a renderer's tone mapping and output color space. */
export const finishDefines = (renderer: Pick<WebGLRenderer, 'toneMapping' | 'outputColorSpace'>): Record<string, string> => {
  const tone = TONE_FUNCTION[renderer.toneMapping]
  return { ...(tone ? { POST_TONE_MAPPING: tone } : {}), ...(renderer.outputColorSpace === SRGBColorSpace ? { POST_SRGB: '' } : {}) }
}

const passUniforms = (target: WebGLRenderTarget, uTime: { value: number }) => ({
  tColor: { value: target.texture },
  tDepth: { value: target.depthTexture },
  uSize: { value: new Vector2(1, 1) },
  uProjInv: { value: new Matrix4() },
  uPerspective: { value: 1 },
  uPixel: { value: 1 },
  uPosterize: { value: 0 },
  uDither: { value: 0 },
  uOutline: { value: 0 },
  uOutlineColor: { value: new Vector3() },
  uFog: { value: 0 },
  uFogColor: { value: new Vector3() },
  uFogRange: { value: new Vector2() },
  uVignette: { value: 0 },
  uGrain: { value: 0 },
  uTime,
  uEdgeColor: { value: new Vector3() },
  uEdge: { value: 0 },
  uStreaks: { value: 0 },
})

/** Linear to display (sRGB) for one channel: the edge glow is mixed in after the encode. */
const encode = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)

/**
 * The stylizing pass: the scene renders at a low internal resolution into a target with depth, and one
 * fullscreen draw at that resolution adds outlines from depth, distance fog, tone mapping, vignette,
 * an edge glow, speed lines, grain, and posterize with an ordered dither, onto a canvas whose drawing
 * buffer is that resolution (the page upscales it crisp). Every option is a uniform, so changing one
 * live never recompiles. Installs itself on the stage (`setPipeline`, `setBufferScale`).
 */
export class PostPipeline {
  private readonly target: WebGLRenderTarget
  private readonly material: ShaderMaterial
  private readonly geometry = new BufferGeometry()
  private readonly quad = new Scene()
  private readonly camera = new OrthographicCamera()
  private readonly uniforms: ReturnType<typeof passUniforms>
  private settings: PostSettings
  private fitted = { width: 0, height: 0, ratio: 0, rows: -1 }
  private current: PostSize = { width: 1, height: 1, scale: 1 }

  constructor(
    readonly stage: Stage,
    options: PostOptions = {},
  ) {
    const { renderer } = stage
    // Half float keeps the scene's light above 1 for the tone mapping, and the darks free of the
    // banding linear values get in 8 bits; 8 bits only where a GPU can't render to half floats.
    const halfFloat = renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float')
    // No MSAA: the look wants hard pixel edges, and a resolved depth would put outlines between surfaces.
    this.target = new WebGLRenderTarget(1, 1, {
      type: halfFloat ? HalfFloatType : UnsignedByteType,
      magFilter: NearestFilter,
      minFilter: NearestFilter,
      generateMipmaps: false,
      depthBuffer: true,
      depthTexture: new DepthTexture(1, 1),
    })
    this.uniforms = passUniforms(this.target, stage.uniforms.uTime)
    this.material = new ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: this.uniforms, defines: finishDefines(renderer), depthTest: false, depthWrite: false,
    })
    // One triangle past the screen's corners covers it with no diagonal seam to shade twice.
    this.geometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
    const mesh = new Mesh(this.geometry, this.material)
    mesh.frustumCulled = false
    this.quad.add(mesh)
    this.settings = POST_DEFAULTS
    this.set(options)
    stage.setPipeline(this.draw)
  }

  /** Change options live (a settings menu); the rest keep their values. */
  set(options: PostOptions): void {
    const s = (this.settings = mergePost(this.settings, options))
    const u = this.uniforms
    u.uPosterize.value = s.posterize >= 2 ? Math.round(s.posterize) : 0
    u.uDither.value = Math.min(1, Math.max(0, s.dither))
    u.uOutline.value = Math.min(1, Math.max(0, s.outline))
    u.uOutlineColor.value.set(...oklchToLinear(s.outlineColor))
    u.uFog.value = s.fog ? 1 : 0
    if (s.fog) {
      u.uFogColor.value.set(...oklchToLinear(s.fog.color))
      u.uFogRange.value.set(s.fog.near, s.fog.far)
    }
    u.uVignette.value = Math.min(1, Math.max(0, s.vignette))
    u.uGrain.value = Math.min(1, Math.max(0, s.grain))
    this.fit()
    this.stage.wake(0, 'post')
  }

  get options(): PostSettings {
    return this.settings
  }

  /**
   * A colored glow in from the screen's edges, `amount` 0..1 (0 for none): an effect the player is
   * under, a hit. Per frame is fine: two uniforms, no allocation. Done here rather than as a page
   * overlay, where a full-screen blurred shadow repaints every frame on a software renderer.
   */
  setEdgeGlow(color: Oklch, amount: number): void {
    const [r, g, b] = oklchToLinear(color)
    this.uniforms.uEdgeColor.value.set(encode(r), encode(g), encode(b))
    this.uniforms.uEdge.value = Math.min(1, Math.max(0, amount))
  }

  /** Speed lines sliding down the screen's sides, 0..1 (0 for none). */
  setStreaks(amount: number): void {
    this.uniforms.uStreaks.value = Math.min(1, Math.max(0, amount))
  }

  /** The internal resolution right now, and canvas pixels per pixel. */
  get size(): PostSize {
    return this.current
  }

  /**
   * `Stage.warm` for a stage drawing through this: three compiles a material differently for a render
   * target (linear, no tone mapping) than for the canvas, so the stage's own warm would compile the
   * variants this never draws. Also compiles the composite, against the canvas where it draws.
   */
  async warm(object: Object3D = this.stage.scene): Promise<void> {
    const { renderer, scene } = this.stage
    // compileAsync builds its programs before it returns, so the target only has to be set around the call.
    renderer.setRenderTarget(this.target)
    const ready = renderer.compileAsync(object, this.stage.activeCamera, scene)
    renderer.setRenderTarget(null)
    await Promise.all([ready, renderer.compileAsync(this.quad, this.camera)])
  }

  /** Take the pass off the stage (it draws straight to the canvas again, at full size) and free its GPU resources. */
  dispose(): void {
    this.stage.setPipeline(null)
    this.stage.setBufferScale(1)
    this.target.depthTexture?.dispose()
    this.target.dispose()
    this.material.dispose()
    this.geometry.dispose()
  }

  private readonly draw = (renderer: WebGLRenderer, scene: Scene, camera: Camera): void => {
    this.fit()
    const u = this.uniforms
    // The camera can change between frames (a look rig set or cleared), and with it the projection.
    u.uProjInv.value = camera.projectionMatrixInverse
    const p = camera.projectionMatrix.elements
    u.uPerspective.value = p[15] === 0 ? 1 : 0
    // A pixel's height at unit depth (perspective) or in world units (orthographic): 2 / P[1][1] spans the view.
    u.uPixel.value = 2 / (p[5]! * this.current.height)
    // Two renders make one frame: count them both, so the stage's draw-call readout stays true.
    const { info } = renderer
    const autoReset = info.autoReset
    info.reset()
    info.autoReset = false
    try {
      renderer.setRenderTarget(this.target)
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      renderer.render(this.quad, this.camera)
    } finally {
      info.autoReset = autoReset
    }
  }

  /**
   * Size the canvas's drawing buffer to the internal resolution, and the target to the buffer; a no-op
   * unless the canvas's size, the pixel ratio, or `height` changed.
   */
  private fit(): void {
    const { canvas } = this.stage
    const ratio = this.stage.displayRatio
    const rows = this.settings.height
    const last = this.fitted
    if (canvas.clientWidth === last.width && canvas.clientHeight === last.height && ratio === last.ratio && rows === last.rows) return
    this.fitted = { width: canvas.clientWidth, height: canvas.clientHeight, ratio, rows }
    const { scale } = postSize(Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio), rows)
    this.stage.setBufferScale(scale)
    const { width, height } = this.stage.renderer.domElement
    this.current = { width: Math.max(1, width), height: Math.max(1, height), scale }
    this.target.setSize(this.current.width, this.current.height)
    this.uniforms.uSize.value.set(this.current.width, this.current.height)
  }
}
