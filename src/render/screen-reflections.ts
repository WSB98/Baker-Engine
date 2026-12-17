import { ExternalTexture, Matrix4, SRGBColorSpace, Vector2, type Camera, type Object3D, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import type { Pipeline, Stage } from './stage'

/**
 * The frame drawn so surfaces can reflect what is on screen (screen-space reflection), through the
 * stage's `Pipeline`. Three steps instead of one draw:
 * 1. Everything but the late objects (`late`, and anything transparent), onto the canvas as the stage
 *    draws it.
 * 2. The canvas's colour and depth copied by `blitFramebuffer` into two textures this module makes
 *    with the renderer's own WebGL context and owns: a copy, not a draw (no draw call, no full-screen
 *    pass), the canvas's MSAA resolved on the way. Three is handed them as `ExternalTexture`s, so it
 *    binds them and never uploads, sizes or frees them.
 * 3. The late objects onto the canvas, depth-tested as before. A reflecting surface among them reads
 *    the copy (`uniforms`, through `screenRayGlsl`) to march its reflected rays.
 * Every object is still drawn once. Only public three APIs are used: `getContext`, `ExternalTexture`,
 * `resetState` (`docs/modules/render.md`, "Screen reflections").
 *
 * Where the browser refuses the copy (a blit copies depth only between the same formats, and the
 * canvas's depth format is the browser's choice), the frame goes back to the stage's own for good and
 * `onRefused` is called: the caller keeps its surfaces as they were. Perspective cameras only; under
 * any other the frame is drawn the stage's way.
 */

/** The layer late objects are moved to while a frame draws, alone: the last of three's 32. */
const LATE = 31

/** Frames between scans for transparent objects, which come and go (lights, weather, a fading chunk). */
const RESCAN = 30

export interface ScreenReflectionsOptions {
  /** The reflecting surfaces, drawn after the copy with anything transparent. */
  readonly late: readonly Object3D[]
  /** Called once if this browser refuses the copy; the stage's own frame is back by then. */
  readonly onRefused?: () => void
}

/** What a frame needs of the stage: the scene, and a pipeline slot. */
export type ReflectionStage = Pick<Stage, 'setPipeline'>

export class ScreenReflections {
  /**
   * For the reflecting surface's shader (`screenRayGlsl`): the copy's colour and depth, the camera's
   * projection times its view, its near and far, and whether the colour is sRGB-encoded (1) or linear
   * (0), as the canvas is drawn.
   */
  readonly uniforms = {
    uSceneColor: { value: new ExternalTexture() },
    uSceneDepth: { value: new ExternalTexture() },
    uSceneViewProj: { value: new Matrix4() },
    uSceneNearFar: { value: new Vector2(0.1, 1000) },
    uSceneEncoded: { value: 1 },
  }

  private readonly late: readonly Object3D[]
  private readonly onRefused: () => void
  private readonly size = new Vector2()
  /** The copy: made with the renderer's context on the first frame and at each new size, owned here. */
  private gl: WebGL2RenderingContext | null = null
  private fbo: WebGLFramebuffer | null = null
  private color: WebGLTexture | null = null
  private depth: WebGLTexture | null = null
  private width = 0
  private height = 0
  /** The canvas whose context the copy lives in, watched for a lost and restored context. */
  private canvas: HTMLCanvasElement | null = null
  /** The objects drawn late this frame, and their own layers to put back. */
  private moved: Object3D[] = []
  private readonly masks: number[] = []
  private framesSinceScan = Infinity
  private on = false
  private checked = false
  private refusedNow = false

  constructor(
    private readonly stage: ReflectionStage,
    { late, onRefused = () => {} }: ScreenReflectionsOptions,
  ) {
    this.late = late
    this.onRefused = onRefused
  }

  /** Whether the frames are drawn this way now. */
  get running(): boolean {
    return this.on
  }

  /** Whether this browser refused the copy; then `start` does nothing. */
  get refused(): boolean {
    return this.refusedNow
  }

  /** Draw the stage's frames this way from now on; false if this browser refused the copy. */
  start(): boolean {
    if (this.refusedNow) return false
    if (!this.on) {
      this.on = true
      this.stage.setPipeline(this.draw)
    }
    return true
  }

  /** Back to the stage's own frame. */
  stop(): void {
    if (!this.on) return
    this.on = false
    this.stage.setPipeline(null)
    this.framesSinceScan = Infinity
  }

  /** Stops, and frees the copy's textures and framebuffer. */
  dispose(): void {
    this.stop()
    this.free()
    this.canvas?.removeEventListener('webglcontextlost', this.lost)
    this.canvas?.removeEventListener('webglcontextrestored', this.restored)
    this.canvas = null
    this.uniforms.uSceneColor.value.dispose()
    this.uniforms.uSceneDepth.value.dispose()
  }

  /** The context is gone, and the copy's GL objects with it: forget them; the next frame makes them anew. */
  private readonly lost = (): void => {
    this.fbo = this.color = this.depth = null
    this.width = this.height = 0
    this.uniforms.uSceneColor.value.sourceTexture = null
    this.uniforms.uSceneDepth.value.sourceTexture = null
  }

  /** A new context may answer the copy differently: check its first blit again. */
  private readonly restored = (): void => {
    this.lost()
    this.checked = false
  }

  private free(): void {
    const gl = this.gl
    if (gl && !gl.isContextLost()) {
      gl.deleteFramebuffer(this.fbo)
      gl.deleteTexture(this.color)
      gl.deleteTexture(this.depth)
    }
    this.lost()
  }

  /**
   * The copy's two textures at the drawing buffer's size, and a framebuffer holding them: 8-bit colour
   * and the depth as DEPTH24_STENCIL8, the formats a blit from the canvas needs. Chrome on Windows keeps
   * the canvas's depth as DEPTH24_STENCIL8 though the context asks for no stencil (2026-12-16: a blit
   * to DEPTH_COMPONENT16, 24 and 32F was refused). Binding them moves state three keeps a cache of, so
   * the cache is reset after (`resetState`); this runs on the first frame and at each new size only.
   * False if the framebuffer is not complete.
   */
  private allocate(renderer: WebGLRenderer, width: number, height: number): boolean {
    this.free()
    const gl = renderer.getContext() as WebGL2RenderingContext
    this.gl = gl
    const texture = (internal: number, filter: number): WebGLTexture => {
      const t = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texStorage2D(gl.TEXTURE_2D, 1, internal, width, height)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      return t
    }
    this.color = texture(gl.RGBA8, gl.LINEAR)
    this.depth = texture(gl.DEPTH24_STENCIL8, gl.NEAREST)
    gl.bindTexture(gl.TEXTURE_2D, null)
    this.fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.color, 0)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, this.depth, 0)
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    renderer.resetState()
    this.width = width
    this.height = height
    this.uniforms.uSceneColor.value.sourceTexture = this.color
    this.uniforms.uSceneDepth.value.sourceTexture = this.depth
    if (!this.canvas) {
      this.canvas = renderer.domElement
      this.canvas.addEventListener('webglcontextlost', this.lost)
      this.canvas.addEventListener('webglcontextrestored', this.restored)
    }
    return complete
  }

  /** The late objects now: the named surfaces, and everything with a transparent material. */
  private scan(scene: Scene): void {
    const found = new Set<Object3D>(this.late)
    scene.traverse((o) => {
      const material = (o as { material?: { transparent?: boolean } | readonly { transparent?: boolean }[] }).material
      if (!material) return
      if ((Array.isArray(material) ? material : [material]).some((m) => m.transparent)) found.add(o)
    })
    this.moved = [...found]
  }

  private readonly draw: Pipeline = (renderer: WebGLRenderer, scene: Scene, camera: Camera): void => {
    const lens = camera as PerspectiveCamera
    // While the context is lost nothing can be made or checked (a framebuffer is never complete then):
    // the stage's way until it is restored, not a refusal.
    if (!lens.isPerspectiveCamera || (renderer.getContext() as WebGL2RenderingContext).isContextLost()) {
      renderer.render(scene, camera)
      return
    }
    if (this.framesSinceScan++ >= RESCAN) {
      this.scan(scene)
      this.framesSinceScan = 0
    }
    renderer.getDrawingBufferSize(this.size)
    if (this.width !== this.size.x || this.height !== this.size.y || this.gl !== renderer.getContext()) {
      if (!this.allocate(renderer, this.size.x, this.size.y)) {
        this.refuse()
        renderer.render(scene, camera)
        return
      }
    }
    const u = this.uniforms
    u.uSceneViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    u.uSceneNearFar.value.set(lens.near, lens.far)
    u.uSceneEncoded.value = renderer.outputColorSpace === SRGBColorSpace ? 1 : 0

    const { info } = renderer
    const autoReset = info.autoReset
    const autoClear = renderer.autoClear
    const mask = camera.layers.mask
    const background = scene.background
    for (let i = 0; i < this.moved.length; i++) {
      this.masks[i] = this.moved[i]!.layers.mask
      this.moved[i]!.layers.set(LATE)
    }
    info.reset()
    info.autoReset = false
    try {
      // 1. Everything but the late objects, as the stage draws it.
      camera.layers.mask = mask & ~(1 << LATE)
      renderer.setRenderTarget(null)
      renderer.render(scene, camera)
      // 2. The canvas's colour and depth into the copy's textures.
      if (!this.copy()) this.refuse()
      // 3. The late objects over it, nothing cleared.
      renderer.autoClear = false
      scene.background = null
      camera.layers.set(LATE)
      renderer.render(scene, camera)
    } finally {
      camera.layers.mask = mask
      renderer.autoClear = autoClear
      scene.background = background
      info.autoReset = autoReset
      // Every object on its own layers again between frames, so a raycast or another pass sees it.
      for (let i = 0; i < this.moved.length; i++) this.moved[i]!.layers.mask = this.masks[i]!
    }
  }

  /** Refused: this frame and every one after it the stage's own way, the surfaces as they were. */
  private refuse(): void {
    this.refusedNow = true
    this.on = false
    this.stage.setPipeline(null)
    this.onRefused()
  }

  /**
   * The blit, in raw GL: three has no copy from the canvas's depth. Afterwards the framebuffers are as
   * three's state cache holds them after drawing to the canvas: draw and read both the canvas (three
   * binds its read framebuffer back to the canvas after each of its own uses). No texture unit is
   * touched here. Rebinding was chosen over `resetState` on numbers: the same GPU time, and resetState
   * up to 0.4 ms more of the CPU's frame (2026-12-16). The first blit is checked; false if refused.
   */
  private copy(): boolean {
    const gl = this.gl!
    // Errors from before are not this blit's.
    if (!this.checked) for (let i = 0; i < 8 && gl.getError() !== gl.NO_ERROR; i++);
    const { width, height } = this
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fbo)
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    if (this.checked) return true
    this.checked = true
    return gl.getError() === gl.NO_ERROR
  }
}

/**
 * GLSL for a surface drawn late (`ScreenReflections`): its uniforms, and
 * `vec4 screenHit(vec3 p, vec3 r, float reach)`, the ray from world point `p` along `r` through what
 * is on screen: xy the screen point where it first passes behind a surface, z 1 if that is a hit (0 if
 * it left the screen, went past `reach` world units, or slipped behind something thicker than its
 * step, which is hidden, not hit), w the share of the reach it took. `vec3 sceneColorAt(vec2 uv)` is
 * the copy's colour there, as linear light. `steps` grow with distance, so a reflection's foot is the
 * sharpest; `halvings` then find where it crossed.
 *
 * The ray is projected once (its start and direction in clip space, where it is still a straight
 * line), so each step is a multiply-add, and depth is read with `textureLod`: a plain `texture()` in a
 * loop that can end early makes D3D's compiler unroll it. Written the first way, the shader cost 0.24
 * to 0.74 ms more at 2560 by 1440 with the march skipped (2026-12-16). The copy's colour is the
 * canvas's, tone-mapped: with `NeutralToneMapping`, the same below 0.76.
 */
export function screenRayGlsl(steps = 20, halvings = 4): string {
  const n = Math.max(1, Math.round(steps))
  const h = Math.max(0, Math.round(halvings))
  return /* glsl */ `
  uniform sampler2D uSceneColor;
  uniform sampler2D uSceneDepth;
  uniform mat4 uSceneViewProj;
  uniform vec2 uSceneNearFar;
  uniform float uSceneEncoded;
  vec3 sceneColorAt(vec2 uv) {
    vec3 c = textureLod(uSceneColor, uv, 0.0).rgb;
    if (uSceneEncoded < 0.5) return c;
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
  }
  // Distance from the eye along its view, world units, of a depth-buffer value.
  float sceneDistance(float d) {
    float z = d * 2.0 - 1.0;
    float n = uSceneNearFar.x;
    float f = uSceneNearFar.y;
    return 2.0 * n * f / (f + n - z * (f - n));
  }
  // How far the ray's point t along lies behind what the screen shows there (positive: behind), and its screen point.
  float behindAt(vec4 c0, vec4 dc, float t, out vec2 uv) {
    vec4 c = c0 + dc * t;
    uv = c.xy / c.w * 0.5 + 0.5;
    return c.w - sceneDistance(textureLod(uSceneDepth, uv, 0.0).r);
  }
  vec4 screenHit(vec3 p, vec3 r, float reach) {
    vec4 c0 = uSceneViewProj * vec4(p, 1.0);
    vec4 dc = uSceneViewProj * vec4(r, 0.0);
    float last = 0.0;
    vec2 uv = vec2(0.5);
    for (int i = 1; i <= ${n}; i++) {
      float t = reach * pow(float(i) / ${n}.0, 1.5);
      float behind = behindAt(c0, dc, t, uv);
      if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(clamp(uv, 0.0, 1.0), 0.0, 1.0);
      if (behind > 0.0) {
        float a = last;
        float b = t;
        for (int j = 0; j < ${h}; j++) {
          float m = 0.5 * (a + b);
          if (behindAt(c0, dc, m, uv) > 0.0) b = m;
          else a = m;
        }
        behind = behindAt(c0, dc, b, uv);
        return vec4(uv, behind < max(0.03, 2.0 * (t - last)) ? 1.0 : 0.0, b / reach);
      }
      last = t;
    }
    return vec4(uv, 0.0, 1.0);
  }`
}
