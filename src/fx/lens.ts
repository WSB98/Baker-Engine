import { Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, type Camera, type IUniform, type OrthographicCamera, type PerspectiveCamera } from 'three'

/**
 * Rain and snow close to the lens: one full-screen draw, last, over everything. Up close, parallax
 * makes falling things fast and thin, which is what reads as rain from a camera high over a miniature
 * world (true-scale rain far below it looks slow and large); the world shows the weather by what it
 * does to surfaces. Three depths of streaks or flakes, each sliding with the camera's movement by its
 * own depth, so they read as in the air rather than on the glass, slanted by the wind seen from the
 * camera. Procedural (a hashed grid per depth): no textures, no instances.
 */

export type LensKind = 'rain' | 'snow'

/** How far in front of the lens each of the three depths stands, world units: the parallax of each. */
export const LENS_DEPTHS = [1.5, 3, 6] as const

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`

const FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uAmount;
  uniform float uSnow;
  uniform float uAspect;
  uniform vec2 uSlant;
  uniform vec2 uShift[3];
  uniform vec3 uColor;
  varying vec2 vUv;
  vec3 hash3(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.xxy + q.yzz) * q.zyx);
  }
  // One depth: k 0 nearest (few, large, fast) to 2 farthest (many, small, slower).
  float layer(vec2 uv, float k) {
    float cells = mix(mix(10.0, 34.0, k * 0.5), mix(11.0, 30.0, k * 0.5), uSnow);
    float speed = mix(mix(2.6, 1.5, k * 0.5), mix(0.28, 0.16, k * 0.5), uSnow);
    // Lean the grid with the wind: x slides as y falls.
    vec2 p = uv * vec2(uAspect, 1.0);
    p.x -= p.y * uSlant.x;
    p *= cells;
    p.y += uTime * speed * cells;
    vec2 cell = floor(p);
    vec3 h = hash3(cell + k * 57.0);
    if (h.z > uAmount * mix(0.9, 0.6, uSnow)) return 0.0;
    vec2 f = fract(p);
    if (uSnow > 0.5) {
      vec2 c = vec2(0.2 + 0.6 * h.x + 0.12 * sin(uTime * 1.7 + h.y * 6.28), 0.2 + 0.6 * h.y);
      float r = mix(0.13, 0.08, k * 0.5);
      return 1.0 - smoothstep(r * 0.4, r, length(f - c));
    }
    // A streak: thin across, long along the fall, brightest at its head.
    float x = abs(f.x - (0.15 + 0.7 * h.x));
    float head = 0.25 + 0.5 * h.y;
    float along = clamp((f.y - (head - 0.55)) / 0.55, 0.0, 1.0) * step(f.y, head);
    float width = mix(0.045, 0.03, k * 0.5);
    return (1.0 - smoothstep(width * 0.3, width, x)) * along;
  }
  void main() {
    float a = 0.0;
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      a += layer(vUv + uShift[k], fk) * mix(0.55, 0.3, fk * 0.5);
    }
    a *= mix(0.75, 0.85, uSnow);
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor, clamp(a, 0.0, 0.8));
  }`

/**
 * How far each depth's pattern slides on screen, in screen heights, when the camera moves by `moved`
 * (world units, in its own right and up) and turns by `turned` (its forward direction's change, in its
 * own right and up): a turn slides every depth alike, a move slides the near ones most.
 */
export function lensShift(moved: { readonly right: number; readonly up: number }, turned: { readonly right: number; readonly up: number }, fov: number): [number, number][] {
  const span = 2 * Math.tan(fov / 2)
  return LENS_DEPTHS.map((d) => [(moved.right / d + turned.right) / span, (moved.up / d + turned.up) / span])
}

export class LensLayer {
  readonly mesh: Mesh
  private readonly material: ShaderMaterial
  private readonly shift = [new Vector2(), new Vector2(), new Vector2()]
  private readonly last = { at: new Vector3(), forward: new Vector3(), set: false }

  constructor(uTime: IUniform<number>) {
    this.material = new ShaderMaterial({
      uniforms: {
        uTime,
        uAmount: { value: 0 },
        uSnow: { value: 0 },
        uAspect: { value: 1 },
        uSlant: { value: new Vector2() },
        uShift: { value: this.shift },
        uColor: { value: new Vector3(0.8, 0.84, 0.9) },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    this.mesh = new Mesh(new PlaneGeometry(2, 2), this.material)
    this.mesh.name = 'lens'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1000
    this.mesh.visible = false
  }

  /**
   * This frame's weather through the lens: `amount` 0 to 1 (0 hides it), rain or snow, the colour
   * (linear RGB, lit as the caller likes), and the wind (world units a second) seen from `camera`.
   */
  update(camera: Camera, kind: LensKind, amount: number, color: readonly [number, number, number], wind: { readonly x: number; readonly y: number; readonly z: number }): void {
    const u = this.material.uniforms
    this.mesh.visible = amount > 0.01
    u.uAmount!.value = amount
    u.uSnow!.value = kind === 'snow' ? 1 : 0
    u.uAspect!.value = aspectOf(camera)
    ;(u.uColor!.value as Vector3).set(...color)
    // The wind's slant on screen: its sideways speed against the fall's.
    const right = RIGHT.setFromMatrixColumn(camera.matrixWorld, 0)
    const fall = kind === 'snow' ? 0.8 : 6
    ;(u.uSlant!.value as Vector2).set(Math.max(-0.8, Math.min(0.8, (wind.x * right.x + wind.y * right.y + wind.z * right.z) / fall)), 0)
    this.follow(camera)
  }

  private follow(camera: Camera): void {
    const at = AT.setFromMatrixPosition(camera.matrixWorld)
    const forward = FORWARD.setFromMatrixColumn(camera.matrixWorld, 2).negate()
    if (this.last.set) {
      const right = RIGHT.setFromMatrixColumn(camera.matrixWorld, 0)
      const up = UP.setFromMatrixColumn(camera.matrixWorld, 1)
      const moved = DELTA.subVectors(at, this.last.at)
      const turned = TURN.subVectors(forward, this.last.forward)
      const shifts = lensShift({ right: moved.dot(right), up: moved.dot(up) }, { right: turned.dot(right), up: turned.dot(up) }, fovOf(camera))
      shifts.forEach(([x, y], k) => this.shift[k]!.add(V.set(x, y)).set(this.shift[k]!.x % 1000, this.shift[k]!.y % 1000))
    }
    this.last.at.copy(at)
    this.last.forward.copy(forward)
    this.last.set = true
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}

/** A camera's vertical field of view, radians; an orthographic one has none, so parallax uses a usual lens's. */
const fovOf = (camera: Camera): number => ((camera as PerspectiveCamera).isPerspectiveCamera ? ((camera as PerspectiveCamera).fov * Math.PI) / 180 : (50 * Math.PI) / 180)

/** A camera's width over its height. */
const aspectOf = (camera: Camera): number => {
  if ((camera as PerspectiveCamera).isPerspectiveCamera) return (camera as PerspectiveCamera).aspect
  const o = camera as OrthographicCamera
  return (o.right - o.left) / Math.max(1e-6, o.top - o.bottom)
}

const AT = new Vector3()
const FORWARD = new Vector3()
const RIGHT = new Vector3()
const UP = new Vector3()
const DELTA = new Vector3()
const TURN = new Vector3()
const V = new Vector2()
