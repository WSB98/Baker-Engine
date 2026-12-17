import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OneFactor,
  OrthographicCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector4,
  WebGLRenderTarget,
  type IUniform,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { wakeBuffers, wakeStrips, type WakeBuffers, type WakeRow, type WakeStyle } from '../physics/wake'

/**
 * The water's disturbance from the hulls on it: their wakes (`physics/wake.ts`) drawn as ribbons into
 * one half-float texture over a square of the water, which the water's own shader reads once a pixel
 * (`rect` maps world x, z to it). Each ribbon's fragment writes what that water adds to the surface (a
 * slope, foam, whatever the game's `shade` says) and they add up, so wakes crossing each other add as
 * waves do. One draw call a frame into the texture, however many hulls; the water pays one texture
 * read. Walking each trail per water pixel instead cost 0.6 ms of GPU time at 2252 by 1689 (an RTX
 * 3080, 3 wakes in view).
 *
 * The square follows what the game asks (`draw`'s `center` and `side`): near the camera, about as wide
 * as the view, so its texels stay near the size of the pixels they serve.
 *
 * Needs a half-float colour target (WebGL 2's `EXT_color_buffer_float` or `EXT_color_buffer_half_float`);
 * where the browser has neither, `ok` is false and `draw` draws nothing.
 */
export interface WakeFieldOptions {
  /** Texels a side. */
  readonly size: number
  /** Trails drawn at once, and moments of each. */
  readonly rows: number
  readonly most: number
  readonly style: WakeStyle
  /**
   * GLSL: the body of the ribbons' fragment shader, writing `vec4 field` from the varyings `vKind`
   * (`STRIP`), `vA` (across, age, speed, along: `WakeBuffers.a`), `vB` (direction, half length, half
   * beam: `WakeBuffers.b`) and the uniform `uTexel` (world units a texel).
   */
  readonly shade: string
  /** GLSL declarations the body needs (its uniforms, functions). */
  readonly head?: string
  readonly uniforms?: Readonly<Record<string, IUniform>>
}

export class WakeField {
  /** The field: x, z the texture's square's corner, then its side twice; uv = (xz - rect.xy) / rect.zw. A side of 0 while nothing is drawn. */
  readonly rect = new Vector4(0, 0, 0, 0)
  readonly ok: boolean
  private readonly target: WebGLRenderTarget
  private readonly buffers: WakeBuffers
  private readonly geometry = new BufferGeometry()
  private readonly material: ShaderMaterial
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly clear = new Color()

  constructor(
    renderer: WebGLRenderer,
    private readonly options: WakeFieldOptions,
  ) {
    const ext = renderer.extensions
    this.ok = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float')
    this.target = new WebGLRenderTarget(options.size, options.size, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false })
    this.buffers = wakeBuffers(options.rows, options.most)
    const g = this.geometry
    g.setAttribute('position', new BufferAttribute(this.buffers.position, 3))
    g.setAttribute('wakeA', new BufferAttribute(this.buffers.a, 4))
    g.setAttribute('wakeB', new BufferAttribute(this.buffers.b, 4))
    g.setIndex(new BufferAttribute(this.buffers.index, 1))
    for (const name of ['position', 'wakeA', 'wakeB'] as const) (g.getAttribute(name) as BufferAttribute).setUsage(DynamicDrawUsage)
    g.getIndex()!.setUsage(DynamicDrawUsage)
    this.material = new ShaderMaterial({
      uniforms: { uRect: { value: this.rect }, uTexel: { value: 0 }, ...options.uniforms },
      // Straight from the water's x, z to the texture: no camera.
      vertexShader: /* glsl */ `
        uniform vec4 uRect;
        attribute vec4 wakeA;
        attribute vec4 wakeB;
        varying float vKind;
        varying vec4 vA;
        varying vec4 vB;
        void main() {
          vKind = position.y;
          vA = wakeA;
          vB = wakeB;
          gl_Position = vec4((position.xz - uRect.xy) / uRect.zw * 2.0 - 1.0, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTexel;
        varying float vKind;
        varying vec4 vA;
        varying vec4 vB;
        ${options.head ?? ''}
        void main() {
          vec4 field = vec4(0.0);
          ${options.shade}
          gl_FragColor = field;
        }`,
      // Added up, signed: a half-float target keeps what goes below 0.
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneFactor,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    })
    const mesh = new Mesh(g, this.material)
    mesh.frustumCulled = false
    this.scene.add(mesh)
  }

  /** The field, for the water's shader. */
  get texture(): Texture {
    return this.target.texture
  }

  /** The game's uniforms, by name. */
  get uniforms(): Record<string, IUniform> {
    return this.material.uniforms
  }

  /**
   * Draws `rows` at stage time `t` into the square `side` wide round `center` (world x, z), and leaves
   * the renderer's target and clear colour as they were. Nothing to draw (or no half-float target)
   * draws nothing and sets `rect`'s side to 0. Returns the trails drawn.
   */
  draw(renderer: WebGLRenderer, rows: readonly WakeRow[], t: number, center: { readonly x: number; readonly z: number }, side: number): number {
    const { vertices, indices, rows: laid } = this.ok && rows.length > 0 ? wakeStrips(rows, t, this.options.style, this.buffers, this.options.most) : { vertices: 0, indices: 0, rows: 0 }
    if (indices === 0) {
      this.rect.set(0, 0, 0, 0)
      return 0
    }
    // The square snapped to whole texels, so a moving camera doesn't shimmer the field.
    const texel = side / this.options.size
    this.rect.set(Math.floor((center.x - side / 2) / texel) * texel, Math.floor((center.z - side / 2) / texel) * texel, side, side)
    this.material.uniforms.uTexel!.value = texel
    const g = this.geometry
    for (const name of ['position', 'wakeA', 'wakeB'] as const) {
      const a = g.getAttribute(name) as BufferAttribute
      a.clearUpdateRanges()
      a.addUpdateRange(0, vertices * a.itemSize)
      a.needsUpdate = true
    }
    const index = g.getIndex()!
    index.clearUpdateRanges()
    index.addUpdateRange(0, indices)
    index.needsUpdate = true
    g.setDrawRange(0, indices)
    const before = renderer.getRenderTarget()
    renderer.getClearColor(this.clear)
    const alpha = renderer.getClearAlpha()
    renderer.setRenderTarget(this.target)
    renderer.setClearColor(0x000000, 0)
    renderer.clear(true, false, false)
    renderer.render(this.scene, this.camera)
    renderer.setRenderTarget(before)
    renderer.setClearColor(this.clear, alpha)
    return laid
  }

  dispose(): void {
    this.target.dispose()
    this.geometry.dispose()
    this.material.dispose()
  }
}
