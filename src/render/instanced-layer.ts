import {
  InstancedBufferAttribute,
  InstancedMesh,
  ShaderMaterial,
  type BufferGeometry,
  type IUniform,
  type ShaderMaterialParameters,
} from 'three'

/** What a layer needs from its stage: the clock, a way to keep frames coming, and the shared time uniform. */
export interface LayerHost {
  now(): number
  wake(until?: number): void
  readonly uniforms: { readonly uTime: IUniform<number> }
}

/** Per-instance attributes by name, each 1 to 4 floats wide. */
export type AttributeSizes<Name extends string> = Readonly<Record<Name, 1 | 2 | 3 | 4>>

interface BaseSpec<Item, Name extends string> {
  /** The shape every instance draws: a quad, a ribbon, a sphere. */
  readonly geometry: BufferGeometry
  readonly capacity: number
  readonly attributes: AttributeSizes<Name>
  /**
   * GLSL. The layer always supplies `uTime` (stage seconds) and, in ring mode, `aSpan`; declare
   * them (`uniform float uTime;`, `attribute vec2 aSpan;`) along with the attributes you listed.
   */
  readonly vertexShader: string
  readonly fragmentShader: string
  readonly uniforms?: Readonly<Record<string, IUniform>>
  /** Blending and depth. Default: transparent with depth writes off, which suits most overlays. */
  readonly material?: Omit<ShaderMaterialParameters, 'vertexShader' | 'fragmentShader' | 'uniforms'>
  /** Draw order among transparent layers; higher draws later (on top). */
  readonly renderOrder?: number
  /** Write one item's attributes at instance `i`. Called once per item per sync or emit; no allocation needed. */
  write(item: Item, i: number, attributes: Readonly<Record<Name, InstancedBufferAttribute>>): void
}

/**
 * Sync mode: the layer mirrors a list. Each `sync(items)` rewrites every instance (health bars,
 * shields, highlighted tiles): cheap, since a few dozen attribute writes is nothing per update.
 */
export interface SyncSpec<Item, Name extends string> extends BaseSpec<Item, Name> {
  readonly mode: 'sync'
}

/**
 * Ring mode: fire and forget. Each `emit` claims the next slot in a ring and stamps its start
 * time and duration into the built-in `aSpan` attribute (vec2: start, seconds); the shader animates
 * it against `uTime` with `t = (uTime - aSpan.x) / aSpan.y`, and nothing runs per frame on the CPU.
 * When the ring is full the oldest is overwritten, so size it for the busiest moment.
 */
export interface RingSpec<Item, Name extends string> extends BaseSpec<Item, Name> {
  readonly mode: 'ring'
}

export type LayerSpec<Item, Name extends string> = SyncSpec<Item, Name> | RingSpec<Item, Name>

/** How a ring-mode `emit` treats the stage. */
export interface EmitOptions {
  /** Keep the stage drawing at its full rate until the item ends. Default true. */
  readonly keepAwake?: boolean
}

/** Far enough in the past that any `t` computed from it is long finished: an empty ring slot. */
const NEVER = -1e6

/**
 * One draw call for any number of similar things: the engine's batching primitive. A layer is an
 * `InstancedMesh` over one geometry with a `ShaderMaterial` and per-instance attributes, in one of
 * two modes (sync or ring). Effects, bars, markers, auras and sprites are all specs of this.
 */
export class InstancedLayer<Item, Name extends string = string> {
  readonly mesh: InstancedMesh
  readonly attributes: Readonly<Record<Name, InstancedBufferAttribute>>
  private readonly span: InstancedBufferAttribute | null
  private next = 0

  constructor(
    private readonly host: LayerHost,
    private readonly spec: LayerSpec<Item, Name>,
  ) {
    const { geometry, capacity } = spec
    const attributes = {} as Record<Name, InstancedBufferAttribute>
    for (const [name, size] of Object.entries(spec.attributes) as [Name, 1 | 2 | 3 | 4][]) {
      attributes[name] = new InstancedBufferAttribute(new Float32Array(capacity * size), size)
      geometry.setAttribute(name, attributes[name])
    }
    this.attributes = attributes
    this.span = spec.mode === 'ring' ? new InstancedBufferAttribute(new Float32Array(capacity * 2).fill(NEVER), 2) : null
    if (this.span) geometry.setAttribute('aSpan', this.span)

    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      ...spec.material,
      uniforms: { ...spec.uniforms, uTime: host.uniforms.uTime },
      vertexShader: spec.vertexShader,
      fragmentShader: spec.fragmentShader,
    })
    this.mesh = new InstancedMesh(geometry, material, capacity)
    // Instances are placed by attributes the CPU bounds never see, so culling would hide live ones.
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = spec.renderOrder ?? 0
    this.mesh.count = spec.mode === 'ring' ? capacity : 0
  }

  get capacity(): number {
    return this.spec.capacity
  }

  /** Sync mode: show exactly these items (beyond capacity they are dropped). */
  sync(items: readonly Item[]): void {
    if (this.spec.mode !== 'sync') throw new Error('sync() is for sync-mode layers; ring layers emit()')
    const count = Math.min(items.length, this.spec.capacity)
    for (let i = 0; i < count; i++) this.spec.write(items[i]!, i, this.attributes)
    this.mesh.count = count
    this.touch()
    this.host.wake()
  }

  /**
   * Ring mode: play one item from `at` (stage seconds, default now) for `seconds`. Keeps the stage
   * rendering at its full rate until it ends, unless `keepAwake` is false: then it asks for one frame
   * only, and the item plays on the frames the stage draws anyway. That is for a steady emitter on a
   * scene ambient motion already redraws (spray off a moving bow), which would otherwise hold the
   * stage at the display's rate for as long as it emits, whatever the ambient rate.
   */
  emit(item: Item, seconds: number, at = this.host.now(), { keepAwake = true }: EmitOptions = {}): void {
    if (!this.span) throw new Error('emit() is for ring-mode layers; sync layers sync()')
    const i = this.next
    this.next = (this.next + 1) % this.spec.capacity
    this.spec.write(item, i, this.attributes)
    this.span.setXY(i, at, seconds)
    this.touch()
    this.host.wake(keepAwake ? at + seconds : 0)
  }

  /** Empty the layer: a sync layer shows nothing, a ring layer's live items vanish. */
  clear(): void {
    if (this.span) {
      ;(this.span.array as Float32Array).fill(NEVER)
      this.span.needsUpdate = true
    } else this.mesh.count = 0
    this.host.wake()
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as ShaderMaterial).dispose()
    this.mesh.dispose()
  }

  private touch(): void {
    for (const attribute of Object.values<InstancedBufferAttribute>(this.attributes)) attribute.needsUpdate = true
    if (this.span) this.span.needsUpdate = true
  }
}
