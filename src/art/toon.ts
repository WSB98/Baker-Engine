import { BackSide, Color, Matrix4, ShaderMaterial, Vector3, type IUniform } from 'three'

/**
 * The light and air every toon material on a stage shares: one key direction, the color shadows take,
 * a rim, and the distance fog that fades a world's edge into its sky. One object, passed to every
 * material, so changing the weather is one write.
 */
export interface ToonLook {
  readonly uLight: IUniform<Vector3>
  readonly uShade: IUniform<Color>
  readonly uRim: IUniform<Color>
  readonly uFog: IUniform<Color>
  /** Fog starts and ends at these distances from the world's center (x, z), world units. */
  readonly uFogRange: IUniform<[number, number]>
  readonly uTime: IUniform<number>
  /**
   * World to the scene's own space, meters: hooks that pattern by place (grass stripes, a pond, tower
   * windows) read `local(vWorld)`, so they hold however the scene is moved, turned or scaled. Identity
   * until the scene says otherwise.
   */
  readonly uLocal: IUniform<Matrix4>
}

export function toonLook({
  light = new Vector3(0.45, 0.85, 0.6),
  shade = '#9c93b8',
  rim = '#fff4dc',
  fog = '#e9eef6',
  fogRange = [60, 170] as [number, number],
  time = { value: 0 },
}: {
  light?: Vector3
  shade?: string
  rim?: string
  fog?: string
  fogRange?: [number, number]
  /** The stage's time uniform, shared so shaders animate on the stage clock. */
  time?: IUniform<number>
} = {}): ToonLook {
  return {
    uLight: { value: light.clone().normalize() },
    uShade: { value: new Color(shade) },
    uRim: { value: new Color(rim) },
    uFog: { value: new Color(fog) },
    uFogRange: { value: fogRange },
    uTime: time,
    uLocal: { value: new Matrix4() },
  }
}

/**
 * GLSL a material splices in: `head` at file scope, `body` inside main. In the vertex stage the body
 * edits object-space `p` and `n` (after the rig pose, before instancing); in the fragment stage it edits
 * `base`, the unlit color, and can read `vObj` (object space before posing, so markings ride the part),
 * `vPart`, `vWorld` and `vColor`.
 */
export interface Hook {
  readonly head?: string
  readonly body?: string
  /** Fragment only: runs after lighting and before fog, editing `col`. For unlit paint: eyes, a nose, ink strokes. */
  readonly after?: string
}

export interface ToonOptions {
  readonly look: ToonLook
  readonly color?: string
  /** Multiply by the geometry's `color` attribute (a rig's per-part colors, a tree's leaves and trunk). */
  readonly vertexColors?: boolean
  /** Number of rig parts: the geometry carries `aPart` and the material a `uPose` matrix per part. */
  readonly rig?: number
  readonly vertex?: Hook
  readonly fragment?: Hook
  /** Extra uniforms the hooks use. */
  readonly uniforms?: Readonly<Record<string, IUniform>>
  /** Ink outline width in object units; 0 draws no outline. */
  readonly ink?: number
  readonly inkColor?: string
  /**
   * Push the outline along the geometry's `aInk` (normals averaged across hard edges, from `assemble`)
   * rather than its true normals, so it stays closed round a box's corners and a cylinder's rim. For
   * hooks that turn `n` (a crowd's swinging limbs), leave it off: they'd have to turn `aInk` too.
   */
  readonly smoothInk?: boolean
}

const vertex = (rig: number, hook: Hook) => /* glsl */ `
  uniform float uTime;
  uniform float uInk;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vColor;
  varying vec3 vObj;
  varying float vPart;
  ${rig ? `uniform mat4 uPose[${rig}];\n  attribute float aPart;\n  attribute vec2 aBlend;` : ''}
  #ifdef INK_SMOOTH
    attribute vec3 aInk;
  #endif
  ${hook.head ?? ''}
  void main() {
    vec3 p = position;
    vec3 n = normal;
    #ifdef INK_SMOOTH
      // A geometry without it reads zeros: fall back to the true normal.
      vec3 inkN = dot(aInk, aInk) > 0.0 ? aInk : normal;
    #endif
    vColor = vec3(1.0);
    #ifdef USE_COLOR
      vColor *= color.rgb;
    #endif
    #ifdef USE_INSTANCING_COLOR
      vColor *= instanceColor;
    #endif
    vObj = p;
    vPart = ${rig ? 'aPart' : '0.0'};
    ${rig ? RIG_POSE : ''}
    ${hook.body ?? ''}
    #ifdef INK_SMOOTH
      p += normalize(inkN) * uInk;
    #else
      p += normalize(n) * uInk;
    #endif
    mat4 model = modelMatrix;
    #ifdef USE_INSTANCING
      model = modelMatrix * instanceMatrix;
    #endif
    vec4 world = model * vec4(p, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(model) * n);
    gl_Position = projectionMatrix * viewMatrix * world;
  }`

/**
 * Each vertex follows its part's pose, blended toward a second part's by `aBlend` (part, weight), so a
 * fused body bends at the neck and the spine without a seam.
 */
const RIG_POSE = /* glsl */ `
    mat4 pose = uPose[int(aPart + 0.5)];
    mat4 other = uPose[int(aBlend.x + 0.5)];
    p = mix((pose * vec4(p, 1.0)).xyz, (other * vec4(p, 1.0)).xyz, aBlend.y);
    n = mix(mat3(pose) * n, mat3(other) * n, aBlend.y);
    #ifdef INK_SMOOTH
      inkN = mix(mat3(pose) * inkN, mat3(other) * inkN, aBlend.y);
    #endif`

const FOG = /* glsl */ `
  uniform mat4 uLocal;
  vec3 local(vec3 w) { return (uLocal * vec4(w, 1.0)).xyz; }
  uniform vec3 uFog;
  uniform vec2 uFogRange;
  vec3 fogged(vec3 col) { return mix(col, uFog, smoothstep(uFogRange.x, uFogRange.y, length(vWorld.xz))); }`

const surface = (hook: Hook) => /* glsl */ `
  uniform vec3 uColor, uLight, uShade, uRim;
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vColor;
  varying vec3 vObj;
  varying float vPart;
  ${FOG}
  ${hook.head ?? ''}
  void main() {
    vec3 base = uColor * vColor;
    ${hook.body ?? ''}
    vec3 N = normalize(vNormal);
    // One soft terminator, as Loaf has: painted, not flat, and never a gradient.
    float lit = smoothstep(-0.06, 0.2, dot(N, uLight));
    vec3 col = mix(base * uShade, base, lit);
    col *= 0.92 + 0.1 * N.y;
    vec3 V = normalize(cameraPosition - vWorld);
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col += uRim * smoothstep(0.45, 0.85, rim) * 0.18 * lit;
    ${hook.after ?? ''}
    gl_FragColor = vec4(fogged(col), 1.0);
    #include <colorspace_fragment>
  }`

const ink = /* glsl */ `
  uniform vec3 uColor;
  varying vec3 vWorld;
  ${FOG}
  void main() {
    gl_FragColor = vec4(fogged(uColor), 1.0);
    #include <colorspace_fragment>
  }`

/**
 * The house look in one call: a toon surface and, when `ink` is set, its inverted-hull outline. Both run
 * the same vertex program (rig pose, hooks, instancing), so the outline follows every animation exactly.
 */
export function toon(o: ToonOptions): { surface: ShaderMaterial; ink: ShaderMaterial | null } {
  const rig = o.rig ?? 0
  const shared = { ...o.look, ...o.uniforms }
  const vertexShader = vertex(rig, o.vertex ?? {})
  const defines = rig ? { RIG: 1 } : {}
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader: surface(o.fragment ?? {}),
    uniforms: { ...shared, uColor: { value: new Color(o.color ?? '#ffffff') }, uInk: { value: 0 } },
    vertexColors: o.vertexColors ?? false,
    defines,
  })
  if (!o.ink) return { surface: material, ink: null }
  const outline = new ShaderMaterial({
    vertexShader,
    fragmentShader: ink,
    uniforms: { ...shared, uColor: { value: new Color(o.inkColor ?? '#232838') }, uInk: { value: o.ink } },
    side: BackSide,
    defines: o.smoothInk ? { ...defines, INK_SMOOTH: 1 } : defines,
  })
  return { surface: material, ink: outline }
}
