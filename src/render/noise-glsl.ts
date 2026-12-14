/**
 * A hash and value noise for any shader stage, from 2026-12-14: the surfaces had them as their own,
 * and Ensonya's heightmesh a copy word for word. Guarded, so a shader can include this block and
 * `SURFACE_GLSL` (which includes it) both.
 *
 *   bakerHash(p)   0 to 1 for a 2D point, without sin (Dave Hoskins' hash12): stable for the large
 *                  cell indices a city's walls reach, where a sin hash repeats.
 *   bakerNoise(p)  value noise, 0 to 1, smooth between whole-number cells.
 */
export const NOISE_GLSL = /* glsl */ `
#ifndef BAKER_NOISE
#define BAKER_NOISE
  float bakerHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float bakerNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(bakerHash(i), bakerHash(i + vec2(1.0, 0.0)), f.x), mix(bakerHash(i + vec2(0.0, 1.0)), bakerHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
#endif
`
