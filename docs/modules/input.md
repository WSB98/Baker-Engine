# input: actions from keys, mouse, wheel and gamepad

`baker-engine/input` · browser · `src/input/` · tests: `test/input.test.ts`

A game names its actions and binds them; the layer answers "is it held", "was it pressed since the last tick", "how far is it pushed", and how far the mouse turned. Extracted from Spellbox's `InputManager` (2026-11-18) for Wave Dash, a first-person movement racer. Imports nothing outside itself (it may use `runtime` and `math`).

## Actions and bindings

```ts
type Action = 'forward' | 'back' | 'left' | 'right' | 'jump' | 'slide'
const map: ActionMap<Action> = {
  jump: [{ kind: 'key', code: 'Space' }, { kind: 'wheel', dir: 'down' }, { kind: 'pad', button: 0 }],
  forward: [{ kind: 'key', code: 'KeyW' }, { kind: 'padAxis', axis: 1, sign: -1 }],
  slide: [{ kind: 'key', code: 'ControlLeft' }, { kind: 'padAxis', axis: 4, sign: 1, threshold: 0.8 }],
  // ...
}
bindingLabel({ kind: 'mouse', button: 0 })   // 'Mouse 1', for a rebinding screen
```

- **`key`** is `KeyboardEvent.code`, the physical key, so WASD stays under the fingers on any layout.
- **`mouse`** is `MouseEvent.button` (0 left, 1 middle, 2 right). Labels use the shooter convention: left is Mouse 1, right Mouse 2, middle Mouse 3.
- **`wheel`** is `'up'` or `'down'`. Each notch is a press and never a hold, so jump on the wheel bunny-hops; a notch presses even while the action is held by a key.
- **`pad`** is a button of the standard gamepad mapping (0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, ...).
- **`padAxis`** is an axis pushed toward `sign`. As a button it is held past `threshold` (0.5); in `axis()` it counts its travel.

The map is plain JSON, so a game can keep the player's bindings with `Persisted` and hand them to `rebind`.

## Input: the page wired to it

```ts
const input = new Input(canvas, map, { sensitivity: 0.002, invertY: false, deadzone: 0.15 })
canvas.addEventListener('click', () => input.lockPointer())

// each sim tick (60 Hz)
const move = { x: input.axis('left', 'right'), z: input.axis('back', 'forward') }
if (input.pressed('jump')) jump()
if (input.held('slide')) slide()
input.sample()                                // after reading: clears the presses, polls the gamepad

// each rendered frame
const { dx, dy } = input.takeLook()           // radians since the last take
yaw -= dx; pitch -= dy
```

- **Pressed latches.** A press stays true until the next `sample()`, however many frames render in between and even if the key is already up again. Render runs faster than a 60 Hz sim, so a tap between two ticks is never lost. Auto-repeat keydowns are not presses, and an action already held by one binding isn't pressed again by another (wheel notches aside).
- **Axes combine.** `axis(negative, positive)` is the strongest positive binding minus the strongest negative one: a key is 1, a stick its travel, so a key and a stick together never pass 1, and opposite keys cancel to 0.
- **Sticks.** `stick(0 | 1)` is the left or right stick after a radial deadzone, rescaled so the deadzone's edge is 0 and full travel is 1. A per-axis deadzone would snap a stick held slightly off straight onto the axis. y is positive down, the Gamepad API's convention. Other axes (triggers on some pads) get the same deadzone per axis.
- **Look.** `takeLook()` returns the mouse movement since the last take times `sensitivity`, in radians, and forgets it. dy is positive looking down unless `invertY`. Movement counts only while the pointer is locked: an unlocked cursor is pointing at a menu. Right-stick look is a rate, so the game reads `stick(1)` itself.
- **Pointer lock.** `lockPointer()` must run inside a user gesture. It asks for raw movement first (`unadjustedMovement`, no OS acceleration) and falls back to a plain lock where that is unsupported. Whether it took arrives as the document's `pointerlockchange`; read `locked` there. Chrome refuses a new lock for about a second after the player leaves one with Esc.
- **Default actions.** Bound keys `preventDefault` only while locked, so Space and the arrows still scroll the page and menus keep their keys otherwise. The wheel is held from scrolling while locked.
- **Releases.** Keys and mouse-ups are heard window-wide, so a key let go over a UI panel or outside the window still lets go. `releaseAll()` runs on window blur, on the tab going hidden and on losing pointer lock; it drops presses and pending look too. A key still physically down counts again from its next keydown (its auto-repeat).
- **Text fields.** A keydown whose `composedPath()[0]` is an input, textarea, select or editable content is ignored, so typing a name never jumps. `composedPath()[0]`, not `document.activeElement`, because inside a Lit shadow root activeElement only reports the host. Keyups are never ignored: a key that went down in play must still let go.
- **Mouse buttons and the wheel** count only over the target (the play surface). By default they count whether or not the pointer is locked, and the game decides what to do with a click that wasn't aimed at play (the click that asks for the lock is also Mouse 1). A game played under pointer lock passes `{ lockedMouse: true }`: then they count only while locked, so the grabbing click never fires a binding. Releases always count. Added 2026-11-18 for Wave Dash, whose grab click fired its mouse binding.
- **Gamepad.** `sample()` clears the presses and then polls the first connected gamepad, so a pad press is read on the next tick (one sim tick of latency). A pad disconnecting lets go of its buttons.
- **`sensitivity`, `invertY` and `deadzone`** are plain fields, so a settings screen changes them live.
- **`rebind(action, bindings)`** replaces an action's bindings and is never a press. `map` reads the current bindings.
- **`dispose()`** removes every listener (one `AbortController`), exits pointer lock and releases everything.

## InputState: the same thing without a DOM

`Input` extends `InputState`, the state machine on its own: `keyDown(code)`, `keyUp(code)`, `mouseDown(button)`, `mouseUp(button)`, `mouseMove(dx, dy)`, `wheel(dir)`, `pad(gamepadOrNull)` and `binds(code)`, with every reader above. Node tests drive it directly, and so can a replayed demo or on-screen touch buttons. `pad` takes anything shaped like a `Gamepad` (`PadState`). `isTextEntry(target)` is the text-field guard, duck-typed so it runs in Node and across frames.

Nothing allocates per event: held state is a set of key codes, a mouse button mask and two reused gamepad arrays, and the actions held are brought up to date by one pass over the map.

## Tests

Presses latch across frames until `sample()`, even after release; held against pressed; auto-repeat; a second binding of a held action; the wheel as a press; mouse buttons; an axis bound as a button with its threshold, and a pad disconnecting; axes combining and cancelling within -1..1; a stick's radial, rescaled deadzone; look accumulated, scaled and consumed, with live sensitivity and invertY; rebind (never a press, the given map untouched); `releaseAll`; the text-field guard; `bindingLabel`.

`Input` on a stand-in page (Node's `EventTarget` as window, document and canvas): a click counts unlocked by default; with `lockedMouse`, clicks and the wheel count only while locked, and a release always lets go.

Not covered yet: the rest of the DOM wiring (keys, preventDefault, blur, gamepad polling) has no unit test; Wave Dash is its run in a real browser.
