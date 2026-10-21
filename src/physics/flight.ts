/**
 * Baked flights: a thrown or launched body's whole path, simulated once when it's thrown and played
 * back from samples, so it costs a lookup a frame however many are in the air. The simulation is
 * small and deterministic: gravity, drag, an optional rocket kick off the launch, bounces on landing,
 * and a body that leans along its path and rights itself when it lands. The launch is solved so the
 * body comes down exactly where it's sent, whatever the drag and the kick do to it on the way.
 *
 * Pure: plain numbers in, a Float32Array out; no Three, no clock.
 */

export interface Vec3 {
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface FlightOptions {
  readonly from: Vec3
  /** Where it lands and comes to rest. */
  readonly to: Vec3
  /** How high it rises above the higher of the two ends, world units. */
  readonly apex: number
  /** World units a second squared, downward. A game's own: small units want a gentler pull than 9.8 a meter. */
  readonly gravity: number
  /** Velocity lost to the air, a share each second. Default 0.3. */
  readonly drag?: number
  /** A rocket's kick: this much extra acceleration along the launch for this many seconds. */
  readonly boost?: { readonly seconds: number; readonly accel: number }
  /** How far it noses along its path in the air, 0 (stays upright) to 1 (points where it's going). Default 0.5. */
  readonly lean?: number
  /** Radians a second about its own up axis while it flies; it slows to a stop once it lands. Default 0. */
  readonly spin?: number
  /**
   * Settle the spin on a whole number of turns, so the body comes to rest facing the way it set out: a
   * game that hands the body back to its own facing when the flight ends sees no snap. The spin is
   * adjusted to the nearest rate that does it (at least a turn, when there is any spin). Default false.
   */
  readonly settle?: boolean
  /** Share of its fall speed it bounces back up with. Default 0.3. */
  readonly bounce?: number
  /** Samples a second. Default 120. */
  readonly rate?: number
}

export interface Flight {
  /** Seconds from launch until it's settled. */
  readonly duration: number
  /** Each time it touches down (the landing, then each bounce): seconds from launch, and how hard (fall speed). */
  readonly contacts: readonly { readonly t: number; readonly speed: number }[]
  readonly rate: number
  /** Position then orientation (a quaternion), seven numbers a sample. */
  readonly samples: Float32Array
}

const STEP = 1 / 480
/** Seconds the spin takes to run down once the body lands. */
const RUNDOWN = 0.35
/** The lean's spring: stiff enough to follow the path, damped so it settles in a wobble or two. */
const SPRING = { k: 90, c: 11 }
/** Seconds before landing it starts righting itself, so it comes down on its base. */
const RIGHT = 0.22
/** A bounce lower than this share of the apex isn't worth showing; it just stops. */
const LOWEST = 0.02
const MOST = 6

/** Simulate a launch with this initial velocity until it first comes down to `to.y`: where it lands, and the path. */
function fly(o: FlightOptions, v0: Vec3, record: ((t: number, p: Vec3, v: Vec3) => void) | null): { x: number; z: number; t: number } {
  const drag = o.drag ?? 0.3
  const boost = o.boost ?? { seconds: 0, accel: 0 }
  const speed = Math.hypot(v0.x, v0.y, v0.z) || 1
  const dir = { x: v0.x / speed, y: v0.y / speed, z: v0.z / speed }
  let [x, y, z] = [o.from.x, o.from.y, o.from.z]
  let [vx, vy, vz] = [v0.x, v0.y, v0.z]
  for (let t = 0; t < MOST; t += STEP) {
    record?.(t, { x, y, z }, { x: vx, y: vy, z: vz })
    const kick = t < boost.seconds ? boost.accel : 0
    vx += (dir.x * kick - drag * vx) * STEP
    vy += (dir.y * kick - drag * vy - o.gravity) * STEP
    vz += (dir.z * kick - drag * vz) * STEP
    const before = y
    x += vx * STEP
    y += vy * STEP
    z += vz * STEP
    if (vy < 0 && y <= o.to.y && before > o.to.y) {
      const k = (before - o.to.y) / (before - y)
      return { x: x - vx * STEP * (1 - k), z: z - vz * STEP * (1 - k), t: t + STEP * k }
    }
  }
  return { x, z, t: MOST }
}

/** Bake a flight from `from` to `to`. */
export function bakeFlight(o: FlightOptions): Flight {
  const rate = o.rate ?? 120
  const [dx, dz] = [o.to.x - o.from.x, o.to.z - o.from.z]
  const reach = Math.hypot(dx, dz)
  const [ux, uz] = reach > 1e-6 ? [dx / reach, dz / reach] : [0, 0]
  const top = Math.max(o.from.y, o.to.y) + o.apex
  // The airless throw first, then the horizontal speed corrected until drag and kick land it on the mark.
  const vy = Math.sqrt(2 * o.gravity * (top - o.from.y))
  const airless = vy / o.gravity + Math.sqrt((2 * (top - o.to.y)) / o.gravity)
  let along = reach / airless
  for (let i = 0; i < 10 && reach > 1e-6; i++) {
    const land = fly(o, { x: ux * along, y: vy, z: uz * along }, null)
    const went = (land.x - o.from.x) * ux + (land.z - o.from.z) * uz
    if (Math.abs(went - reach) < 1e-4) break
    along *= reach / Math.max(1e-3, went)
  }

  // The path, at the fine step, then sampled.
  const path: { t: number; p: Vec3; v: Vec3 }[] = []
  const land = fly(o, { x: ux * along, y: vy, z: uz * along }, (t, p, v) => path.push({ t, p, v }))
  // Whatever miss is left is spread over the flight, too small to see.
  const miss = { x: o.to.x - land.x, z: o.to.z - land.z }
  const fall = path.length ? -path[path.length - 1]!.v.y : 0
  const contacts = [{ t: land.t, speed: fall }]
  // Bounces in place, each lower than the last.
  const hops: { start: number; up: number; seconds: number }[] = []
  let up = fall * (o.bounce ?? 0.3)
  let at = land.t
  while ((up * up) / (2 * o.gravity) > o.apex * LOWEST && hops.length < 3) {
    const seconds = (2 * up) / o.gravity
    hops.push({ start: at, up, seconds })
    at += seconds
    contacts.push({ t: at, speed: up })
    up *= o.bounce ?? 0.3
  }

  const lean = o.lean ?? 0.5
  // How far the spin has turned it by `t`: full rate in the air, then running down to nothing over RUNDOWN once it lands.
  const turned = (t: number) => (t < land.t ? t : land.t + (Math.min(t, land.t + RUNDOWN) - land.t) * (1 - (Math.min(t, land.t + RUNDOWN) - land.t) / (2 * RUNDOWN)))
  const total = turned(Infinity)
  const turns = o.spin ? Math.sign(o.spin) * Math.max(1, Math.round(Math.abs(o.spin * total) / (2 * Math.PI))) : 0
  const spin = o.settle ? (turns * 2 * Math.PI) / total : (o.spin ?? 0)
  const end = at + 0.6
  const count = Math.ceil(end * rate) + 1
  const samples = new Float32Array(count * 7)
  // The lean: the body's up axis on a damped spring toward where it should point.
  let u = { x: 0, y: 1, z: 0 }
  let w = { x: 0, y: 0, z: 0 }
  let next = 0
  let i = 0
  for (let t = 0; i < count; t += STEP) {
    const flying = t < land.t
    const step = Math.min(path.length - 1, Math.floor(t / STEP))
    const now = flying ? path[step]! : null
    // Where it should point: along its path in flight, righting itself as it comes in, upright on the ground.
    let want = { x: 0, y: 1, z: 0 }
    if (now) {
      const s = Math.hypot(now.v.x, now.v.y, now.v.z) || 1
      const k = lean * Math.min(1, (land.t - t) / RIGHT)
      want = norm({ x: (now.v.x / s) * k, y: 1 - k + (now.v.y / s) * k, z: (now.v.z / s) * k })
    }
    w = { x: w.x + (SPRING.k * (want.x - u.x) - SPRING.c * w.x) * STEP, y: w.y + (SPRING.k * (want.y - u.y) - SPRING.c * w.y) * STEP, z: w.z + (SPRING.k * (want.z - u.z) - SPRING.c * w.z) * STEP }
    u = norm({ x: u.x + w.x * STEP, y: u.y + w.y * STEP, z: u.z + w.z * STEP })
    if (t + 1e-9 >= next) {
      let p: Vec3
      if (now) {
        const k = t / land.t
        p = { x: now.p.x + miss.x * k, y: now.p.y, z: now.p.z + miss.z * k }
      } else {
        const hop = hops.find((h) => t >= h.start && t < h.start + h.seconds)
        const lift = hop ? hop.up * (t - hop.start) - 0.5 * o.gravity * (t - hop.start) ** 2 : 0
        p = { x: o.to.x, y: o.to.y + lift, z: o.to.z }
      }
      const q = orient(u, spin * turned(t))
      samples.set([p.x, p.y, p.z, q[0], q[1], q[2], q[3]], i * 7)
      i++
      next = i / rate
    }
  }
  return { duration: (count - 1) / rate, contacts, rate, samples }
}

/** Where the flight is `t` seconds after launch: position into `out[0..2]`, orientation (x, y, z, w) into `out[3..6]`. */
export function sampleFlight(f: Flight, t: number, out: number[] | Float32Array): void {
  const last = f.samples.length / 7 - 1
  const at = Math.min(last, Math.max(0, t * f.rate))
  const i = Math.min(last - 1, Math.floor(at))
  const k = last > 0 ? at - i : 0
  const a = Math.max(0, i) * 7
  const b = Math.min(last, i + 1) * 7
  const s = f.samples
  for (let j = 0; j < 3; j++) out[j] = s[a + j]! + (s[b + j]! - s[a + j]!) * k
  // Neighboring samples are close, so a normalized blend is as good as a slerp.
  const dot = s[a + 3]! * s[b + 3]! + s[a + 4]! * s[b + 4]! + s[a + 5]! * s[b + 5]! + s[a + 6]! * s[b + 6]!
  const sign = dot < 0 ? -1 : 1
  let len = 0
  for (let j = 3; j < 7; j++) {
    out[j] = s[a + j]! + (sign * s[b + j]! - s[a + j]!) * k
    len += out[j]! ** 2
  }
  len = Math.sqrt(len) || 1
  for (let j = 3; j < 7; j++) out[j] = out[j]! / len
}

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v.x, v.y, v.z) || 1
  return { x: v.x / l, y: v.y / l, z: v.z / l }
}

/** The rotation that tips straight up onto `u`, after turning `angle` about its own up axis: a quaternion (x, y, z, w). */
function orient(u: Vec3, angle: number): [number, number, number, number] {
  // Tip: the shortest arc from (0, 1, 0) to u.
  const d = Math.min(1, Math.max(-1, u.y))
  let [tx, ty, tz, tw] = [u.z, 0, -u.x, 1 + d]
  const tl = Math.hypot(tx, ty, tz, tw)
  if (tl < 1e-6) [tx, ty, tz, tw] = [1, 0, 0, 0]
  else [tx, ty, tz, tw] = [tx / tl, ty / tl, tz / tl, tw / tl]
  // Then the spin about y, applied first.
  const [sy, sw] = [Math.sin(angle / 2), Math.cos(angle / 2)]
  return mul([tx, ty, tz, tw], [0, sy, 0, sw])
}

function mul(a: readonly [number, number, number, number], b: readonly [number, number, number, number]): [number, number, number, number] {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz]
}
