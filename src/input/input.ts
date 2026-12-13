/**
 * `InputState` wired to the page: keys, mouse, wheel, pointer lock and the first connected
 * gamepad. Extracted from Spellbox's `InputManager` (window-wide releases, release on blur, the
 * shadow-DOM-safe text-field guard) and generalized from its fixed key table to a game's action map.
 */

import type { ActionMap } from './binding'
import { InputState, type InputOptions } from './state'

/**
 * Whether a key event's origin is a text field, so typing a name never fires gameplay actions.
 * Pass `event.composedPath()[0]`, not `document.activeElement`: inside a Lit shadow root,
 * activeElement only reports the host. Duck-typed, so it holds across frames and runs in Node.
 */
export function isTextEntry(target: EventTarget | null | undefined): boolean {
  const el = target as { readonly tagName?: unknown; readonly isContentEditable?: unknown } | null | undefined
  return el?.isContentEditable === true || el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.tagName === 'SELECT'
}

export interface PageInputOptions extends InputOptions {
  /**
   * A game played under pointer lock: mouse buttons and the wheel count only while locked. The click
   * that asks for the lock (and any click on the page while unlocked) is the player reaching for the
   * game, not a game input. Releases still count, so nothing stays held.
   */
  readonly lockedMouse?: boolean
}

export class Input<A extends string> extends InputState<A> {
  private readonly target: HTMLElement
  private readonly listeners = new AbortController()
  private readonly lockedMouse: boolean

  /** `target` is the play surface: mouse buttons and the wheel count only over it, and it is what the pointer locks to. */
  constructor(target: HTMLElement, map: ActionMap<A>, { lockedMouse = false, ...options }: PageInputOptions = {}) {
    super(map, options)
    this.target = target
    this.lockedMouse = lockedMouse
    const doc = target.ownerDocument
    const win = doc.defaultView ?? window
    const signal = this.listeners.signal
    // Keys and releases are window-wide: a key or button let go over a UI panel, or outside the
    // window, never reaches the play surface and would otherwise stay held forever.
    win.addEventListener('keydown', this.onKeyDown, { signal })
    win.addEventListener('keyup', this.onKeyUp, { signal })
    win.addEventListener('mouseup', this.onMouseUp, { signal })
    win.addEventListener('blur', this.onRelease, { signal })
    doc.addEventListener('visibilitychange', this.onVisibility, { signal })
    doc.addEventListener('pointerlockchange', this.onLockChange, { signal })
    target.addEventListener('mousedown', this.onMouseDown, { signal })
    target.addEventListener('mousemove', this.onMouseMove, { signal })
    // Not passive, so a locked game can keep the wheel from scrolling the page under it.
    target.addEventListener('wheel', this.onWheel, { signal, passive: false })
  }

  get locked(): boolean {
    return this.target.ownerDocument.pointerLockElement === this.target
  }

  /**
   * Call from a click or key handler: browsers lock only on a user gesture, and Chrome refuses a
   * new lock for about a second after the player leaves one with Esc. Whether it took arrives as
   * the document's `pointerlockchange`; read `locked` there.
   */
  lockPointer(): void {
    const target = this.target
    // Raw movement skips the OS's pointer acceleration, which aim depends on. Where it is
    // unsupported the request rejects and a plain one follows. Safari returns no promise at all.
    Promise.resolve(target.requestPointerLock({ unadjustedMovement: true }))
      .catch(() => target.requestPointerLock())
      .catch(() => {})
  }

  unlockPointer(): void {
    if (this.locked) this.target.ownerDocument.exitPointerLock()
  }

  /** Clears the presses, then polls the gamepad: a pad press is read on the next tick. */
  override sample(): void {
    super.sample()
    this.pad(firstPad(this.target.ownerDocument.defaultView?.navigator))
  }

  dispose(): void {
    this.listeners.abort()
    this.unlockPointer()
    this.releaseAll()
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!e.code || isTextEntry(e.composedPath()[0])) return
    // Only while locked: otherwise Space and the arrows still scroll the page and menus keep their keys.
    if (this.locked && this.binds(e.code)) e.preventDefault()
    this.keyDown(e.code)
  }

  // Never guarded by the text-field check: a key that went down in play and comes up in a field must still let go.
  private readonly onKeyUp = (e: KeyboardEvent): void => this.keyUp(e.code)
  private readonly onMouseDown = (e: MouseEvent): void => {
    if (this.lockedMouse && !this.locked) return
    this.mouseDown(e.button)
  }
  private readonly onMouseUp = (e: MouseEvent): void => this.mouseUp(e.button)

  // Look only while locked: an unlocked cursor is pointing at a menu, not turning the camera.
  private readonly onMouseMove = (e: MouseEvent): void => {
    if (this.locked) this.mouseMove(e.movementX, e.movementY)
  }

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.locked) e.preventDefault()
    else if (this.lockedMouse) return
    if (e.deltaY !== 0) this.wheel(e.deltaY < 0 ? 'up' : 'down')
  }

  private readonly onRelease = (): void => this.releaseAll()

  private readonly onVisibility = (): void => {
    if (this.target.ownerDocument.visibilityState === 'hidden') this.releaseAll()
  }

  private readonly onLockChange = (): void => {
    if (!this.locked) this.releaseAll()
  }
}

/** The first connected gamepad. `getGamepads` is missing where a permissions policy or an old browser withholds it. */
function firstPad(nav: Navigator | undefined): Gamepad | null {
  if (typeof nav?.getGamepads !== 'function') return null
  for (const pad of nav.getGamepads()) if (pad?.connected) return pad
  return null
}
