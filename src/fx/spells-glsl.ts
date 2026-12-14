/**
 * The spell kit's shaders (`spells.ts`). Two draws for every live effect: sheets (instanced quads,
 * each a pattern drawn in its fragment stage: a core, a ring, a cone, a beam, an arc of lightning, a
 * flame, smoke, rays, ripples, a glyph, a shell, shards, a scorch, a column, ice, a lattice, a
 * curtain) and motes (points: embers, sparks, flakes, droplets, ash, dust, bubbles, glints). Both
 * blend premultiplied: a glow writes alpha 0 and adds, smoke writes its opacity and covers, so light
 * and smoke share one draw. Everything moves from its birth time against `uTime`; nothing runs per
 * frame on the CPU.
 */

/** A sheet's pattern: what its fragment stage draws. The numbers are the shader's. */
export const PATTERN = {
  core: 0,
  ring: 1,
  wedge: 2,
  beam: 3,
  arc: 4,
  flame: 5,
  puff: 6,
  rays: 7,
  ripple: 8,
  glyph: 9,
  shell: 10,
  shards: 11,
  scorch: 12,
  column: 13,
  ice: 14,
  lattice: 15,
  curtain: 16,
} as const
export type Pattern = keyof typeof PATTERN

/** How a sheet's quad is placed: facing the camera, flat on the ground, a ribbon between two points, upright between two points, or a strip on the ground between them. */
export const ORIENT = { billboard: 0, ground: 1, ribbon: 2, wall: 3, strip: 4 } as const
export type Orient = keyof typeof ORIENT

/** Bits of a sheet's flags. */
export const SHEET_FLAG = {
  /** A billboard travels from its first point to its second over its life (a bolt's head). */
  move: 1,
  /** Never smaller than the kit's pixel floor: a flash that still shows from far off. */
  floor: 2,
  /** Broken up by moving noise: fire's tongues, a poison cloud's glowing heart. */
  noisy: 4,
  /** A beam shown as a travelling stretch, head and tail: a bolt's trail, a line's wavefront. */
  travel: 8,
  /** A scorch that darkens (a stain, frost) rather than glows. */
  stain: 16,
  /** A flame that runs down (acid dripping) instead of up. */
  invert: 32,
} as const

/** A mote's look. */
export const STYLE = { ember: 0, spark: 1, mote: 2, flake: 3, drop: 4, ash: 5, dust: 6, bubble: 7, glint: 8 } as const
export type Style = keyof typeof STYLE

const HASH = /* glsl */ `
  uint spellHash(uint x) {
    x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
    return x;
  }
  // x squared: pow(x, 2.0) is undefined for x below 0 in GLSL, and some drivers return NaN.
  float spellSq(float x) { return x * x; }
  float spellHash(vec2 p, float s) {
    uvec2 q = uvec2(ivec2(floor(p)) + 32768);
    return float(spellHash(q.x * 1973u + spellHash(q.y * 9277u + uint(s)))) / 4294967295.0;
  }
  float spellNoise(vec2 p, float s) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(spellHash(i, s), spellHash(i + vec2(1.0, 0.0), s), f.x), mix(spellHash(i + vec2(0.0, 1.0), s), spellHash(i + vec2(1.0, 1.0), s), f.x), f.y);
  }
  float spellFbm(vec2 p, float s) {
    return 0.6 * spellNoise(p, s) + 0.3 * spellNoise(p * 2.03 + 7.1, s + 17.0) + 0.1 * spellNoise(p * 4.1 + 3.7, s + 31.0);
  }`

/** The palette uniforms, one entry per element: core (hottest), mid, edge (coolest), smoke. */
const PALETTE = (elements: number) => /* glsl */ `
  uniform vec3 uCore[${elements}];
  uniform vec3 uMid[${elements}];
  uniform vec3 uEdge[${elements}];
  uniform vec3 uSmoke[${elements}];
  vec3 spellRamp(int e, float f) {
    vec3 c = mix(uEdge[e], uMid[e], smoothstep(0.0, 0.5, f));
    return mix(c, uCore[e], smoothstep(0.5, 1.0, f));
  }
  vec3 spellOut(vec3 c) {
    return linearToOutputTexel(vec4(c, 1.0)).rgb;
  }`

export const SHEET_VERTEX = /* glsl */ `
  attribute vec4 aA;
  attribute vec4 aB;
  attribute vec4 aC;
  attribute vec4 aD;
  attribute vec4 aE;
  attribute vec4 aF;
  uniform float uTime;
  uniform float uFloor;
  uniform float uScreen;
  varying vec2 vUv;
  varying float vT;
  varying float vAge;
  varying float vAspect;
  varying float vSeed;
  varying vec4 vD;
  varying vec4 vE;
  varying vec4 vF;
  void main() {
    float age = uTime - aA.w;
    // A life of 0 divided by 0.
    float t = age / max(aB.w, 1e-4);
    vT = t;
    vAge = age;
    vUv = position.xy;
    vSeed = aC.w;
    vD = aD;
    vE = aE;
    vF = aF;
    vAspect = 1.0;
    if (t < 0.0 || t > 1.0) {
      // Outside the clip box: no fragment, the cheapest way a dead sheet drops out.
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    int orient = int(aD.z + 0.5);
    int flags = int(aD.w + 0.5);
    float grow = mix(1.0, aC.z, 1.0 - (1.0 - t) * (1.0 - t));
    float size = aC.x * grow;
    float rise = aE.z * t;
    vec3 a = aA.xyz;
    vec3 b = aB.xyz;
    vec4 view;
    if (orient == 0) {
      vec3 c = (flags & 1) != 0 ? mix(a, b, t) : a;
      c.y += rise;
      view = viewMatrix * vec4(c, 1.0);
      float depth = max(-view.z, 1e-3);
      // A flash keeps a few pixels from any distance: from the regional band it is a point of light.
      if ((flags & 2) != 0) size = max(size, uFloor * aE.w * depth / uScreen);
      view.xy += position.xy * size;
      // Drawn nearer the camera by its own radius, so the ground it bursts on does not cut it in half.
      view.xyz *= 1.0 - min(0.5, size / depth);
    } else if (orient == 1 || orient == 4) {
      vec3 fwd = b - a;
      fwd.y = 0.0;
      float len = length(fwd);
      fwd = len > 1e-5 ? fwd / len : vec3(0.0, 0.0, 1.0);
      vec3 side = vec3(fwd.z, 0.0, -fwd.x);
      if ((flags & 2) != 0) size = max(size, uFloor * aE.w * max(-(viewMatrix * vec4(a, 1.0)).z, 1e-3) / uScreen);
      vec3 p;
      if (orient == 1) {
        p = a + (side * position.x + fwd * position.y) * size;
      } else {
        float k = position.y * 0.5 + 0.5;
        p = mix(a, b, k) + side * position.x * size;
        vAspect = len / max(size, 1e-4) * 0.5;
      }
      p.y += rise;
      view = viewMatrix * vec4(p, 1.0);
      // Flat on uneven ground: drawn a little nearer the camera, so a slope does not swallow it.
      view.xyz *= 0.985;
    } else if (orient == 2) {
      vec3 v0 = (viewMatrix * vec4(a + vec3(0.0, rise, 0.0), 1.0)).xyz;
      vec3 v1 = (viewMatrix * vec4(b + vec3(0.0, rise, 0.0), 1.0)).xyz;
      vec3 axis = v1 - v0;
      vec3 mid = mix(v0, v1, position.y * 0.5 + 0.5);
      // Across the ribbon: square to its length and to the line of sight, so it always shows its width.
      vec3 side = cross(axis, mid);
      float sl = length(side);
      side = sl > 1e-8 ? side / sl : vec3(1.0, 0.0, 0.0);
      view = vec4(mid + side * position.x * size, 1.0);
      view.xyz *= 1.0 - min(0.3, size / max(-view.z, 1e-3));
      vAspect = length(axis) / max(size, 1e-4) * 0.5;
    } else {
      // Upright from a to b, rising to its full height over its attack.
      float up = aC.y * min(1.0, t / max(aF.x, 1e-3));
      vec3 p = mix(a, b, position.x * 0.5 + 0.5);
      p.y += (position.y * 0.5 + 0.5) * up + rise;
      view = viewMatrix * vec4(p, 1.0);
      vAspect = length(b - a) / max(aC.y, 1e-4);
    }
    gl_Position = projectionMatrix * view;
  }`

export const sheetFragment = (elements: number) => /* glsl */ `
  ${PALETTE(elements)}
  ${HASH}
  varying vec2 vUv;
  varying float vT;
  varying float vAge;
  varying float vAspect;
  varying float vSeed;
  varying vec4 vD;
  varying vec4 vE;
  varying vec4 vF;
  void main() {
    int pat = int(vD.x + 0.5);
    int e = int(vD.y + 0.5);
    int flags = int(vD.w + 0.5);
    float t = vT;
    float age = vAge;
    float s = vSeed;
    vec2 uv = vUv;
    float r = length(uv);
    float f = 0.0;
    float smoke = 0.0;
    if (pat == ${PATTERN.core}) {
      f = exp(-r * r * 3.0) * (1.0 - smoothstep(0.85, 1.0, r));
      if ((flags & 4) != 0) f *= 0.55 + 0.9 * spellFbm(uv * 2.5 + vec2(0.0, -age * 2.5), s);
      f *= 1.0 - 0.35 * t;
    } else if (pat == ${PATTERN.ring}) {
      float rho = sqrt(t);
      float w = 0.05 + 0.12 * (1.0 - t);
      f = exp(-spellSq((r - rho) / w)) * (1.0 - smoothstep(0.95, 1.0, r));
    } else if (pat == ${PATTERN.wedge}) {
      // A cone on the ground, forward along v: the SRD's cone is as wide as it is long, 26.6 degrees either side.
      float ang = abs(atan(uv.x, max(uv.y, 1e-4)));
      float inside = step(0.0, uv.y) * (1.0 - smoothstep(0.37, 0.4636, ang)) * (1.0 - smoothstep(0.9, 1.0, r));
      float front = t * 1.6;
      // Swept behind the front: smoothstep with its edges reversed is undefined in GLSL.
      float swept = 1.0 - smoothstep(front - 0.35, front, r);
      float streak = 0.45 + 0.75 * spellFbm(vec2(r * 7.0 - age * 9.0, ang * 9.0), s);
      f = inside * swept * streak * (0.45 + 0.55 * (1.0 - r));
    } else if (pat == ${PATTERN.beam}) {
      float ends = 1.0 - smoothstep(0.85, 1.0, abs(uv.y));
      float flow = 0.6 + 0.6 * spellNoise(vec2(uv.y * vAspect * 1.5 - age * 10.0, uv.x * 1.5), s);
      f = (exp(-uv.x * uv.x * 7.0) * flow + 0.6 * exp(-uv.x * uv.x * 40.0)) * ends;
      if ((flags & 8) != 0) {
        float head = -1.0 + 2.2 * t;
        f *= smoothstep(head - 0.7, head, uv.y) * (1.0 - smoothstep(head, head + 0.05, uv.y));
      }
    } else if (pat == ${PATTERN.arc}) {
      // Lightning: a line through points thrown sideways, thrown again 24 times a second.
      float segs = max(4.0, vAspect * 2.0);
      float along = (uv.y * 0.5 + 0.5) * segs;
      float frame = floor(age * 24.0);
      float i0 = floor(along);
      float o0 = spellHash(vec2(i0, frame), s) - 0.5;
      float o1 = spellHash(vec2(i0 + 1.0, frame), s) - 0.5;
      float pin = smoothstep(0.0, 1.0, min(along, segs - along));
      float d = abs(uv.x - mix(o0, o1, fract(along)) * 1.5 * pin);
      float flick = 0.6 + 0.8 * spellHash(vec2(frame, 7.0), s);
      f = (exp(-d * d * 260.0) * 1.4 + 0.3 * exp(-d * d * 6.0)) * flick;
    } else if (pat == ${PATTERN.flame}) {
      bool down = (flags & 32) != 0;
      float h = uv.y * 0.5 + 0.5;
      if (down) h = 1.0 - h;
      float n = spellFbm(vec2(uv.x * vAspect * 2.0, h * 2.2 - age * (down ? -1.2 : 1.6)), s);
      f = smoothstep(0.0, 0.35, n + 0.35 - h) * (1.0 - smoothstep(0.85, 1.0, abs(uv.x))) * (0.6 + 0.6 * (1.0 - h));
    } else if (pat == ${PATTERN.puff}) {
      float m = (1.0 - smoothstep(0.25, 1.0, r)) * (0.5 + 0.7 * spellFbm(uv * 2.2 + vec2(s * 0.01, age * 0.35), s));
      smoke = clamp(m, 0.0, 1.0);
      if ((flags & 4) != 0) f = 0.45 * m * (1.0 - smoothstep(0.2, 0.8, r));
    } else if (pat == ${PATTERN.rays}) {
      vec2 dir = r > 1e-4 ? uv / r : vec2(1.0, 0.0);
      float rays = pow(spellNoise(dir * 3.0 + s, s), 3.0) * 1.8;
      f = exp(-r * r * 9.0) + rays * (1.0 - smoothstep(0.1, 1.0, r));
    } else if (pat == ${PATTERN.ripple}) {
      float bands = pow(0.5 + 0.5 * cos((r * 7.0 - age * 9.0) * 3.14159), 6.0);
      f = bands * (1.0 - smoothstep(0.6, 1.0, r)) * smoothstep(0.0, 0.15, r);
    } else if (pat == ${PATTERN.glyph}) {
      float turn = (atan(uv.x, uv.y) + age * vF.z) / 6.28318;
      float outer = exp(-spellSq((r - 0.9) / 0.03));
      float inner = exp(-spellSq((r - 0.72) / 0.02));
      float band = step(0.74, r) * step(r, 0.88);
      float mark = step(0.55, fract(turn * 16.0)) * band * (0.4 + 0.6 * spellHash(vec2(floor(turn * 16.0), 3.0), s));
      f = (outer + 0.8 * inner + 0.7 * mark) * (1.0 - smoothstep(0.95, 1.0, r));
    } else if (pat == ${PATTERN.shell}) {
      vec2 q = abs(uv);
      float hex = max(q.x * 0.866 + q.y * 0.5, q.y);
      float rho = 0.35 + 0.6 * sqrt(t);
      f = exp(-spellSq((hex - rho) / 0.035)) + 0.25 * step(hex, rho) * (1.0 - t) + 0.6 * exp(-r * r * 12.0) * (1.0 - t);
    } else if (pat == ${PATTERN.shards}) {
      float k = abs(fract((atan(uv.y, uv.x) + s) * 6.0 / 6.28318) - 0.5) * 2.0;
      f = exp(-pow(k * r * 9.0, 2.0)) * (1.0 - smoothstep(0.3, 1.0, r)) + exp(-r * r * 6.0);
    } else if (pat == ${PATTERN.scorch}) {
      float m = (1.0 - smoothstep(0.3, 1.0, r)) * (0.55 + 0.6 * spellFbm(uv * 3.0, s));
      if ((flags & 16) != 0) smoke = m * 0.8;
      else f = m * pow(max(1.0 - t, 0.0), 1.5);
    } else if (pat == ${PATTERN.column}) {
      float h = uv.y * 0.5 + 0.5;
      f = exp(-uv.x * uv.x * 2.5) * (1.0 - smoothstep(0.2, 1.0, h)) * (0.7 + 0.5 * spellNoise(vec2(uv.x * 3.0, h * 5.0 - age * 3.0), s));
    } else if (pat == ${PATTERN.ice}) {
      // Ice: columns of crystal with pointed tops of their own heights, bright at their edges.
      float x = (uv.x * 0.5 + 0.5) * vAspect * 6.0;
      float top = 0.45 + 0.55 * spellHash(vec2(floor(x), 1.0), s);
      float h = uv.y * 0.5 + 0.5;
      float edge = abs(fract(x) - 0.5);
      float peak = top - edge * 0.5;
      float inside = step(h, peak);
      f = inside * (0.35 + 0.65 * smoothstep(peak - 0.08, peak, h) + 0.5 * smoothstep(0.42, 0.5, edge));
      smoke = inside * 0.35;
    } else if (pat == ${PATTERN.lattice}) {
      // Force: a lattice of facets, pulsing.
      vec2 p = vec2(uv.x * vAspect, uv.y) * 3.0;
      float l1 = abs(fract(p.y) - 0.5);
      float l2 = abs(fract(p.x * 0.866 + p.y * 0.5) - 0.5);
      float l3 = abs(fract(p.x * 0.866 - p.y * 0.5) - 0.5);
      float line = exp(-pow(min(l1, min(l2, l3)) / 0.04, 2.0));
      f = (0.15 + line * 0.9 * (0.6 + 0.4 * sin(age * 4.0 + p.x))) * (1.0 - smoothstep(0.85, 1.0, abs(uv.x)));
    } else {
      float h = uv.y * 0.5 + 0.5;
      float stripes = 0.5 + 0.5 * spellNoise(vec2(uv.x * vAspect * 5.0, h * 1.5 - age * 1.2), s);
      f = stripes * (1.0 - h) * (1.0 - smoothstep(0.85, 1.0, abs(uv.x)));
    }
    float env = smoothstep(0.0, max(vF.x, 1e-3), t) * (1.0 - smoothstep(1.0 - vF.y, 1.0, t));
    vec3 glow = spellRamp(e, clamp(f, 0.0, 1.0)) * f * vE.x * env;
    float a = clamp(smoke * vE.y * env, 0.0, 1.0);
    vec3 col = spellOut(glow) + spellOut(uSmoke[e]) * a;
    if (col.r + col.g + col.b < 0.003 && a < 0.003) discard;
    gl_FragColor = vec4(col, a);
  }`

export const MOTE_VERTEX = /* glsl */ `
  attribute vec4 pA;
  attribute vec4 pB;
  attribute vec4 pC;
  attribute vec4 pD;
  uniform float uTime;
  uniform float uScreen;
  uniform float uMaxPoint;
  varying float vT;
  varying float vAge;
  varying float vSeed;
  varying float vSub;
  varying vec4 vD;
  void main() {
    float age = uTime - pA.w;
    float t = age / max(pB.w, 1e-4);
    vT = t;
    vAge = age;
    vSeed = pC.w;
    vD = pD;
    vSub = 1.0;
    if (t < 0.0 || t > 1.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
    // Velocity relaxing toward the fall gravity over drag gives, as Bursts moves (bursts.ts).
    float k = max(0.05, pC.z);
    vec3 term = vec3(0.0, -pC.y / k, 0.0);
    vec3 p = pA.xyz + term * age + (pB.xyz - term) * (1.0 - exp(-k * age)) / k;
    int style = int(pD.y + 0.5);
    if (style == ${STYLE.mote} || style == ${STYLE.flake} || style == ${STYLE.ash} || style == ${STYLE.bubble} || style == ${STYLE.glint}) {
      float w = pC.w * 0.37;
      p.xz += vec2(sin(age * 2.3 + w), cos(age * 1.9 + w * 1.3)) * pC.x * 1.5;
    }
    p.y = max(p.y, pD.z);
    vec4 view = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * view;
    float px = pC.x * uScreen / max(-view.z, 1e-3);
    // Below a pixel and a half it stays that size and dims instead, so a far mote neither flickers nor vanishes.
    vSub = clamp(px / 1.5, 0.0, 1.0);
    gl_PointSize = clamp(px, 1.5, uMaxPoint);
  }`

export const moteFragment = (elements: number) => /* glsl */ `
  ${PALETTE(elements)}
  varying float vT;
  varying float vAge;
  varying float vSeed;
  varying float vSub;
  varying vec4 vD;
  void main() {
    vec2 q = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(q, q);
    if (r2 > 1.0) discard;
    int e = int(vD.x + 0.5);
    int style = int(vD.y + 0.5);
    float t = vT;
    float f = 0.0;
    float a = 0.0;
    vec3 tint = uMid[e];
    vec3 dark = uSmoke[e];
    if (style == ${STYLE.ember}) {
      f = exp(-r2 * 4.0) * (0.7 + 0.3 * sin(vAge * 31.0 + vSeed));
      tint = mix(uCore[e], mix(uMid[e], uEdge[e], smoothstep(0.4, 1.0, t)), smoothstep(0.0, 0.4, t));
    } else if (style == ${STYLE.spark}) {
      f = exp(-r2 * 6.0) * 1.6;
      tint = mix(vec3(1.0), uMid[e], t);
    } else if (style == ${STYLE.mote}) {
      f = exp(-r2 * 5.0) * (0.6 + 0.4 * sin(vAge * 9.0 + vSeed));
    } else if (style == ${STYLE.flake} || style == ${STYLE.glint}) {
      vec2 aq = abs(q);
      float star = exp(-aq.x * 14.0) * exp(-aq.y * 2.5) + exp(-aq.y * 14.0) * exp(-aq.x * 2.5);
      f = (star + exp(-r2 * 8.0)) * (0.6 + 0.5 * sin(vAge * 7.0 + vSeed));
      tint = mix(uCore[e], uMid[e], 0.4);
    } else if (style == ${STYLE.drop}) {
      a = 1.0 - smoothstep(0.5, 1.0, r2);
      f = 0.6 * exp(-r2 * 3.0);
      dark = uMid[e] * 0.6;
    } else if (style == ${STYLE.ash}) {
      a = (1.0 - smoothstep(0.3, 1.0, r2)) * 0.8;
      f = 0.15 * exp(-r2 * 3.0);
      tint = uEdge[e];
    } else if (style == ${STYLE.dust}) {
      a = (1.0 - smoothstep(0.2, 1.0, r2)) * 0.6;
    } else {
      float ring = (sqrt(r2) - 0.65) / 0.15;
      f = exp(-ring * ring);
      tint = uCore[e];
    }
    float env = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.6, 1.0, t)) * vSub;
    vec3 glow = tint * f * vD.w * env;
    float alpha = a * env;
    vec3 col = spellOut(glow) + spellOut(dark) * alpha;
    if (col.r + col.g + col.b < 0.003 && alpha < 0.003) discard;
    gl_FragColor = vec4(col, alpha);
  }`
