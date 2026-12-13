/**
 * The input state machine with no DOM: fed plain event-like calls, so Node tests, a replayed demo
 * or on-screen touch buttons can drive it exactly as the browser does. `Input` wires it to the page.
 */

import type { ActionMap, Binding } from './binding'

export interface InputOptions {
  /** Radians of look per count of mouse movement. */
  readonly sensitivity?: number
  /** Mouse forward looks down. */
  readonly invertY?: boolean
  /** Gamepad stick and axis deadzone, 0..1 of full travel. */
  readonly deadzone?: number
}

/** What a poll reads off a gamepad; a `Gamepad` fits as is. */
export interface PadState {
  readonly buttons: ArrayLike<{ readonly pressed: boolean }>
  readonly axes: ArrayLike<number>
}

/** About 0.11 degrees a count: a mid sensitivity for an 800 DPI mouse in a fast shooter. */
const SENSITIVITY = 0.002
const DEADZONE = 0.15
/** How far an axis bound as a button must travel to count as held. */
const THRESHOLD = 0.5
/** The standard mapping's two sticks are axis pairs (0, 1) and (2, 3); they get a radial deadzone. */
const STICK_AXES = 4
const NO_PAD: PadState = { buttons: [], axes: [] }

type Bindings<A extends string> = { [K in A]: readonly Binding[] }

export class InputState<A extends string> {
  sensitivity: number
  invertY: boolean
  deadzone: number
  private readonly bindings: Bindings<A>
  private readonly actions: readonly A[]
  private readonly keys = new Set<string>()
  private mouseButtons = 0
  private readonly padButtons: boolean[] = []
  /** After the deadzone, so every reader (held, axis, stick) sees the same values. */
  private readonly padAxes: number[] = []
  /** Actions held now, kept by `settle` so a press is the moment an action goes from up to down. */
  private readonly down = new Set<A>()
  /** Presses since the last `sample()`: render runs faster than the sim, so a tap between ticks must not be lost. */
  private readonly latched = new Set<A>()
  private lookX = 0
  private lookY = 0

  constructor(map: ActionMap<A>, { sensitivity = SENSITIVITY, invertY = false, deadzone = DEADZONE }: InputOptions = {}) {
    this.bindings = { ...map } as Bindings<A>
    this.actions = Object.keys(map) as A[]
    this.sensitivity = sensitivity
    this.invertY = invertY
    this.deadzone = deadzone
  }

  get map(): ActionMap<A> {
    return this.bindings
  }

  held(action: A): boolean {
    return this.down.has(action)
  }

  /** Went down since the last `sample()`, even if it has been let go again since. */
  pressed(action: A): boolean {
    return this.latched.has(action)
  }

  /** Once per sim tick, after reading: forgets the latched presses. */
  sample(): void {
    this.latched.clear()
  }

  /** -1..1: each side is its strongest binding (a key is 1, a stick its travel), so a key and a stick together never exceed 1. */
  axis(negative: A, positive: A): number {
    return this.strength(positive) - this.strength(negative)
  }

  /** A stick after its radial deadzone, 0..1 in length. Gamepad convention: y is positive down. */
  stick(index: 0 | 1): { x: number; y: number } {
    return { x: this.padAxes[index * 2] ?? 0, y: this.padAxes[index * 2 + 1] ?? 0 }
  }

  /** Mouse movement since the last take, in radians, then forgotten. dy is positive looking down unless `invertY`. */
  takeLook(): { dx: number; dy: number } {
    const look = { dx: this.lookX * this.sensitivity, dy: this.lookY * this.sensitivity * (this.invertY ? -1 : 1) }
    this.lookX = 0
    this.lookY = 0
    return look
  }

  /** Replaces an action's bindings. Never a press: an action already held under the new bindings is just held. */
  rebind(action: A, bindings: readonly Binding[]): void {
    this.bindings[action] = bindings
    this.settle(false)
  }

  /** Lets go of everything, presses and look included: for focus loss, a hidden tab, a lost pointer lock or a scene change. */
  releaseAll(): void {
    this.keys.clear()
    this.mouseButtons = 0
    this.padButtons.length = 0
    this.padAxes.length = 0
    this.down.clear()
    this.latched.clear()
    this.lookX = 0
    this.lookY = 0
  }

  /** Whether a key code is bound to anything (the page keeps its default for unbound keys). */
  binds(code: string): boolean {
    for (const action of this.actions) {
      for (const b of this.bindings[action]) if (b.kind === 'key' && b.code === code) return true
    }
    return false
  }

  keyDown(code: string): void {
    // A key's auto-repeat arrives as more keydowns; only the first is a press.
    if (this.keys.has(code)) return
    this.keys.add(code)
    this.settle(true)
  }

  keyUp(code: string): void {
    if (this.keys.delete(code)) this.settle(false)
  }

  mouseDown(button: number): void {
    this.mouseButtons |= 1 << button
    this.settle(true)
  }

  mouseUp(button: number): void {
    this.mouseButtons &= ~(1 << button)
    this.settle(false)
  }

  mouseMove(dx: number, dy: number): void {
    this.lookX += dx
    this.lookY += dy
  }

  wheel(dir: 'up' | 'down'): void {
    for (const action of this.actions) {
      for (const b of this.bindings[action]) if (b.kind === 'wheel' && b.dir === dir) this.latched.add(action)
    }
  }

  /** The current gamepad, or null when none is connected (which lets go of all its buttons). */
  pad(state: PadState | null): void {
    const { buttons, axes } = state ?? NO_PAD
    this.padButtons.length = buttons.length
    for (let i = 0; i < buttons.length; i++) this.padButtons[i] = buttons[i]?.pressed === true
    this.padAxes.length = axes.length
    for (let i = 0; i < axes.length; i++) this.padAxes[i] = this.past(Math.abs(axes[i] ?? 0)) * Math.sign(axes[i] ?? 0)
    // The sticks again, radially: a per-axis deadzone snaps a stick held slightly off straight onto the axis.
    for (let i = 0; i + 1 < Math.min(axes.length, STICK_AXES); i += 2) {
      const x = axes[i] ?? 0
      const y = axes[i + 1] ?? 0
      const length = Math.hypot(x, y)
      const scale = length > 0 ? this.past(length) / length : 0
      this.padAxes[i] = x * scale
      this.padAxes[i + 1] = y * scale
    }
    this.settle(true)
  }

  /** Travel past the deadzone, rescaled so the edge of the deadzone is 0 and full travel is 1. */
  private past(travel: number): number {
    return travel > this.deadzone ? Math.min(1, (travel - this.deadzone) / (1 - this.deadzone)) : 0
  }

  /** Brings `down` up to date after a change; with `press`, an action that just went down latches a press. */
  private settle(press: boolean): void {
    for (const action of this.actions) {
      if (this.bindings[action].some(this.active)) {
        if (!this.down.has(action) && press) this.latched.add(action)
        this.down.add(action)
      } else {
        this.down.delete(action)
      }
    }
  }

  private readonly active = (b: Binding): boolean =>
    b.kind === 'padAxis' ? this.amount(b) >= (b.threshold ?? THRESHOLD) : this.amount(b) > 0

  private strength(action: A): number {
    let most = 0
    for (const b of this.bindings[action]) most = Math.max(most, this.amount(b))
    return most
  }

  /** How far a binding is pushed, 0..1: all or nothing for buttons, the travel for an axis. */
  private amount(b: Binding): number {
    switch (b.kind) {
      case 'key':
        return this.keys.has(b.code) ? 1 : 0
      case 'mouse':
        return this.mouseButtons & (1 << b.button) ? 1 : 0
      case 'wheel':
        return 0
      case 'pad':
        return this.padButtons[b.button] ? 1 : 0
      case 'padAxis':
        return Math.max(0, (this.padAxes[b.axis] ?? 0) * b.sign)
      default: {
        const never: never = b
        return never
      }
    }
  }
}
