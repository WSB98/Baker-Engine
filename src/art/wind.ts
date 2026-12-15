/**
 * The wind's gusts: one field every swaying thing can read, so a gust is seen to cross a scene. It
 * travels downwind, its fronts tens of metres across, in the body's own metres (a game gives its
 * world units a metre), so a gust sweeps a crowd from the windward side whatever the map's scale.
 *
 * Smooth in time and place everywhere: two travelling waves, the broad one squared so gusts come as
 * bursts between longer lulls. The GLSL (`GUST_GLSL`) and `gustOf` are the same sum.
 */

/** The field's waves: wavenumbers along and across the wind (radians a metre), speeds (metres a second). */
export const GUST = {
  /** The broad front: 30 m from one to the next, 6 m/s downwind, bent across the wind. */
  broad: 0.21,
  broadSpeed: 6,
  bend: 1.1,
  bendAcross: 0.05,
  bendRate: 0.11,
  /** The fine waves inside a gust: 12 m apart, oblique, a little faster. */
  fine: 0.53,
  fineAcross: 0.37,
  fineSpeed: 7.5,
  /** How much of a gust's peak the fine waves take. */
  fineShare: 0.35,
} as const

/**
 * The gust at a place (metres) and time (the stage clock, seconds), 0 a lull to 1 a gust's peak,
 * travelling toward (`toX`, `toZ`). The direction need not be a unit vector; none at all is north.
 */
export function gustOf(x: number, z: number, time: number, toX: number, toZ: number): number {
  const g = GUST
  const size = Math.hypot(toX, toZ)
  const [dx, dz] = size > 1e-5 ? [toX / size, toZ / size] : [0, 1]
  const along = x * dx + z * dz
  const across = -x * dz + z * dx
  const broad = 0.5 + 0.5 * Math.sin(g.broad * (along - g.broadSpeed * time) + g.bend * Math.sin(g.bendAcross * across + g.bendRate * time))
  const fine = 0.5 + 0.5 * Math.sin(g.fine * (along - g.fineSpeed * time) - g.fineAcross * across)
  return broad * broad * (1 - g.fineShare + g.fineShare * fine)
}

const f = (v: number) => v.toFixed(5)

/** `gustOf` in GLSL: `float gustOf(vec2 at, float time, vec2 to)`, `at` in metres. */
export const GUST_GLSL = /* glsl */ `
  float gustOf(vec2 at, float time, vec2 to) {
    float size = length(to);
    vec2 dir = size > 1e-5 ? to / size : vec2(0.0, 1.0);
    float along = dot(at, dir);
    float across = -at.x * dir.y + at.y * dir.x;
    float broad = 0.5 + 0.5 * sin(${f(GUST.broad)} * (along - ${f(GUST.broadSpeed)} * time) + ${f(GUST.bend)} * sin(${f(GUST.bendAcross)} * across + ${f(GUST.bendRate)} * time));
    float fine = 0.5 + 0.5 * sin(${f(GUST.fine)} * (along - ${f(GUST.fineSpeed)} * time) - ${f(GUST.fineAcross)} * across);
    return broad * broad * (${f(1 - GUST.fineShare)} + ${f(GUST.fineShare)} * fine);
  }`
