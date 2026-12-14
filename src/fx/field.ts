import {
  AdditiveBlending,
  Color,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  type IUniform,
  type Texture,
  type WebGLRenderer,
} from 'three'

/**
 * A painted field: one number per texel over a square window of the world, kept on the GPU and changed
 * by passes, for marks that build and fade (snow trodden into trails; later trampled grass, mud,
 * scorch). Its window follows the camera: what scrolls out of it is dropped back to nothing, so work is
 * spent only where someone is looking and the rest of the world keeps its unmarked, static state.
 * - `stamp` adds soft round splats at points: one instanced draw for any number.
 * - `relax` takes every texel back toward nothing at a rate.
 * - `follow` slides the window, keeping what is still inside it.
 * Readers sample `texture` with `FIELD_GLSL` and the `rect` uniform. Values are 0 to 1.
 */

export interface FieldOptions {
  /** Texels across the window (it is square). */
  readonly size: number
  /** World units across the window. */
  readonly extent: number
  /** The most splats one `stamp` draws. */
  readonly splats?: number
}

export interface Splat {
  readonly x: number
  readonly z: number
  /** World units, to where the splat fades to nothing. */
  readonly radius: number
  /** How much it adds at its middle, 0 to 1. */
  readonly amount: number
}

/**
 * GLSL for readers: the field's value at a world point, fading to nothing over the window's outer
 * tenth so its edge never shows. Declare `uniform sampler2D <name>; uniform vec4 <rect>;` and call
 * `fieldAt(<name>, <rect>, worldXZ)`.
 */
export const FIELD_GLSL = /* glsl */ `
  float fieldAt(sampler2D field, vec4 rect, vec2 xz) {
    vec2 uv = (xz - rect.xy) / rect.zw;
    vec2 edge = min(uv, 1.0 - uv);
    float fade = smoothstep(0.0, 0.1, min(edge.x, edge.y));
    return fade > 0.0 ? texture2D(field, uv).r * fade : 0.0;
  }`

/**
 * Where the window stands to hold `x, z` in its middle: its corner snapped to whole texels, so a
 * slide moves content by whole texels and never blurs it.
 */
export function windowAt(x: number, z: number, extent: number, size: number): { readonly x0: number; readonly z0: number } {
  const texel = extent / size
  return { x0: Math.round((x - extent / 2) / texel) * texel, z0: Math.round((z - extent / 2) / texel) * texel }
}

/** An 8-bit field changes in steps of 1/255: a smaller relax is saved up until it makes one. */
export function relaxStep(owed: number, amount: number, fine: boolean): { readonly apply: number; readonly owed: number } {
  if (fine) return { apply: amount, owed: 0 }
  const total = owed + amount
  const steps = Math.floor(total * 255) / 255
  return { apply: steps, owed: total - steps }
}

const QUAD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`

const SHIFT_FRAGMENT = /* glsl */ `
  uniform sampler2D uFrom;
  uniform vec2 uOffset;
  uniform float uRelax;
  varying vec2 vUv;
  void main() {
    vec2 uv = vUv + uOffset;
    float v = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? 0.0 : texture2D(uFrom, uv).r;
    gl_FragColor = vec4(max(0.0, v - uRelax), 0.0, 0.0, 1.0);
  }`

const SPLAT_VERTEX = /* glsl */ `
  attribute vec4 aSplat;
  uniform vec4 uRect;
  varying vec2 vUv;
  varying float vAmount;
  void main() {
    vUv = position.xy;
    vAmount = aSplat.w;
    vec2 xz = aSplat.xy + position.xy * aSplat.z;
    vec2 uv = (xz - uRect.xy) / uRect.zw;
    gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  }`

const SPLAT_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying float vAmount;
  void main() {
    float r = length(vUv);
    float a = vAmount * (1.0 - smoothstep(0.3, 1.0, r));
    gl_FragColor = vec4(a, 0.0, 0.0, 1.0);
  }`

export class PaintedField {
  /** The window's world rectangle (x0, z0, width, depth), for readers' shaders. */
  readonly rect: IUniform<Vector4>
  /** The field now, for readers' shaders: the same object every frame, its texture swapped under it. */
  readonly map: IUniform<Texture>
  /** True when the field holds fine values (half floats); false on GPUs that can only render bytes. */
  readonly fine: boolean
  private targets: [WebGLRenderTarget, WebGLRenderTarget]
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly quad: Mesh
  private readonly shift: ShaderMaterial
  private readonly splats: Mesh
  private readonly splatAt: InstancedBufferAttribute
  private owed = 0

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly options: FieldOptions,
  ) {
    this.fine = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float')
    const target = () =>
      new WebGLRenderTarget(options.size, options.size, {
        format: RGBAFormat,
        type: this.fine ? HalfFloatType : UnsignedByteType,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        depthBuffer: false,
      })
    this.targets = [target(), target()]
    this.rect = { value: new Vector4(0, 0, options.extent, options.extent) }
    this.map = { value: this.targets[0].texture }
    this.shift = new ShaderMaterial({
      uniforms: { uFrom: { value: null }, uOffset: { value: new Vector2() }, uRelax: { value: 0 } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: SHIFT_FRAGMENT,
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.shift)
    this.quad.frustumCulled = false
    const capacity = options.splats ?? 256
    const geometry = new InstancedBufferGeometry()
    geometry.copy(new PlaneGeometry(2, 2) as unknown as InstancedBufferGeometry)
    this.splatAt = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    geometry.setAttribute('aSplat', this.splatAt)
    geometry.instanceCount = 0
    this.splats = new Mesh(
      geometry,
      new ShaderMaterial({
        uniforms: { uRect: this.rect },
        vertexShader: SPLAT_VERTEX,
        fragmentShader: SPLAT_FRAGMENT,
        blending: AdditiveBlending,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    )
    this.splats.frustumCulled = false
    this.clear()
  }

  /** Slide the window to hold `x, z` in its middle, keeping what is still inside, and relax by `relax`. */
  follow(x: number, z: number, relax = 0): void {
    const next = windowAt(x, z, this.options.extent, this.options.size)
    const r = this.rect.value
    const dx = (next.x0 - r.x) / this.options.extent
    const dz = (next.z0 - r.y) / this.options.extent
    const step = relaxStep(this.owed, relax, this.fine)
    this.owed = step.owed
    if (dx === 0 && dz === 0 && step.apply === 0) return
    r.x = next.x0
    r.y = next.z0
    this.pass(dx, dz, step.apply)
  }

  /** Take every texel back toward nothing by `amount`. */
  relax(amount: number): void {
    const step = relaxStep(this.owed, amount, this.fine)
    this.owed = step.owed
    if (step.apply > 0) this.pass(0, 0, step.apply)
  }

  /** Add soft round splats (beyond the capacity, the rest are dropped). */
  stamp(splats: readonly Splat[]): void {
    const count = Math.min(splats.length, this.splatAt.count)
    if (!count) return
    for (let i = 0; i < count; i++) {
      const s = splats[i]!
      this.splatAt.setXYZW(i, s.x, s.z, s.radius, s.amount)
    }
    this.splatAt.needsUpdate = true
    ;(this.splats.geometry as InstancedBufferGeometry).instanceCount = count
    this.draw(this.splats, this.targets[0], false)
  }

  /** Empty the field. */
  clear(): void {
    const r = this.renderer
    const was = r.getRenderTarget()
    const color = r.getClearColor(CLEAR)
    const alpha = r.getClearAlpha()
    r.setClearColor(0x000000, 0)
    for (const t of this.targets) {
      r.setRenderTarget(t)
      r.clear(true, false, false)
    }
    r.setClearColor(color, alpha)
    r.setRenderTarget(was)
  }

  dispose(): void {
    for (const t of this.targets) t.dispose()
    this.quad.geometry.dispose()
    this.shift.dispose()
    this.splats.geometry.dispose()
    ;(this.splats.material as ShaderMaterial).dispose()
  }

  /** Copy the field into the other target, offset and relaxed, and make that the field. */
  private pass(dx: number, dz: number, relax: number): void {
    const [from, to] = this.targets
    const u = this.shift.uniforms
    u.uFrom!.value = from.texture
    ;(u.uOffset!.value as Vector2).set(dx, dz)
    u.uRelax!.value = relax
    this.draw(this.quad, to, true)
    this.targets = [to, from]
    this.map.value = to.texture
  }

  private draw(mesh: Mesh, target: WebGLRenderTarget, clear: boolean): void {
    const r = this.renderer
    const was = r.getRenderTarget()
    const autoClear = r.autoClear
    // A clear colour of zero in this target only; the stage's own clear colour is put back.
    const color = r.getClearColor(CLEAR)
    const alpha = r.getClearAlpha()
    r.autoClear = false
    r.setRenderTarget(target)
    if (clear) {
      r.setClearColor(0x000000, 0)
      r.clear(true, false, false)
      r.setClearColor(color, alpha)
    }
    this.scene.add(mesh)
    r.render(this.scene, this.camera)
    this.scene.remove(mesh)
    r.setRenderTarget(was)
    r.autoClear = autoClear
  }
}

const CLEAR = new Color()
