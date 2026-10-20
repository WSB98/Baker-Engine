import {
  BackSide,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
} from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Stage } from '../src/render'

/**
 * Loaf, the Baker Games mascot: a shokupan (Japanese milk bread) loaf with a rubber-hose cartoon face on
 * its pale, tin-baked end and a glossy toasted crown that reads as a hairdo. Toon-shaded with an inverted-hull
 * outline, steam, and sparkles, all animated on the stage clock over a seamless LOOP-second cycle.
 *   ?t=<seconds>   freeze at a moment (stills)
 *   ?capture       transparent background; window.frame(t) renders one frame and returns a PNG data URL
 *   ?yaw=<deg> ?pitch=<deg> ?fit=<radius>   framing (favicon crops want a tighter, more frontal view)
 *   ?bare          the loaf alone, without steam or sparkles (icons)
 *   ?face=rubber|sleepy|devil|kawaii   the face; rubber (rubber-hose, half-lidded, smirking) is Loaf's own,
 *                  the rest are the faces it was chosen over, kept to re-render the devlog comparison figure
 */
const params = new URLSearchParams(location.search)
const capture = params.has('capture')
const LOOP = 3
const deg = (d: number) => (d * Math.PI) / 180
const num = (key: string, fallback: number) => (params.has(key) ? Number(params.get(key)) : fallback)
const tau = Math.PI * 2

if (capture) document.body.classList.add('capture')
const canvas = document.getElementById('stage') as HTMLCanvasElement
const stage = new Stage(canvas, {
  capture,
  background: null,
  view: { pitch: deg(num('pitch', 12)), yaw: deg(num('yaw', 30)) },
  target: { x: 0, y: num('cy', 0.86), z: 0 },
})
stage.fit(num('fit', 1.2))

// ---- Shape ----------------------------------------------------------------------------------------

/** The end-on silhouette: a tin-straight base under a mushrooming crown. Origin at the bottom center. */
const BASE_W = 0.5
const CROWN_W = 0.6
const CROWN_Y = 0.66
const CROWN_TOP = 1.14
const UNDERCUT = 0.13
const FOOT = 0.1
const DEPTH = 1.1
const BEVEL = 0.07

function outline(): Vector2[] {
  const pts: Vector2[] = []
  const arc = (cx: number, cy: number, r: number, from: number, to: number, n: number) => {
    for (let i = 0; i <= n; i++) {
      const a = from + ((to - from) * i) / n
      pts.push(new Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r))
    }
  }
  // A superellipse crown: squarer than a circle, like bread that rose against nothing.
  const crown = (a: number, n: number, below: boolean) => {
    const c = Math.cos(a)
    const s = Math.sin(a)
    const x = CROWN_W * Math.sign(c) * Math.abs(c) ** (2 / n)
    const y = CROWN_Y + (below ? UNDERCUT : CROWN_TOP - CROWN_Y) * Math.sign(s) * Math.abs(s) ** (2 / n)
    return new Vector2(x, y)
  }
  // Where the undercut curls back in to meet the tin-straight side.
  const tuck = Math.acos(BASE_W / CROWN_W)
  arc(-BASE_W + FOOT, FOOT, FOOT, Math.PI, Math.PI * 1.5, 8)
  arc(BASE_W - FOOT, FOOT, FOOT, Math.PI * 1.5, Math.PI * 2, 8)
  for (let i = 0; i <= 10; i++) pts.push(crown(-tuck + (tuck * i) / 10, 2, true))
  for (let i = 1; i < 72; i++) pts.push(crown((Math.PI * i) / 72, 2.6, false))
  for (let i = 0; i <= 10; i++) pts.push(crown(Math.PI + (tuck * i) / 10, 2, true))
  return pts
}

function loafGeometry(): BufferGeometry {
  const raw = new ExtrudeGeometry(new Shape(outline()), {
    depth: DEPTH,
    steps: 24,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: 0.05,
    bevelSegments: 8,
  })
  raw.deleteAttribute('uv')
  raw.deleteAttribute('normal')
  const geometry = mergeVertices(raw, 1e-4)
  const pos = geometry.attributes.position!
  const span = DEPTH + BEVEL * 2
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i)
    const y = pos.getY(i)
    // The middle of the loaf rose more than the ends that pressed the tin lid.
    const along = Math.sin(Math.PI * Math.min(1, Math.max(0, (z + BEVEL) / span))) ** 0.6
    const crowned = Math.min(1, Math.max(0, (y - CROWN_Y + 0.1) / 0.5))
    pos.setY(i, y + along * crowned * 0.07)
    pos.setX(i, pos.getX(i) * (1 + along * crowned * 0.04))
    pos.setZ(i, z - DEPTH / 2)
  }
  geometry.computeVertexNormals()
  return geometry
}

// ---- Materials ------------------------------------------------------------------------------------

const lin = (hex: string) => new Color(hex)
const LIGHT = new Vector3(-0.55, 0.85, 0.75).normalize()

const NOISE = /* glsl */ `
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }`

const crust = new ShaderMaterial({
  uniforms: {
    uLight: { value: LIGHT },
    uTin: { value: lin('#f3c784') },
    uTinDeep: { value: lin('#d99a4e') },
    uCrown: { value: lin('#b2591f') },
    uCrownTop: { value: lin('#7e3a12') },
    uShade: { value: lin('#b76e5c') },
    uRim: { value: lin('#ffe6b8') },
    uCrownY: { value: CROWN_Y },
  },
  vertexShader: /* glsl */ `
    varying vec3 vObj;
    varying vec3 vNormal;
    varying vec3 vObjNormal;
    void main() {
      vObj = position;
      vObjNormal = normal;
      vNormal = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uLight, uTin, uTinDeep, uCrown, uCrownTop, uShade, uRim;
    uniform float uCrownY;
    varying vec3 vObj;
    varying vec3 vNormal;
    varying vec3 vObjNormal;
    ${NOISE}
    void main() {
      vec3 N = normalize(vNormal);
      vec3 L = normalize(mat3(viewMatrix) * uLight);
      vec3 V = vec3(0.0, 0.0, 1.0);
      // Tin-baked sides and ends are pale; the crown that rose free of the tin toasts dark.
      float crown = smoothstep(uCrownY - 0.02, uCrownY + 0.1, vObj.y);
      float top = smoothstep(0.2, 0.95, vObjNormal.y) * crown;
      float bake = noise(vObj * 9.0) * 0.6 + noise(vObj * 23.0) * 0.4;
      vec3 tin = mix(uTin, uTinDeep, smoothstep(0.35, 0.0, vObj.y) * 0.6 + bake * 0.25);
      vec3 base = mix(tin, mix(uCrown, uCrownTop, top * 0.8 + bake * 0.3), crown);
      // Soft cel shading: one terminator, blurred just enough to read as painted rather than flat.
      float lit = smoothstep(-0.1, 0.22, dot(N, L));
      vec3 col = mix(base * uShade, base, lit);
      col *= mix(0.78, 1.0, smoothstep(0.0, 0.22, vObj.y));
      float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5);
      col += uRim * smoothstep(0.35, 0.75, rim) * 0.28 * (0.4 + 0.6 * lit);
      // Egg-wash gloss on the crown: a hard-edged anime highlight, broken up by the bake.
      float spec = pow(max(dot(N, normalize(L + V)), 0.0), 40.0);
      col += vec3(1.0, 0.93, 0.8) * step(0.55, spec * (0.7 + 0.5 * bake)) * crown * 0.75;
      col += vec3(1.0, 0.95, 0.85) * smoothstep(0.2, 0.6, spec) * (1.0 - crown) * 0.12;
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }`,
})

const ink = new ShaderMaterial({
  side: BackSide,
  uniforms: { uInk: { value: lin('#3b1d0e') }, uWidth: { value: 0.022 } },
  vertexShader: /* glsl */ `
    uniform float uWidth;
    void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * uWidth, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uInk;
    void main() {
      gl_FragColor = vec4(uInk, 1.0);
      #include <colorspace_fragment>
    }`,
})

const flat = (hex: string, opacity = 1) =>
  new ShaderMaterial({
    transparent: opacity < 1,
    depthWrite: opacity === 1,
    side: DoubleSide,
    uniforms: { uColor: { value: lin(hex) }, uOpacity: { value: opacity } },
    vertexShader: /* glsl */ `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      void main() {
        gl_FragColor = vec4(uColor, uOpacity);
        #include <colorspace_fragment>
      }`,
  })

// ---- Face -----------------------------------------------------------------------------------------

/** The flat tin-baked end the face is painted on. The face group sits here; decals only stack above it. */
const FACE_Z = DEPTH / 2 + BEVEL + 0.002
const INK = '#2a140a'
const LID = '#d58f4a'

type Pt = readonly [x: number, y: number]
const polygon = (pts: readonly Pt[]) => {
  const s = new Shape()
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)))
  return new ShapeGeometry(s)
}
const ellipsePts = (rx: number, ry: number, n = 48): Pt[] =>
  Array.from({ length: n }, (_, i) => [Math.cos((tau * i) / n) * rx, Math.sin((tau * i) / n) * ry] as const)
const ellipse = (rx: number, ry: number) => polygon(ellipsePts(rx, ry))

/** Keeps the part of a convex polygon on or above the line y = cut + tilt * x (Sutherland-Hodgman, one edge). */
const above = (pts: readonly Pt[], cut: number, tilt: number): Pt[] => {
  const side = ([x, y]: Pt) => y - (cut + tilt * x)
  const out: Pt[] = []
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length]!
    const [sp, sq] = [side(p), side(q)]
    if (sp >= 0) out.push(p)
    if (sp >= 0 !== sq >= 0) {
      const k = sp / (sp - sq)
      out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k])
    }
  })
  return out
}

/** A brush line along a quadratic curve: full width in the middle, tapering toward both ends. */
const stroke = (a: Pt, c: Pt, b: Pt, width: number, taper = 0.35, n = 24) => {
  const left: Pt[] = []
  const right: Pt[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    const p: Pt = [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]
    const d: Pt = [2 * u * (c[0] - a[0]) + 2 * t * (b[0] - c[0]), 2 * u * (c[1] - a[1]) + 2 * t * (b[1] - c[1])]
    const len = Math.hypot(...d) || 1
    const w = (width / 2) * (taper + (1 - taper) * Math.sin(Math.PI * t))
    left.push([p[0] - (d[1] / len) * w, p[1] + (d[0] / len) * w])
    right.push([p[0] + (d[1] / len) * w, p[1] - (d[0] / len) * w])
  }
  return polygon([...left, ...right.reverse()])
}

/** A pupil with a wedge cut out of it, the rubber-hose cartoon tell. */
const pie = (r: number, facing: number, half: number, n = 36): ShapeGeometry =>
  polygon([[0, 0], ...Array.from({ length: n + 1 }, (_, i) => {
    const a = facing + half + ((tau - 2 * half) * i) / n
    return [Math.cos(a) * r, Math.sin(a) * r] as const
  })])

const decal = (geometry: BufferGeometry, hex: string, x: number, y: number, layer: number, opacity = 1) => {
  const m = new Mesh(geometry, flat(hex, opacity))
  m.position.set(x, y, layer * 0.002)
  return m
}

/** A screen glint instead of a round sparkle: Loaf's eyes reflect a monitor. */
const glint = (x: number, y: number, w: number, h: number, layer: number) => {
  const m = decal(polygon([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]), '#effff8', x, y, layer)
  m.rotation.z = -0.18
  return m
}

/** A heavy upper lid over an eye of radius rx, ry: crust-colored, with an ink edge where it meets the eye. */
function lidOver(rx: number, ry: number, cut: number, tilt: number, layer: number): Group {
  const g = new Group()
  const shape = above(ellipsePts(rx * 1.06, ry * 1.06, 64), cut, tilt)
  g.add(decal(polygon(shape), LID, 0, 0, layer))
  const x = rx * 1.02
  g.add(decal(stroke([-x, cut - tilt * x], [0, cut - 0.004], [x, cut + tilt * x], 0.022, 0.5), INK, 0, 0, layer + 1))
  return g
}

type Face = { eyes: Group[]; rest: Group }

const FACES: Record<string, () => Face> = {
  /** Cuphead-era rubber hose: inked whites, pie-cut pupils, half lids, a smirk. */
  rubber: () => {
    const eye = (side: -1 | 1) => {
      const g = new Group()
      g.add(decal(ellipse(0.092, 0.122), INK, 0, 0, 0))
      g.add(decal(ellipse(0.074, 0.104), '#fbf1df', 0, 0, 1))
      g.add(decal(pie(0.05, deg(50), deg(26)), INK, 0.01, -0.016, 2))
      g.add(glint(-0.01, 0.0, 0.017, 0.026, 3))
      g.add(lidOver(0.074, 0.104, 0.05, -0.1 * side, 4))
      g.position.set(0.2 * side, 0.39, 0)
      // Scale in the face's plane only: scaling z would lift the eyes off the bread and let them slide when Loaf turns.
      g.scale.set(1.22, 1.22, 1)
      return g
    }
    const rest = new Group()
    rest.add(decal(stroke([-0.075, 0.172], [0.0, 0.122], [0.085, 0.194], 0.03), INK, 0, 0, 0))
    rest.add(decal(stroke([0.075, 0.204], [0.096, 0.194], [0.1, 0.172], 0.016, 0.6), INK, 0, 0, 0))
    return { eyes: [eye(-1), eye(1)], rest }
  },
  /** Rem and Grogu: big dark eyes under heavy, sleepy lids. Unbothered. */
  sleepy: () => {
    const eye = (side: -1 | 1) => {
      const g = new Group()
      g.add(decal(ellipse(0.086, 0.104), INK, 0, 0, 0))
      g.add(decal(ellipse(0.06, 0.05), '#5a2c12', 0.006 * side, -0.04, 1))
      g.add(glint(0.026 * side, -0.004, 0.018, 0.026, 2))
      g.add(decal(ellipse(0.008, 0.008), '#effff8', -0.03 * side, -0.05, 2))
      g.add(lidOver(0.086, 0.104, 0.018, 0.06 * side, 3))
      g.position.set(0.18 * side, 0.36, 0)
      return g
    }
    const rest = new Group()
    rest.add(decal(stroke([-0.03, 0.222], [0.0, 0.212], [0.034, 0.224], 0.018, 0.5), INK, 0, 0, 0))
    return { eyes: [eye(-1), eye(1)], rest }
  },
  /** Cuphead's devil: narrowed eyes cutting sideways, raised brows, a grin with one fang. */
  devil: () => {
    const eye = (side: -1 | 1) => {
      const g = new Group()
      g.add(decal(ellipse(0.088, 0.112), INK, 0, 0, 0))
      g.add(decal(ellipse(0.07, 0.094), '#fbf1df', 0, 0, 1))
      g.add(decal(pie(0.04, deg(40), deg(18)), INK, 0.026, -0.028, 2))
      g.add(glint(0.012, -0.016, 0.014, 0.02, 3))
      g.add(lidOver(0.07, 0.094, 0.004, 0.32 * side, 4))
      g.add(decal(stroke([-0.08, 0.13 + 0.03 * side], [0, 0.17], [0.08, 0.13 - 0.03 * side], 0.03, 0.4), INK, 0, 0, 5))
      g.position.set(0.185 * side, 0.35, 0)
      return g
    }
    const rest = new Group()
    rest.add(decal(stroke([-0.09, 0.25], [0.0, 0.17], [0.092, 0.258], 0.024), INK, 0, 0, 0))
    rest.add(decal(polygon([[0.028, 0.214], [0.05, 0.218], [0.038, 0.19]]), '#fbf1df', 0, 0, 1))
    return { eyes: [eye(-1), eye(1)], rest }
  },
  /** The original kawaii face, kept for comparison while choosing. */
  kawaii: () => {
    const eye = (side: -1 | 1) => {
      const g = new Group()
      g.add(decal(ellipse(0.074, 0.104), '#2b150a', 0, 0, 0))
      g.add(decal(ellipse(0.05, 0.06), '#7a3f1c', 0, -0.035, 1))
      g.add(decal(ellipse(0.029, 0.033), '#ffffff', 0.022 * side, 0.036, 2))
      g.add(decal(ellipse(0.013, 0.013), '#ffffff', -0.026 * side, -0.042, 2))
      g.position.set(0.18 * side, 0.37, 0)
      return g
    }
    const rest = new Group()
    rest.add(decal(ellipse(0.055, 0.05), '#3b1d0e', 0, 0.235, 0))
    rest.add(decal(ellipse(0.06, 0.032), '#ff7a68', -0.31, 0.26, 0, 0.55), decal(ellipse(0.06, 0.032), '#ff7a68', 0.31, 0.26, 0, 0.55))
    return { eyes: [eye(-1), eye(1)], rest }
  },
}

const { eyes, rest } = (FACES[params.get('face') ?? 'rubber'] ?? FACES.rubber!)()
const face = new Group()
face.position.z = FACE_Z
face.add(...eyes, rest)

// ---- Steam and sparkles ---------------------------------------------------------------------------

const steamMaterial = (offset: number) =>
  new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: stage.uniforms.uTime, uOffset: { value: offset }, uLoop: { value: LOOP } },
    vertexShader: /* glsl */ `
      uniform float uTime, uOffset, uLoop;
      varying float vAlong;
      void main() {
        vAlong = uv.x;
        vec3 p = position;
        p.x += sin(6.2832 * (uTime / uLoop * 2.0 + uOffset) + uv.x * 5.0) * 0.035 * uv.x;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uOffset, uLoop;
      varying float vAlong;
      void main() {
        // A short stroke that slides up the curve and thins out, once per loop.
        float head = fract(uTime / uLoop + uOffset) * 1.5 - 0.2;
        float a = smoothstep(0.32, 0.0, abs(vAlong - head)) * smoothstep(1.0, 0.55, vAlong);
        gl_FragColor = vec4(vec3(1.0, 0.98, 0.94), a);
        #include <colorspace_fragment>
      }`,
  })

const steam = new Group()
;[
  { x: -0.2, z: 0.1, offset: 0, sway: 1 },
  { x: 0.05, z: -0.15, offset: 0.36, sway: -1 },
  { x: 0.24, z: 0.2, offset: 0.68, sway: 1 },
].forEach(({ x, z, offset, sway }) => {
  const curve = new CatmullRomCurve3(
    [0, 0.25, 0.5, 0.75, 1].map((s) => new Vector3(x + Math.sin(s * Math.PI * 1.6) * 0.09 * sway, 1.24 + s * 0.68, z)),
  )
  steam.add(new Mesh(new TubeGeometry(curve, 48, 0.026, 8, false), steamMaterial(offset)))
})

function sparkleGeometry(): BufferGeometry {
  const s = new Shape()
  for (let i = 0; i <= 8; i++) {
    const a = (tau * i) / 8 + Math.PI / 2
    const r = i % 2 ? 0.22 : 1
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r)
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  return new ShapeGeometry(s)
}
const sparkleShape = sparkleGeometry()
const sparkles = [
  { x: -0.82, y: 1.05, z: 0.3, size: 0.09, phase: 0 },
  { x: 0.78, y: 1.3, z: 0, size: 0.07, phase: 0.45 },
  { x: 0.86, y: 0.42, z: 0.3, size: 0.055, phase: 0.75 },
].map((s) => {
  const m = new Mesh(sparkleShape, flat('#fff1c2'))
  m.position.set(s.x, s.y, s.z)
  return { mesh: m, ...s }
})

// ---- Assembly and motion --------------------------------------------------------------------------

const loafShape = loafGeometry()
const loaf = new Group()
loaf.add(new Mesh(loafShape, crust), new Mesh(loafShape, ink), face)
stage.scene.add(loaf)
if (!params.has('bare')) stage.scene.add(steam, ...sparkles.map((s) => s.mesh))

/** 0 → 1 → 0 over `width` seconds centered on `at`, looping. */
const pulse = (t: number, at: number, width: number) => {
  const d = Math.abs((((t - at) % LOOP) + LOOP * 1.5) % LOOP - LOOP / 2)
  return Math.max(0, 1 - d / (width / 2))
}

stage.onFrame((now) => {
  const t = ((now % LOOP) + LOOP) % LOOP
  // Breathing squash-and-stretch about the base, twice a loop, with a slow look-around.
  const breath = Math.sin((tau * t * 2) / LOOP)
  loaf.scale.set(1 - breath * 0.018, 1 + breath * 0.035, 1 - breath * 0.018)
  loaf.rotation.y = Math.sin((tau * t) / LOOP) * 0.12
  loaf.rotation.z = Math.sin((tau * t * 2) / LOOP + 0.8) * 0.02
  const blink = 1 - pulse(t, 2.25, 0.18) * 0.9
  for (const e of eyes) e.scale.y = e.scale.x * blink
  for (const s of sparkles) {
    const k = Math.max(0, Math.sin(tau * (t / LOOP * 2 + s.phase))) ** 3
    s.mesh.scale.setScalar(s.size * (0.25 + k))
    // Billboarded: sparkles are drawn on the screen, not placed in the world.
    s.mesh.quaternion.copy(stage.camera.quaternion)
    s.mesh.rotateZ((tau * t) / LOOP / 4)
  }
})

const rendered = () => new Promise<void>((resolve) => { const off = stage.onRendered(() => (off(), resolve())) })
Object.assign(window, {
  /** Render the loop at `t` seconds and hand back the frame, transparent where there's no loaf. */
  frame: async (t: number) => {
    const done = rendered()
    stage.freeze(t)
    await done
    return canvas.toDataURL('image/png')
  },
})

if (params.has('t')) stage.freeze(num('t', 0))
else stage.setAmbient(true)
