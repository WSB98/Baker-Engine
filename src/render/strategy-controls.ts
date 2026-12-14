import type { Raycaster } from 'three'
import { pickGround, rayAt } from './picking'
import type { Stage } from './stage'
import type { StrategyRig } from './strategy-rig'

/**
 * Mouse and keyboard for a `StrategyRig`, each at the rig's pace for its distance (`Pace`):
 * - the wheel zooms toward the point under the cursor;
 * - a left drag grabs the ground and pans (the point under the pointer stays under it); where the
 *   game says (`slides`: at a flat pitch, say) it slides the view instead, a whole width the pace's
 *   `drag`, and coasts on when let go;
 * - a right or middle drag turns the view;
 * - WASD or the arrow keys pan, Q and E turn, + and - zoom.
 * Touch and gestures are not here yet. Returns a function that removes every listener.
 */

/** Turn speed, radians per second; zoom, e-folds a second at a full pace. Pan is the rig's (`Pace.keys`). */
const KEY_TURN = 1.6
const KEY_ZOOM = 2.2
/** Radians of turn per pixel of right-drag. */
const DRAG_TURN = 0.006
/** Wheel zoom per pixel of scroll at a full pace (`Pace.wheel` 1): a typical notch (100 px) zooms by about 16 percent. */
export const WHEEL_ZOOM = 0.0015
/** A slide's speed when let go is read over this many milliseconds; a pointer at rest longer leaves no coast. */
const COAST_WINDOW = 100

const KEYS: Readonly<Record<string, readonly [right: number, away: number, turn: number, zoom: number]>> = {
  KeyW: [0, 1, 0, 0],
  ArrowUp: [0, 1, 0, 0],
  KeyS: [0, -1, 0, 0],
  ArrowDown: [0, -1, 0, 0],
  KeyA: [-1, 0, 0, 0],
  ArrowLeft: [-1, 0, 0, 0],
  KeyD: [1, 0, 0, 0],
  ArrowRight: [1, 0, 0, 0],
  KeyQ: [0, 0, -1, 0],
  KeyE: [0, 0, 1, 0],
  Equal: [0, 0, 0, 1],
  NumpadAdd: [0, 0, 0, 1],
  Minus: [0, 0, 0, -1],
  NumpadSubtract: [0, 0, 0, -1],
}

/**
 * Where a ray meets the land the rig stands on (`StrategyRig.ground`): marched in steps of a
 * fiftieth of the camera's distance, then halved 8 times. `pickGround` meets the plane at 0, which
 * at a flat pitch over a plateau lands far past the real ground, so a grab or a zoom would leap.
 * Without the land, the plane.
 */
export function groundUnder(ray: Raycaster, rig: StrategyRig): { x: number; z: number } | null {
  const land = rig.ground
  if (!land) return pickGround(ray)
  const { origin: o, direction: d } = ray.ray
  const above = (t: number) => o.y + d.y * t > land(o.x + d.x * t, o.z + d.z * t)
  if (!above(0)) return null
  const step = Math.max(0.02, rig.distance / 50)
  const far = rig.distance * 8 + 100
  for (let t = step; t <= far; t += step) {
    if (above(t)) continue
    let lo = t - step
    let hi = t
    for (let k = 0; k < 8; k++) {
      const mid = (lo + hi) / 2
      if (above(mid)) lo = mid
      else hi = mid
    }
    return { x: o.x + d.x * hi, z: o.z + d.z * hi }
  }
  return null
}

export interface StrategyControlsOptions {
  /**
   * Whether a left drag slides the view (`StrategyRig.slide`) rather than grabbing the ground, asked
   * as each drag starts: where the pitch is flat, a grab near the horizon throws the view. Never, by
   * default.
   */
  readonly slides?: () => boolean
}

export function attachStrategyControls(stage: Stage, rig: StrategyRig, { slides = () => false }: StrategyControlsOptions = {}): () => void {
  const canvas = stage.canvas
  const held = new Set<string>()
  let grab: { x: number; z: number } | null = null
  /** A slide: the pointer's last place, and the moves of the last `COAST_WINDOW` ms. */
  let sliding: { x: number; y: number; moves: { t: number; x: number; z: number }[] } | null = null
  let turning: number | null = null

  const ground = (e: { clientX: number; clientY: number }) => groundUnder(rayAt(rig.camera, canvas, e.clientX, e.clientY), rig)

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const factor = Math.exp(-e.deltaY * WHEEL_ZOOM * rig.paceAt(rig.goal.distance).wheel)
    const p = ground(e)
    if (p) rig.zoomAt(factor, p)
    else rig.zoomBy(factor)
    stage.wake(0, 'input')
  }

  const onDown = (e: PointerEvent) => {
    canvas.setPointerCapture(e.pointerId)
    rig.coast(0, 0)
    if (e.button === 0 && slides()) {
      sliding = { x: e.clientX, y: e.clientY, moves: [] }
    } else if (e.button === 0) {
      const p = ground(e)
      grab = p ? { x: p.x, z: p.z } : null
    } else {
      turning = e.clientX
    }
  }

  const onMove = (e: PointerEvent) => {
    if (sliding) {
      const width = Math.max(1, canvas.clientWidth)
      // The ground follows the pointer's way: dragging right takes the view left, down takes it on.
      const moved = rig.slide(-(e.clientX - sliding.x) / width, (e.clientY - sliding.y) / width)
      sliding.x = e.clientX
      sliding.y = e.clientY
      const t = e.timeStamp
      sliding.moves.push({ t, ...moved })
      while (sliding.moves.length && sliding.moves[0]!.t < t - COAST_WINDOW) sliding.moves.shift()
      stage.wake(0, 'input')
    } else if (grab) {
      const p = ground(e)
      if (!p) return
      rig.shift(grab.x - p.x, grab.z - p.z)
      // Re-place the camera (a zero step eases nothing), so the next pick sees where it went even if
      // another pointer event arrives before the frame does.
      rig.update(0, canvas.clientWidth, canvas.clientHeight)
      stage.wake(0, 'input')
    } else if (turning !== null) {
      rig.orbit(-(e.clientX - turning) * DRAG_TURN)
      turning = e.clientX
      stage.wake(0, 'input')
    }
  }

  const onUp = (e: PointerEvent) => {
    canvas.releasePointerCapture(e.pointerId)
    // A slide let go while moving coasts on at its speed over the last moments.
    const moves = sliding?.moves.filter((m) => m.t >= e.timeStamp - COAST_WINDOW) ?? []
    if (moves.length > 1) {
      const span = Math.max(16, e.timeStamp - moves[0]!.t) / 1000
      rig.coast(moves.reduce((s, m) => s + m.x, 0) / span, moves.reduce((s, m) => s + m.z, 0) / span)
      stage.wake(0, 'input')
    }
    sliding = null
    grab = null
    turning = null
  }

  const onKey = (e: KeyboardEvent) => {
    if (!(e.code in KEYS)) return
    if (e.type === 'keydown') held.add(e.code)
    else held.delete(e.code)
    stage.wake(0, 'input')
  }

  let last = stage.now()
  const removeHook = stage.onFrame((now) => {
    const dt = Math.min(0.1, now - last)
    last = now
    if (!held.size) return
    let right = 0
    let away = 0
    let turn = 0
    let zoom = 0
    for (const code of held) {
      const k = KEYS[code]!
      right += k[0]
      away += k[1]
      turn += k[2]
      zoom += k[3]
    }
    const pace = rig.paceAt(rig.goal.distance)
    if (right || away) rig.pan(right * pace.keys * dt, away * pace.keys * dt)
    if (turn) rig.orbit(turn * KEY_TURN * dt)
    if (zoom) rig.zoomBy(Math.exp(zoom * KEY_ZOOM * pace.wheel * dt))
    // Keep frames coming while a key is down.
    stage.wake(now + 0.05, 'input')
  }, 'controls')

  const noMenu = (e: Event) => e.preventDefault()
  const onBlur = () => held.clear()
  canvas.addEventListener('wheel', onWheel, { passive: false })
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('contextmenu', noMenu)
  addEventListener('keydown', onKey)
  addEventListener('keyup', onKey)
  addEventListener('blur', onBlur)
  return () => {
    removeHook()
    canvas.removeEventListener('wheel', onWheel)
    canvas.removeEventListener('pointerdown', onDown)
    canvas.removeEventListener('pointermove', onMove)
    canvas.removeEventListener('pointerup', onUp)
    canvas.removeEventListener('contextmenu', noMenu)
    removeEventListener('keydown', onKey)
    removeEventListener('keyup', onKey)
    removeEventListener('blur', onBlur)
  }
}
