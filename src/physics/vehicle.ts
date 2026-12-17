import { dcos, dsin } from '../math'

/**
 * An arcade vehicle on the ground, stepped on a game's fixed step: the controller a kart racer's
 * karts, a cart race's horses or a hover sled share. It drives on a plane (x, z) and sits on the
 * ground's height; it is not rigid-body physics, and doesn't try to be.
 *
 * - **Grip and drift.** The velocity is held in the vehicle's own frame, forward `speed` and sideways
 *   `slip`. Turning turns the frame and leaves the velocity where it was, so turning puts the old
 *   forward motion into slip, and grip bleeds slip away (an exponential, `grip` a second). Drifting
 *   lowers the grip and sharpens the turn: the back steps out and the vehicle slides round.
 * - **Turning** needs speed, up to full turn at `turnSpeed`, and eases off toward top speed
 *   (`understeer`), so a fast corner takes braking or a drift.
 * - **Boost on stamina.** A press of boost spends `boostCost` of the stamina for a burst of
 *   `boostSeconds` at a higher top speed and acceleration; held, it bursts again as each ends. Stamina
 *   comes back at `staminaRecover` a second while not bursting. Run dry (too little for a burst), the
 *   vehicle is winded: no bursts and a lower top speed until stamina is back to `rested`. For a horse,
 *   the whip and its wind; for a kart, a boost meter.
 * - **Slopes** pull along the grade, `slope` times it, when the ground has a height.
 * - **Walls**: the ground's `contact` says where a body of the vehicle's `radius` is over an edge, and
 *   the vehicle is put back and bounces off by `bounce`, keeping what runs along the wall less
 *   `scrape`. `collideVehicles` does the same between vehicles, of equal weight.
 *
 * Directions as `nav` has them: heading 0 faces +z, turning toward +x; left is (cos h, -sin h);
 * `steer` and `slip` are + to the left. Pure and deterministic (`dtrig`), so a server, a bot and a
 * replay run it exactly as the client does.
 */

export interface Vehicle {
  x: number
  y: number
  z: number
  heading: number
  /** Velocity in the vehicle's frame: forward, and to the left. */
  speed: number
  slip: number
  /** 0 to 1. */
  stamina: number
  /** Seconds of burst left; 0 when not bursting. */
  burst: number
  /** Ran dry: no bursts until stamina is back to `rested`. */
  winded: boolean
  drifting: boolean
  /** Last step's boost input, to find a press. */
  boostHeld: boolean
}

export interface VehicleControls {
  /** 1 full ahead, -1 brake and then reverse. */
  readonly throttle: number
  /** 1 full left, -1 full right. */
  readonly steer: number
  readonly boost: boolean
  readonly drift: boolean
}

export interface VehicleTuning {
  /** Top speed, units a second. */
  readonly topSpeed: number
  readonly reverseSpeed: number
  /** Acceleration from a stand, units a second squared; it eases off toward top speed. */
  readonly accel: number
  readonly brake: number
  /** Slowing with no throttle, units a second squared. */
  readonly coast: number
  /** Turn at full steer, radians a second, reached at `turnSpeed`. */
  readonly turnRate: number
  readonly turnSpeed: number
  /** Share of the turn rate lost at top speed: 0 none. */
  readonly understeer: number
  /** How fast slip bleeds away, a second; and while drifting. */
  readonly grip: number
  readonly driftGrip: number
  /** Turn rate times this while drifting. */
  readonly driftTurn: number
  /** A burst's top speed and acceleration, as multiples of the plain ones. */
  readonly boostSpeed: number
  readonly boostAccel: number
  readonly boostSeconds: number
  /** Stamina a burst spends, back a second, and the stamina a winded vehicle needs back before another burst. */
  readonly boostCost: number
  readonly staminaRecover: number
  readonly rested: number
  /** Top speed times this while winded. */
  readonly windedSpeed: number
  /** Pull along the grade, units a second squared for a grade of 1. */
  readonly slope: number
  /** The body's radius against walls and other vehicles. */
  readonly radius: number
  /** Share of the speed into a wall or another vehicle given back: 0 dead, 1 elastic. */
  readonly bounce: number
  /** Share of the speed along a wall lost on hitting it. */
  readonly scrape: number
}

/** An edge touched (`nav` `RaceTrack.contact`): how deep, and the unit way back onto the road. */
export interface VehicleContact {
  depth: number
  nx: number
  nz: number
}

/** What a vehicle drives over: the ground's height, and where it may not go. Both optional. */
export interface VehicleGround {
  height?(x: number, z: number): number
  /** Fill `out` and return true when a round body of `radius` at (x, z) is over an edge. */
  contact?(x: number, z: number, radius: number, out: VehicleContact): boolean
}

/** What happened in a step, for sounds and the HUD: a burst began, a press found no stamina, how hard a wall was hit. */
export interface VehicleStep {
  burst: boolean
  balked: boolean
  hit: number
}

export const vehicleAt = (x: number, z: number, heading: number, y = 0): Vehicle => ({
  x,
  y,
  z,
  heading,
  speed: 0,
  slip: 0,
  stamina: 1,
  burst: 0,
  winded: false,
  drifting: false,
  boostHeld: false,
})

export const emptyVehicleStep = (): VehicleStep => ({ burst: false, balked: false, hit: 0 })

const contact: VehicleContact = { depth: 0, nx: 0, nz: 0 }
/** How far ahead and behind the grade is read, as a share of the radius. */
const GRADE_REACH = 1.5

/** One fixed step of `dt` seconds. Mutates `v`; fills and returns `out`. */
export function stepVehicle(v: Vehicle, c: VehicleControls, t: VehicleTuning, dt: number, ground: VehicleGround = {}, out: VehicleStep = emptyVehicleStep()): VehicleStep {
  out.burst = false
  out.balked = false
  out.hit = 0

  // Stamina and bursts.
  const pressed = c.boost && !v.boostHeld
  v.boostHeld = c.boost
  if (v.burst > 0) v.burst = Math.max(0, v.burst - dt)
  if (c.boost && v.burst === 0 && (pressed || v.stamina >= t.boostCost)) {
    if (!v.winded && v.stamina >= t.boostCost) {
      v.stamina -= t.boostCost
      v.burst = t.boostSeconds
      out.burst = true
      if (v.stamina < t.boostCost) v.winded = true
    } else if (pressed) out.balked = true
  }
  if (v.burst === 0) v.stamina = Math.min(1, v.stamina + t.staminaRecover * dt)
  if (v.winded && v.stamina >= t.rested) v.winded = false

  // Along: throttle, brakes, coasting, the slope.
  const bursting = v.burst > 0
  const top = t.topSpeed * (bursting ? t.boostSpeed : 1) * (v.winded ? t.windedSpeed : 1)
  const throttle = clamp(c.throttle, -1, 1)
  if (throttle > 0) {
    // Rolling back: brake, and carry on forward in the same step. Stopping at 0 here left a vehicle on
    // any rise stuck for good, the slope pulling it back below 0 every step (found in the race lab).
    if (v.speed < 0) v.speed += t.brake * throttle * dt
    if (v.speed >= 0 && v.speed < top) {
      const room = 1 - (v.speed / top) * (v.speed / top)
      v.speed = Math.min(top, v.speed + t.accel * (bursting ? t.boostAccel : 1) * throttle * room * dt)
    }
  } else if (throttle < 0) {
    if (v.speed > 0) v.speed = Math.max(0, v.speed + t.brake * throttle * dt)
    else v.speed = Math.max(-t.reverseSpeed, v.speed + t.accel * 0.5 * throttle * dt)
  } else v.speed = towardZero(v.speed, t.coast * dt)
  // Over top speed (a burst ended, a hill): slow to it as if coasting hard, not at once.
  if (v.speed > top) v.speed = Math.max(top, v.speed - t.coast * 3 * dt)
  if (ground.height) {
    const r = t.radius * GRADE_REACH
    const fx = dsin(v.heading) * r
    const fz = dcos(v.heading) * r
    const grade = (ground.height(v.x + fx, v.z + fz) - ground.height(v.x - fx, v.z - fz)) / (2 * r)
    v.speed -= t.slope * grade * dt
  }

  // Turning: the frame turns, the velocity stays, and grip bleeds the slip away.
  v.drifting = c.drift && Math.abs(v.speed) > t.turnSpeed * 0.5
  const pace = Math.abs(v.speed)
  const reach = Math.min(1, pace / t.turnSpeed)
  const fade = 1 - t.understeer * clamp((pace - t.turnSpeed) / Math.max(1e-6, t.topSpeed - t.turnSpeed), 0, 1)
  const turn = clamp(c.steer, -1, 1) * t.turnRate * reach * fade * (v.drifting ? t.driftTurn : 1) * Math.sign(v.speed || 1) * dt
  if (turn !== 0) {
    const cs = dcos(turn)
    const sn = dsin(turn)
    const speed = v.speed * cs + v.slip * sn
    v.slip = v.slip * cs - v.speed * sn
    v.speed = speed
    v.heading += turn
  }
  v.slip *= Math.exp(-(v.drifting ? t.driftGrip : t.grip) * dt)

  // Moving.
  const sh = dsin(v.heading)
  const ch = dcos(v.heading)
  let vx = sh * v.speed + ch * v.slip
  let vz = ch * v.speed - sh * v.slip
  v.x += vx * dt
  v.z += vz * dt

  // The walls: back onto the road, bounced off what ran into it, scraped along it.
  if (ground.contact?.(v.x, v.z, t.radius, contact)) {
    v.x += contact.nx * contact.depth
    v.z += contact.nz * contact.depth
    const into = vx * contact.nx + vz * contact.nz
    if (into < 0) {
      out.hit = -into
      vx -= (1 + t.bounce) * into * contact.nx
      vz -= (1 + t.bounce) * into * contact.nz
      vx *= 1 - t.scrape
      vz *= 1 - t.scrape
      v.speed = vx * sh + vz * ch
      v.slip = vx * ch - vz * sh
    }
  }
  if (ground.height) v.y = ground.height(v.x, v.z)
  return out
}

/**
 * Pushes overlapping vehicles apart, half each, and trades the speed along the line between them
 * (equal weights) less what `bounce` keeps. Returns how hard the hardest pair met. Every pair once,
 * lower index first, so the result is the same in any host.
 */
export function collideVehicles(vs: readonly Vehicle[], t: Pick<VehicleTuning, 'radius' | 'bounce'>): number {
  let hardest = 0
  const reach = 2 * t.radius
  for (let i = 0; i < vs.length; i++) {
    for (let j = i + 1; j < vs.length; j++) {
      const a = vs[i]!
      const b = vs[j]!
      const dx = b.x - a.x
      const dz = b.z - a.z
      const d2 = dx * dx + dz * dz
      if (d2 >= reach * reach) continue
      const d = Math.sqrt(d2)
      // Exactly on top of each other: part them along the first's heading.
      const nx = d > 1e-9 ? dx / d : dsin(a.heading)
      const nz = d > 1e-9 ? dz / d : dcos(a.heading)
      const push = (reach - d) / 2
      a.x -= nx * push
      a.z -= nz * push
      b.x += nx * push
      b.z += nz * push
      const [avx, avz] = worldVelocity(a)
      const [bvx, bvz] = worldVelocity(b)
      const closing = (avx - bvx) * nx + (avz - bvz) * nz
      if (closing <= 0) continue
      hardest = Math.max(hardest, closing)
      const k = ((1 + t.bounce) / 2) * closing
      setWorldVelocity(a, avx - k * nx, avz - k * nz)
      setWorldVelocity(b, bvx + k * nx, bvz + k * nz)
    }
  }
  return hardest
}

/** The vehicle's velocity in the world, x and z. */
export function worldVelocity(v: Vehicle): [number, number] {
  const sh = dsin(v.heading)
  const ch = dcos(v.heading)
  return [sh * v.speed + ch * v.slip, ch * v.speed - sh * v.slip]
}

function setWorldVelocity(v: Vehicle, vx: number, vz: number): void {
  const sh = dsin(v.heading)
  const ch = dcos(v.heading)
  v.speed = vx * sh + vz * ch
  v.slip = vx * ch - vz * sh
}

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x)
const towardZero = (x: number, by: number): number => (x > by ? x - by : x < -by ? x + by : 0)
