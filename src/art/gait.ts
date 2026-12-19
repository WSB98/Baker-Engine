/**
 * The biped's gait: walk, run and sprint from one number, the pace (`Actor.stride`), for the cast's
 * vertex shader (`GAIT_GLSL`) and its CPU copies (`gaitLeg`, `gaitDrop` and the rest, which `limbsOf`
 * and a lab use). Both are written from the tables here, and `test/limbs.test.ts` runs the GLSL
 * through its interpreter and holds the two equal.
 *
 * Pace: 0 standing, 0.3 a stroll, 0.6 a brisk walk, 0.9 a run, 1.4 a sprint. Up to 0.6 the walk is
 * the cast's walk as it always was (a thigh swings `sin(phase) * stride` radians, the knee folds early
 * in its swing, the hips sink by the swung leg's arc). From 0.6 to 0.9 a run's shape blends in, and
 * from 0.9 to 1.4 the run becomes a sprint. A run is not a bigger walk (Novacheck 1998; Mann and Hagy
 * 1980; `docs/research/2026-12-17-animation-foundation.md` section 4): the stance shortens from half
 * the cycle to a third and less, the thigh drives far forward and extends little behind, the knee
 * folds the heel up under the hips through the swing, the foot lands flat and leaves from the toes,
 * and both feet leave the ground twice a cycle. Its joint angles are three-harmonic Fourier series
 * fitted to keyed angles from that research (`RUN`, `SPRINT`), so they are smooth and bounded at any
 * pace: a sprint's thigh reaches 53 degrees forward and 20 behind, never the 80 each way that reading
 * a sprint's pace as a walk's swing gave (the fleeing sprint's split, 2026-12-17).
 *
 * A leg's own phase, `psi`: the left leg's is the gait's phase, the right's half a cycle on. Its heel
 * strikes at `psi` = pi/2, walking or running. Angles: a thigh forward of straight down, a knee's bend
 * taking the shin back, an ankle's taking the toes up, all radians.
 */

/** Fourier coefficients over a leg's cycle from its foot's strike: a0, then cos and sin of each of three harmonics. */
type Series = readonly [number, number, number, number, number, number, number]

interface Run {
  readonly thigh: Series
  readonly knee: Series
  /** The share of the cycle the foot is on the ground. */
  readonly toeOff: number
  /** How far the hips sit below standing as the foot strikes, metres of a 0.86 m leg. */
  readonly strike: number
  /** How far the body rises in each flight, metres of a 0.86 m leg. */
  readonly lift: number
}

/**
 * A run at about 4 m/s and a sprint at about 7, keyed every tenth of a cycle from foot strike (thigh
 * 22 and 28 degrees forward at strike, 18 and 22 behind at toe-off; knee 40 degrees at mid stance and
 * 95 and 125 at the swing's fold) and fitted. `strike` is where the stance leg puts the hips at strike
 * (worked out from these angles); `lift` is a design, about half of a runner's measured rise.
 */
const RUN: Run = {
  thigh: [0.1543, 0.2652, -0.3115, -0.0394, 0.0397, -0.0073, 0.0022],
  knee: [0.8161, -0.3267, -0.3896, -0.0917, 0.3564, -0.0203, -0.0159],
  toeOff: 0.38,
  strike: 0.016,
  lift: 0.03,
}
const SPRINT: Run = {
  thigh: [0.3395, 0.0957, -0.5883, 0.0395, 0.072, 0.0055, 0.0379],
  knee: [0.9943, -0.763, -0.173, 0.3385, 0.2068, -0.0945, 0.0761],
  toeOff: 0.28,
  strike: 0.033,
  lift: 0.05,
}

/** The paces the gait changes at, and its shape's other numbers. */
export const GAIT = {
  /** Walking up to here, exactly the walk as it was; running from `run`; sprinting at `sprint`. */
  walk: 0.6,
  run: 0.9,
  sprint: 1.4,
  /** A walk's swing never grows past this, as the run takes over. */
  most: 0.75,
  /** The reference leg (`JOINT`): hip, knee, ankle heights, metres; the shoe's heel and toe from the ankle. */
  hip: 0.86,
  knee: 0.48,
  ankle: 0.1,
  heel: -0.075,
  toe: 0.145,
  /** Each arm's swing at a run and a sprint (radians, before the walk's 0.9), the elbows' bend and its rise going forward. */
  arms: [0.65, 0.95] as const,
  elbow: [1.35, 1.5] as const,
  elbowSwing: 0.3,
  /** The body's lean forward at a run and a sprint, radians; the head takes back this share of it. */
  lean: [0.1, 0.2] as const,
  look: 0.8,
  /**
   * Wading (`gaitLeg`'s `wade`, 2026-12-18): the most a swinging thigh lifts and its knee folds on
   * top of the gait, radians, and the pace from which the lift is whole (it grows with the pace up to
   * it, so a wader standing still stands still). Design, for a high-knee step through water and reeds:
   * the thigh up to 34 degrees higher and the knee 63 degrees more bent lift the swinging foot up to
   * 0.35 m higher at a stroll, about 0.4 of the leg.
   */
  wade: { thigh: 0.6, knee: 1.1, full: 0.3 },
} as const

/**
 * Pace to speed and to the ground a cycle covers, in leg lengths (hip heights): a walk's cycle is the
 * cast's 1.45 hips of old, a run's about 3.1 and a sprint's 4.4 (a 0.9 m leg covering 1.45, 2.8 and 4
 * m), and the cadence rises from about 1.2 cycles a second at a brisk walk to 2 at a sprint.
 */
const PACES: readonly (readonly [stride: number, speed: number, cycle: number])[] = [
  [0, 0, 1.3],
  [0.3, 1.0, 1.4],
  [0.6, 1.9, 1.6],
  [0.9, 4.2, 3.1],
  [1.4, 8.7, 4.4],
]

const lerpTable = (x: number, from: 0 | 1, to: 0 | 1 | 2): number => {
  const rows = PACES
  if (x <= rows[0]![from]) return rows[0]![to]
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1]!
    const b = rows[i]!
    if (x <= b[from]) return a[to] + ((b[to] - a[to]) * (x - a[from])) / (b[from] - a[from])
  }
  return rows[rows.length - 1]![to]
}

/** The pace for a speed (metres a second) and a figure's hip height (metres, built and scaled). */
export const strideFor = (speed: number, hip: number): number => lerpTable(Math.max(0, speed) / hip, 1, 0)

/** The ground a gait cycle covers at a pace, metres: advance the phase by 2 pi per this far moved, so the feet never skate. */
export const cycleOf = (stride: number, hip: number): number => lerpTable(Math.max(0, stride), 0, 2) * hip

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const fract = (v: number) => v - Math.floor(v)

/** How much of a run a pace is, 0 to 1. */
export const runOf = (stride: number): number => smoothstep(GAIT.walk, GAIT.run, stride)
/** How much of a sprint, 0 to 1. */
export const sprintOf = (stride: number): number => smoothstep(GAIT.run, GAIT.sprint, stride)

const series = (c: Series, d: Series, k: number, w: number): number => {
  let v = mix(c[0], d[0], k)
  for (let h = 1; h <= 3; h++) v += mix(c[2 * h - 1]!, d[2 * h - 1]!, k) * Math.cos(h * w) + mix(c[2 * h]!, d[2 * h]!, k) * Math.sin(h * w)
  return v
}

/** Where a running leg's foot is in its cycle (0 at its strike) and how much of it is planted: 1 in its stance, 0 in its swing. */
const stanceOf = (f: number, toeOff: number): number => smoothstep(0, 0.03, f) * (1 - smoothstep(toeOff, toeOff + 0.08, f))

/**
 * A leg at its own phase `psi`: its thigh's swing forward, its knee's bend and its ankle's. `wade`, 0
 * to 1 (default 0), lifts the leg high through its swing, as one stepping through water and reeds:
 * the knee folded from early in the swing (most just before `psi` 0) and the thigh raised once it is
 * forward of the hips (most at `psi` pi/4), both nothing through the stance and at the heel's strike,
 * so the foot on the ground stays where it was and the hips' drop (`gaitDrop`) is unchanged; the
 * swinging foot is never lower than without it. At 0 the leg is exactly as without it.
 */
export function gaitLeg(psi: number, stride: number, wade = 0): [thigh: number, knee: number, ankle: number] {
  const s = Math.min(stride, GAIT.most)
  const u = Math.max(0, Math.cos(psi + 0.35))
  const lift = wade * Math.min(stride, GAIT.wade.full) / GAIT.wade.full
  const swung = Math.max(0, Math.cos(psi))
  // The thigh raised only while it is forward of the hips (raising one still behind them would bring
  // the knee down), most halfway there; the knee folded from early in the swing.
  const raised = 2 * Math.max(0, Math.sin(psi)) * swung
  const walkThigh = Math.sin(psi) * s + lift * GAIT.wade.thigh * raised
  const walkKnee = 1.8 * s * u * Math.sqrt(u) + lift * GAIT.wade.knee * swung * u
  const run = runOf(stride)
  if (run === 0) return [walkThigh, walkKnee, 0]
  const k = sprintOf(stride)
  const w = psi - Math.PI / 2
  const thigh = series(RUN.thigh, SPRINT.thigh, k, w)
  const knee = series(RUN.knee, SPRINT.knee, k, w)
  // Flat on the ground through the stance (the shin's tilt taken back), a little toe up at the strike,
  // over onto the toes before it leaves; in the swing a little toe up off the shin, clearing the ground.
  const f = fract(w / (2 * Math.PI))
  const toeOff = mix(RUN.toeOff, SPRINT.toeOff, k)
  const planted = stanceOf(f, toeOff)
  const pitch = 0.1 * (1 - smoothstep(0, 0.08, f)) - 0.6 * smoothstep(0.6 * toeOff, toeOff, f)
  const ankle = planted * (pitch - (thigh - knee)) + (1 - planted) * 0.15
  return [mix(walkThigh, thigh + lift * GAIT.wade.thigh * raised, run), mix(walkKnee, knee + lift * GAIT.wade.knee * swung * u, run), run * ankle]
}

/** How far a leg's lowest point (heel or toe) is below the hips, metres for a `hip` tall leg. */
function reachOf(leg: readonly [number, number, number], hip: number): number {
  const shin = leg[0] - leg[1]
  const pitch = shin + leg[2]
  const tall = hip / GAIT.hip
  const sole = (z: number) => -GAIT.ankle * Math.cos(pitch) + z * Math.sin(pitch)
  return tall * ((GAIT.hip - GAIT.knee) * Math.cos(leg[0]) + (GAIT.knee - GAIT.ankle) * Math.cos(shin) - Math.min(sole(GAIT.heel), sole(GAIT.toe)))
}

/**
 * How far the hips sit below standing, metres: walking, by the swung leg's arc as it always was;
 * running, by what the planted leg as posed lacks of standing, so its foot stays on the ground, and
 * between stances rising in flight.
 */
export function gaitDrop(phase: number, stride: number, hip: number, right: readonly [number, number, number], left: readonly [number, number, number]): number {
  const walk = hip * (1 - Math.cos(Math.sin(phase) * Math.min(stride, GAIT.most)))
  const run = runOf(stride)
  if (run === 0) return walk
  const k = sprintOf(stride)
  const toeOff = mix(RUN.toeOff, SPRINT.toeOff, k)
  const tall = hip / GAIT.hip
  const fL = fract((phase - Math.PI / 2) / (2 * Math.PI))
  const fR = fract(fL + 0.5)
  const wR = stanceOf(fR, toeOff)
  const wL = stanceOf(fL, toeOff)
  const flight = (f: number) => Math.sin(Math.PI * Math.min(1, Math.max(0, (f - toeOff) / (0.5 - toeOff))))
  const air = tall * (mix(RUN.strike, SPRINT.strike, k) - mix(RUN.lift, SPRINT.lift, k) * Math.max(flight(fR), flight(fL)))
  const ran = wR * (hip - reachOf(right, hip)) + wL * (hip - reachOf(left, hip)) + (1 - wR - wL) * air
  return mix(walk, ran, run)
}

/** The arms' swing for the shoulders (the cast's `swing`, before its 0.9): a walk's by its pace, a run's bounded. */
export const gaitSwing = (phase: number, stride: number): number => {
  const k = sprintOf(stride)
  return Math.sin(phase) * mix(Math.min(stride, GAIT.most), mix(GAIT.arms[0], GAIT.arms[1], k), runOf(stride))
}

/** An elbow's bend from the gait: a walk's a little, more going forward; a run's held near a right angle. `ahead` is +1 for the right arm, -1 for the left. */
export const gaitElbow = (phase: number, stride: number, ahead: number): number => {
  const k = sprintOf(stride)
  const s = Math.sin(phase) * ahead
  return mix(stride * (0.3 + 0.6 * Math.max(0, s)), mix(GAIT.elbow[0], GAIT.elbow[1], k) + GAIT.elbowSwing * s, runOf(stride))
}

/** The body's lean forward from the gait, radians. */
export const gaitLean = (stride: number): number => runOf(stride) * mix(GAIT.lean[0], GAIT.lean[1], sprintOf(stride))

const n = (v: number) => {
  const s = v.toFixed(5)
  return s.includes('.') ? s : `${s}.0`
}
const vec = (c: Series, from: number, count: 3 | 4) => `vec${count}(${c.slice(from, from + count).map(n).join(', ')})`

/**
 * The same in GLSL, for the cast's head (`cast.ts`): `gaitLeg(psi, stride, wade)` as a vec3 (thigh,
 * knee, ankle), `gaitDrop(phase, stride, hip, right, left)`, `gaitSwing`, `gaitElbow`, `gaitLean`.
 */
export const GAIT_GLSL = /* glsl */ `
  // gait.ts: begin
  float gaitRun(float s) { return smoothstep(${n(GAIT.walk)}, ${n(GAIT.run)}, s); }
  float gaitSprint(float s) { return smoothstep(${n(GAIT.run)}, ${n(GAIT.sprint)}, s); }
  // A series from the cosines and sines of its three harmonics (c and s), worked out once a leg.
  float gaitSeries(vec4 a, vec3 b, vec3 c, vec3 s) { return a.x + dot(vec3(a.y, a.w, b.y), c) + dot(vec3(a.z, b.x, b.z), s); }
  float gaitStance(float f, float toeOff) { return smoothstep(0.0, 0.03, f) * (1.0 - smoothstep(toeOff, toeOff + 0.08, f)); }
  vec3 gaitLeg(float psi, float stride, float wade) {
    float s = min(stride, ${n(GAIT.most)});
    float u = max(0.0, cos(psi + 0.35));
    float lift = wade * min(stride, ${n(GAIT.wade.full)}) / ${n(GAIT.wade.full)};
    float swung = max(0.0, cos(psi));
    float raised = 2.0 * max(0.0, sin(psi)) * swung;
    float walkThigh = sin(psi) * s + lift * ${n(GAIT.wade.thigh)} * raised;
    float walkKnee = 1.8 * s * u * sqrt(u) + lift * ${n(GAIT.wade.knee)} * swung * u;
    float run = gaitRun(stride);
    if (run <= 0.0) return vec3(walkThigh, walkKnee, 0.0);
    float k = gaitSprint(stride);
    float w = psi - 1.5707963;
    float c1 = cos(w), s1 = sin(w);
    float c2 = c1 * c1 - s1 * s1, s2 = 2.0 * s1 * c1;
    vec3 c = vec3(c1, c2, c2 * c1 - s2 * s1);
    vec3 sn = vec3(s1, s2, s2 * c1 + c2 * s1);
    float thigh = gaitSeries(mix(${vec(RUN.thigh, 0, 4)}, ${vec(SPRINT.thigh, 0, 4)}, k), mix(${vec(RUN.thigh, 4, 3)}, ${vec(SPRINT.thigh, 4, 3)}, k), c, sn);
    float knee = gaitSeries(mix(${vec(RUN.knee, 0, 4)}, ${vec(SPRINT.knee, 0, 4)}, k), mix(${vec(RUN.knee, 4, 3)}, ${vec(SPRINT.knee, 4, 3)}, k), c, sn);
    float f = fract(w / 6.2831853);
    float toeOff = mix(${n(RUN.toeOff)}, ${n(SPRINT.toeOff)}, k);
    float planted = gaitStance(f, toeOff);
    float pitch = 0.1 * (1.0 - smoothstep(0.0, 0.08, f)) - 0.6 * smoothstep(0.6 * toeOff, toeOff, f);
    float ankle = planted * (pitch - (thigh - knee)) + (1.0 - planted) * 0.15;
    return vec3(mix(walkThigh, thigh + lift * ${n(GAIT.wade.thigh)} * raised, run), mix(walkKnee, knee + lift * ${n(GAIT.wade.knee)} * swung * u, run), run * ankle);
  }
  float gaitReach(vec3 leg, float hip) {
    float shin = leg.x - leg.y;
    float pitch = shin + leg.z;
    float heel = -${n(GAIT.ankle)} * cos(pitch) + ${n(GAIT.heel)} * sin(pitch);
    float toe = -${n(GAIT.ankle)} * cos(pitch) + ${n(GAIT.toe)} * sin(pitch);
    return hip / ${n(GAIT.hip)} * (${n(GAIT.hip - GAIT.knee)} * cos(leg.x) + ${n(GAIT.knee - GAIT.ankle)} * cos(shin) - min(heel, toe));
  }
  float gaitFlight(float f, float toeOff) { return sin(3.1415927 * clamp((f - toeOff) / (0.5 - toeOff), 0.0, 1.0)); }
  float gaitDrop(float phase, float stride, float hip, vec3 right, vec3 left) {
    float walk = hip * (1.0 - cos(sin(phase) * min(stride, ${n(GAIT.most)})));
    float run = gaitRun(stride);
    if (run <= 0.0) return walk;
    float k = gaitSprint(stride);
    float toeOff = mix(${n(RUN.toeOff)}, ${n(SPRINT.toeOff)}, k);
    float fL = fract((phase - 1.5707963) / 6.2831853);
    float fR = fract(fL + 0.5);
    float wR = gaitStance(fR, toeOff);
    float wL = gaitStance(fL, toeOff);
    float air = hip / ${n(GAIT.hip)} * (mix(${n(RUN.strike)}, ${n(SPRINT.strike)}, k) - mix(${n(RUN.lift)}, ${n(SPRINT.lift)}, k) * max(gaitFlight(fR, toeOff), gaitFlight(fL, toeOff)));
    float ran = wR * (hip - gaitReach(right, hip)) + wL * (hip - gaitReach(left, hip)) + (1.0 - wR - wL) * air;
    return mix(walk, ran, run);
  }
  float gaitSwing(float phase, float stride) {
    return sin(phase) * mix(min(stride, ${n(GAIT.most)}), mix(${n(GAIT.arms[0])}, ${n(GAIT.arms[1])}, gaitSprint(stride)), gaitRun(stride));
  }
  float gaitElbow(float phase, float stride, float ahead) {
    float s = sin(phase) * ahead;
    return mix(stride * (0.3 + 0.6 * max(0.0, s)), mix(${n(GAIT.elbow[0])}, ${n(GAIT.elbow[1])}, gaitSprint(stride)) + ${n(GAIT.elbowSwing)} * s, gaitRun(stride));
  }
  float gaitLean(float stride) { return gaitRun(stride) * mix(${n(GAIT.lean[0])}, ${n(GAIT.lean[1])}, gaitSprint(stride)); }
  // gait.ts: end`
