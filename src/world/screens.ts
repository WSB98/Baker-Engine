import {
  BoxGeometry,
  DoubleSide,
  Euler,
  FrontSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type BufferGeometry,
  type Texture,
} from 'three'
import type { ToonLook } from '../art'
import type { AdAtlas, Measured } from './ads'

/**
 * 2D creatives as 3D screens: flat billboards, kiosk panels, a banner that ripples behind a plane,
 * branded boxes. Each samples its cell of the shared ad atlas, so every screen in a world is one
 * texture, and every flat one is a single instanced draw.
 */

const SCREEN_VERTEX = /* glsl */ `
  attribute vec4 aRect;
  uniform float uTime;
  uniform float uWave;
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vRect = aRect;
    vec3 p = position;
    // A banner ripples from the towline back, more the farther from it.
    float k = 1.0 - uv.x;
    p.z += sin(uv.x * 7.0 + uTime * 7.0) * 0.12 * k * uWave;
    p.y += sin(uv.x * 5.0 + uTime * 5.0) * 0.06 * k * uWave;
    mat4 model = modelMatrix;
    #ifdef USE_INSTANCING
      model = modelMatrix * instanceMatrix;
    #endif
    vec4 world = model * vec4(p, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`

const SCREEN_FRAGMENT = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec3 uFog;
  uniform vec2 uFogRange;
  uniform float uGlow;
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec3 vWorld;
  void main() {
    // A two-sided screen (the banner) seen from behind reads left to right too, not mirrored.
    vec2 local = gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y);
    vec3 c = texture2D(uAtlas, mix(vRect.xy, vRect.zw, local)).rgb;
    // Self-lit like a backlit sign, so a creative reads the same from every side of the sun.
    c *= uGlow;
    gl_FragColor = vec4(mix(c, uFog, smoothstep(uFogRange.x, uFogRange.y, length(vWorld.xz)) * 0.85), 1.0);
    #include <colorspace_fragment>
  }`

export function screenMaterial(look: ToonLook, atlas: Texture, { wave = 0, glow = 1.04 } = {}): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: SCREEN_VERTEX,
    fragmentShader: SCREEN_FRAGMENT,
    uniforms: { uAtlas: { value: atlas }, uFog: look.uFog, uFogRange: look.uFogRange, uTime: look.uTime, uWave: { value: wave }, uGlow: { value: glow } },
    side: wave ? DoubleSide : FrontSide,
  })
}

/** A geometry whose every instance samples one atlas rectangle: `aRect` = [u0, v0, u1, v1]. */
export function withRects(geometry: BufferGeometry, count: number): InstancedBufferAttribute {
  const rects = new InstancedBufferAttribute(new Float32Array(count * 4), 4)
  geometry.setAttribute('aRect', rects)
  return rects
}

export interface Board {
  readonly id: string
  /** The atlas cell this board shows. */
  readonly cell: number
  readonly at: Vector3
  /** Faces this direction (radians about y; 0 faces +z). */
  readonly yaw: number
  /** Leans the face up toward a raised viewer (radians; negative leans it down). Default 0. */
  readonly tilt?: number
  readonly width: number
  readonly height: number
  /** Draw a frame behind the face. Default true; the back of a double-sided kiosk shares its front's. */
  readonly frame?: boolean
}

/**
 * How a board's frame sits behind its face: the gap the face stands proud by (2% of a big board's height,
 * up to 30 cm; small signs keep 9 cm to the frame's middle), the frame's depth, and its border.
 */
function frameFit(b: Board): { gap: number; depth: number; border: number } {
  const depth = Math.min(0.16, b.height * 0.1)
  // A frame's border is 15 cm on a billboard, thinner on a small sign so it stays a border.
  return { gap: Math.max(0.09 - depth / 2, Math.min(0.3, b.height * 0.02)), depth, border: Math.min(0.3, b.height * 0.08) }
}

/** How far behind a board's face the back of its frame stands: where legs and posts meet it. */
export function frameBack(b: Board): number {
  const { gap, depth } = frameFit(b)
  return gap + depth
}

/** The yaw and tilt that turn a board at `at` to face `eye` head-on. */
export function aim(at: Vector3, eye: { readonly x: number; readonly y: number; readonly z: number }): { yaw: number; tilt: number } {
  const [dx, dy, dz] = [eye.x - at.x, eye.y - at.y, eye.z - at.z]
  return { yaw: Math.atan2(dx, dz), tilt: Math.atan2(dy, Math.hypot(dx, dz)) }
}

/** A board's rotation: turn by yaw, then lean back by tilt (about the board's own horizontal). */
const orient = (b: Board, q: Quaternion) =>
  q.setFromEuler(new Euler(-(b.tilt ?? 0), b.yaw, 0, 'YXZ'))

/**
 * Flat ad screens on posts, walls and rooftops: one instanced draw for the faces and one for the
 * frames behind them, however many boards there are. Each board is also `Measured` for viewability.
 *
 * A face stands proud of its frame by a gap that grows with the board, and the frame is pushed back in
 * the depth buffer (`polygonOffset`, counted in depth steps, so it grows with distance too): a rooftop
 * board a hundred metres off had its navy frame 1 cm behind the creative, under the depth buffer's
 * resolution there, and the frame blotched through the ad and crawled as the camera moved. `frame` is
 * the frames' own material (the offset is set on it), not one shared with other scenery.
 */
export class Billboards {
  readonly object = new Group()
  readonly measured: readonly Measured[]
  private readonly rects: InstancedBufferAttribute

  constructor(
    look: ToonLook,
    private readonly atlas: AdAtlas,
    readonly boards: readonly Board[],
    frame: ShaderMaterial,
  ) {
    const face = new PlaneGeometry(1, 1)
    this.rects = withRects(face, boards.length)
    const faces = new InstancedMesh(face, screenMaterial(look, atlas.texture), boards.length)
    Object.assign(frame, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 })
    const frames = new InstancedMesh(new BoxGeometry(1, 1, 1), frame, boards.length)
    const m = new Matrix4()
    const q = new Quaternion()
    boards.forEach((b, i) => {
      orient(b, q)
      faces.setMatrixAt(i, m.compose(b.at, q, new Vector3(b.width, b.height, 1)))
      const { gap, depth, border } = frameFit(b)
      const back = new Vector3(0, 0, -(gap + depth / 2)).applyQuaternion(q).add(b.at)
      frames.setMatrixAt(i, m.compose(back, q, b.frame === false ? new Vector3(0, 0, 0) : new Vector3(b.width + border, b.height + border, depth)))
    })
    faces.computeBoundingSphere()
    frames.computeBoundingSphere()
    this.object.add(faces, frames)
    this.refresh()
    this.measured = boards.map((b) => {
      orient(b, q)
      const right = new Vector3(b.width / 2, 0, 0).applyQuaternion(q)
      const top = new Vector3(0, b.height / 2, 0).applyQuaternion(q)
      const local = [
        b.at.clone().sub(right).sub(top),
        b.at.clone().add(right).sub(top),
        b.at.clone().add(right).add(top),
        b.at.clone().sub(right).add(top),
      ]
      const world = [new Vector3(), new Vector3(), new Vector3(), new Vector3()] as const
      // In world space, wherever the scene that holds the boards has been put.
      return { id: b.id, corners: () => (world.forEach((w, i) => w.copy(local[i]!).applyMatrix4(this.object.matrixWorld)), world) }
    })
  }

  /** Re-read every board's cell rectangle (after the atlas layout changes). */
  refresh(): void {
    this.boards.forEach((b, i) => this.rects.setXYZW(i, ...this.atlas.rect(b.cell)))
    this.rects.needsUpdate = true
  }

}

/** Branded boxes (meal boxes, crates, a cart's sides): instanced cubes, every face showing the box's cell. */
export function brandedBoxes(look: ToonLook, atlas: AdAtlas, boxes: readonly { at: Vector3; yaw: number; size: Vector3; cell: number }[]): InstancedMesh {
  const geometry = new BoxGeometry(1, 1, 1)
  const rects = withRects(geometry, boxes.length)
  const mesh = new InstancedMesh(geometry, screenMaterial(look, atlas.texture, { glow: 0.95 }), boxes.length)
  const m = new Matrix4()
  const q = new Quaternion()
  boxes.forEach((b, i) => {
    mesh.setMatrixAt(i, m.compose(b.at, q.setFromAxisAngle(new Vector3(0, 1, 0), b.yaw), b.size))
    rects.setXYZW(i, ...atlas.rect(b.cell))
  })
  mesh.computeBoundingSphere()
  return mesh
}
