import {
  BoxGeometry,
  BufferGeometry,
  Euler,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  QuadraticBezierCurve3,
  Quaternion,
  ShaderMaterial,
  TubeGeometry,
  Vector2,
  Vector3,
  type IUniform,
  type Material,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { assemble, ellipsoid, toon, type Piece, type ToonLook, type ToonOptions } from '../art'
import type { PathGraph } from '../nav'
import type { Blocker } from '../world'

/** Park furniture and ground, each built in code and drawn instanced: one or two draws per kind. */

/** Smooth value noise over a plane, 0 to 1: for patterning by place (lawn shade, a canopy's dapples). */
const NOISE = /* glsl */ `
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
  }`

export interface Placed {
  readonly x: number
  readonly z: number
  readonly yaw?: number
  /** Leans back by this much after the yaw, about its own horizontal (radians), as a `Board`'s `tilt` does: a sign's leg leaning with it. */
  readonly tilt?: number
  readonly scale?: number
  /** Per-axis size, overriding `scale`: towers, posts. */
  readonly size?: readonly [number, number, number]
  readonly y?: number
}

/** An instanced mesh (plus its ink twin) of one geometry at many placements. */
export function placeAll(geometry: BufferGeometry, materials: readonly (Material | null)[], at: readonly Placed[], tint?: (i: number) => [number, number, number]): InstancedMesh[] {
  const m = new Matrix4()
  const q = new Quaternion()
  const turn = new Euler()
  const color = new Color()
  return materials.flatMap((material) => {
    if (!material) return []
    const mesh = new InstancedMesh(geometry, material, at.length)
    at.forEach((p, i) => {
      const s = p.scale ?? 1
      const size = p.size ? new Vector3(...p.size) : new Vector3(s, s, s)
      mesh.setMatrixAt(i, m.compose(new Vector3(p.x, p.y ?? 0, p.z), q.setFromEuler(turn.set(-(p.tilt ?? 0), p.yaw ?? 0, 0, 'YXZ')), size))
      if (tint) mesh.setColorAt(i, color.setRGB(...tint(i)))
    })
    mesh.computeBoundingSphere()
    return [mesh]
  })
}

/** The park tree's leaf blobs: radius, then where, meters from its foot. */
const TREE_BLOBS = [
  [1.7, 0, 3.4, 0],
  [1.25, 0.9, 2.9, 0.4],
  [1.15, -0.7, 3.0, -0.5],
] as const

/** A round, cartoon park tree: a short trunk under two or three fused leaf blobs. */
export function treeGeometry(): BufferGeometry {
  return assemble([
    { geometry: new CylinderGeometry(0.22, 0.32, 2.2, 7).translate(0, 1.1, 0), part: 0, color: '#9a7a5c' },
    ...TREE_BLOBS.map(([r, x, y, z]): Piece => ({ geometry: new IcosahedronGeometry(r, 1).translate(x, y, z), part: 0, color: '#ffffff' })),
  ])
}

/** The park tree as balls from its foot, meters: its blobs and its trunk, for testing what it hides. */
export const TREE_BALLS: readonly Blocker[] = [
  ...TREE_BLOBS.map(([r, x, y, z]) => ({ x, y, z, r })),
  { x: 0, y: 0.6, z: 0, r: 0.3 },
  { x: 0, y: 1.5, z: 0, r: 0.27 },
]

/**
 * A great old tree whose canopy spreads over a spot `reach` away from its trunk (x, z, meters): the
 * trunk leans toward it from a flare of roots, and leaf blobs gather above it from `under` meters up.
 * `bough` (x, y, z from the trunk's foot) brings one low limb down to hang its leaves there, where a
 * seat can see them without looking up.
 *
 * Two rig parts, the trunk (0) and the canopy (1), so the canopy can shake on its own (`hinge` about
 * the trunk's crown); the upper trunk and the low limb follow it partway. Returns the geometry, the
 * crown to shake about, and the tree as balls (the canopy's apart, since a view from above cuts it
 * away), for testing what it hides.
 */
export function greatTreeGeometry(
  reach: readonly [number, number],
  under = 2.1,
  bough?: readonly [number, number, number],
): { geometry: BufferGeometry; crown: [number, number, number]; canopy: Blocker[]; trunk: Blocker[] } {
  const [rx, rz] = reach
  const crown: [number, number, number] = [rx * 0.55, under + 0.2, rz * 0.55]
  const top = new Vector3(...crown)
  const up = new Vector3(0, 1, 0)
  /** A shape built up +y from the origin, laid from one point to another. */
  const lay = (g: BufferGeometry, from: Vector3, to: Vector3) => g.applyQuaternion(new Quaternion().setFromUnitVectors(up, to.clone().sub(from).normalize())).translate(from.x, from.y, from.z)
  const limb = (r0: number, r1: number, from: Vector3, to: Vector3, sides: number) => {
    const length = from.distanceTo(to)
    return lay(new CylinderGeometry(r1, r0, length, sides, 3).translate(0, length / 2, 0), from, to)
  }
  const BARK = '#9a7a5c'
  const bend = (y: number) => Math.min(1, Math.max(0, (y - 0.4) / (crown[1] - 0.4))) ** 2
  const greens = ['#8fc07c', '#a3cc87', '#7fb37a']
  let n = 0
  const canopy: Blocker[] = []
  const trunk: Blocker[] = []
  const leaf = (r: number, x: number, y: number, z: number, part: Piece['part'] = 1, into = canopy): Piece => {
    into.push({ x, y, z, r })
    return { geometry: new IcosahedronGeometry(r, 1).translate(x, y, z), part, color: greens[n++ % greens.length]! }
  }
  const origin = new Vector3()
  const pieces: Piece[] = [
    // The upper trunk bends with the canopy, so a shake shows in the part of the tree you can see.
    { geometry: limb(0.27, 0.15, origin, top, 14), part: (_x, y) => [0, 1, bend(y)], color: BARK },
    // Roots splaying from the foot, so it stands in the lawn rather than on it.
    ...Array.from({ length: 5 }, (_, i): Piece => {
      const a = (i / 5) * Math.PI * 2 + 0.4
      return { geometry: limb(0.14, 0.05, new Vector3(0, 0.2, 0), new Vector3(Math.cos(a) * 0.45, -0.06, Math.sin(a) * 0.45), 6), part: 0, color: BARK }
    }),
    // A bough reaching on from the crown over the spot, so the canopy hangs from something.
    { geometry: limb(0.14, 0.09, top, top.clone().add(new Vector3(rx * 0.45, 0.5, rz * 0.45)), 7), part: 1, color: BARK },
    leaf(1.35, rx, under + 1.25, rz),
    leaf(1.1, rx + 0.95, under + 1.0, rz - 0.3),
    leaf(1.05, rx - 0.7, under + 1.05, rz + 0.75),
    leaf(1.0, rx * 0.55, under + 1.35, rz * 0.55),
    leaf(0.95, rx + 0.3, under + 0.95, rz + 1.0),
    leaf(0.9, rx - 0.5, under + 1.6, rz - 0.8),
  ]
  for (let y = 0.3; y < crown[1]; y += 0.35) {
    const k = y / crown[1]
    trunk.push({ x: crown[0] * k, y, z: crown[2] * k, r: 0.27 - 0.1 * k })
  }
  if (bough) {
    // Off the trunk at about head height above where it hangs, arching out, then drooping to its leaves.
    const end = new Vector3(...bough)
    const from = top.clone().multiplyScalar(Math.min(0.8, (bough[1] + 0.75) / crown[1]))
    const curve = new QuadraticBezierCurve3(from, from.clone().lerp(end, 0.5).add(new Vector3(0, 0.4, 0)), end)
    // It follows the shake partway, as a limb does that hangs off a swaying trunk.
    const sway: Piece['part'] = () => [0, 1, 0.3]
    const mid = curve.getPoint(0.62)
    // The leaves bunch back along the limb from its tip and hang below it, never further out than the tip.
    const along = new Vector3(end.x - from.x, 0, end.z - from.z).normalize()
    const side = new Vector3(-along.z, 0, along.x)
    const at = (back: number, across: number, drop: number) => end.clone().addScaledVector(along, -back).addScaledVector(side, across).setY(end.y - drop)
    const hang = (r: number, p: Vector3) => leaf(r, p.x, p.y, p.z, sway, trunk)
    pieces.push(
      { geometry: new TubeGeometry(curve, 14, 0.05, 6), part: sway, color: BARK },
      hang(0.13, at(0.02, 0, -0.02)),
      hang(0.1, at(0.12, 0.07, 0.07)),
      hang(0.09, at(0.08, -0.08, 0.1)),
      hang(0.08, at(0.05, 0, 0.19)),
      hang(0.11, new Vector3(mid.x, mid.y - 0.04, mid.z)),
    )
  }
  return { crown, canopy, trunk, geometry: assemble(pieces) }
}

/** One leaf, folded a little along its midrib: a long diamond 8 cm by 5, its open side up. */
export function leafGeometry(): BufferGeometry {
  const g = new BufferGeometry()
  // Tip, left edge, stem, right edge; the edges sit a little below the rib.
  g.setAttribute('position', new Float32BufferAttribute([0, 0, -0.04, -0.025, -0.009, 0, 0, 0, 0.04, 0.025, -0.009, 0], 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  g.computeVertexNormals()
  return g
}

/**
 * The shade under a canopy: soft patches of shadow with light coming through between them, laid over
 * whatever stands under the tree. Patterned in the scene's own meters (`local`), so patches laid on
 * different surfaces (the lawn, a table top) line up as one shadow; `uSway` (meters) slides it as the
 * canopy sways, and it drifts a little on the breeze with the backdrop's clock. Fades out past
 * `uReach` from `uCenter` (meters, on the ground); `uStrength` scales it.
 */
export function dappleMaterial(
  look: ToonLook,
  uniforms: { uSway: IUniform<Vector2>; uCenter: IUniform<Vector2>; uReach: IUniform<number>; uStrength: IUniform<number> },
): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uLocal: look.uLocal, uTime: look.uTime, ...uniforms },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform mat4 uLocal;
      uniform float uTime;
      uniform vec2 uSway, uCenter;
      uniform float uReach, uStrength;
      varying vec3 vWorld;
      ${NOISE}
      void main() {
        vec2 p = (uLocal * vec4(vWorld, 1.0)).xz;
        vec2 q = (p + uSway + vec2(sin(uTime * 0.37), cos(uTime * 0.29)) * 0.015) * 6.0;
        float leaves = noise2(q) * 0.65 + noise2(q * 2.3 + 7.1) * 0.35;
        float shade = smoothstep(0.46, 0.56, leaves) * smoothstep(uReach, uReach * 0.6, length(p - uCenter));
        gl_FragColor = vec4(0.1, 0.13, 0.22, shade * 0.26 * uStrength);
      }`,
  })
}

export const lampGeometry = (): BufferGeometry =>
  assemble([
    { geometry: new CylinderGeometry(0.06, 0.09, 3.2, 8).translate(0, 1.6, 0), part: 0, color: '#2b3047' },
    { geometry: ellipsoid([0.26, 0.32, 0.26], [0, 3.35, 0], { segments: 10 }), part: 0, color: '#fff2c8' },
    { geometry: new CylinderGeometry(0.04, 0.3, 0.16, 8).translate(0, 3.66, 0), part: 0, color: '#2b3047' },
  ])

export function benchGeometry(): BufferGeometry {
  const slat = (y: number, z: number, tilt = 0): Piece => ({ geometry: new BoxGeometry(1.8, 0.07, 0.16).rotateX(tilt).translate(0, y, z), part: 0, color: '#c7955f' })
  return assemble([
    slat(0.46, 0.18), slat(0.46, 0), slat(0.46, -0.18),
    // The backrest: two uprights rising from the backs of the legs (from y 0.44, z -0.24), leaning back
    // 14 degrees, and two boards on their front faces (5.3 cm forward of the uprights' center line).
    ...[0.68, 0.88].map((y): Piece => ({ geometry: new BoxGeometry(1.8, 0.15, 0.05).rotateX(-0.25).translate(0, y, -0.187 - (y - 0.44) * 0.255), part: 0, color: '#c7955f' })),
    ...[-0.75, 0.75].map((x): Piece => ({ geometry: new BoxGeometry(0.08, 0.62, 0.06).rotateX(-0.25).translate(x, 0.74, -0.317), part: 0, color: '#2b3047' })),
    ...[-0.75, 0.75].map((x): Piece => ({ geometry: new BoxGeometry(0.08, 0.46, 0.5).translate(x, 0.23, -0.02), part: 0, color: '#2b3047' })),
  ])
}

/** A low-poly toy plane, nose toward +z. */
export const planeGeometry = (): BufferGeometry =>
  assemble([
    { geometry: ellipsoid([0.6, 0.6, 2.4], [0, 0, 0], { segments: 14 }), part: 0, color: '#f8f4ec' },
    { geometry: new BoxGeometry(6.2, 0.14, 1.1).translate(0, 0.1, 0.3), part: 0, color: '#e2574c' },
    { geometry: new BoxGeometry(2.2, 0.12, 0.7).translate(0, 0.2, -2.0), part: 0, color: '#e2574c' },
    { geometry: new BoxGeometry(0.12, 1.1, 0.8).translate(0, 0.65, -2.0), part: 0, color: '#e2574c' },
    { geometry: ellipsoid([0.28, 0.24, 0.4], [0, 0.42, 0.7], { segments: 10 }), part: 0, color: '#7fb8d6' },
    { geometry: new BoxGeometry(0.16, 2.0, 0.08).translate(0, 0, 2.45), part: 0, color: '#2b3047' },
  ])

export const frisbeeGeometry = (): BufferGeometry => new CylinderGeometry(0.16, 0.13, 0.04, 16)

/** Flat path ribbons along a graph's edges, with round joints: one mesh. */
export function pathsGeometry(graph: PathGraph, width: number): BufferGeometry {
  const parts: BufferGeometry[] = []
  for (const [a, b] of graph.edges) {
    const p = graph.nodes[a]!
    const q = graph.nodes[b]!
    const len = Math.hypot(q.x - p.x, q.z - p.z)
    parts.push(new PlaneGeometry(width, len).rotateX(-Math.PI / 2).rotateY(Math.atan2(q.x - p.x, q.z - p.z)).translate((p.x + q.x) / 2, 0, (p.z + q.z) / 2))
  }
  for (const n of graph.nodes) parts.push(new CircleGeometry(width / 2, 12).rotateX(-Math.PI / 2).translate(n.x, 0, n.z))
  return mergeGeometries(parts.map((g) => g.deleteAttribute('uv')))!
}

/** Lawn: soft mowing stripes and patchy shade, all in the shader. */
export const GRASS = {
  head: NOISE,
  body: /* glsl */ `
    vec3 lp = local(vWorld);
    float stripe = step(0.5, fract(lp.x / 6.0 + lp.z / 14.0));
    float patchy = noise2(lp.xz * 0.08) * 0.6 + noise2(lp.xz * 0.5) * 0.4;
    base *= 0.94 + stripe * 0.05 + patchy * 0.08;`,
}

/** Water: a gentle shimmer of moving ripples and glints over a deepening middle. */
export const WATER = {
  head: /* glsl */ `
    uniform vec2 uPondCenter;
    uniform vec2 uPondRadii;`,
  body: /* glsl */ `
    vec3 lp = local(vWorld);
    vec2 d = (lp.xz - uPondCenter) / uPondRadii;
    float r = length(d);
    base = mix(base * 0.78, base, smoothstep(0.85, 0.2, 1.0 - r));
    float ripple = sin(r * 40.0 - uTime * 1.6) * 0.5 + 0.5;
    float glint = step(0.92, sin(lp.x * 2.1 + uTime * 0.9) * sin(lp.z * 2.7 - uTime * 0.7));
    base += vec3(0.05) * ripple * (1.0 - r) + vec3(0.35) * glint * (1.0 - r * 0.6);`,
}

/** Buildings: lit window bands and mullions from world height, so floors line up across towers. */
export const WINDOWS = {
  body: /* glsl */ `
    vec3 lp = local(vWorld);
    float floorBand = step(0.45, fract(lp.y / 3.2)) * step(3.0, lp.y);
    float column = step(0.35, fract((lp.x + lp.z) / 2.4));
    base = mix(base, base * vec3(0.78, 0.84, 0.95), floorBand * column * 0.8);`,
}

/**
 * Soft round shadows under everything that moves: one instanced draw, positions written per frame. Lay
 * them just above the ground's top layer (the paths, 1.5 cm): drawn after the bodies over them, a shadow
 * tints whatever part of a foot is below it. They fade into the fog with everything else.
 */
export function blobShadows(capacity: number, look: ToonLook): InstancedMesh {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Lifted a few depth steps toward the eye, so they never fight the path they lie on.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    uniforms: { uFogRange: look.uFogRange },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec2 uFogRange;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float fog = smoothstep(uFogRange.x, uFogRange.y, length(vWorld.xz));
        gl_FragColor = vec4(0.12, 0.14, 0.24, smoothstep(1.0, 0.2, d) * 0.22 * (1.0 - fog));
      }`,
  })
  const mesh = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material, capacity)
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.renderOrder = 1
  return mesh
}

export function toonMesh(geometry: BufferGeometry, look: ToonLook, color: string, extra: Partial<ToonOptions> = {}): Mesh[] {
  const { surface, ink } = toon({ look, color, ...extra })
  return [new Mesh(geometry, surface), ...(ink ? [new Mesh(geometry, ink)] : [])]
}
