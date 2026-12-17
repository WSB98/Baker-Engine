import { dcos, dsin } from '../math'
import { capsuleInertia, contactOf, emptyContactImpulse, emptyPlanarContact, resolve, type Planar, type PlanarShape } from './contact'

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
 * - **Walls and other vehicles** go through `contact.ts`: the body is a capsule (`half` each way along
 *   the heading from a middle `ahead` of the point, `radius` round) of `mass`, and a touch is one
 *   impulse at the point of contact, `bounce` of the closing speed given back and `friction` along
 *   the touch. A glance pushes little, so it costs little speed, and its lever turns the vehicle along
 *   the wall; a head-on hit stops it. A hit at a vehicle's tail spins it (`spin`, damped by
 *   `spinDamp`), one at its middle shoves it. The ground's `contact` is asked at both ends of the
 *   capsule. (Until 2026-12-17 a wall took `scrape` of the speed every step of contact, and a cart
 *   leaning on a rail stopped in a third of a second; the owner's play-through found it.)
 * - **Recovery.** A hit closing faster than `recoverAt` gives `recoverAccel` times the acceleration,
 *   fading out over `recoverSeconds`, so a crash costs a second or two, not the race.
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
  /** Turning from hits, radians a second (as the heading counts), on top of steering; it dies away. */
  spin: number
  /** Seconds left of the quick pull-away after a hard hit. */
  rally: number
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
  /** The body against walls and other vehicles: a capsule `half` each way along the heading from a middle `ahead` of the point (default 0), `radius` round; `half` 0 is a disc. */
  readonly radius: number
  readonly half: number
  readonly ahead?: number
  /** In any unit, the same for every vehicle that meets: a heavier one shoves a lighter one. */
  readonly mass: number
  /** Share of the closing speed into a wall or another vehicle given back: 0 dead, 1 elastic. */
  readonly bounce: number
  /** Drag along a touch, at most this times the push (Coulomb). */
  readonly friction: number
  /** How fast spin from a hit dies away, a second. */
  readonly spinDamp: number
  /** A hit closing faster than `recoverAt` (units a second) gives `recoverAccel` times the acceleration, fading over `recoverSeconds`. */
  readonly recoverAt: number
  readonly recoverAccel: number
  readonly recoverSeconds: number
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

/**
 * What happened in a step, for sounds, reactions and the HUD: a burst began, a press found no
 * stamina; and the hardest wall touch, its closing speed (0 none), the unit way it pushed the vehicle
 * and where, world units.
 */
export interface VehicleStep {
  burst: boolean
  balked: boolean
  hit: number
  hitNx: number
  hitNz: number
  hitX: number
  hitZ: number
}

/** Two vehicles that met (indexes, lower first): how fast they closed, the push between them, the unit normal from `a` to `b`, and where. */
export interface VehicleHit {
  a: number
  b: number
  closing: number
  impulse: number
  nx: number
  nz: number
  x: number
  z: number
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
  spin: 0,
  rally: 0,
})

export const emptyVehicleStep = (): VehicleStep => ({ burst: false, balked: false, hit: 0, hitNx: 0, hitNz: 0, hitX: 0, hitZ: 0 })

const contact: VehicleContact = { depth: 0, nx: 0, nz: 0 }
const touch = emptyPlanarContact()
const impulse = emptyContactImpulse()
const wall: Planar = { x: 0, z: 0, vx: 0, vz: 0, heading: 0, spin: 0, invMass: 0, invInertia: 0 }
const body: Planar = { x: 0, z: 0, vx: 0, vz: 0, heading: 0, spin: 0, invMass: 0, invInertia: 0 }
const other: Planar = { x: 0, z: 0, vx: 0, vz: 0, heading: 0, spin: 0, invMass: 0, invInertia: 0 }
/** How far ahead and behind the grade is read, as a share of the radius. */
const GRADE_REACH = 1.5

/** One fixed step of `dt` seconds. Mutates `v`; fills and returns `out`. */
export function stepVehicle(v: Vehicle, c: VehicleControls, t: VehicleTuning, dt: number, ground: VehicleGround = {}, out: VehicleStep = emptyVehicleStep()): VehicleStep {
  out.burst = false
  out.balked = false
  out.hit = 0
  out.hitNx = 0
  out.hitNz = 0
  out.hitX = 0
  out.hitZ = 0
  if (v.rally > 0) v.rally = Math.max(0, v.rally - dt)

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
  const rally = t.recoverSeconds > 0 ? 1 + (t.recoverAccel - 1) * (v.rally / t.recoverSeconds) : 1
  if (throttle > 0) {
    // Rolling back: brake, and carry on forward in the same step. Stopping at 0 here left a vehicle on
    // any rise stuck for good, the slope pulling it back below 0 every step (found in the race lab).
    if (v.speed < 0) v.speed += t.brake * rally * throttle * dt
    if (v.speed >= 0 && v.speed < top) {
      const room = 1 - (v.speed / top) * (v.speed / top)
      v.speed = Math.min(top, v.speed + t.accel * (bursting ? t.boostAccel : 1) * rally * throttle * room * dt)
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
  // Just after a hard hit it may turn with no speed (a horse swings its cart round on the spot), so a
  // head-on crash can be turned out of without first backing away.
  const reach = Math.min(1, Math.max(pace / t.turnSpeed, t.recoverSeconds > 0 ? v.rally / t.recoverSeconds : 0))
  const fade = 1 - t.understeer * clamp((pace - t.turnSpeed) / Math.max(1e-6, t.topSpeed - t.turnSpeed), 0, 1)
  // A hit's spin turns the frame as steering does, so the velocity it leaves behind becomes slip.
  const turn = (clamp(c.steer, -1, 1) * t.turnRate * reach * fade * (v.drifting ? t.driftTurn : 1) * Math.sign(v.speed || 1) + v.spin) * dt
  v.spin *= Math.exp(-t.spinDamp * dt)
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
  v.x += (sh * v.speed + ch * v.slip) * dt
  v.z += (ch * v.speed - sh * v.slip) * dt

  // The walls, asked at both ends of the body: one impulse at each end that is over an edge.
  if (ground.contact) {
    const ahead = t.ahead ?? 0
    vehicleBody(v, t, body)
    for (const end of t.half > 0 ? ENDS : MIDDLE) {
      const along = ahead + end * t.half
      const px = body.x + dsin(body.heading) * along
      const pz = body.z + dcos(body.heading) * along
      if (!ground.contact(px, pz, t.radius, contact)) continue
      touch.nx = contact.nx
      touch.nz = contact.nz
      touch.depth = contact.depth
      touch.x = px - contact.nx * t.radius
      touch.z = pz - contact.nz * t.radius
      resolve(wall, body, touch, materialOf(t), impulse)
      if (impulse.closing > out.hit) {
        out.hit = impulse.closing
        out.hitNx = contact.nx
        out.hitNz = contact.nz
        out.hitX = touch.x
        out.hitZ = touch.z
      }
    }
    setVehicleBody(v, body)
    if (out.hit > t.recoverAt) v.rally = t.recoverSeconds
  }
  if (ground.height) v.y = ground.height(v.x, v.z)
  return out
}

const ENDS = [-1, 1] as const
const MIDDLE = [0] as const
const material = { restitution: 0, friction: 0 }
/** One vehicle's touch, or two's (the softer bounce and the smoother friction of the pair). */
function materialOf(a: VehicleTuning, b: VehicleTuning = a): typeof material {
  material.restitution = Math.min(a.bounce, b.bounce)
  material.friction = Math.min(a.friction, b.friction)
  return material
}

/** The vehicle as a body for `contact.ts`, in world velocity: for a game's own contacts with it (a loose barrier, a thrown thing). */
export function vehicleBody(v: Vehicle, t: VehicleTuning, out: Planar): Planar {
  const sh = dsin(v.heading)
  const ch = dcos(v.heading)
  out.x = v.x
  out.z = v.z
  out.vx = sh * v.speed + ch * v.slip
  out.vz = ch * v.speed - sh * v.slip
  out.heading = v.heading
  out.spin = v.spin
  out.invMass = 1 / t.mass
  out.invInertia = 1 / capsuleInertia(t.mass, t)
  return out
}

/** Back from the body after a contact: position, spin, and the velocity into the vehicle's own frame. */
export function setVehicleBody(v: Vehicle, p: Planar): void {
  v.x = p.x
  v.z = p.z
  v.spin = p.spin
  const sh = dsin(v.heading)
  const ch = dcos(v.heading)
  v.speed = p.vx * sh + p.vz * ch
  v.slip = p.vx * ch - p.vz * sh
}

/**
 * Every pair of vehicles that overlaps, capsule against capsule, parted by their masses and given one
 * impulse at the point where they touch (`contact.ts`): a heavier one shoves a lighter one, a hit at
 * the tail spins. `tuning` is one for all or one each. Each meeting that closed is written to `hits`
 * (cleared first); returns how hard the hardest closed. Every pair once, lower index first, so the
 * result is the same in any host.
 */
export function collideVehicles(vs: readonly Vehicle[], tuning: VehicleTuning | readonly VehicleTuning[], hits: VehicleHit[] = []): number {
  hits.length = 0
  let hardest = 0
  const tuned = (i: number): VehicleTuning => (isList(tuning) ? tuning[i]! : tuning)
  for (let i = 0; i < vs.length; i++) {
    const ta = tuned(i)
    for (let j = i + 1; j < vs.length; j++) {
      const tb = tuned(j)
      const a = vs[i]!
      const b = vs[j]!
      // Too far apart for any part of the two to touch: skip the closest-point search.
      const reach = ta.radius + ta.half + Math.abs(ta.ahead ?? 0) + tb.radius + tb.half + Math.abs(tb.ahead ?? 0)
      if ((b.x - a.x) ** 2 + (b.z - a.z) ** 2 >= reach * reach) continue
      vehicleBody(a, ta, body)
      vehicleBody(b, tb, other)
      if (!contactOf(body, shapeOf(ta), other, shapeOf(tb), touch)) continue
      resolve(body, other, touch, materialOf(ta, tb), impulse)
      setVehicleBody(a, body)
      setVehicleBody(b, other)
      if (impulse.closing <= 0) continue
      hardest = Math.max(hardest, impulse.closing)
      if (impulse.closing > ta.recoverAt) a.rally = ta.recoverSeconds
      if (impulse.closing > tb.recoverAt) b.rally = tb.recoverSeconds
      hits.push({ a: i, b: j, closing: impulse.closing, impulse: impulse.normal, nx: touch.nx, nz: touch.nz, x: touch.x, z: touch.z })
    }
  }
  return hardest
}

const isList = (t: VehicleTuning | readonly VehicleTuning[]): t is readonly VehicleTuning[] => Array.isArray(t)
const shapeOf = (t: VehicleTuning): PlanarShape => t

/** The vehicle's velocity in the world, x and z. */
export function worldVelocity(v: Vehicle): [number, number] {
  const sh = dsin(v.heading)
  const ch = dcos(v.heading)
  return [sh * v.speed + ch * v.slip, ch * v.speed - sh * v.slip]
}

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x)
const towardZero = (x: number, by: number): number => (x > by ? x - by : x < -by ? x + by : 0)
