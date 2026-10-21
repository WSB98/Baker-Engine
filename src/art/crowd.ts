import { CapsuleGeometry, Color, SphereGeometry, type BufferGeometry, type Texture } from 'three'
import { assemble, ellipsoid, type Piece } from './rig'
import { toon, type ToonLook } from './toon'

/**
 * Crowd folk: Mii-simple people, dogs and ducks, built so hundreds draw in one call per species.
 * Every instance carries four floats of pose (`aPose`) and four palette picks (`aLook`); the walk,
 * the swinging arms and the bob are computed in the vertex shader from those, so the CPU writes a
 * position and a phase per walker per frame and nothing else.
 *
 * Shared attribute contract (instanced):
 * - `aPose` vec4: gait phase (radians), stride (0 standing to ~0.6 striding), right and left arm raise (radians, forward).
 * - `aLook` vec4: palette indices for color slots 0 to 3 (a person's shirt, pants, skin, hair; a dog's coat, ears, collar).
 * - `aAd` float: ad atlas cell printed on the shirt front, or -1 for a plain shirt.
 * Vertices tag their slot in `aSlot`; slots 4 and up keep their baked vertex color (eyes, shoes, bills).
 */
export type Species = 'person' | 'dog' | 'duck'

const SLOT = { a: 0, b: 1, c: 2, d: 3, fixed: 4 } as const

/** A Mii-proportioned person, 1.7 units tall: big round head, capsule body, mitten hands, no fingers or face beyond two eyes. */
function person(): BufferGeometry {
  const pieces: Piece[] = [
    { geometry: new CapsuleGeometry(0.2, 0.3, 2, 10).scale(1, 1, 0.72).translate(0, 1.1, 0), part: 0, color: '#fff', slot: SLOT.a },
    { geometry: ellipsoid([0.2, 0.15, 0.15], [0, 0.8, 0], { segments: 8 }), part: 0, color: '#fff', slot: SLOT.b },
    { geometry: ellipsoid([0.215, 0.22, 0.21], [0, 1.6, 0], { segments: 12 }), part: 0, color: '#fff', slot: SLOT.c },
    // A cap of hair over the crown and back of the head.
    { geometry: new SphereGeometry(0.232, 12, 5, 0, Math.PI * 2, 0, Math.PI * 0.52).rotateX(-0.35).translate(0, 1.62, -0.012), part: 0, color: '#fff', slot: SLOT.d },
  ]
  for (const s of [-1, 1] as const) {
    pieces.push(
      { geometry: ellipsoid([0.024, 0.036, 0.014], [0.075 * s, 1.62, 0.2], { segments: 5 }), part: 0, color: '#1f2230', slot: SLOT.fixed },
      { geometry: new CapsuleGeometry(0.075, 0.46, 1, 6).translate(0.1 * s, 0.4, 0), part: s < 0 ? 1 : 2, color: '#fff', slot: SLOT.b },
      { geometry: ellipsoid([0.085, 0.06, 0.13], [0.1 * s, 0.05, 0.035], { segments: 6 }), part: s < 0 ? 1 : 2, color: '#3a3f52', slot: SLOT.fixed },
      { geometry: new CapsuleGeometry(0.058, 0.36, 1, 6).rotateZ(0.1 * s).translate(0.29 * s, 1.12, 0), part: s < 0 ? 3 : 4, color: '#fff', slot: SLOT.a },
      { geometry: ellipsoid([0.068, 0.068, 0.068], [0.315 * s, 0.86, 0.01], { segments: 6 }), part: s < 0 ? 3 : 4, color: '#fff', slot: SLOT.c },
    )
  }
  return assemble(pieces)
}

/** A medium, friendly dog, about 0.6 tall: barrel body, round head, floppy ears, a wagging tail. */
function dog(): BufferGeometry {
  const pieces: Piece[] = [
    { geometry: ellipsoid([0.17, 0.17, 0.34], [0, 0.42, 0]), part: 0, color: '#fff', slot: SLOT.a },
    { geometry: ellipsoid([0.15, 0.14, 0.15], [0, 0.63, 0.34]), part: 0, color: '#fff', slot: SLOT.a },
    { geometry: ellipsoid([0.075, 0.065, 0.09], [0, 0.59, 0.48], { segments: 12 }), part: 0, color: '#fff', slot: SLOT.a },
    { geometry: ellipsoid([0.03, 0.024, 0.02], [0, 0.62, 0.565], { segments: 8 }), part: 0, color: '#1f2230', slot: SLOT.fixed },
    { geometry: new CapsuleGeometry(0.165, 0.02, 2, 14).rotateX(Math.PI / 2).scale(1, 1, 0.25).translate(0, 0.56, 0.24), part: 0, color: '#fff', slot: SLOT.c },
    { geometry: ellipsoid([0.03, 0.03, 0.15], [0, 0.56, -0.42], { tilt: -0.7, segments: 10 }), part: 5, color: '#fff', slot: SLOT.a },
  ]
  for (const s of [-1, 1] as const) {
    pieces.push(
      { geometry: ellipsoid([0.02, 0.026, 0.012], [0.065 * s, 0.67, 0.475], { segments: 8 }), part: 0, color: '#1f2230', slot: SLOT.fixed },
      { geometry: ellipsoid([0.05, 0.11, 0.035], [0.13 * s, 0.6, 0.31], { roll: 0.25 * s, segments: 10 }), part: 0, color: '#fff', slot: SLOT.b },
      { geometry: new CapsuleGeometry(0.045, 0.26, 1, 6).translate(0.1 * s, 0.17, 0.22), part: s < 0 ? 1 : 2, color: '#fff', slot: SLOT.a },
      { geometry: new CapsuleGeometry(0.05, 0.26, 1, 6).translate(0.1 * s, 0.17, -0.22), part: s < 0 ? 3 : 4, color: '#fff', slot: SLOT.a },
    )
  }
  return assemble(pieces)
}

/** A duck afloat: body, head, bill. Bobs in the shader. */
function duck(): BufferGeometry {
  return assemble([
    { geometry: ellipsoid([0.13, 0.09, 0.19], [0, 0.04, 0], { segments: 12 }), part: 0, color: '#fff', slot: SLOT.a },
    { geometry: ellipsoid([0.07, 0.04, 0.09], [0, 0.11, -0.13], { tilt: 0.5, segments: 8 }), part: 0, color: '#fff', slot: SLOT.a },
    { geometry: ellipsoid([0.075, 0.075, 0.075], [0, 0.2, 0.12], { segments: 12 }), part: 0, color: '#fff', slot: SLOT.b },
    { geometry: ellipsoid([0.035, 0.016, 0.05], [0, 0.19, 0.2], { segments: 8 }), part: 0, color: '#f0a43c', slot: SLOT.fixed },
    { geometry: ellipsoid([0.012, 0.014, 0.008], [0.045, 0.22, 0.17], { segments: 6 }), part: 0, color: '#1f2230', slot: SLOT.fixed },
    { geometry: ellipsoid([0.012, 0.014, 0.008], [-0.045, 0.22, 0.17], { segments: 6 }), part: 0, color: '#1f2230', slot: SLOT.fixed },
  ])
}

const GEOMETRY: Record<Species, () => BufferGeometry> = { person, dog, duck }

const ROT_X = /* glsl */ `mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }`

const COMMON_HEAD = /* glsl */ `
  attribute vec4 aPose;
  attribute vec4 aLook;
  attribute float aSlot;
  attribute float aAd;
  attribute float aPart;
  varying vec4 vLook;
  varying float vSlot;
  varying float vAd;
  ${ROT_X}`

const COMMON_BODY = /* glsl */ `
  vLook = aLook;
  vSlot = aSlot;
  vAd = aAd;
  vPart = aPart;`

/** Per species: swing each limb about its joint by the gait phase. */
const GAIT: Record<Species, string> = {
  person: /* glsl */ `
    float swing = sin(aPose.x) * aPose.y;
    float a = 0.0;
    float lift = 0.0;
    vec3 pivot = vec3(0.0, 0.7, 0.0);
    if (aPart > 0.5 && aPart < 2.5) {
      a = aPart < 1.5 ? swing : -swing;
      // The leg swinging forward (its angle falling) clears the ground as it passes under the body.
      float forward = aPart < 1.5 ? -cos(aPose.x) : cos(aPose.x);
      lift = max(0.0, forward) * 0.09 * aPose.y;
    }
    if (aPart > 2.5) {
      float raise = aPart < 3.5 ? aPose.w : aPose.z;
      pivot = vec3(0.0, 1.34, 0.0);
      a = (aPart < 3.5 ? -swing : swing) * 0.9 * (1.0 - min(1.0, abs(raise))) - raise;
    }
    mat3 R = rotX(a);
    p = R * (p - pivot) + pivot;
    n = R * n;
    p.y += lift;
    // Legs spread lift the feet by the hip's arc, so the body sinks by as much: the planted foot stays on
    // the ground. (A bob upward left both feet hovering mid-stride.)
    p.y -= 0.7 * (1.0 - cos(swing));`,
  dog: /* glsl */ `
    float swing = sin(aPose.x) * aPose.y;
    float a = 0.0;
    vec3 pivot = vec3(0.0, 0.34, 0.0);
    // Diagonal pairs move together: the trot.
    if (aPart > 0.5 && aPart < 4.5) a = (aPart < 1.5 || aPart > 3.5) ? swing : -swing;
    mat3 R = rotX(a);
    if (aPart > 4.5) {
      pivot = vec3(0.0, 0.5, -0.3);
      float w = sin(uTime * 14.0 + aPose.x) * 0.5;
      R = mat3(cos(w), 0.0, -sin(w), 0.0, 1.0, 0.0, sin(w), 0.0, cos(w));
    }
    p = R * (p - pivot) + pivot;
    n = R * n;
    // The body sinks as the legs spread, keeping the planted paws on the ground.
    p.y -= 0.34 * (1.0 - cos(swing));`,
  duck: /* glsl */ `
    float bob = sin(uTime * 2.2 + aPose.x);
    mat3 R = rotX(bob * 0.08);
    p = R * p;
    n = R * n;
    p.y += bob * 0.012;`,
}

const PALETTE_HEAD = /* glsl */ `
  uniform vec3 uPalette[24];
  uniform sampler2D uAds;
  uniform vec2 uAdGrid;
  varying vec4 vLook;
  varying float vSlot;
  varying float vAd;`

const PALETTE_BODY = /* glsl */ `
  if (vSlot < 3.5) {
    int slot = int(vSlot + 0.5);
    float pick = slot == 0 ? vLook.x : slot == 1 ? vLook.y : slot == 2 ? vLook.z : vLook.w;
    base = uPalette[int(pick + 0.5)];
  }`

/** A printed shirt: the person's chest samples one cell of the ad atlas (its center square, since cells are 2:1). */
const SHIRT_PRINT = /* glsl */ `
  if (vAd > -0.5 && vSlot < 0.5 && vPart < 0.5 && vObj.z > 0.05) {
    vec2 uv = vec2((vObj.x + 0.14) / 0.28, (vObj.y - 0.98) / 0.28);
    if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
      vec2 cell = vec2(mod(vAd, uAdGrid.x), floor(vAd / uAdGrid.x));
      vec2 at = vec2((cell.x + 0.25 + uv.x * 0.5) / uAdGrid.x, 1.0 - (cell.y + 1.0 - uv.y) / uAdGrid.y);
      vec4 print = texture2D(uAds, at);
      base = mix(base, print.rgb, print.a);
    }
  }`

export interface CrowdArt {
  readonly geometry: BufferGeometry
  readonly surface: import('three').ShaderMaterial
  readonly ink: import('three').ShaderMaterial | null
}

/**
 * Geometry and materials for one species. `palette` holds the colors `aLook` indexes (up to 24);
 * `ads` is the shared ad atlas a shirt can print from (people only).
 */
export function crowdArt(
  species: Species,
  look: ToonLook,
  { palette, ads = null, grid = [4, 4], ink = 0.012 }: { palette: readonly string[]; ads?: Texture | null; grid?: [number, number]; ink?: number },
): CrowdArt {
  const colors = Array.from({ length: 24 }, (_, i) => new Color(palette[i] ?? '#ff00ff'))
  const { surface, ink: outline } = toon({
    look,
    vertexColors: true,
    ink,
    vertex: { head: COMMON_HEAD, body: COMMON_BODY + GAIT[species] },
    fragment: { head: PALETTE_HEAD, body: PALETTE_BODY + (species === 'person' ? SHIRT_PRINT : '') },
    uniforms: { uPalette: { value: colors }, uAds: { value: ads }, uAdGrid: { value: grid } },
  })
  return { geometry: GEOMETRY[species](), surface, ink: outline }
}
