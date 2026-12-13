/**
 * Moving a box through brushes and sliding along what it hits: the core of a Quake/Source-style
 * character controller (PM_SlideMove, PM_StepSlideMove, ClipVelocity). Games build their movement
 * rules (acceleration, friction, jumps, wall runs) on top; this only answers "given this velocity,
 * where do I end up and what did I touch".
 *
 * Surfing, rampsliding and sliding along walls at speed all fall out of `clipVelocity`: velocity
 * into a surface is removed and the rest is kept, so a fast player meeting a steep ramp glides
 * along it instead of stopping.
 *
 * Deterministic: arithmetic and `Math.sqrt` only.
 */

import type { Vec3 } from './flight'
import { emptyTrace, type CollisionWorld, type Hull, type Trace } from './trace'

/** A moving body: position (the hull's center) and velocity, mutated in place. */
export interface Body {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
}

/** What a move touched, filled in place: up to `MAX_CONTACTS` surface normals and their surfaces. */
export interface Contacts {
  count: number
  readonly nx: Float64Array
  readonly ny: Float64Array
  readonly nz: Float64Array
  readonly surface: Int32Array
}

export const MAX_CONTACTS = 8
export const emptyContacts = (): Contacts => ({
  count: 0,
  nx: new Float64Array(MAX_CONTACTS),
  ny: new Float64Array(MAX_CONTACTS),
  nz: new Float64Array(MAX_CONTACTS),
  surface: new Int32Array(MAX_CONTACTS),
})

/**
 * Removes the part of `v` going into a surface with normal `n`. `overbounce` slightly above 1 pushes
 * a hair away so the next trace starts clear (Quake's OVERCLIP 1.001).
 */
export function clipVelocity(v: { vx: number; vy: number; vz: number }, nx: number, ny: number, nz: number, overbounce = 1.001): void {
  let backoff = v.vx * nx + v.vy * ny + v.vz * nz
  backoff = backoff < 0 ? backoff * overbounce : backoff / overbounce
  v.vx -= nx * backoff
  v.vy -= ny * backoff
  v.vz -= nz * backoff
}

// Module scratch: moves allocate nothing. Safe because the sim is single-threaded and moves don't nest.
const scratch = {
  start: { x: 0, y: 0, z: 0 },
  end: { x: 0, y: 0, z: 0 },
  trace: emptyTrace(),
  velocity: { vx: 0, vy: 0, vz: 0 },
  step: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 } as Body,
}
const planes = { nx: new Float64Array(5), ny: new Float64Array(5), nz: new Float64Array(5) }

function record(contacts: Contacts | null, t: Trace): void {
  if (!contacts || contacts.count >= MAX_CONTACTS) return
  const i = contacts.count++
  contacts.nx[i] = t.nx
  contacts.ny[i] = t.ny
  contacts.nz[i] = t.nz
  contacts.surface[i] = t.surface
}

/**
 * Move `body` for `dt` seconds, sliding along whatever it hits, up to four times (a corner, a crease,
 * a ramp into a wall). Returns whether anything was hit. Touched surfaces are appended to `contacts`.
 */
export function slideMove(world: CollisionWorld, body: Body, hull: Hull, dt: number, contacts: Contacts | null = null): boolean {
  const { start, end, trace } = scratch
  const ovx = body.vx, ovy = body.vy, ovz = body.vz
  let n = 0
  let left = dt
  let hit = false
  for (let bump = 0; bump < 4; bump++) {
    start.x = body.x; start.y = body.y; start.z = body.z
    end.x = body.x + body.vx * left
    end.y = body.y + body.vy * left
    end.z = body.z + body.vz * left
    world.trace(start, end, hull, trace)
    if (trace.allSolid) {
      // Stuck inside something: stop vertical motion so gravity can't drive it deeper; the game decides how to recover.
      body.vy = 0
      return true
    }
    if (trace.fraction > 0) {
      body.x = trace.endX; body.y = trace.endY; body.z = trace.endZ
      n = 0
    }
    if (trace.fraction === 1) break
    hit = true
    record(contacts, trace)
    left -= left * trace.fraction
    if (n >= 5) {
      body.vx = body.vy = body.vz = 0
      return true
    }
    planes.nx[n] = trace.nx; planes.ny[n] = trace.ny; planes.nz[n] = trace.nz
    n++
    // Find a velocity that slides along every plane hit so far (PM_SlideMove's plane loop).
    let i = 0
    const v = scratch.velocity
    for (; i < n; i++) {
      v.vx = body.vx; v.vy = body.vy; v.vz = body.vz
      clipVelocity(v, planes.nx[i]!, planes.ny[i]!, planes.nz[i]!)
      let ok = true
      for (let j = 0; j < n; j++) {
        if (j === i) continue
        if (v.vx * planes.nx[j]! + v.vy * planes.ny[j]! + v.vz * planes.nz[j]! < 0) {
          ok = false
          break
        }
      }
      if (ok) {
        body.vx = v.vx; body.vy = v.vy; body.vz = v.vz
        break
      }
    }
    if (i === n) {
      // No single plane works: slide along the crease of two, or stop in a corner of three.
      if (n !== 2) {
        body.vx = body.vy = body.vz = 0
        break
      }
      const cx = planes.ny[0]! * planes.nz[1]! - planes.nz[0]! * planes.ny[1]!
      const cy = planes.nz[0]! * planes.nx[1]! - planes.nx[0]! * planes.nz[1]!
      const cz = planes.nx[0]! * planes.ny[1]! - planes.ny[0]! * planes.nx[1]!
      const along = body.vx * cx + body.vy * cy + body.vz * cz
      body.vx = cx * along; body.vy = cy * along; body.vz = cz * along
    }
    // Turned back on itself: stop, rather than jitter in a corner (Source's TryPlayerMove).
    if (body.vx * ovx + body.vy * ovy + body.vz * ovz <= 0) {
      body.vx = body.vy = body.vz = 0
      break
    }
  }
  return hit
}

/**
 * In the air a step needn't land on ground (Quake 3 steps there too): a low obstacle is cleared, and a
 * ledge's lip met at the very end of a move, before the step is over its top, costs no speed. Found
 * 2026-11-18 in Wave Dash: feet a few cm under a ledge's top stopped dead against its face, since the
 * flat move's speed was clipped to nothing while the step went just as far. So a tie goes to whichever
 * kept more speed (a wall both met stops both alike, and the flat move keeps its contact). Never a step
 * that ends on a slope too steep to stand on: on a surf ramp it would climb the ramp a little each tick.
 */
function airStepBetter(onSlope: boolean, stepDist: number, flatDist: number, flat: Body): boolean {
  if (onSlope) return false
  if (stepDist > flatDist + 1e-9) return true
  if (stepDist < flatDist - 1e-9) return false
  const { step } = scratch
  return step.vx * step.vx + step.vz * step.vz > flat.vx * flat.vx + flat.vz * flat.vz + 1e-9
}

/**
 * `slideMove`, and also try it from `stepHeight` higher, dropping back down after, keeping whichever
 * went further horizontally: walking up stairs and small ledges without jumping (PM_StepSlideMove).
 * On the ground (`needGround`, the default) it only steps onto ground at least `minGroundNy` flat; in
 * the air, pass false, and a ledge's lip is cleared without the face eating the speed.
 */
export function stepSlideMove(
  world: CollisionWorld, body: Body, hull: Hull, dt: number, stepHeight: number, minGroundNy: number, contacts: Contacts | null = null, needGround = true,
): boolean {
  const sx = body.x, sy = body.y, sz = body.z
  const svx = body.vx, svy = body.vy, svz = body.vz
  const count = contacts?.count ?? 0
  if (!slideMove(world, body, hull, dt, contacts)) return false
  const flatDist = (body.x - sx) * (body.x - sx) + (body.z - sz) * (body.z - sz)
  const flatVy = body.vy

  const { start, end, trace, step } = scratch
  // Room above to step?
  start.x = sx; start.y = sy; start.z = sz
  end.x = sx; end.y = sy + stepHeight; end.z = sz
  world.trace(start, end, hull, trace)
  if (trace.allSolid) return true
  const up = trace.endY - sy
  step.x = trace.endX; step.y = trace.endY; step.z = trace.endZ
  step.vx = svx; step.vy = svy; step.vz = svz
  slideMove(world, step, hull, dt, null)
  // Back down onto what we stepped on.
  start.x = step.x; start.y = step.y; start.z = step.z
  end.x = step.x; end.y = step.y - up; end.z = step.z
  world.trace(start, end, hull, trace)
  if (trace.allSolid) return true
  const landed = trace.fraction < 1
  const landedOnGround = landed && trace.ny >= minGroundNy
  const stepDist = (trace.endX - sx) * (trace.endX - sx) + (trace.endZ - sz) * (trace.endZ - sz)
  // Source keeps whichever went further, and the stepped one only if it lands on ground.
  if (needGround ? !landedOnGround || stepDist <= flatDist : !airStepBetter(landed && !landedOnGround, stepDist, flatDist, body)) return true
  if (contacts) contacts.count = count
  body.x = trace.endX; body.y = trace.endY; body.z = trace.endZ
  body.vx = step.vx; body.vz = step.vz
  // A step never launches: vertical speed is the unstepped move's (Source's TryPlayerMove keeps downvel.z).
  body.vy = flatVy
  return true
}

/** The ground under a body: a short trace down. Fills `out`; grounded when it hits a surface at least `minGroundNy` flat. */
export function groundTrace(world: CollisionWorld, at: Vec3, hull: Hull, distance: number, out: Trace = emptyTrace()): Trace {
  const { start, end } = scratch
  start.x = at.x; start.y = at.y; start.z = at.z
  end.x = at.x; end.y = at.y - distance; end.z = at.z
  return world.trace(start, end, hull, out)
}

/** Whether a hull fits at a point (standing up from a crouch, spawning): a zero-length trace. */
export function fits(world: CollisionWorld, at: Vec3, hull: Hull): boolean {
  return !world.trace(at, at, hull, scratch.trace).startSolid
}
