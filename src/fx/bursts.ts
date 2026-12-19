import { PlaneGeometry, Vector3, type IUniform } from 'three'
import { InstancedLayer, type EmitOptions, type LayerHost } from '../render'

/**
 * Bursts: a pool of short-lived sprites (splashes, sparks, shed snow, blown leaves) that move in closed
 * form on the GPU. Each is born with a place, a velocity and a lifetime, then falls under gravity,
 * slows by drag toward the wind's speed, and stops at its floor; nothing runs per frame on the CPU. A
 * ring-mode `InstancedLayer`: one draw call for the pool, the oldest overwritten when it is full.
 */

export type BurstKind = 'dot' | 'ring'

export interface Burst {
  /** Where it starts, world units. */
  readonly x: number
  readonly y: number
  readonly z: number
  /** Its velocity at birth, world units a second. */
  readonly vx: number
  readonly vy: number
  readonly vz: number
  /** It never falls below this height (the ground under it). Default: no floor. */
  readonly floor?: number
  /** World units across: a dot's diameter, a ring's at birth. */
  readonly size: number
  /** How much bigger it is at the end of its life: a splash's ring spreads (default 1). */
  readonly grow?: number
  /** Linear RGB, 0 to 1, and its opacity at birth (default 1); it fades to nothing by the end. */
  readonly color: readonly [number, number, number]
  readonly alpha?: number
  /** A `dot` always faces the camera; a `ring` lies flat, an expanding circle (a splash on water). */
  readonly kind: BurstKind
  /** How fast it takes the air's speed, per second (default 1.5): a flake high, a pebble low. */
  readonly drag?: number
  /** How much of the wind it takes, 0 to 1 (default 1). */
  readonly windiness?: number
}

export interface BurstsOptions {
  /** The most alive at once; size it for the busiest moment. */
  readonly capacity: number
  /** Gravity, world units a second squared, downward (default 9.8). */
  readonly gravity?: number
  /** Draw order among transparent things; higher draws later. */
  readonly renderOrder?: number
}

const KIND: Readonly<Record<BurstKind, number>> = { dot: 0, ring: 1 }
/** Drag below this is treated as this, so the closed form's division stays finite. */
const MIN_DRAG = 0.05

/**
 * Where a burst is `t` seconds after birth, the same sum the vertex shader does: velocity relaxes
 * from its start toward the air's (the wind times `windiness`, plus the terminal fall gravity over
 * drag gives) as e^(-drag t), so its place is the terminal drift plus the start's difference decaying.
 */
export function burstAt(b: Burst, t: number, wind: { readonly x: number; readonly y: number; readonly z: number }, gravity = 9.8): [number, number, number] {
  const k = Math.max(MIN_DRAG, b.drag ?? 1.5)
  const w = b.windiness ?? 1
  const term = [wind.x * w, wind.y * w - gravity / k, wind.z * w]
  const v0 = [b.vx, b.vy, b.vz]
  const decay = (1 - Math.exp(-k * t)) / k
  const p = [b.x, b.y, b.z].map((x0, i) => x0 + term[i]! * t + (v0[i]! - term[i]!) * decay) as [number, number, number]
  if (b.floor !== undefined) p[1] = Math.max(p[1], b.floor)
  return p
}

const VERTEX = /* glsl */ `
  attribute vec4 aFrom;
  attribute vec4 aVel;
  attribute vec4 aLook;
  attribute vec4 aShape;
  attribute vec2 aSpan;
  uniform float uTime;
  uniform float uGravity;
  uniform vec3 uWind;
  varying vec2 vUv;
  varying vec4 vLook;
  varying float vT;
  varying float vKind;
  void main() {
    float t = uTime - aSpan.x;
    vT = t / aSpan.y;
    // The same sum as burstAt (bursts.ts): velocity relaxing toward the air's at rate k.
    float k = max(${MIN_DRAG.toFixed(2)}, aVel.w);
    vec3 term = vec3(uWind.x, uWind.y, uWind.z) * aShape.z - vec3(0.0, uGravity / k, 0.0);
    vec3 p = aFrom.xyz + term * t + (aVel.xyz - term) * (1.0 - exp(-k * t)) / k;
    p.y = max(p.y, aFrom.w);
    float size = aShape.x * mix(1.0, aShape.w, clamp(vT, 0.0, 1.0));
    vUv = position.xy;
    vLook = aLook;
    vKind = aShape.y;
    if (aShape.y > 0.5) {
      // A ring: flat on the ground, spreading.
      gl_Position = projectionMatrix * viewMatrix * vec4(p + vec3(position.x, 0.0, -position.y) * size * 0.5, 1.0);
    } else {
      vec4 view = viewMatrix * vec4(p, 1.0);
      view.xy += position.xy * size * 0.5;
      gl_Position = projectionMatrix * view;
    }
  }`

const FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vLook;
  varying float vT;
  varying float vKind;
  void main() {
    if (vT < 0.0 || vT > 1.0) discard;
    float r = length(vUv);
    float shape = vKind > 0.5
      ? smoothstep(0.72, 0.86, r) * (1.0 - smoothstep(0.9, 1.0, r))
      : 1.0 - smoothstep(0.55, 1.0, r);
    float a = vLook.a * shape * (1.0 - vT);
    if (a < 0.004) discard;
    gl_FragColor = vec4(vLook.rgb, a);
  }`

export class Bursts {
  readonly mesh: InstancedLayer<Burst, 'aFrom' | 'aVel' | 'aLook' | 'aShape'>['mesh']
  /** The air's speed, world units a second: set it each frame from the game's wind. */
  readonly wind: Vector3
  private readonly layer: InstancedLayer<Burst, 'aFrom' | 'aVel' | 'aLook' | 'aShape'>

  constructor(host: LayerHost, options: BurstsOptions) {
    const wind: IUniform<Vector3> = { value: new Vector3() }
    this.wind = wind.value
    this.layer = new InstancedLayer<Burst, 'aFrom' | 'aVel' | 'aLook' | 'aShape'>(host, {
      mode: 'ring',
      geometry: new PlaneGeometry(2, 2),
      capacity: options.capacity,
      attributes: { aFrom: 4, aVel: 4, aLook: 4, aShape: 4 },
      renderOrder: options.renderOrder ?? 1,
      uniforms: { uGravity: { value: options.gravity ?? 9.8 }, uWind: wind },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      write: (b, i, a) => {
        a.aFrom.setXYZW(i, b.x, b.y, b.z, b.floor ?? -1e9)
        a.aVel.setXYZW(i, b.vx, b.vy, b.vz, b.drag ?? 1.5)
        a.aLook.setXYZW(i, b.color[0], b.color[1], b.color[2], b.alpha ?? 1)
        a.aShape.setXYZW(i, b.size, KIND[b.kind], b.windiness ?? 1, b.grow ?? 1)
      },
    })
    this.mesh = this.layer.mesh
    this.mesh.name = 'bursts'
  }

  get capacity(): number {
    return this.layer.capacity
  }

  /**
   * Play one burst for `seconds`, from `at` (stage seconds, default now). `keepAwake: false` lets a
   * steady emitter play on the frames ambient motion draws anyway (`InstancedLayer.emit`).
   */
  emit(b: Burst, seconds: number, at?: number, options?: EmitOptions): void {
    this.layer.emit(b, seconds, at, options)
  }

  clear(): void {
    this.layer.clear()
  }

  dispose(): void {
    this.layer.dispose()
  }
}
